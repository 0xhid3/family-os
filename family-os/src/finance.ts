// 第3段階: 家計
//   4つの数字: 収入 → 可処分所得(収入 − 税・社会保険) → 日々のコスト(固定費 + 変動費) → 貯蓄(可処分所得 − 日々のコスト)
//   実績 = 入った取引 / 確定 = 定期の収支のこれからの分 / 見込み = 変動費の直近3か月の平均から
//   すべて親だけ。
import type { Env, ToolSpec } from './types';
import { addDays, todayJST } from './time';
import { likeContains } from './like';
import { ToolError, type Ctx, type Handler, requireParent, requireAdmin, resolveMember, update, getRow, S, str, int } from './toolkit';

export const CATEGORIES: Record<string, string[]> = {
  income: ['給与', '賞与', '事業収入', '手当', '投資収益', 'その他収入'],
  tax: ['税金', '社会保険'],
  fixed: ['住居', '水道光熱', '通信', '保険', '教育・保育', 'サブスク', 'ローン', '車'],
  variable: ['食費', '日用品', '交通', '医療', '衣服・美容', '娯楽・旅行', '交際・贈答', '子ども', '生活費', 'その他'],
  transfer: ['振替・貯蓄'],
};
const GROUP_OF: Record<string, string> = {};
for (const [g, cs] of Object.entries(CATEGORIES)) for (const c of cs) GROUP_OF[c] = g;
const ALIASES: Record<string, string> = {
  給料: '給与', ボーナス: '賞与', 児童手当: '手当', 家賃: '住居', 住宅: '住居', 光熱費: '水道光熱', 電気: '水道光熱', ガス: '水道光熱', 水道: '水道光熱',
  スマホ: '通信', 携帯: '通信', ネット: '通信', 保育: '教育・保育', 教育: '教育・保育', 習い事: '教育・保育', 食料品: '食費', 外食: '食費', 交通費: '交通',
  病院: '医療', 薬: '医療', 服: '衣服・美容', 美容: '衣服・美容', 娯楽: '娯楽・旅行', 旅行: '娯楽・旅行', 交際: '交際・贈答', 贈答: '交際・贈答', プレゼント: '交際・贈答',
  ベビー用品: '子ども', おむつ: '子ども', 生活費の振込: '生活費', 税: '税金', 住民税: '税金', 所得税: '税金', 年金: '社会保険', 健康保険: '社会保険', 貯金: '振替・貯蓄', 投資: '振替・貯蓄', 振替: '振替・貯蓄',
};
export function resolveCategory(v: unknown): string {
  const s = String(v ?? '').trim();
  const c = GROUP_OF[s] ? s : ALIASES[s];
  if (!c) throw new ToolError(`分類「${s}」が分かりません。使える分類: ${Object.values(CATEGORIES).flat().join('・')}`);
  return c;
}

// マネーフォワード ME の 大項目/中項目 を、家族OSの分類に読み替える
export function fromMoneyForward(major: string, minor: string): string {
  const M = (major ?? '').trim(), m = (minor ?? '').trim();
  if (M === '収入') return /給与/.test(m) ? '給与' : /賞与/.test(m) ? '賞与' : /事業|副業/.test(m) ? '事業収入' : /配当|利息|投資/.test(m) ? '投資収益' : /手当/.test(m) ? '手当' : 'その他収入';
  if (M === '税・社会保障') return /保険|年金/.test(m) ? '社会保険' : '税金';
  const map: Record<string, string> = {
    食費: '食費', 日用品: '日用品', '趣味・娯楽': '娯楽・旅行', 交際費: '交際・贈答', 交通費: '交通', '衣服・美容': '衣服・美容', '健康・医療': '医療',
    自動車: '車', '教養・教育': '教育・保育', '水道・光熱費': '水道光熱', 通信費: '通信', 住宅: '住居', 保険: '保険', '現金・カード': '振替・貯蓄',
  };
  if (M === '通信費' && /情報サービス|動画|音楽/.test(m)) return 'サブスク';
  return map[M] ?? 'その他';
}

// カードの明細などの「内容・お店」から分類を当てる(上から順に見て、最初に合ったもの)。当たらなければ その他
// 全角・半角と大文字・小文字の違いはそろえてから比べる
// どの家族にも当てはまる言葉だけで、分類を当てる(最後の手がかり)。
// 家族ごとのお店・振込先は、データとして振込先のルール(fin_payee_rules、取引の画面・manage_payee_rules)に置く
const PAYEE_RULES: [string, RegExp][] = [
  ['振替・貯蓄', /前回分口座振替|お支払いありがとう/],
  ['保険', /生命保険|損害保険|保険料/],
  ['車', /駐車|パーキング|料金所|ガソリン/],
  ['交通', /交通局|タクシー|SUICA|PASMO/],
  ['医療', /病院|医院|歯科|小児科|クリニック|薬局|医療法人/],
  ['教育・保育', /保育/],
  ['娯楽・旅行', /ホテル|HOTEL|旅館/],
  ['食費', /スーパー|レストラン|寿司|焼肉|カフェ/],
];
// 内容・振込先を比べやすい形にする(全角・半角・大文字小文字をそろえ、空白を除く。長音・ハイフンのゆれ ー・ｰ・－・‐ は - にそろえる)
export const normPayee = (s: unknown) => String(s ?? '').normalize('NFKC').toUpperCase().replace(/\s+/g, '').replace(/[ー‐－−–—]/g, '-');

type PayeeRule = { id: number; pattern: string; direction: 'in' | 'out' | 'any'; category: string };
async function loadPayeeRules(env: Env): Promise<PayeeRule[]> {
  // 長い言葉のルールを先に当てる(「ヤマダケンタ」より「パソコン振込ヤマダケンタ」が優先)
  return (await env.DB.prepare(`SELECT id, pattern, direction, category FROM fin_payee_rules ORDER BY length(pattern) DESC, id`).all<PayeeRule>()).results;
}
function matchPayeeRule(rules: PayeeRule[], payee: unknown, amount: number): PayeeRule | undefined {
  const n = normPayee(payee);
  if (!n) return undefined;
  return rules.find((r) => (r.direction === 'any' || (r.direction === 'in') === amount > 0) && n.includes(r.pattern));
}

type BankRow = { acc: number; date: string; amount: number; balance: number; payee: string };
// 銀行の明細の行(残高つき)の残高のつながりを、取り込み済みの行と合わせて確かめる。
// 行の前の残高(残高 − 金額)がどこかの行の残高になければ、金額・残高の読み違いか、間の明細の抜け
async function bankChainWarnings(env: Env, rows: BankRow[]) {
  const warnings: string[] = [];
  for (const acc of new Set(rows.map((r) => r.acc))) {
    const mine = rows.filter((r) => r.acc === acc);
    const stored = (await env.DB.prepare(`SELECT date, amount, external_id FROM fin_transactions WHERE account_id = ? AND external_id LIKE 'bank:%'`).bind(acc).all<any>()).results
      .map((t) => ({ date: String(t.date), balance: Number(String(t.external_id).split('|')[2]) }))
      .filter((t) => Number.isFinite(t.balance));
    const list = [...stored, ...mine];
    for (const r of mine) {
      const prev = r.balance - r.amount;
      if (list.some((t) => t.balance === prev && t.date <= r.date)) continue;
      if (!list.some((t) => t.date < r.date)) continue; // 明細の始まり(これより前の行がない)
      if (warnings.length < 10) warnings.push(`${r.date} ${r.payee} ${r.amount.toLocaleString()}円(残高 ${r.balance.toLocaleString()}円): 前の残高 ${prev.toLocaleString()}円 の行が見つかりません。金額か残高の読み違い、または間の明細の抜けかもしれません`);
    }
  }
  return warnings;
}

export function guessCategory(payee: unknown): string {
  const n = String(payee ?? '').normalize('NFKC').toUpperCase();
  return PAYEE_RULES.find(([, rx]) => rx.test(n))?.[0] ?? 'その他';
}

const signFor = (category: string, amount: number) => {
  const g = GROUP_OF[category];
  if (g === 'income') return Math.abs(amount);
  if (g === 'transfer') return amount;
  return -Math.abs(amount);
};

async function setting(env: Env, key: string, fallback: string) {
  return (await env.DB.prepare(`SELECT value FROM settings WHERE key = ?`).bind(key).first<{ value: string }>())?.value ?? fallback;
}
const ym = (d: string) => d.slice(0, 7);
function addMonths(month: string, n: number) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
const lastDay = (month: string) => new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).getUTCDate();

type Groups = { income: number; tax: number; fixed: number; variable: number };
const zero = (): Groups => ({ income: 0, tax: 0, fixed: 0, variable: 0 });
const metrics = (g: Groups) => ({ income: g.income, disposable: g.income - g.tax, cost: g.fixed + g.variable, savings: g.income - g.tax - g.fixed - g.variable });

// 定期の収支が、その月のいつに来るか(来ない月は null)
function occurrence(r: any, month: string): string | null {
  const m = +month.slice(5, 7);
  const base = r.month ?? (r.starts_on ? +r.starts_on.slice(5, 7) : m);
  const step = { monthly: 1, bimonthly: 2, quarterly: 3, yearly: 12 }[r.cadence as string] ?? 1;
  if (((m - base) % step + step) % step !== 0) return null;
  const date = `${month}-${String(Math.min(r.day, lastDay(month))).padStart(2, '0')}`;
  if (r.starts_on && date < r.starts_on) return null;
  if (r.ends_on && date > r.ends_on) return null;
  return date;
}

// 給与の額面と控除(settings の payroll)。口座に入る手取りを、家計では「額面 − 控除」に分けて数えるのに使う
type Payroll = { gross: number; gross_label?: string; match?: string; deductions: { label: string; category: string; amount: number; from?: string }[]; overrides?: Record<string, Record<string, number>> };
async function payrollOf(env: Env): Promise<Payroll | null> {
  const v = (await env.DB.prepare(`SELECT value FROM settings WHERE key = 'payroll'`).first<{ value: string }>())?.value;
  try { return v ? JSON.parse(v) : null; } catch { return null; }
}
// 手取りの給与の取引を、額面(給与)・各控除(分類ごと)・差額(税金。年末調整など)の行に分ける。合計は手取りのまま
function expandPayroll<T extends { date: string; amount: number; category: string; payee: string | null }>(tx: T[], p: Payroll | null): T[] {
  if (!p || !(p.gross > 0)) return tx;
  const out: T[] = [];
  for (const t of tx) {
    if (t.category !== '給与' || t.amount <= 0 || (p.match && !normPayee(t.payee).includes(normPayee(p.match)))) { out.push(t); continue; }
    const month = t.date.slice(0, 7);
    const ov = p.overrides?.[month] ?? {};
    let ded = 0;
    out.push({ ...t, amount: p.gross, payroll_label: p.gross_label || '給与(額面)' } as T);
    for (const d of p.deductions) {
      if (d.from && month < d.from && !(d.label in ov)) continue;
      const amt = d.label in ov ? Number(ov[d.label]) : d.amount;
      if (!amt) continue;
      ded += amt;
      out.push({ ...t, amount: -amt, category: d.category, payroll_label: d.label } as T);
    }
    const diff = t.amount - (p.gross - ded);
    if (diff) out.push({ ...t, amount: diff, category: '税金', payroll_label: '手取りとの差(年末調整など)' } as T);
  }
  return out;
}

async function overview(env: Env, fyStartYear?: number) {
  const today = todayJST();
  const startMonth = +(await setting(env, 'fy_start_month', '1'));
  const curY = +today.slice(0, 4), curM = +today.slice(5, 7);
  const y0 = fyStartYear ?? (curM >= startMonth ? curY : curY - 1);
  const first = `${y0}-${String(startMonth).padStart(2, '0')}`;
  const months = Array.from({ length: 12 }, (_, i) => addMonths(first, i));
  const from = `${addMonths(first, -3)}-01`, to = `${months[11]}-31`;

  const payroll = await payrollOf(env);
  const tx = expandPayroll((await env.DB.prepare(
    `SELECT date, amount, category, payee FROM fin_transactions WHERE status = 'confirmed' AND date BETWEEN ? AND ?`,
  ).bind(from, to).all<{ date: string; amount: number; category: string; payee: string | null }>()).results, payroll);
  const actualBy = new Map<string, Groups>();
  const actualCatBy = new Map<string, Record<string, number>>(); // 月ごと・分類ごと(グラフの内訳用。支出は正の額)
  for (const t of tx) {
    const g = GROUP_OF[t.category]; if (!g || g === 'transfer') continue;
    const k = ym(t.date); const a = actualBy.get(k) ?? zero(); actualBy.set(k, a);
    a[g as keyof Groups] += g === 'income' ? t.amount : -t.amount; // 支出は正の額で持つ
    const c = actualCatBy.get(k) ?? {}; actualCatBy.set(k, c);
    c[t.category] = (c[t.category] ?? 0) + (g === 'income' ? t.amount : -t.amount);
  }
  // 変動費の見込み: 当月の前の3か月(データのある月)の平均
  const prev = [1, 2, 3].map((i) => actualBy.get(addMonths(ym(today), -i))?.variable).filter((v): v is number => v != null && v > 0);
  const avgVar = prev.length ? Math.round(prev.reduce((s, v) => s + v, 0) / prev.length) : 0;

  const recurring = (await env.DB.prepare(`SELECT * FROM fin_recurring WHERE status = 'active'`).all<any>()).results;
  const plans = (await env.DB.prepare(`SELECT month, metric, amount FROM fin_plans WHERE month BETWEEN ? AND ?`).bind(months[0], months[11]).all<any>()).results;

  const rows = months.map((month) => {
    const kind = month < ym(today) ? 'past' : month === ym(today) ? 'current' : 'future';
    const actual = kind === 'future' ? zero() : actualBy.get(month) ?? zero();
    const confirmed = zero();
    const confirmedCat: Record<string, number> = {};
    // 当月で、同じ分類・ほぼ同じ金額の実績がもう入っている定期の収支は数えない(二重にしない)
    const actualTx = kind === 'current' ? tx.filter((t) => ym(t.date) === month) : [];
    const used = new Set<number>();
    const alreadyIn = (r: any) => {
      const i = actualTx.findIndex((t, k) => !used.has(k) && t.category === r.category && Math.abs(t.amount - r.amount) <= Math.abs(r.amount) * 0.1);
      if (i >= 0) used.add(i);
      return i >= 0;
    };
    if (kind !== 'past') {
      const add = (category: string, amount: number) => {
        const g = GROUP_OF[category]; if (!g || g === 'transfer') return;
        confirmed[g as keyof Groups] += g === 'income' ? amount : -amount;
        confirmedCat[category] = (confirmedCat[category] ?? 0) + (g === 'income' ? amount : -amount);
      };
      for (const r of recurring) {
        const date = occurrence(r, month);
        if (!date || date < today) continue;
        if (kind === 'current' && alreadyIn(r)) continue;
        // 給与の内訳(payroll)があり、この定期の収支がその給与(手取りの見込み)なら、額面と各控除に分けて数える
        for (const x of expandPayroll([{ date, amount: r.amount, category: r.category, payee: r.name }], payroll)) add(x.category, x.amount);
      }
    }
    const forecast = zero();
    if (kind === 'current') forecast.variable = Math.max(0, avgVar - actual.variable);
    if (kind === 'future') forecast.variable = avgVar;
    const plan: Record<string, number | null> = { income: null, disposable: null, cost: null, savings: null };
    for (const p of plans) if (p.month === month) plan[p.metric] = p.amount;
    // cats: 分類ごとの額(収入・税・固定費・変動費。支出は正の額)。見込みは変動費のかたまりだけなので groups.forecast を使う
    const cats = { actual: kind === 'future' ? {} : actualCatBy.get(month) ?? {}, confirmed: confirmedCat };
    return { month, kind, actual: metrics(actual), confirmed: metrics(confirmed), forecast: metrics(forecast), groups: { actual, confirmed, forecast }, cats, plan };
  });
  const sum = (part: 'actual' | 'confirmed' | 'forecast') => {
    const g = zero();
    for (const r of rows) for (const k of Object.keys(g) as (keyof Groups)[]) g[k] += r.groups[part][k];
    return metrics(g);
  };
  const planTotal: Record<string, number | null> = {};
  for (const k of ['income', 'disposable', 'cost', 'savings']) {
    const vals = rows.map((r) => r.plan[k]).filter((v): v is number => v != null);
    planTotal[k] = vals.length ? vals.reduce((s, v) => s + v, 0) : null;
  }
  return { today, fy: { start_year: y0, start_month: startMonth, months }, avg_variable: avgVar, months: rows, totals: { actual: sum('actual'), confirmed: sum('confirmed'), forecast: sum('forecast'), plan: planTotal } };
}

export const financeToolSpecs: ToolSpec[] = [
  {
    name: 'finance_overview',
    description: '家計の年度の数字(親だけ): 月ごとの 収入・可処分所得・日々のコスト・貯蓄 を、実績・確定(定期の収支のこれから)・見込み(変動費の平均)・計画に分けて返す。',
    parameters: S({ year: int('年度の始まりの年(省略で今の年度)') }),
  },
  {
    name: 'finance_category',
    description: '家計のある月・ある分類の中身(取引の一覧)を返す(親だけ)。給与から引かれる控除(社会保険・税金・社宅控除など)は「給与明細: 〜」の行で出る。',
    parameters: S({ month: str('YYYY-MM(省略で今月)'), category: str('分類') }, ['category']),
  },
  {
    name: 'finance_costs',
    description: 'ある月の支出の内訳(分類ごと・直近3か月の平均との比較・よく使うお店)と、見直しの候補(定期の支出)を返す(親だけ)。',
    parameters: S({ month: str('YYYY-MM(省略で今月)') }),
  },
  {
    name: 'finance_cash',
    description: '口座ごとの最新の残高と、月末ごとの合計残高の推移を返す(親だけ)。',
    parameters: S({ months: int('何か月分(既定12)') }),
  },
  {
    name: 'list_transactions',
    description: '家計の取引を一覧する(親だけ)。',
    parameters: S({ month: str('YYYY-MM'), category: str('分類'), unconfirmed: { type: 'boolean', description: '確認待ち(メールから拾ったもの)だけ' }, query: str('内容で探す'), limit: int('件数(既定100)') }),
  },
  {
    name: 'log_transaction',
    description: '家計の取引を記録する(親だけ)。amount は正の数で、入ってくるか出ていくかは分類で決まる(給与なら入金、食費なら支出)。「スーパーで3,200円」なら category=食費, amount=3200, payee=スーパー。',
    parameters: S({ amount: int('金額(円)'), category: str('分類(給与・食費・日用品・住居 など)'), date: str('日付 YYYY-MM-DD(省略で今日)'), payee: str('内容・お店'), account: str('口座・カードの名前'), memo: str('メモ') }, ['amount', 'category']),
  },
  {
    name: 'update_transaction',
    description: '取引を直す・確認済みにする・消す(親だけ)。メールから拾った確認待ちは、内容を確かめて status を confirmed にする。',
    parameters: S({ id: int('取引の id'), amount: int('金額(円・正の数)'), category: str('分類'), date: str('日付'), payee: str('内容'), memo: str('メモ'), status: { type: 'string', enum: ['confirmed', 'unconfirmed'] }, delete: { type: 'boolean' } }, ['id']),
  },
  {
    name: 'import_transactions',
    description: '取引をまとめて取り込む(親だけ)。画面の CSV 取り込み(マネーフォワード ME・カード・銀行の明細)が使う。同じ external_id は二重に入らない。amount は符号つき(出ていくお金はマイナス)。category を省くと振込先のルール・内容から分類を当てる。カードの払い戻しは refund を true にしてプラスの金額で渡すと、元の分類のまま支出を打ち消す。カード代金の支払いは transfer を true にする。'
      + '銀行の入出金明細の画像(スクショ)を渡されたら: 1行ずつ date(YYYY-MM-DD。「26.11.26」は 2026-11-26)・amount(入金はプラス、出金はマイナス)・payee(お取り扱い内容を見たまま。半角カナは全角で)・balance(その行の残高)を書き起こし、account に口座の名前(例: 〇〇銀行 普通)を入れる。分類は渡さない。'
      + '銀行の明細は、振込先のルール(manage_payee_rules)に当たる行だけ収支に数え、当たらない行は 振替・貯蓄(数えない)になる。'
      + 'balance があると行は日付・金額・残高で見分けるので、前に入れた分と重なった画像をそのまま渡してよい(残高は行を見分けるためだけに使い、口座の残高としては記録しない)。残高のつながらない行は warnings に出るので、画像を見直して直す。',
    parameters: S({
      rows: { type: 'array', items: { type: 'object' }, description: '[{date, amount(符号つき), payee, balance(銀行の明細ならその行の残高), category か mf_major/mf_minor(省略で内容から当てる), account, memo, external_id, transfer, refund}]' },
      source: str('取り込み元(csv など)'),
    }, ['rows']),
  },
  {
    name: 'manage_payee_rules',
    description: '家計の「振込先・内容 → 分類」のルールを一覧・追加・消す(親だけ)。銀行の入出金明細の取り込みで、内容にその言葉を含む行をその分類にする。ルールに当たらない銀行の明細は 振替・貯蓄(収支に数えない)になるので、数えたい入出金(給与・給付金・生活費・口座振替 など)だけルールにする。direction は in(入金だけ)・out(出金だけ)・any。apply を true にすると、取り込み済みの銀行の明細の分類を今のルールで当て直す(当たらない行は 振替・貯蓄)。',
    parameters: S({
      add: str('ルールの言葉(例: ヤマダミサキ、ビットバンク)'), category: str('分類'), direction: { type: 'string', enum: ['in', 'out', 'any'] }, note: str('メモ(何の振込か)'),
      delete_id: int('消すルールの id'), apply: { type: 'boolean' },
    }),
  },
  {
    name: 'manage_accounts',
    description: '口座・カード・電子マネー・証券を一覧・追加・直す(親だけ)。追加は add に名前と type を、直すときは id を渡す。',
    parameters: S({
      add: str('追加する口座の名前'), id: int('直す口座の id'), name: str('名前'), type: { type: 'string', enum: ['bank', 'card', 'cash', 'emoney', 'securities', 'loan', 'other'] },
      institution: str('金融機関'), owner: str('名義(家族の名前)'), payment_day: int('カードの引き落とし日'), status: { type: 'string', enum: ['active', 'closed'] },
    }),
  },
  {
    name: 'set_balance',
    description: '口座の残高を記録する(親だけ)。資金繰り(残高の推移)に使う。',
    parameters: S({ account: str('口座の名前'), balance: int('残高(円)'), date: str('日付(省略で今日)') }, ['account', 'balance']),
  },
  {
    name: 'manage_recurring',
    description: '定期の収支(給与・家賃・保険・サブスク・保育料 など)を一覧・追加・直す・終える(親だけ)。これからの分が「確定」として数えられる。amount は正の数で、入出金は分類で決まる。',
    parameters: S({
      add: str('追加する名前'), id: int('直す id'), name: str('名前'), category: str('分類'), amount: int('金額(円・正の数)'), day: int('毎月何日'),
      cadence: { type: 'string', enum: ['monthly', 'bimonthly', 'quarterly', 'yearly'] }, month: int('年1回などの基準の月'), starts_on: str('始まる日'), ends_on: str('終わる日'),
      status: { type: 'string', enum: ['active', 'ended'] },
    }),
  },
  {
    name: 'set_finance_plan',
    description: '家計の計画(月ごとの目標)を決める(親だけ)。metric は income(収入)・disposable(可処分所得)・cost(日々のコスト)・savings(貯蓄)。months を省略すると今の年度の12か月すべてに同じ額を入れる。',
    parameters: S({ metric: { type: 'string', enum: ['income', 'disposable', 'cost', 'savings'] }, amount: int('月の額(円)'), months: { type: 'array', items: { type: 'string' }, description: 'YYYY-MM の一覧' } }, ['metric', 'amount']),
  },
  {
    name: 'set_payroll',
    description: '給与の額面と控除の内訳を決める(親だけ)。決めると、口座に入った手取りの給与(payee に match を含む「給与」の取引)を、家計では「額面 − 各控除(社会保険・税金・社宅控除 など)」に分けて数える。手取りと額面 − 控除 の差は「税金」(年末調整など)で合わせる。overrides で月ごとに控除の額を変えられる。何も渡さなければ今の設定を返す。clear で外す。',
    parameters: S({
      gross: int('額面(役員報酬・基本給などの支給合計、円)'),
      gross_label: str('額面の行の名前(既定: 給与(額面)。例: 役員報酬(額面))'),
      match: str('給与の取引の内容に含まれる言葉(例: 勤め先の会社名)。省略ですべての給与'),
      deductions: { type: 'array', description: '[{label: 健康保険料, category: 社会保険|税金|住居|車|その他 など, amount, from?: YYYY-MM(この月から)}]', items: { type: 'object' } },
      overrides: { type: 'object', description: '{"YYYY-MM": {"控除の label": その月の額}}' },
      clear: { type: 'boolean' },
    }),
  },
  {
    name: 'set_fiscal_year',
    description: '家計の年度の始まりの月を変える(管理者だけ。既定は1月)。',
    parameters: S({ start_month: int('1〜12') }, ['start_month']),
  },
];

async function accountId(ctx: Ctx, name: unknown): Promise<number | null> {
  if (!name) return null;
  const a = await ctx.env.DB.prepare(`SELECT id FROM fin_accounts WHERE name = ? OR name LIKE ? ORDER BY (name = ?) DESC LIMIT 1`).bind(name, likeContains(String(name)), name).first<{ id: number }>();
  if (!a) throw new ToolError(`口座「${name}」が見つかりません(manage_accounts で追加できます)`);
  return a.id;
}
const okDate = (v: unknown, def = todayJST()) => {
  const d = v ? String(v).slice(0, 10) : def;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new ToolError('日付は YYYY-MM-DD で入れてください');
  return d;
};

export const financeHandlers: Record<string, Handler> = {
  async finance_overview(ctx, a) {
    requireParent(ctx, '家計を見ること');
    return overview(ctx.env, a.year ? Number(a.year) : undefined);
  },

  async finance_costs(ctx, a) {
    requireParent(ctx, '家計を見ること');
    const month = a.month ? String(a.month).slice(0, 7) : ym(todayJST());
    // 月の収支と同じ数え方: 給与は額面と控除に分け(payroll)、払い戻しは差し引いた正味。税・社保も「使ったお金」に入れる
    const tx = expandPayroll((await ctx.env.DB.prepare(
      `SELECT date, amount, category, payee FROM fin_transactions WHERE status = 'confirmed' AND date BETWEEN ? AND ?`,
    ).bind(`${addMonths(month, -3)}-01`, `${month}-31`).all<{ date: string; amount: number; category: string; payee: string | null }>()).results, await payrollOf(ctx.env));
    const cats = new Map<string, { category: string; group: string; spent: number; count: number; avg3: number }>();
    const incomeBy = new Map<string, number>();
    for (const t of tx) {
      const g = GROUP_OF[t.category]; if (!g || g === 'transfer') continue;
      if (g === 'income') { if (ym(t.date) === month) incomeBy.set(t.category, (incomeBy.get(t.category) ?? 0) + t.amount); continue; }
      const c = cats.get(t.category) ?? { category: t.category, group: g, spent: 0, count: 0, avg3: 0 };
      if (ym(t.date) === month) { c.spent -= t.amount; c.count++; } else if (ym(t.date) < month) c.avg3 -= t.amount / 3;
      cats.set(t.category, c);
    }
    const breakdown = [...cats.values()].filter((c) => c.spent || c.avg3).map((c) => ({ ...c, avg3: Math.round(c.avg3), diff: c.spent - Math.round(c.avg3) })).sort((x, y) => y.spent - x.spent);
    const payees = (await ctx.env.DB.prepare(
      `SELECT payee, category, -sum(amount) AS spent, count(*) AS n FROM fin_transactions WHERE status = 'confirmed' AND amount < 0 AND date BETWEEN ? AND ? AND payee IS NOT NULL
       GROUP BY payee ORDER BY spent DESC LIMIT 10`,
    ).bind(`${month}-01`, `${month}-31`).all()).results;
    const recurring = (await ctx.env.DB.prepare(`SELECT id, name, category, amount, cadence FROM fin_recurring WHERE status = 'active' AND amount < 0 ORDER BY amount`).all<any>()).results
      .map((r) => ({ ...r, monthly: Math.round(-r.amount / ({ monthly: 1, bimonthly: 2, quarterly: 3, yearly: 12 } as any)[r.cadence]) }));
    const income = [...incomeBy].map(([category, amount]) => ({ category, amount })).filter((x) => x.amount).sort((x, y) => y.amount - x.amount);
    return { month, total: breakdown.reduce((s, c) => s + c.spent, 0), income, income_total: income.reduce((s, x) => s + x.amount, 0), breakdown, payees, review_candidates: recurring };
  },

  async finance_category(ctx, a) {
    requireParent(ctx, '家計を見ること');
    const month = a.month ? String(a.month).slice(0, 7) : ym(todayJST());
    const category = resolveCategory(a.category);
    const group = GROUP_OF[category];
    const raw = (await ctx.env.DB.prepare(
      `SELECT t.id, t.date, t.amount, t.category, t.payee, t.memo, t.source, a.name AS account FROM fin_transactions t LEFT JOIN fin_accounts a ON a.id = t.account_id
       WHERE t.status = 'confirmed' AND t.date BETWEEN ? AND ? ORDER BY t.date, t.id`,
    ).bind(`${month}-01`, `${month}-31`).all<any>()).results;
    const tx = expandPayroll(raw, await payrollOf(ctx.env)) as any[];
    const rows = tx.filter((t) => t.category === category).map((t) => ({
      id: t.payroll_label ? null : t.id, date: t.date, payee: t.payroll_label ? `給与明細: ${t.payroll_label}` : t.payee, memo: t.payroll_label ? null : t.memo,
      account: t.account, source: t.payroll_label ? 'payroll' : t.source, amount: t.amount,
    }));
    // 給与は、同じ給与の明細(額面と控除)もいっしょに返す
    const payslip = category === '給与' ? tx.filter((t) => t.payroll_label).map((t) => ({ date: t.date, label: t.payroll_label, category: t.category, amount: t.amount })) : [];
    const total = rows.reduce((s, r) => s + (group === 'income' ? r.amount : -r.amount), 0);
    const recurring = (await ctx.env.DB.prepare(`SELECT id, name, amount, cadence, day FROM fin_recurring WHERE status = 'active' AND category = ? ORDER BY amount`).bind(category).all()).results;
    return { month, category, group, total, rows, payslip, recurring };
  },

  async finance_cash(ctx, a) {
    requireParent(ctx, '家計を見ること');
    const n = Math.min(Math.max(Number(a.months) || 12, 1), 60);
    const accounts = (await ctx.env.DB.prepare(
      `SELECT a.id, a.name, a.type, a.institution, (SELECT balance FROM fin_balances WHERE account_id = a.id ORDER BY date DESC LIMIT 1) AS balance,
         (SELECT date FROM fin_balances WHERE account_id = a.id ORDER BY date DESC LIMIT 1) AS as_of
       FROM fin_accounts a WHERE a.status = 'active' ORDER BY a.type, a.id`,
    ).all<any>()).results;
    const bal = (await ctx.env.DB.prepare(`SELECT account_id, date, balance FROM fin_balances ORDER BY date`).all<any>()).results;
    const today = todayJST();
    const series = Array.from({ length: n }, (_, i) => addMonths(ym(today), i - n + 1)).map((month) => {
      const end = month === ym(today) ? today : `${month}-${lastDay(month)}`;
      const latest = new Map<number, number>();
      for (const b of bal) if (b.date <= end) latest.set(b.account_id, b.balance);
      const byType: Record<string, number> = {};
      for (const acc of accounts) if (latest.has(acc.id)) byType[acc.type] = (byType[acc.type] ?? 0) + latest.get(acc.id)!;
      return { month, total: [...latest.values()].reduce((s, v) => s + v, 0), by_type: byType, has_data: latest.size > 0 };
    });
    return { accounts, series, total: accounts.reduce((s, x) => s + (x.balance ?? 0), 0) };
  },

  async list_transactions(ctx, a) {
    requireParent(ctx, '家計を見ること');
    const where: string[] = [];
    const binds: unknown[] = [];
    if (a.month) { where.push('t.date BETWEEN ? AND ?'); binds.push(`${a.month}-01`, `${a.month}-31`); }
    if (a.category) { where.push('t.category = ?'); binds.push(resolveCategory(a.category)); }
    if (a.unconfirmed) where.push(`t.status = 'unconfirmed'`);
    if (a.query) { where.push('(t.payee LIKE ? OR t.memo LIKE ?)'); const q = likeContains(String(a.query)); binds.push(q, q); }
    const limit = Math.min(Math.max(Number(a.limit) || 100, 1), 500);
    return (await ctx.env.DB.prepare(
      `SELECT t.id, t.date, t.amount, t.category, t.payee, t.memo, t.status, t.source, (SELECT name FROM fin_accounts WHERE id = t.account_id) AS account
       FROM fin_transactions t ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY t.date DESC, t.id DESC LIMIT ${limit}`,
    ).bind(...binds).all()).results;
  },

  async log_transaction(ctx, a) {
    requireParent(ctx, '家計の記録');
    const category = resolveCategory(a.category);
    const amount = Math.round(Number(a.amount));
    if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > 1e9) throw new ToolError('金額がおかしいようです');
    const r = await ctx.env.DB.prepare(
      `INSERT INTO fin_transactions (date, amount, category, payee, account_id, memo, source, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    ).bind(okDate(a.date), signFor(category, amount), category, a.payee ? String(a.payee).slice(0, 100) : null, await accountId(ctx, a.account),
      a.memo ? String(a.memo).slice(0, 300) : null, 'manual', ctx.me.id).first<{ id: number }>();
    return { ok: true, id: r!.id, category, amount: signFor(category, amount) };
  },

  async update_transaction(ctx, a) {
    requireParent(ctx, '家計の記録の変更');
    const t = await getRow(ctx.env, 'fin_transactions', a.id);
    if (a.delete) { await ctx.env.DB.prepare(`DELETE FROM fin_transactions WHERE id = ?`).bind(a.id).run(); return { ok: true, deleted: true }; }
    const f: Record<string, unknown> = {};
    const category = a.category ? resolveCategory(a.category) : t.category;
    if (a.category) f.category = category;
    if (a.amount != null) f.amount = signFor(category, Math.round(Number(a.amount)));
    else if (a.category) f.amount = signFor(category, t.amount);
    if (a.date) f.date = okDate(a.date);
    for (const k of ['payee', 'memo', 'status']) if (a[k] !== undefined) f[k] = a[k];
    await update(ctx.env, 'fin_transactions', a.id, f);
    return { ok: true };
  },

  async import_transactions(ctx, a) {
    requireParent(ctx, '家計の取り込み');
    const rows: any[] = Array.isArray(a.rows) ? a.rows.slice(0, 5000) : [];
    if (!rows.length) throw new ToolError('取り込む行がありません');
    const accounts = new Map((await ctx.env.DB.prepare(`SELECT id, name FROM fin_accounts`).all<any>()).results.map((x) => [x.name, x.id]));
    const rules = await loadPayeeRules(ctx.env);
    const stmts: D1PreparedStatement[] = [];
    let skipped = 0;
    const problems: string[] = [];
    const banked: BankRow[] = [];
    for (const [i, r] of rows.entries()) {
      const date = String(r.date ?? '').replace(/\//g, '-').slice(0, 10);
      const amount = Math.round(Number(String(r.amount ?? '').replace(/[,円\s]/g, '')));
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(amount) || amount === 0) { skipped++; if (problems.length < 5) problems.push(`${i + 1}行目: 日付か金額が読めません`); continue; }
      // 分類: 振替 > 渡された分類 > マネーフォワード ME の項目 > 振込先のルール > 内容・お店から当てる
      const rule = !r.transfer && !r.category && !r.mf_major ? matchPayeeRule(rules, r.payee, amount) : undefined;
      let category: string;
      try { category = r.transfer ? '振替・貯蓄' : r.category ? resolveCategory(r.category) : r.mf_major ? fromMoneyForward(r.mf_major, r.mf_minor) : rule ? rule.category : guessCategory(r.payee); }
      catch { category = amount > 0 ? 'その他収入' : 'その他'; }
      // 支出の分類でプラスの金額は、払い戻し(refund)か、分類がはっきりしているときだけ、その分類のまま入れる(支出を打ち消す)。
      // それ以外のプラスは収入として扱う
      const keepRefund = !!r.refund || !!r.category || !!rule || (!!r.mf_major && String(r.mf_major).trim() !== '未分類');
      if (amount > 0 && GROUP_OF[category] !== 'income' && GROUP_OF[category] !== 'transfer' && !keepRefund) category = 'その他収入';
      let acc: number | null = null;
      if (r.account) {
        acc = accounts.get(r.account) ?? null;
        if (acc == null) {
          const ins = await ctx.env.DB.prepare(`INSERT INTO fin_accounts (name, type) VALUES (?, 'other') RETURNING id`).bind(String(r.account).slice(0, 100)).first<{ id: number }>();
          acc = ins!.id; accounts.set(r.account, acc);
        }
      }
      // 銀行の明細(残高つき)は、日付・金額・残高で行を見分ける。CSV からでも画像の書き起こしからでも同じ印になる
      const balance = r.balance == null || r.balance === '' ? null : Math.round(Number(String(r.balance).replace(/[,円\s]/g, '')));
      const hasBal = balance != null && Number.isFinite(balance);
      const source = hasBal ? 'bank' : String(a.source ?? 'csv');
      // 銀行の明細は、振込先のルールに当たる行(給与・給付金・生活費・口座振替 など)だけ収支に数える。
      // 当たらない行(投資・自分の口座との移動・一回きりの大きな出入り など)は 振替・貯蓄 にして数えない
      if (source === 'bank' && !r.transfer && !r.category && !rule) category = '振替・貯蓄';
      const ext = hasBal ? `bank:${date}|${amount}|${balance}` : r.external_id ? `${source}:${r.external_id}` : `${source}:${date}|${amount}|${r.payee ?? ''}|${r.account ?? ''}`;
      if (hasBal && acc != null) banked.push({ acc, date, amount, balance: balance!, payee: String(r.payee ?? '') });
      stmts.push(ctx.env.DB.prepare(
        `INSERT OR IGNORE INTO fin_transactions (date, amount, category, payee, account_id, memo, source, external_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(date, amount, category, r.payee ? String(r.payee).slice(0, 100) : null, acc, r.memo ? String(r.memo).slice(0, 300) : null, source, ext, ctx.me.id));
    }

    let inserted = 0;
    for (let i = 0; i < stmts.length; i += 100) {
      const res = await ctx.env.DB.batch(stmts.slice(i, i + 100));
      inserted += res.reduce((s, x) => s + (x.meta.changes ?? 0), 0);
    }
    // 銀行の明細: 残高のつながりで読み違い・抜けを確かめる(残高そのものは記録しない)
    const warnings = await bankChainWarnings(ctx.env, banked);
    return { ok: true, inserted, duplicates: stmts.length - inserted, skipped, problems, ...(warnings.length ? { warnings } : {}) };
  },

  async manage_payee_rules(ctx, a) {
    requireParent(ctx, '振込先のルール');
    if (a.delete_id) await ctx.env.DB.prepare(`DELETE FROM fin_payee_rules WHERE id = ?`).bind(a.delete_id).run();
    if (a.add) {
      const pattern = normPayee(a.add);
      if (pattern.length < 2) throw new ToolError('ルールの言葉は2文字以上にしてください');
      const category = resolveCategory(a.category);
      const direction = ['in', 'out'].includes(a.direction) ? a.direction : 'any';
      await ctx.env.DB.prepare(
        `INSERT INTO fin_payee_rules (pattern, direction, category, note, created_by) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (pattern, direction) DO UPDATE SET category = excluded.category, note = excluded.note`,
      ).bind(pattern, direction, category, a.note ? String(a.note).slice(0, 200) : null, ctx.me.id).run();
    }
    const rules = await loadPayeeRules(ctx.env);
    let applied = 0;
    if (a.apply) {
      // 銀行の明細から入れた取引だけ、今のルールで分類を直す。ルールに当たらない行は 振替・貯蓄(数えない)。金額の向きは変えない
      const txs = (await ctx.env.DB.prepare(`SELECT id, amount, payee, category FROM fin_transactions WHERE source = 'bank'`).all<{ id: number; amount: number; payee: string; category: string }>()).results;
      const ups: D1PreparedStatement[] = [];
      for (const t of txs) {
        const target = matchPayeeRule(rules, t.payee, t.amount)?.category ?? '振替・貯蓄';
        if (target !== t.category) ups.push(ctx.env.DB.prepare(`UPDATE fin_transactions SET category = ? WHERE id = ?`).bind(target, t.id));
      }
      for (let i = 0; i < ups.length; i += 100) await ctx.env.DB.batch(ups.slice(i, i + 100));
      applied = ups.length;
    }
    const all = (await ctx.env.DB.prepare(`SELECT id, pattern, direction, category, note FROM fin_payee_rules ORDER BY category, pattern`).all()).results;
    return a.apply ? { rules: all, applied } : all;
  },

  async manage_accounts(ctx, a) {
    requireParent(ctx, '口座の管理');
    if (a.add) {
      if (!a.type) throw new ToolError('type(bank・card など)を入れてください');
      const owner = a.owner ? await resolveMember(ctx, a.owner) : null;
      await ctx.env.DB.prepare(`INSERT INTO fin_accounts (name, type, institution, owner_id, payment_day) VALUES (?, ?, ?, ?, ?)`)
        .bind(String(a.add).slice(0, 100), a.type, a.institution ?? null, owner?.id ?? null, a.payment_day ?? null).run();
    } else if (a.id) {
      await getRow(ctx.env, 'fin_accounts', a.id);
      const f: Record<string, unknown> = {};
      for (const k of ['name', 'type', 'institution', 'payment_day', 'status']) if (a[k] !== undefined) f[k] = a[k];
      if (a.owner !== undefined) f.owner_id = (await resolveMember(ctx, a.owner))?.id ?? null;
      await update(ctx.env, 'fin_accounts', a.id, f);
    }
    return (await ctx.env.DB.prepare(
      `SELECT a.id, a.name, a.type, a.institution, (SELECT name FROM members WHERE id = a.owner_id) AS owner, a.payment_day, a.status FROM fin_accounts a ORDER BY a.status, a.type, a.id`,
    ).all()).results;
  },

  async set_balance(ctx, a) {
    requireParent(ctx, '残高の記録');
    const id = await accountId(ctx, a.account);
    const bal = Math.round(Number(a.balance));
    if (!Number.isFinite(bal)) throw new ToolError('残高がおかしいようです');
    await ctx.env.DB.prepare(`INSERT INTO fin_balances (account_id, date, balance) VALUES (?, ?, ?) ON CONFLICT(account_id, date) DO UPDATE SET balance = excluded.balance`)
      .bind(id, okDate(a.date), bal).run();
    return { ok: true };
  },

  async manage_recurring(ctx, a) {
    requireParent(ctx, '定期の収支の管理');
    if (a.add) {
      const category = resolveCategory(a.category);
      const amount = Math.round(Number(a.amount));
      if (!amount) throw new ToolError('金額を入れてください');
      await ctx.env.DB.prepare(
        `INSERT INTO fin_recurring (name, category, amount, day, cadence, month, starts_on, ends_on, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(String(a.add).slice(0, 100), category, signFor(category, amount), Math.min(Math.max(Number(a.day) || 25, 1), 31), a.cadence ?? 'monthly',
        a.month ?? null, a.starts_on ?? null, a.ends_on ?? null, ctx.me.id).run();
    } else if (a.id) {
      const r = await getRow(ctx.env, 'fin_recurring', a.id);
      const f: Record<string, unknown> = {};
      const category = a.category ? resolveCategory(a.category) : r.category;
      if (a.category) f.category = category;
      if (a.amount != null) f.amount = signFor(category, Math.round(Number(a.amount)));
      for (const k of ['name', 'day', 'cadence', 'month', 'starts_on', 'ends_on', 'status']) if (a[k] !== undefined) f[k] = a[k];
      if (a.status === 'ended' && !a.ends_on) f.ends_on = todayJST();
      await update(ctx.env, 'fin_recurring', a.id, f);
    }
    return (await ctx.env.DB.prepare(`SELECT id, name, category, amount, day, cadence, month, starts_on, ends_on, status FROM fin_recurring ORDER BY status, amount DESC`).all()).results;
  },

  async set_finance_plan(ctx, a) {
    requireParent(ctx, '家計の計画');
    const months: string[] = Array.isArray(a.months) && a.months.length ? a.months : (await overview(ctx.env)).fy.months;
    if (months.some((m) => !/^\d{4}-\d{2}$/.test(m))) throw new ToolError('months は YYYY-MM で入れてください');
    await ctx.env.DB.batch(months.map((m) => ctx.env.DB.prepare(
      `INSERT INTO fin_plans (month, metric, amount) VALUES (?, ?, ?) ON CONFLICT(month, metric) DO UPDATE SET amount = excluded.amount`,
    ).bind(m, a.metric, Math.round(Number(a.amount)))));
    return { ok: true, months: months.length };
  },

  async set_payroll(ctx, a) {
    requireParent(ctx, '給与の内訳');
    if (a.clear) { await ctx.env.DB.prepare(`DELETE FROM settings WHERE key = 'payroll'`).run(); return { ok: true, payroll: null }; }
    if (a.gross == null && !a.deductions && !a.overrides && a.match == null && a.gross_label == null) return { payroll: await payrollOf(ctx.env) };
    const cur = (await payrollOf(ctx.env)) ?? { gross: 0, deductions: [] };
    const next: Payroll = {
      gross: a.gross != null ? Math.round(Number(a.gross)) : cur.gross,
      gross_label: a.gross_label !== undefined ? (String(a.gross_label || '').trim().slice(0, 40) || undefined) : cur.gross_label,
      match: a.match !== undefined ? (String(a.match || '').trim() || undefined) : cur.match,
      deductions: Array.isArray(a.deductions) ? a.deductions.map((d: any) => ({
        label: String(d.label ?? d.category).slice(0, 40), category: resolveCategory(d.category), amount: Math.round(Number(d.amount) || 0),
        ...(d.from ? { from: String(d.from).slice(0, 7) } : {}),
      })) : cur.deductions,
      overrides: a.overrides ?? cur.overrides,
    };
    if (!(next.gross > 0)) throw new ToolError('額面(gross)を入れてください');
    await ctx.env.DB.prepare(`INSERT INTO settings (key, value) VALUES ('payroll', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(JSON.stringify(next)).run();
    return { ok: true, payroll: next, takehome: next.gross - next.deductions.filter((d) => !d.from).reduce((t, d) => t + d.amount, 0) };
  },

  async set_fiscal_year(ctx, a) {
    requireAdmin(ctx, '年度の変更');
    const m = Number(a.start_month);
    if (!(m >= 1 && m <= 12)) throw new ToolError('1〜12 で入れてください');
    await ctx.env.DB.prepare(`INSERT INTO settings (key, value) VALUES ('fy_start_month', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(String(m)).run();
    return { ok: true };
  },
};

// 家族メールのカードの利用通知から、確認待ちの取引を作る(読めたときだけ)
export async function transactionFromMail(env: Env, mail: { id: number; subject: string; text: string; service: string | null; department_id: string | null; message_id: string }) {
  const s = `${mail.subject}\n${mail.text}`;
  if (!/(ご利用|利用速報|利用通知|ご請求|お支払い金額|決済)/.test(s)) return;
  const amt = s.match(/(?:ご?利用金額|利用額|ご請求金額|お支払い?金額|決済金額|金額)\s*[:：]?\s*[¥￥]?\s*([\d,]{2,})\s*円?/);
  if (!amt) return;
  const amount = Number(amt[1].replace(/,/g, ''));
  if (!amount || amount > 10_000_000) return;
  const d = s.match(/(?:ご?利用日(?:時)?|決済日)\s*[:：]?\s*(\d{4})[\/年-](\d{1,2})[\/月-](\d{1,2})/);
  const date = d ? `${d[1]}-${d[2].padStart(2, '0')}-${d[3].padStart(2, '0')}` : todayJST();
  const shop = s.match(/(?:ご?利用先|ご?利用店舗?名?|加盟店名?|お店)\s*[:：]?\s*([^\n\r]{1,60})/)?.[1]?.trim() ?? null;
  const isBill = /(ご請求|引き?落とし)/.test(mail.subject);
  await env.DB.prepare(
    `INSERT OR IGNORE INTO fin_transactions (date, amount, category, payee, memo, status, source, external_id, mail_id) VALUES (?, ?, ?, ?, ?, 'unconfirmed', 'mail', ?, ?)`,
  ).bind(date, -amount, isBill ? '振替・貯蓄' : 'その他', shop ?? mail.service, `${isBill ? '請求のお知らせ' : '利用の通知'}: ${mail.subject}`.slice(0, 300), `mail:${mail.message_id}`, mail.id).run();
}

export const FINANCE_GROUP_OF = GROUP_OF;
export { addMonths as financeAddMonths };
export const _test = { overview, occurrence, addDays };
