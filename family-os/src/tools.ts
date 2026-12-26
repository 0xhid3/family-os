import { eventTime, idsOf, LISTED, PARTICIPANT_IDS, setParticipants } from './event-people';
import { deleteDocumentFiles, attachLineMedia, prepareLineMedia, type PreparedLineMedia, attachBase64, decodeBase64File, documentUrl, fileUrl, shareUrl, issueUploadUrl } from './doc-files';
import type { Env, Member, ToolSpec } from './types';
import { addDays, dayAfter, describeNow, nextDue, nextRoutineRun, nowAt, nowJST, todayJST } from './time';
import { likeContains } from './like';
import { appOrigin, createLoginLink } from './web';
import { brandInfo } from './brand';
import { deptToolSpecs, deptHandlers } from './dept-tools';
import { babyToolSpecs, babyHandlers } from './baby-tools';
import { weaningToolSpecs, weaningHandlers } from './weaning';
import { financeToolSpecs, financeHandlers } from './finance';
import { leisureToolSpecs, leisureHandlers } from './leisure';
import { livingToolSpecs, livingHandlers } from './living';
import { weatherToolSpecs, weatherHandlers } from './weather';
import { kidSavingsToolSpecs, kidSavingsHandlers } from './kid-savings';
import { featureRequestToolSpecs, featureRequestHandlers } from './feature-requests';
import { insightActionToolSpecs, insightActionHandlers, DISMISS_REASONS } from './insight-actions';
import { mailNoteToolSpecs, mailNoteHandlers, mailNotes } from './mail-notes';
import { mentionToolSpecs, mentionHandlers } from './mention-tools';
import { afterMention, mentionsIn } from './mentions';
import { SECRETARY } from './insight-reply';
import { nurseryToolSpecs, nurseryHandlers } from './nursery-import';
import { nurseryDiaryToolSpecs, nurseryDiaryHandlers } from './nursery-diary';
import { mailSendToolSpecs, mailSendHandlers } from './mail-send';
import { memoryToolSpecs, memoryHandlers } from './memory-tools';
import { minutesDraftToolSpecs, minutesDraftHandlers } from './minutes-audio';
import { reminderToolSpecs, reminderHandlers } from './reminder-tools';
import { prefToolSpecs, prefHandlers } from './prefs';
import { routineRunToolSpecs, routineRunHandlers, logCompletion, recentRunsByRoutine, runRoutineNow } from './routine-runs';
import { schoolRunToolSpecs, schoolRunHandlers, afterEventChange } from './school-run';
import { lineArchiveToolSpecs, lineArchiveHandlers } from './line-archive';
import { searchToolSpecs, searchHandlers } from './search';
import { hasPush, notify, notifySafe } from './notify';
import { notifyTaskChange, taskUrl, type TaskRow } from './task-notify';
import { avatarUrl } from './member-avatar';

// LLM が DB に触る唯一の入り口。LLM の記憶にデータは置かない。
//
// 権限(3段):
//   管理者(親 + is_admin)… すべて。道具の変更(家族の登録・ルーティン・メールのルール)も
//   親(parent)           … 道具の変更以外すべて
//   子(child)            … 家計(finance)の部門・書類・メール・家族のコンテキストは見られない。
//                          申請の承認、ルールの編集はできない。タスクは自分が担当か自分が作ったものだけ直せる。

import { ToolError, type Ctx, type Handler, resolveDept, isParent, requireParent, isAdmin, requireAdmin, ageLabel, familyProfile, cleanLinks, guardFinance, activeMembers, resolveMember, pick, update, getRow, col, S, str, int, DEPT, DATE, dateOrNull, UNTRUSTED_MAIL, nameOf } from "./toolkit";
export { ToolError, resolveDept, isAdmin, ageLabel, type Ctx } from "./toolkit";


// 献立(format: menu)の data の形。Grok への説明にもそのまま使う
const MENU_SHAPE = `{ store?: { name, flyer(チラシの号・期間), url },
  notes?: [今週の方針(1行ずつ)],
  days: [{ date: "YYYY-MM-DD", main: 主菜, sides?: [副菜・汁物], tip?: 作り方のこつ・辛味はあとがけ など, kid?: 子どもの取り分け, minutes?: 調理時間(分), sale?: [使う特売品], cost?: その日の材料費の目安(円) }],
  shopping?: [{ group: いつまでに買うか(例: 11/26(木)のうちに・特売外), items: [{ name, qty?: 量, price?: 特売の値段(例: 100gあたり79円・11/26限り), cost?: その量を買ったときの推定の金額(円。特売はチラシの値段から、特売外は近所のスーパーのふだんの値段で見積もる), note?: 冷凍する など, pal?: パルシステムでも可なら true }] }],
  total_cost?: 買い物リスト全体の推定の金額(円。家にある調味料は除く) }`;

// 提案に付けるアルバムの写真(下の photoIds)
const PHOTO_IDS = { type: 'array', items: { type: 'integer' }, description: 'カードに出すアルバムの写真の id(get_memories などの写真。6枚まで。1枚目がカードの画像)' };
const LINE_MSG_IDS = { type: 'array', items: { type: 'string' }, description: '書類に付ける、LINE のグループの写真・PDF の発言の id(webhook の message.id か、引用された発言の quotedMessageId。10個まで)' };
const LINE_MEDIA_IDS = { type: 'array', items: { type: 'integer' }, description: '書類に付ける、LINE の写真・PDF の id(search_line_messages の id。10個まで)' };
const FILE_NAME = str('file_base64 で付けるファイルの名前(拡張子つき。例: 記入済み.pdf)');
const FILE_B64 = str('書類に付けるファイルの中身(Base64。5MB まで。大きいものは get_upload_url を使う)');
// line_message_ids・line_media_ids を、LINE の記録を引く形にそろえる(1つだけ文字や数で渡されても受ける)
function lineMediaRefs(a: Record<string, any>): { message_id?: string; id?: number }[] {
  const list = (v: unknown) => (v == null || v === '' ? [] : Array.isArray(v) ? v : [v]);
  const refs = [
    ...list(a.line_message_ids).map((v) => ({ message_id: String(v).trim() })).filter((r) => r.message_id),
    ...list(a.line_media_ids).map((v) => ({ id: Number(v) })).filter((r) => Number.isInteger(r.id)),
  ];
  if (refs.length > 10) throw new ToolError('LINE の写真・ファイルは一度に10個まで付けられます');
  return refs;
}
// 書類にファイルを付ける(LINE の写真・PDF と、file_base64 のファイル)。付けたものは attached にまとめて返す
// 付けたファイルの返事。url は、最後に付けたファイルを開いた書類の画面(LINE にはこれを返すと、その版が開く)
async function attachFiles(ctx: Ctx, docId: number, media: PreparedLineMedia | null, file: ReturnType<typeof decodeBase64File> | null) {
  if (!media && !file) return {};
  const out: { attached: { id: number; url: string | null }[]; skipped?: unknown[]; url?: string | null } = media ? await attachLineMedia(ctx.env, ctx.me, docId, media) : { attached: [] };
  if (file) out.attached.push(await attachBase64(ctx.env, ctx.me, docId, file));
  const last = out.attached.at(-1);
  if (last) out.url = last.url ?? documentUrl(ctx.env, docId, last.id);
  return out;
}

export const toolSpecs: ToolSpec[] = [
  {
    name: 'get_context',
    description: 'いまの日時(日本時間)、使っている人、家族、部門を返す。最初に呼んで、日付の計算や担当の指定に使う。',
    parameters: S({}),
  },
  {
    name: 'create_login_link',
    description: '画面を開くための、10分だけ使える1回きりのログインのリンクを作る。「開いて」「画面を開いて」「(アプリの名前)を開いて」「画面のリンクをちょうだい」と頼まれたら使う。url が返ってきたら、そのまま本人に渡す。代理のトークンや LINE のグループでは url は返らず、本人の端末に通知で届く(sent_to)ので、「端末に届いた通知から開いてください」と伝える。',
    parameters: S({}),
  },
  {
    name: 'list_tasks',
    description: 'タスクを一覧する。既定では未完了のものだけ。',
    parameters: S({
      assignee: str('担当者の名前。「自分」も可。省略で全員'),
      department: DEPT,
      due_by: DATE('この日までが期限のものに絞る'),
      include_done: { type: 'boolean', description: '完了・取り消しも含める' },
      done_since: DATE('この日以降に完了したものも含める(未完了はいつも含む)'),
      requested_by: str('依頼した人(タスクを作った人)の名前。「自分」も可'),
      include_future: { type: 'boolean', description: '繰り返しのタスクの先の回も含める(既定では、その期間になるまで出さない)' },
    }),
  },
  {
    name: 'add_task',
    description: 'タスクを追加する。',
    parameters: S({
      title: str('やること'),
      department: DEPT,
      assignee: str('担当者の名前。「自分」も可'),
      start_date: DATE('開始日(取りかかる日。ガントの棒の左端。省略可)'),
      due_date: DATE('期限'),
      recurrence: { type: 'string', enum: ['daily', 'weekly', 'monthly', 'yearly'], description: '繰り返し。完了すると次の回が自動で作られる' },
      notes: str('メモ'),
    }, ['title', 'department']),
  },
  {
    name: 'get_task',
    description: 'タスク1件をくわしく見る(メモ・作った人と日時・完了した日時・コメント)。',
    parameters: S({ id: int('タスクの id') }, ['id']),
  },
  {
    name: 'add_task_comment',
    description: 'タスクにコメントを書く(経過・答え・メモなど)。本文の「@名前」の家族には知らせ、「@家庭秘書」なら家庭秘書が返信する。',
    parameters: S({
      id: int('タスクの id'), body: str('コメント'),
      as_secretary: { type: 'boolean', description: '家庭秘書が自分で調べたこと・答え・まとめを書くときは true(LINE で頼まれて書くときも)。「家庭秘書」の名前で出る。家族が言ったことをそのまま残すときは付けない。代理のトークンからだけ使える' },
    }, ['id', 'body']),
  },
  {
    name: 'update_task',
    description: 'タスクを直す・完了にする・取り消す。',
    parameters: S({
      id: int('タスクの id'),
      title: str('やること'),
      department: DEPT,
      assignee: str('担当者の名前'),
      start_date: DATE('開始日(null で消す)'),
      due_date: DATE('期限'),
      status: { type: 'string', enum: ['open', 'done', 'cancelled'] },
      progress: { type: 'string', enum: ['someday', 'todo', 'doing'], description: '未完了の中の状態: someday=いつかやる / todo=未着手 / doing=進行中(付けると status は open になる)' },
      recurrence: { type: 'string', enum: ['daily', 'weekly', 'monthly', 'yearly', 'none'] },
      important: { type: 'boolean', description: '重要の印(優先順位の画面で、緊急×重要に分けるのに使う)' },
      notes: str('メモ'),
    }, ['id']),
  },
  {
    name: 'list_events',
    description: '予定を一覧する。既定では今日から14日間。',
    parameters: S({ from: DATE('開始日'), to: DATE('終了日'), department: DEPT }),
  },
  {
    name: 'add_event',
    description: '予定を追加する。',
    parameters: S({
      title: str('予定の名前'),
      department: DEPT,
      starts_at: str('開始。終日なら YYYY-MM-DD、時刻ありなら YYYY-MM-DDTHH:MM'),
      ends_at: str('終了。同じ形式'),
      location: str('場所'),
      participants: { type: 'array', items: { type: 'string' }, description: '参加する家族の名前' },
      driver: str('送迎の担当者の名前'),
      notes: str('メモ'),
    }, ['title', 'department', 'starts_at']),
  },
  {
    name: 'update_event',
    description: '予定を直す。delete を true にすると消す。送り・お迎え(kind が dropoff・pickup)の担当を1日だけ替えるときは driver。保育園の日(kind が nursery)の時刻を直すと、送り・お迎えも追いかける。',
    parameters: S({
      id: int('予定の id'),
      title: str('予定の名前'),
      department: DEPT,
      starts_at: str('開始'),
      ends_at: str('終了'),
      location: str('場所'),
      participants: { type: 'array', items: { type: 'string' } },
      driver: str('送迎の担当者の名前'),
      notes: str('メモ'),
      delete: { type: 'boolean' },
    }, ['id']),
  },
  {
    name: 'list_meeting_items',
    description: '家族会議の記録を一覧する。決めたこと(decision)と、次に話すこと(topic)。',
    parameters: S({
      kind: { type: 'string', enum: ['decision', 'topic'] },
      status: { type: 'string', enum: ['open', 'closed', 'all'], description: '既定は open' },
    }),
  },
  {
    name: 'add_meeting_item',
    description: '家族会議の記録を足す。決めたこと、または次の会議で話すこと。',
    parameters: S({
      kind: { type: 'string', enum: ['decision', 'topic'] },
      content: str('内容'),
      department: DEPT,
      held_on: DATE('決めた日'),
    }, ['kind', 'content']),
  },
  {
    name: 'update_meeting_item',
    description: '家族会議の記録を直す。話し終えた議題は status を closed にする。',
    parameters: S({ id: int('記録の id'), content: str('内容'), status: { type: 'string', enum: ['open', 'closed'] } }, ['id']),
  },
  {
    name: 'list_documents',
    description: '書類(保険証券・契約書・身分証・学校のプリントなど)を一覧する。files は付いているファイル(PDF・写真など。画面の書類のページで開ける)。',
    parameters: S({ department: DEPT, expiring_within_days: int('この日数以内に期限が来るものに絞る') }),
  },
  {
    name: 'add_document',
    description: '書類を登録する。LINE のグループに送られた写真・PDF を、line_message_ids(または line_media_ids)でそのまま書類のファイルとして付けられる。自分で作ったファイル(記入した PDF など)は、小さければ file_name と file_base64 で、大きければ get_upload_url でもらった URL に上げて付ける。返事の url が、付けたファイルの共有リンク(貼るとファイルの名前とサムネが出て、開くとその版の書類の画面。中身はログインして見る)なので、LINE にはファイルの代わりにこれを返す。',
    parameters: S({
      title: str('書類の名前'),
      department: DEPT,
      owner: str('誰の書類か(家族の名前)'),
      expires_on: DATE('有効期限'),
      location: str('保管場所や URL'),
      notes: str('メモ'),
      line_message_ids: LINE_MSG_IDS,
      line_media_ids: LINE_MEDIA_IDS,
      file_name: FILE_NAME,
      file_base64: FILE_B64,
    }, ['title', 'department']),
  },
  {
    name: 'update_document',
    description: '書類の情報を直す。LINE のグループに送られた写真・PDF を、line_message_ids(または line_media_ids)で書類のファイルとして付け足せる(同じものは2回付かない)。自分で作ったファイルは file_name と file_base64(小さいもの)か get_upload_url で付け足す。delete を true にすると消す。',
    parameters: S({
      id: int('書類の id'), title: str('名前'), department: DEPT, owner: str('誰の書類か'),
      expires_on: DATE('有効期限'), location: str('保管場所'), notes: str('メモ'),
      line_message_ids: LINE_MSG_IDS, line_media_ids: LINE_MEDIA_IDS, file_name: FILE_NAME, file_base64: FILE_B64, delete: { type: 'boolean' },
    }, ['id']),
  },
  {
    name: 'get_upload_url',
    description: '書類にファイルの本体を上げるための URL をもらう(60分だけ使える)。自分で作ったファイル(記入した PDF など)を書類に付けるときに使う。返った url の後ろに「/名前.拡張子」(URL エンコードする)を付けて PUT する。例: curl -sS -T "記入済み.pdf" "<url>/%E8%A8%98%E5%85%A5%E6%B8%88%E3%81%BF.pdf"。1つ30MBまで。PDF・写真・Word・Excel・PowerPoint・テキストが付けられる。書類がまだなければ、先に add_document で作る。上げたあと、LINE には PUT の返事の document_url(そのファイルの共有リンク。貼るとファイルの名前とサムネが出る)を返す',
    parameters: S({ document_id: int('ファイルを付ける書類の id') }, ['document_id']),
  },
  {
    name: 'list_requests',
    description: '申請(お小遣い・買い物・外泊などの相談)を一覧する。既定では承認待ちだけ。',
    parameters: S({ status: { type: 'string', enum: ['pending', 'approved', 'rejected', 'withdrawn', 'all'] } }),
  },
  {
    name: 'add_request',
    description: '申請を出す。話しかけている本人が申請者になる。',
    parameters: S({ title: str('申請の内容'), department: DEPT, amount: int('金額(円)'), note: str('理由など') }, ['title', 'department']),
  },
  {
    name: 'decide_request',
    description: '申請を承認・却下する(親だけ)。申請者本人は取り下げ(withdrawn)ができる。',
    parameters: S({ id: int('申請の id'), decision: { type: 'string', enum: ['approved', 'rejected', 'withdrawn'] }, note: str('ひとこと') }, ['id', 'decision']),
  },
  {
    name: 'list_rules',
    description: '家のルールブック(ルールと、緊急時やライフイベントの手順)を引く。',
    parameters: S({ department: DEPT, kind: { type: 'string', enum: ['rule', 'procedure'] }, query: str('探す言葉') }),
  },
  {
    name: 'add_rule',
    description: 'ルールや手順を足す(親だけ)。',
    parameters: S({ kind: { type: 'string', enum: ['rule', 'procedure'] }, title: str('見出し'), body: str('本文'), department: DEPT }, ['title', 'body']),
  },
  {
    name: 'update_rule',
    description: 'ルールや手順を直す(親だけ)。delete を true にすると消す。',
    parameters: S({ id: int('ルールの id'), title: str('見出し'), body: str('本文'), department: DEPT, delete: { type: 'boolean' } }, ['id']),
  },
  {
    name: 'list_mails',
    description: '家族メールに届いたメールを一覧する(親だけ)。既定では未処理(new)のもの。要対応だけに絞れる。',
    parameters: S({
      needs_action: { type: 'boolean', description: '支払い・期限・更新など、対応が要りそうなものだけ' },
      department: DEPT,
      status: { type: 'string', enum: ['new', 'done', 'archived', 'all'] },
      limit: int('件数(既定30、最大100)'),
    }),
  },
  {
    name: 'get_mail',
    description: '家族メールの1通の本文と、家族が残したメモ(notes)を読む(親だけ)。',
    parameters: S({ id: int('メールの id') }, ['id']),
  },
  {
    name: 'mail_to_task',
    description: '家族メールからタスクを作り、そのメールを処理済みにする(親だけ)。件名・期限・部門は省略するとメールから決める。',
    parameters: S({
      id: int('メールの id'), title: str('やること(省略で件名)'), department: DEPT,
      assignee: str('担当者の名前'), due_date: DATE('期限(省略でメールから拾った日付)'),
    }, ['id']),
  },
  {
    name: 'update_mail',
    description: '家族メールの状態を変える(親だけ)。done=処理済み、archived=しまう、new=未処理に戻す。部門を付け直すこともできる。',
    parameters: S({ id: int('メールの id'), status: { type: 'string', enum: ['new', 'done', 'archived'] }, department: DEPT }, ['id']),
  },
  {
    name: 'list_mail_rules',
    description: '家族メールの差出人のルール(どのドメイン・アドレスを、どの部門とサービス名にするか)を一覧する(親だけ)。',
    parameters: S({}),
  },
  {
    name: 'add_mail_rule',
    description: '家族メールの差出人のルールを足す・直す(親だけ)。match はドメイン(サブドメインも含む)かメールアドレス。',
    parameters: S({ match: str('例: example.co.jp か info@example.co.jp'), department: DEPT, service: str('サービスの名前') }, ['match', 'department']),
  },
  {
    name: 'get_family_context',
    description: '家族のコンテキスト(家族の年齢・続柄と、住まい・好み・健康・学校・習慣などのメモ)を読む(親だけ)。調べ物や提案の前に必ず読む。department・member で絞ると、そのメモと基本情報(pinned)を返す。',
    parameters: S({ department: DEPT, member: str('誰についてのメモか(家族の名前)') }),
  },
  {
    name: 'add_context_note',
    description: '家族のコンテキストにメモを足す(親だけ)。会話で分かった好み・住まい・健康・学校・習慣などを、短い1文で残す。住まいなどいつも使う基本情報は pinned を true にする。同じ内容がすでにあれば足さない。',
    parameters: S({
      content: str('メモ(1文)'), category: str('住まい・好み・健康・学校・習慣・仕事・その他'),
      member: str('誰についてか(家族の名前。家族全体なら省略)'), department: DEPT, pinned: { type: 'boolean' },
    }, ['content']),
  },
  {
    name: 'update_context_note',
    description: '家族のコンテキストのメモを直す・しまう(親だけ)。古くなったら status を archived にする。',
    parameters: S({ id: int('メモの id'), content: str('メモ'), category: str('分類'), pinned: { type: 'boolean' }, status: { type: 'string', enum: ['active', 'archived'] } }, ['id']),
  },
  {
    name: 'get_due_routines',
    description: '実行の時期が来た部門のルーティンを、家族のコンテキストと一緒に返す(親だけ)。実行役(定期実行)は毎朝これを呼び、各ルーティンの instructions に沿って調べ、complete_routine で結果を投稿する。recent に最近の投稿の題があるので、同じ内容をくり返さない。',
    parameters: S({}),
  },
  {
    name: 'complete_routine',
    description: 'ルーティンの結果を「提案」(以前の呼び名は「お知らせ」)として投稿し、次の実行日に進める(親だけ)。summary はタイムラインに出る2〜3文の要点、body はくわしい中身、links は出典。伝えることがなければ skip を true にして理由を書く(投稿せずに次の実行日に進める)。',
    parameters: S({
      id: int('ルーティンの id'), title: str('提案の題'), summary: str('2〜3文の要点'), body: str('くわしい中身(箇条書き可)'),
      links: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, url: { type: 'string' } } }, description: '出典 [{title, url}]' },
      kind: { type: 'string', enum: ['research', 'proposal', 'reminder', 'report'] },
      image_url: str('カードに出す画像の URL(https。なければ出典のページの代表の画像を自動で使う)'),
      photo_ids: PHOTO_IDS,
      format: { type: 'string', enum: ['text', 'menu'], description: '見せ方。献立は menu にして data に形を入れる(省略で text)' },
      data: { type: 'object', description: `format が menu のときの中身: ${MENU_SHAPE}` },
      skip: { type: 'boolean' }, reason: str('skip の理由'),
    }, ['id']),
  },
  {
    name: 'list_routines',
    description: '部門ごとのルーティンを一覧する(親だけ)。recent_runs に直近の実行の結果(新しい順。posted・skipped・failed・missed・requested)が付く。くわしい実行ログは list_routine_runs、全体の稼働は routine_report。',
    parameters: S({ department: DEPT }),
  },
  {
    name: 'add_routine',
    description: '部門のルーティンを足す(管理者だけ)。cadence は daily・weekly・biweekly・monthly・quarterly。',
    parameters: S({
      department: DEPT, title: str('ルーティンの名前'), instructions: str('何を調べ、何を伝えるか'),
      cadence: { type: 'string', enum: ['daily', 'weekly', 'biweekly', 'monthly', 'quarterly'] },
      start_on: DATE('最初に回す日(省略で、曜日・日の指定に合う一番近い日)'), audience: { type: 'string', enum: ['all', 'parents'], description: '子どもにも見せるか' },
      run_weekday: { type: 'integer', minimum: 0, maximum: 6, description: '毎週・2週ごとに回す曜日(0=日〜6=土)。null で指定なし' },
      run_day: { type: 'integer', minimum: 1, maximum: 31, description: '毎月・3か月ごとに回す日(31 は月末)。null で指定なし' },
      run_hour: { type: 'integer', minimum: 5, maximum: 21, description: '回す時刻(日本時間の時。省略で7時)' },
      condition: str('文で書く実行の条件(例: チラシが新しくなっていなければ回さない)。満たさなければ skip する'),
      send_line: { type: 'boolean', description: '結果を家族の LINE グループにも送るか(送るのは Grok。省略で送らない)' },
    }, ['department', 'title', 'instructions', 'cadence']),
  },
  {
    name: 'update_routine',
    description: 'ルーティンを直す・止める・消す(管理者だけ)。頻度・曜日・日を変えると、次に回す日をそれに合わせて直す。run_now を true にすると、時刻を待たずに10分以内に回す。',
    parameters: S({
      id: int('ルーティンの id'), title: str('名前'), instructions: str('何を調べ、何を伝えるか'),
      cadence: { type: 'string', enum: ['daily', 'weekly', 'biweekly', 'monthly', 'quarterly'] },
      next_run_on: DATE('次に回す日'), audience: { type: 'string', enum: ['all', 'parents'] }, enabled: { type: 'boolean' }, delete: { type: 'boolean' },
      run_weekday: { type: 'integer', minimum: 0, maximum: 6, description: '毎週・2週ごとに回す曜日(0=日〜6=土)。null で指定なし' },
      run_day: { type: 'integer', minimum: 1, maximum: 31, description: '毎月・3か月ごとに回す日(31 は月末)。null で指定なし' },
      run_hour: { type: 'integer', minimum: 5, maximum: 21, description: '回す時刻(日本時間の時。省略で7時)' },
      condition: str('文で書く実行の条件(例: チラシが新しくなっていなければ回さない)。満たさなければ skip する'),
      run_now: { type: 'boolean', description: '今すぐ回す(10分以内に Grok に頼む)' },
      send_line: { type: 'boolean', description: '結果を家族の LINE グループにも送るか(送るのは Grok。省略で送らない)' },
    }, ['id']),
  },
  {
    name: 'post_insight',
    description: '部門に「提案」(以前の呼び名は「お知らせ」)を投稿する(親だけ)。ルーティン以外で、会話から生まれた提案や調べた結果を残すときに使う。',
    parameters: S({
      department: DEPT, title: str('題'), summary: str('2〜3文の要点'), body: str('くわしい中身'),
      links: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, url: { type: 'string' } } } },
      kind: { type: 'string', enum: ['research', 'proposal', 'reminder', 'report'] }, audience: { type: 'string', enum: ['all', 'parents'] },
      photo_ids: PHOTO_IDS,
      format: { type: 'string', enum: ['text', 'menu'], description: '見せ方。献立は menu にして data に形を入れる(省略で text)' },
      data: { type: 'object', description: `format が menu のときの中身: ${MENU_SHAPE}` },
    }, ['department', 'title', 'summary']),
  },
  {
    name: 'list_insights',
    description: '部門の「提案」(以前の呼び名は「お知らせ」)を新しい順に一覧する。saved で「残したもの」だけ。',
    parameters: S({ department: DEPT, limit: int('件数(既定20、最大50)'), saved: { type: 'boolean', description: '残したものだけ' } }),
  },
  {
    name: 'list_members',
    description: '家族の一覧(名前・続柄・生年月日・年齢・役割)。承認待ち(pending)の人も含む。',
    parameters: S({}),
  },
  {
    name: 'approve_member',
    description: '承認待ちの人を家族として有効にする(管理者だけ)。as_member に既存の家族の名前を渡すと、その人の LINE として結び付ける(取り込んだデータの家族と LINE を結ぶとき)。',
    parameters: S({
      pending_id: int('承認待ちの人の id'),
      role: { type: 'string', enum: ['parent', 'child'] },
      name: str('家族としての呼び名'),
      as_member: str('結び付ける既存の家族の名前'),
    }, ['pending_id', 'role']),
  },
  {
    name: 'update_member',
    description: '家族を登録する・直す・無効にする(管理者だけ)。LINE を持たない家族(小さな子・生まれる予定の子など)を足すときは add を true にする。生年月日は生まれる前なら予定日。',
    parameters: S({
      name: str('対象の家族の名前(add のときは新しい名前)'),
      new_name: str('新しい名前'),
      relation: str('続柄(夫・妻・長女・長男 など)'),
      birth_date: DATE('生年月日'),
      role: { type: 'string', enum: ['parent', 'child'] },
      is_admin: { type: 'boolean', description: '管理者にする(親だけ)' },
      status: { type: 'string', enum: ['active', 'disabled'] },
      add: { type: 'boolean' },
    }, ['name']),
  },
];

// ───────── 道具の中身 ─────────

// 提案の見せ方(format)と中身(data)。menu は days が要る。大きすぎるものは入れない
function insightFormat(a: Record<string, any>): { format: string | null; data: string | null } {
  if (a.format !== 'menu') return { format: null, data: null };
  const d = typeof a.data === 'string' ? safeJSON(a.data) : a.data;
  if (!d || !Array.isArray(d.days) || !d.days.length) throw new ToolError('format が menu のときは data.days(日ごとの献立)を入れてください');
  const text = JSON.stringify(d);
  if (text.length > 60000) throw new ToolError('献立の data が大きすぎます');
  return { format: 'menu', data: text };
}
function safeJSON(s: string) { try { return JSON.parse(s); } catch { return null; } }

// 提案に付けるアルバムの写真(get_memories の写真の id)。上がっている写真だけ、6枚まで。カードの画像は1枚目
// 提案に付けるアルバムの写真(insight_photos に並び順つきで入れる。json_each で1つの文で入れられるよう JSON の配列で返す)
async function photoIds(env: Env, v: unknown): Promise<string | null> {
  const want = (Array.isArray(v) ? v : []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const ids = [...new Set(want)].slice(0, 6);
  if (!ids.length) return null;
  const ok = new Set((await env.DB.prepare(`SELECT id FROM photos WHERE status = 'ready' AND id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all<{ id: number }>()).results.map((r) => r.id));
  const out = ids.filter((id) => ok.has(id));
  if (out.length < ids.length) throw new ToolError(`アルバムに見つからない写真があります: ${ids.filter((id) => !ok.has(id)).join(', ')}`);
  return JSON.stringify(out);
}

// ルーティンの実行の条件(曜日・日・時刻・文の条件)を、渡されたものだけ取り出す。null・空は「指定なし」
function routineSchedule(a: Record<string, any>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const num = (v: any, lo: number, hi: number, label: string) => {
    if (v === null || v === '') return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < lo || n > hi) throw new ToolError(`${label}は ${lo}〜${hi} で入れてください`);
    return n;
  };
  if ('run_weekday' in a) out.run_weekday = num(a.run_weekday, 0, 6, '曜日');
  if ('run_day' in a) out.run_day = num(a.run_day, 1, 31, '日');
  if ('run_hour' in a) out.run_hour = num(a.run_hour, 5, 21, '時刻');
  if ('condition' in a) out.condition = a.condition ? String(a.condition).trim().slice(0, 1000) || null : null;
  return out;
}


const handlers: Record<string, Handler> = {
  async get_context(ctx) {
    const depts = (await ctx.env.DB.prepare(`SELECT name, scope FROM departments ORDER BY sort`).all()).results;
    let family: (Awaited<ReturnType<typeof familyProfile>>[number] & { id?: number; avatar?: string | null })[] = await familyProfile(ctx.env);
    // 画面には、家族の id とアイコンも渡す(AI には要らないので web だけ)
    if (ctx.via === 'web') {
      const av = new Map((await ctx.env.DB.prepare(`SELECT id, name, avatar_key FROM members WHERE status = 'active'`).all<{ id: number; name: string; avatar_key: string | null }>()).results.map((r) => [r.name, r]));
      family = family.map((f) => { const r = av.get(f.name); return r ? { ...f, id: r.id, avatar: avatarUrl(r.id, r.avatar_key) } : f; });
    }
    const pinned = isParent(ctx)
      ? (await ctx.env.DB.prepare(`SELECT category, content FROM context_notes WHERE status = 'active' AND pinned = 1 ORDER BY id`).all()).results
      : [];
    const level = isAdmin(ctx.me) ? 'admin' : isParent(ctx) ? 'parent' : 'child';
    return {
      now_jst: describeNow(),
      me: { name: ctx.me.name, role: ctx.me.role, level },
      family,
      basics: pinned,
      departments: depts,
      permissions: {
        admin: '管理者: すべて操作できる(家族の登録・ルーティン・メールのルールの変更も)',
        parent: '親: 道具の変更(家族の登録・ルーティン・メールのルール)以外はすべて',
        child: '子: 家計・書類・メール・家族のコンテキストは見られない。申請の承認・ルールの編集はできない',
      }[level],
    };
  },

  async get_family_context(ctx, a) {
    requireParent(ctx, '家族のコンテキストを見ること');
    const where = [`n.status = 'active'`];
    const binds: unknown[] = [];
    const dept = resolveDept(a.department, false);
    const member = a.member ? await resolveMember(ctx, a.member) : null;
    if (dept || member) {
      const or = ['n.pinned = 1'];
      if (dept) { or.push('n.department_id = ?'); binds.push(dept); }
      if (member) { or.push('n.member_id = ?'); binds.push(member.id); }
      where.push(`(${or.join(' OR ')})`);
    }
    const notes = (await ctx.env.DB.prepare(
      `SELECT n.id, n.category, n.content, ${col('n.member_id', 'about')}, d.name AS department, n.pinned, n.updated_at
       FROM context_notes n LEFT JOIN departments d ON d.id = n.department_id
       WHERE ${where.join(' AND ')} ORDER BY n.pinned DESC, n.id DESC LIMIT 300`,
    ).bind(...binds).all()).results;
    return { today: todayJST(), family: await familyProfile(ctx.env), notes };
  },

  async add_context_note(ctx, a) {
    requireParent(ctx, '家族のコンテキストの追加');
    const content = String(a.content ?? '').trim().slice(0, 500);
    if (!content) throw new ToolError('メモを入れてください');
    const dup = await ctx.env.DB.prepare(`SELECT id FROM context_notes WHERE status = 'active' AND content = ?`).bind(content).first<{ id: number }>();
    if (dup) return { ok: true, id: dup.id, duplicate: true };
    const member = await resolveMember(ctx, a.member);
    const r = await ctx.env.DB.prepare(
      `INSERT INTO context_notes (category, content, member_id, department_id, pinned, source, created_by) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    ).bind(String(a.category || 'その他').slice(0, 20), content, member?.id ?? null, resolveDept(a.department, false), a.pinned ? 1 : 0, 'tool', ctx.me.id)
      .first<{ id: number }>();
    return { ok: true, id: r!.id };
  },

  async update_context_note(ctx, a) {
    requireParent(ctx, '家族のコンテキストの変更');
    await getRow(ctx.env, 'context_notes', a.id);
    const f: Record<string, unknown> = pick(a, ['content', 'category', 'status']);
    if (a.pinned !== undefined) f.pinned = a.pinned ? 1 : 0;
    if (!Object.keys(f).length) throw new ToolError('変更する項目がありません');
    f.updated_at = nowAt();
    await update(ctx.env, 'context_notes', a.id, f);
    return { ok: true };
  },

  async get_due_routines(ctx) {
    requireParent(ctx, 'ルーティンの実行');
    const today = todayJST();
    const due = (await ctx.env.DB.prepare(
      `SELECT r.id, r.title, r.instructions, r.condition, r.cadence, r.audience, r.send_line, r.department_id, d.name AS department, r.next_run_on, r.last_run_at
       FROM routines r JOIN departments d ON d.id = r.department_id
       WHERE r.enabled = 1 AND r.next_run_on <= ? ORDER BY d.sort, r.id`,
    ).bind(today).all<any>()).results;
    if (!due.length) return { today: describeNow(), due: [], message: '今日回すルーティンはありません' };
    const depts = [...new Set(due.map((r) => r.department_id))];
    const notes = (await ctx.env.DB.prepare(
      `SELECT n.category, n.content, ${col('n.member_id', 'about')}, d.name AS department FROM context_notes n LEFT JOIN departments d ON d.id = n.department_id
       WHERE n.status = 'active' AND (n.pinned = 1 OR n.department_id IS NULL OR n.department_id IN (${depts.map(() => '?').join(',')}))
       ORDER BY n.pinned DESC, n.id DESC LIMIT 300`,
    ).bind(...depts).all()).results;
    const routines = [];
    for (const r of due) {
      const recent = (await ctx.env.DB.prepare(
        `SELECT title, substr(created_at, 1, 10) AS posted_on FROM insights WHERE routine_id = ? ORDER BY id DESC LIMIT 6`,
      ).bind(r.id).all()).results;
      const { department_id: _d, ...rest } = r;
      routines.push({ ...rest, send_line: !!r.send_line, recent, ...(await routineFeedback(ctx.env, r.id, today)) });
    }
    return { today: describeNow(), family: await familyProfile(ctx.env), context: notes, due: routines };
  },

  async complete_routine(ctx, a) {
    requireParent(ctx, 'ルーティンの実行');
    const r = await getRow(ctx.env, 'routines', a.id);
    const next = nextRoutineRun(todayJST(), r.cadence, r.run_weekday, r.run_day);
    const stmts = [
      ctx.env.DB.prepare(`UPDATE routines SET last_run_at = ?, next_run_on = ?, run_now = 0 WHERE id = ?`).bind(nowAt(), next, r.id),
    ];
    if (!a.skip) {
      const title = String(a.title ?? '').trim().slice(0, 200), summary = String(a.summary ?? '').trim().slice(0, 1000);
      if (!title || !summary) throw new ToolError('title と summary を入れてください(伝えることがなければ skip を true に)');
      const fmt = insightFormat(a);
      const photos = await photoIds(ctx.env, a.photo_ids);
      stmts.push(ctx.env.DB.prepare(
        `INSERT INTO insights (department_id, routine_id, kind, title, summary, body, links, audience, image_url, image_checked, format, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      ).bind(r.department_id, r.id, a.kind ?? 'research', title, summary, a.body ? String(a.body).slice(0, 20000) : null, cleanLinks(a.links), r.audience,
        /^https:\/\/\S+$/.test(String(a.image_url ?? '')) ? String(a.image_url) : null, /^https:\/\//.test(String(a.image_url ?? '')) ? 1 : 0, fmt.format, fmt.data));
      // 同じ batch(1つのトランザクション)の中なので、いちばん大きい id が今入れた提案
      if (photos) stmts.push(ctx.env.DB.prepare(`INSERT INTO insight_photos (insight_id, photo_id, position) SELECT (SELECT max(id) FROM insights), value, key FROM json_each(?)`).bind(photos));
    }
    const res = await ctx.env.DB.batch(stmts);
    const newId = (res[1]?.results?.[0] as { id?: number } | undefined)?.id;
    await logCompletion(ctx.env, r, { posted: !a.skip, insightId: newId ?? null, reason: a.skip ? (a.reason as string | undefined) ?? null : null })
      .catch((e) => console.error('routine run log failed', e));
    if (newId) await notifyInsight(ctx.env, { id: newId, title: String(a.title).trim(), summary: String(a.summary).trim(), department_id: r.department_id, audience: r.audience }, null);
    return { ok: true, posted: !a.skip, next_run_on: next };
  },

  async list_routines(ctx, a) {
    requireParent(ctx, 'ルーティンを見ること');
    const dept = resolveDept(a.department, false);
    const rows = (await ctx.env.DB.prepare(
      `SELECT r.id, r.title, d.name AS department, r.instructions, r.condition, r.cadence, r.run_weekday, r.run_day, r.run_hour, r.run_now, r.next_run_on, r.last_run_at, r.audience, r.send_line, r.enabled
       FROM routines r JOIN departments d ON d.id = r.department_id ${dept ? 'WHERE r.department_id = ?' : ''} ORDER BY d.sort, r.id`,
    ).bind(...(dept ? [dept] : [])).all<{ id: number }>()).results;
    // 直近の実行の結果(新しい順。くわしくは list_routine_runs)
    const recent = await recentRunsByRoutine(ctx.env, rows.map((r) => r.id));
    return rows.map((r) => ({ ...r, recent_runs: recent.get(r.id) ?? [] }));
  },

  async add_routine(ctx, a) {
    requireAdmin(ctx, 'ルーティンの追加');
    const sch = routineSchedule(a);
    const start = a.start_on ?? nextRoutineRun(todayJST(), a.cadence, sch.run_weekday as number | null, sch.run_day as number | null, true);
    const r = await ctx.env.DB.prepare(
      `INSERT INTO routines (department_id, title, instructions, cadence, next_run_on, audience, run_weekday, run_day, run_hour, condition, send_line, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    ).bind(resolveDept(a.department), String(a.title).slice(0, 100), String(a.instructions).slice(0, 4000), a.cadence,
      start, a.audience ?? 'all', sch.run_weekday ?? null, sch.run_day ?? null, sch.run_hour ?? null, sch.condition ?? null, a.send_line ? 1 : 0, ctx.me.id).first<{ id: number }>();
    return { ok: true, id: r!.id, next_run_on: start };
  },

  async update_routine(ctx, a) {
    requireAdmin(ctx, 'ルーティンの変更');
    await getRow(ctx.env, 'routines', a.id);
    if (a.delete) {
      await ctx.env.DB.batch([
        ctx.env.DB.prepare(`UPDATE insights SET routine_id = NULL WHERE routine_id = ?`).bind(a.id),
        ctx.env.DB.prepare(`UPDATE routine_runs SET routine_id = NULL WHERE routine_id = ?`).bind(a.id), // 実行ログは題を付けて残す
        ctx.env.DB.prepare(`DELETE FROM routines WHERE id = ?`).bind(a.id),
      ]);
      return { ok: true, deleted: true };
    }
    const cur = await getRow(ctx.env, 'routines', a.id);
    const f: Record<string, unknown> = { ...pick(a, ['title', 'instructions', 'cadence', 'next_run_on', 'audience']), ...routineSchedule(a) };
    if (typeof f.instructions === 'string') f.instructions = f.instructions.slice(0, 4000);
    if (a.enabled !== undefined) f.enabled = a.enabled ? 1 : 0;
    if (a.send_line !== undefined) f.send_line = a.send_line ? 1 : 0;
    // 頻度・曜日・日を変えたら、次に回す日をそれに合わせる(今日がその曜日・日で、まだ時刻前なら今日)
    if (!a.next_run_on && ['cadence', 'run_weekday', 'run_day', 'run_hour'].some((k) => k in f && f[k] !== cur[k])) {
      const hour = (f.run_hour ?? cur.run_hour ?? 7) as number;
      f.next_run_on = nextRoutineRun(todayJST(), (f.cadence ?? cur.cadence) as string, (('run_weekday' in f) ? f.run_weekday : cur.run_weekday) as number | null,
        (('run_day' in f) ? f.run_day : cur.run_day) as number | null, nowJST().getUTCHours() < hour);
    }
    if (a.run_now) {
      f.run_now = 1; f.enabled = 1;
      if (!f.next_run_on || String(f.next_run_on) > todayJST()) f.next_run_on = todayJST();
    }
    if (Object.keys(f).length) await update(ctx.env, 'routines', a.id, f);
    if (a.run_now) await runRoutineNow(ctx.env, Number(a.id));   // 今日すでに頼んだものも、もう一度頼めるようにする
    return { ok: true, next_run_on: (f.next_run_on as string) ?? cur.next_run_on };
  },

  async post_insight(ctx, a) {
    requireParent(ctx, '提案の投稿');
    const r = await ctx.env.DB.prepare(
      `INSERT INTO insights (department_id, kind, title, summary, body, links, audience, author, created_by, format, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    ).bind(resolveDept(a.department), a.kind ?? 'proposal', String(a.title).slice(0, 200), String(a.summary).slice(0, 1000),
      a.body ? String(a.body).slice(0, 20000) : null, cleanLinks(a.links), a.audience ?? 'all', '家庭秘書', ctx.me.id, ...Object.values(insightFormat(a))).first<{ id: number }>();
    const photos = await photoIds(ctx.env, a.photo_ids);
    if (photos) await ctx.env.DB.prepare(`INSERT INTO insight_photos (insight_id, photo_id, position) SELECT ?, value, key FROM json_each(?)`).bind(r!.id, photos).run();
    await notifyInsight(ctx.env, { id: r!.id, title: String(a.title), summary: String(a.summary), department_id: resolveDept(a.department)!, audience: a.audience ?? 'all' }, ctx.me.id);
    return { ok: true, id: r!.id };
  },

  async list_insights(ctx, a) {
    const where = [`i.status = 'active'`];
    const binds: unknown[] = [];
    const dept = resolveDept(a.department, false);
    guardFinance(ctx, dept);
    if (dept) { where.push('i.department_id = ?'); binds.push(dept); }
    if (!isParent(ctx)) where.push(`i.audience = 'all' AND i.department_id <> 'finance'`);
    if (a.saved) where.push('i.saved_at IS NOT NULL');
    const limit = Math.min(Math.max(Number(a.limit) || 20, 1), 50);
    const rows = (await ctx.env.DB.prepare(
      `SELECT i.id, d.name AS department, i.kind, i.title, i.summary, i.body, i.links, i.author, (SELECT title FROM routines WHERE id = i.routine_id) AS routine, i.created_at, i.format, i.data,
         i.saved_at, i.task_id, i.meeting_item_id, (SELECT count(*) FROM insight_comments c WHERE c.insight_id = i.id) AS comments
       FROM insights i JOIN departments d ON d.id = i.department_id WHERE ${where.join(' AND ')} ORDER BY ${a.saved ? 'i.saved_at DESC' : 'i.id DESC'} LIMIT ${limit}`,
    ).bind(...binds).all<any>()).results;
    return rows.map((r) => ({ ...r, links: r.links ? JSON.parse(r.links) : [], data: r.data ? JSON.parse(r.data) : null }));
  },

  async create_login_link(ctx) {
    const origin = appOrigin(ctx.env);
    if (!origin) throw new ToolError('画面の URL(APP_URL)が設定されていません');
    // 本人と確かめられない経路(代理のトークンは名乗った名前で動く)や、ほかの人も見る LINE のグループでは、
    // リンクを返事に出さず、本人の端末に Web Push で送る(なりすました人やグループのほかの人が先に使えないように)
    const privateChannel = ctx.via === 'web' || ctx.via === 'mcp' || (ctx.via === 'line' && ctx.chat === 'user');
    if (privateChannel) return createLoginLink(ctx.env, origin, ctx.me);
    if (!(await hasPush(ctx.env, ctx.me.id))) {
      throw new ToolError(`${ctx.me.name}さんの端末は通知を受け取る設定になっていないので、ここではログインのリンクを渡せません。画面を開き、パスキーでログインしてください`);
    }
    const link = await createLoginLink(ctx.env, origin, ctx.me);
    const u = new URL(link.url);
    await notify(ctx.env, [ctx.me.id], {
      kind: 'login_link', title: `${(await brandInfo(ctx.env)).name}を開く`, body: `押すとログインします(${link.expires_in_minutes}分で切れます)。頼んだ覚えがなければ押さないでください`,
      url: u.pathname + u.search,
    });
    return { sent_to: ctx.me.name, by: 'push', expires_in_minutes: link.expires_in_minutes, note: 'リンクは本人の端末に通知で送りました。ここには出しません' };
  },

  async list_tasks(ctx, a) {
    const where: string[] = [];
    const binds: unknown[] = [];
    if (!a.include_done && a.done_since) { where.push(`(t.status = 'open' OR (t.status = 'done' AND t.completed_at >= ?))`); binds.push(a.done_since); }
    else if (!a.include_done) where.push(`t.status = 'open'`);
    const requester = await resolveMember(ctx, a.requested_by);
    if (requester) { where.push('t.created_by = ?'); binds.push(requester.id); }
    const assignee = await resolveMember(ctx, a.assignee);
    if (assignee) { where.push('t.assignee_id = ?'); binds.push(assignee.id); }
    const dept = resolveDept(a.department, false);
    guardFinance(ctx, dept);
    if (dept) { where.push('t.department_id = ?'); binds.push(dept); }
    if (!isParent(ctx)) where.push(`t.department_id <> 'finance'`);
    if (a.due_by) { where.push('t.due_date <= ?'); binds.push(a.due_by); }
    // 繰り返しのタスクは、その期間になってから出す(毎月・毎年はその月の1日から、毎週は6日前から、毎日は当日から)。先の回が並ばないように
    if (!a.include_future) {
      where.push(`NOT (t.status = 'open' AND t.recurrence IS NOT NULL AND t.due_date IS NOT NULL AND ? < CASE t.recurrence
        WHEN 'daily' THEN t.due_date WHEN 'weekly' THEN date(t.due_date, '-6 days') ELSE substr(t.due_date, 1, 8) || '01' END)`);
      binds.push(todayJST());
    }
    const sql = `SELECT t.id, t.title, d.name AS department, ${col('t.assignee_id', 'assignee')}, t.start_date, t.due_date, t.status, t.progress, t.recurrence, t.notes, t.kind, t.important,
        ${col('t.created_by', 'created_by')}, ${col('coalesce(t.completed_by, t.assignee_id)', 'completed_by')}, t.created_at, t.completed_at,
        (SELECT count(*) FROM task_comments c WHERE c.task_id = t.id) AS comments
      FROM tasks t JOIN departments d ON d.id = t.department_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY t.due_date IS NULL, t.due_date, t.id LIMIT 200`;
    return (await ctx.env.DB.prepare(sql).bind(...binds).all()).results;
  },

  async add_task(ctx, a) {
    const dept = resolveDept(a.department)!;
    guardFinance(ctx, dept);
    const assignee = await resolveMember(ctx, a.assignee);
    const due = dateOrNull(a.due_date, '期日'), start = dateOrNull(a.start_date, '開始日');
    checkSpan(start, due);
    const r = await ctx.env.DB.prepare(
      `INSERT INTO tasks (title, department_id, assignee_id, start_date, due_date, recurrence, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    ).bind(a.title, dept, assignee?.id ?? null, start, due, a.recurrence ?? null, a.notes ?? null, ctx.me.id).first<{ id: number }>();
    // ほかの人に任されたら、その人に知らせる
    if (assignee && assignee.id !== ctx.me.id) {
      await notifySafe(ctx.env, [assignee.id], {
        kind: 'task_assigned', title: `${ctx.me.name}さんからタスク`, body: `${a.title}${a.due_date ? `(期限 ${a.due_date})` : ''}`, url: taskUrl(r!.id), key: `task_assigned:${r!.id}`,
      });
    }
    return { ok: true, id: r!.id };
  },

  async get_task(ctx, a) {
    const t = await getRow(ctx.env, 'tasks', a.id);
    guardFinance(ctx, t.department_id);
    const row = await ctx.env.DB.prepare(
      `SELECT t.id, t.title, d.name AS department, ${col('t.assignee_id', 'assignee')}, t.start_date, t.due_date, t.status, t.progress, t.recurrence, t.notes, t.kind, t.source, t.important,
         ${col('t.created_by', 'created_by')}, ${col('coalesce(t.completed_by, t.assignee_id)', 'completed_by')}, t.created_at, t.completed_at FROM tasks t JOIN departments d ON d.id = t.department_id WHERE t.id = ?`,
    ).bind(t.id).first();
    const comments = (await ctx.env.DB.prepare(
      `SELECT c.id, c.body, COALESCE(c.author, ${nameOf.replace('%s', 'c.member_id')}) AS by, c.created_at FROM task_comments c WHERE c.task_id = ? ORDER BY c.created_at, c.id`,
    ).bind(t.id).all()).results;
    return { ...row, comments, can_edit: isParent(ctx) || t.assignee_id === ctx.me.id || t.created_by === ctx.me.id };
  },

  async add_task_comment(ctx, a) {
    const t = await getRow(ctx.env, 'tasks', a.id);
    guardFinance(ctx, t.department_id);
    const body = String(a.body ?? '').trim().slice(0, 4000);
    if (!body) throw new ToolError('コメントを入れてください');
    // 家庭秘書が自分で書いたもの(代理のトークンから as_secretary)は「家庭秘書」の名前で残す。member_id は頼んだ家族
    const secretary = a.as_secretary === true && ctx.via === 'delegate';
    const r = await ctx.env.DB.prepare(`INSERT INTO task_comments (task_id, member_id, body, author) VALUES (?, ?, ?, ?) RETURNING id`).bind(t.id, ctx.me.id, body, secretary ? SECRETARY : null).first<{ id: number }>();
    const who = secretary ? { ...ctx.me, id: 0, name: SECRETARY } : ctx.me;
    // @名前 の家族に知らせ、@家庭秘書 なら返信を頼む(src/mentions.ts)
    const men = await afterMention(ctx.env, who, `task:${t.id}`, body, r!.id, await mentionsIn(ctx.env, body), { via: ctx.via, defer: ctx.defer, skipSecretary: secretary });
    // 担当者と作った人に知らせる(コメントした本人・メンションで知らせた人は除く。家計のタスクは親にだけ)
    // 家庭秘書が書いたときは、頼んだ本人にも知らせる
    const to = (await activeIds(ctx.env, [t.assignee_id, t.created_by], secretary ? 0 : ctx.me.id, t.department_id === 'finance')).filter((id) => !men.notified.includes(id));
    await notifySafe(ctx.env, to, {
      kind: 'task_comment', title: `${secretary ? SECRETARY : `${ctx.me.name}さん`}がコメント: ${t.title}`, body, url: taskUrl(t.id), key: `task_comment:${r!.id}`,
    });
    return { ok: true, id: r!.id, ...(men.secretary ? { secretary: true } : {}) };
  },

  async update_task(ctx, a) {
    const t = await getRow(ctx.env, 'tasks', a.id);
    guardFinance(ctx, t.department_id);
    if (!isParent(ctx) && t.assignee_id !== ctx.me.id && t.created_by !== ctx.me.id) {
      throw new ToolError('自分が担当か、自分が作ったタスクだけ直せます');
    }
    const f: Record<string, unknown> = pick(a, ['title', 'due_date', 'notes', 'status']);
    if (a.due_date !== undefined) f.due_date = dateOrNull(a.due_date, '期日');
    if (a.start_date !== undefined) f.start_date = dateOrNull(a.start_date, '開始日');
    if (a.important !== undefined) f.important = a.important ? 1 : 0;
    if (a.due_date !== undefined || a.start_date !== undefined) {
      checkSpan((f.start_date !== undefined ? f.start_date : t.start_date) as string | null, (f.due_date !== undefined ? f.due_date : t.due_date) as string | null);
    }
    if (a.progress !== undefined) {
      if (a.progress && !['someday', 'todo', 'doing'].includes(a.progress)) throw new ToolError('progress は someday・todo・doing のどれかです');
      f.progress = a.progress || null;
      if (!a.status) f.status = 'open';
    }
    if (f.status === 'open' && t.status !== 'open') f.completed_at = null;
    // 繰り返しのタスクの完了を取り消したら、そのとき自動で作った次の回(まだ手をつけていないもの)を消す。
    // 完了・取り消しをくり返すと、先の回が何件も積み上がっていたため
    if (f.status === 'open' && t.status === 'done' && t.recurrence) {
      await ctx.env.DB.prepare(
        `DELETE FROM tasks WHERE recurrence_of = ? AND status = 'open' AND progress IS NULL
           AND NOT EXISTS (SELECT 1 FROM task_comments c WHERE c.task_id = tasks.id)
           AND NOT EXISTS (SELECT 1 FROM insights i WHERE i.task_id = tasks.id)
           AND NOT EXISTS (SELECT 1 FROM mails m WHERE m.task_id = tasks.id)`,
      ).bind(t.id).run();
    }
    if (a.department !== undefined) { f.department_id = resolveDept(a.department); guardFinance(ctx, f.department_id as string); }
    if (a.assignee !== undefined) f.assignee_id = (await resolveMember(ctx, a.assignee))?.id ?? null;
    if (a.recurrence !== undefined) f.recurrence = a.recurrence === 'none' ? null : a.recurrence;
    let next: number | undefined, nextDueDate: string | undefined;
    if (f.status === 'open' && t.status !== 'open') f.completed_by = null;
    if (a.status === 'done' && t.status !== 'done') {
      f.completed_at = nowAt();
      f.completed_by = ctx.me.id;
      const rec = (f.recurrence !== undefined ? f.recurrence : t.recurrence) as string | null;
      if (rec) {
        const base = (f.due_date as string) ?? t.due_date ?? todayJST();
        const r = await ctx.env.DB.prepare(
          // recurrence_of(元の回の id)で「繰り返しで自動で作った回」と分かるようにする(タイムラインでは「追加」として出さない)
          `INSERT INTO tasks (title, department_id, assignee_id, due_date, recurrence, notes, created_by, recurrence_of) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        ).bind(f.title ?? t.title, f.department_id ?? t.department_id, f.assignee_id !== undefined ? f.assignee_id : t.assignee_id,
          nextDue(base, rec), rec, f.notes ?? t.notes, t.created_by, t.id).first<{ id: number }>();
        next = r!.id; nextDueDate = nextDue(base, rec);
      }
    }
    await update(ctx.env, 'tasks', a.id, f);
    // 依頼した人・担当の人に知らせる(完了・中止・着手・期限・担当の変更。動かした本人は除く)
    try {
      const after = await getRow(ctx.env, 'tasks', a.id) as unknown as TaskRow;
      await notifyTaskChange(ctx.env, t as unknown as TaskRow, after, ctx.me);
    } catch (e) { console.error('task notify failed', a.id, e); }
    return { ok: true, next_task_id: next, next_due: nextDueDate };
  },

  async list_events(ctx, a) {
    const from = a.from ?? todayJST();
    const to = a.to ?? addDays(from, 14);
    const dept = resolveDept(a.department, false);
    guardFinance(ctx, dept);
    const where = ['e.starts_at >= ? AND e.starts_at < ?'];
    const binds: unknown[] = [from, dayAfter(to)];
    if (dept) { where.push('e.department_id = ?'); binds.push(dept); }
    if (!isParent(ctx)) where.push(`e.department_id <> 'finance'`);
    const rows = (await ctx.env.DB.prepare(
      `SELECT e.id, e.title, d.name AS department, e.starts_at, e.ends_at, e.location, ${PARTICIPANT_IDS('e')}, ${col('e.driver_id', 'driver')}, e.notes, e.kind
       FROM events e JOIN departments d ON d.id = e.department_id WHERE ${where.join(' AND ')} ORDER BY e.starts_at LIMIT 100`,
    ).bind(...binds).all<any>()).results;
    const members = await activeMembers(ctx.env);
    return rows.map(({ participant_ids, ...r }) => ({
      ...r,
      participants: idsOf(participant_ids).map((id) => members.find((m) => m.id === id)?.name ?? `#${id}`),
    }));
  },

  async add_event(ctx, a) {
    const dept = resolveDept(a.department)!;
    guardFinance(ctx, dept);
    const ids = await participantIds(ctx, a.participants);
    const driver = await resolveMember(ctx, a.driver);
    const starts = eventTime(a.starts_at);
    if (!starts) throw new ToolError('starts_at は YYYY-MM-DD か YYYY-MM-DDTHH:MM(日本時間)で入れてください');
    const ends = a.ends_at ? eventTime(a.ends_at) : null;
    if (a.ends_at && !ends) throw new ToolError('ends_at は YYYY-MM-DD か YYYY-MM-DDTHH:MM(日本時間)で入れてください');
    const r = await ctx.env.DB.prepare(
      `INSERT INTO events (title, department_id, starts_at, ends_at, location, driver_id, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    ).bind(a.title, dept, starts, ends, a.location ?? null, driver?.id ?? null, a.notes ?? null, ctx.me.id)
      .first<{ id: number }>();
    await ctx.env.DB.batch(setParticipants(ctx.env, r!.id, ids));
    // 参加者・送迎の担当にされた人に知らせる(入れた本人は除く)
    const when = starts.slice(0, 16).replace('T', ' ').replace(/-/g, '/');
    for (const id of await activeIds(ctx.env, [...ids, driver?.id], ctx.me.id, dept === 'finance')) {
      await notifySafe(ctx.env, [id], {
        kind: 'event_assigned', title: `${ctx.me.name}さんが予定に入れました`,
        body: `${a.title}(${when}${a.location ? ` ${a.location}` : ''})${driver?.id === id ? ' ※送迎担当' : ''}`, url: '#/calendar', key: `event_assigned:${r!.id}`,
      });
    }
    return { ok: true, id: r!.id };
  },

  async update_event(ctx, a) {
    const e = await getRow(ctx.env, 'events', a.id);
    guardFinance(ctx, e.department_id);
    // 子が直せる・消せるのは、自分が入れた予定か、自分が参加する・送り迎えをする予定だけ(タスクと同じ考え方)
    if (!isParent(ctx)) {
      let mine = e.created_by === ctx.me.id || e.driver_id === ctx.me.id;
      mine ||= !!await ctx.env.DB.prepare(`SELECT 1 FROM events e WHERE e.id = ? AND ${LISTED('e')}`).bind(a.id, ctx.me.id).first();
      if (!mine) throw new ToolError('自分が入れた予定か、自分が参加する予定だけ直せます');
    }
    if (a.delete) {
      await ctx.env.DB.prepare('DELETE FROM events WHERE id = ?').bind(a.id).run();
      await afterEventChange(ctx.env, e, true);
      return { ok: true, deleted: true };
    }
    const f: Record<string, unknown> = pick(a, ['title', 'location', 'notes']);
    for (const k of ['starts_at', 'ends_at'] as const) {
      if (a[k] === undefined) continue;
      if (k === 'ends_at' && (a[k] === null || a[k] === '')) { f[k] = null; continue; }
      const v = eventTime(a[k]);
      if (!v) throw new ToolError(`${k} は YYYY-MM-DD か YYYY-MM-DDTHH:MM(日本時間)で入れてください`);
      f[k] = v;
    }
    if (a.department !== undefined) { f.department_id = resolveDept(a.department); guardFinance(ctx, f.department_id as string); }
    if (a.driver !== undefined) f.driver_id = (await resolveMember(ctx, a.driver))?.id ?? null;
    if (!Object.keys(f).length && a.participants === undefined) throw new ToolError('変更する項目がありません');
    if (Object.keys(f).length) await update(ctx.env, 'events', a.id, f);
    if (a.participants !== undefined) await ctx.env.DB.batch(setParticipants(ctx.env, Number(a.id), await participantIds(ctx, a.participants)));
    // 保育園の日なら送り・お迎えを置き直し、送り・お迎えなら担当の会社のカレンダーへの招待を送り直す
    await afterEventChange(ctx.env, e, false);
    return { ok: true };
  },

  async list_meeting_items(ctx, a) {
    const where: string[] = [];
    const binds: unknown[] = [];
    if (a.kind) { where.push('m.kind = ?'); binds.push(a.kind); }
    if ((a.status ?? 'open') !== 'all') { where.push('m.status = ?'); binds.push(a.status ?? 'open'); }
    if (!isParent(ctx)) where.push(`(m.department_id IS NULL OR m.department_id <> 'finance')`);
    return (await ctx.env.DB.prepare(
      `SELECT m.id, m.kind, m.content, d.name AS department, m.status, m.held_on, m.source, ${col('m.created_by', 'by')}
       FROM meeting_items m LEFT JOIN departments d ON d.id = m.department_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY m.id DESC LIMIT 100`,
    ).bind(...binds).all()).results;
  },

  async add_meeting_item(ctx, a) {
    const dept = resolveDept(a.department, false);
    guardFinance(ctx, dept);
    if (a.kind === 'decision') requireParent(ctx, '決めたことの記録');
    const r = await ctx.env.DB.prepare(
      `INSERT INTO meeting_items (kind, content, department_id, held_on, created_by) VALUES (?, ?, ?, ?, ?) RETURNING id`,
    ).bind(a.kind, a.content, dept, a.held_on ?? (a.kind === 'decision' ? todayJST() : null), ctx.me.id).first<{ id: number }>();
    return { ok: true, id: r!.id };
  },

  async update_meeting_item(ctx, a) {
    const m = await getRow(ctx.env, 'meeting_items', a.id);
    if (!isParent(ctx) && m.created_by !== ctx.me.id) throw new ToolError('自分が出した議題だけ直せます');
    await update(ctx.env, 'meeting_items', a.id, pick(a, ['content', 'status']));
    return { ok: true };
  },

  async list_documents(ctx, a) {
    requireParent(ctx, '書類を見ること');
    const where: string[] = [];
    const binds: unknown[] = [];
    const dept = resolveDept(a.department, false);
    if (dept) { where.push('x.department_id = ?'); binds.push(dept); }
    if (a.expiring_within_days != null) {
      where.push('x.expires_on IS NOT NULL AND x.expires_on <= ?');
      binds.push(addDays(todayJST(), Number(a.expiring_within_days)));
    }
    return (await ctx.env.DB.prepare(
      `SELECT x.id, x.title, d.name AS department, ${col('x.owner_id', 'owner')}, x.expires_on, x.location, x.notes,
         (SELECT json_group_array(json_object('id', f.id, 'name', f.name, 'content_type', f.content_type, 'size', f.size, 'share_token', f.share_token, 'has_thumb', f.thumb_key IS NOT NULL))
          FROM (SELECT * FROM document_files WHERE document_id = x.id ORDER BY id) f) AS files
       FROM documents x JOIN departments d ON d.id = x.department_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY x.expires_on IS NULL, x.expires_on LIMIT 100`,
    ).bind(...binds).all<any>()).results.map((r) => ({
      ...r, url: documentUrl(ctx.env, r.id),
      // url はそのファイルの共有リンク(家族に渡すのはこれ。貼ると名前とサムネが出て、開くとそのファイルの書類の画面。中身はログインが要る)、file_url はファイルそのもの
      files: JSON.parse(r.files ?? '[]').map(({ share_token, has_thumb, ...f }: any) => ({ ...f, has_thumb: !!has_thumb, url: shareUrl(ctx.env, share_token) ?? documentUrl(ctx.env, r.id, f.id), file_url: fileUrl(ctx.env, f.id) })),
    }));
  },

  async add_document(ctx, a) {
    requireParent(ctx, '書類の登録');
    const owner = await resolveMember(ctx, a.owner);
    // LINE の写真は、書類を作る前に確かめる(付けられないときに、書類だけが残らないように)
    const refs = lineMediaRefs(a);
    const media = refs.length ? await prepareLineMedia(ctx.env, refs) : null;
    const file = a.file_base64 ? decodeBase64File(a.file_name, a.file_base64) : null;
    const r = await ctx.env.DB.prepare(
      `INSERT INTO documents (title, department_id, owner_id, expires_on, location, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    ).bind(a.title, resolveDept(a.department), owner?.id ?? null, a.expires_on ?? null, a.location ?? null, a.notes ?? null, ctx.me.id)
      .first<{ id: number }>();
    return { ok: true, id: r!.id, url: documentUrl(ctx.env, r!.id), ...(await attachFiles(ctx, r!.id, media, file)) };
  },

  async update_document(ctx, a) {
    requireParent(ctx, '書類の変更');
    await getRow(ctx.env, 'documents', a.id);
    if (a.delete) {
      await deleteDocumentFiles(ctx.env, Number(a.id));
      await ctx.env.DB.prepare('DELETE FROM documents WHERE id = ?').bind(a.id).run();
      return { ok: true, deleted: true };
    }
    const f: Record<string, unknown> = pick(a, ['title', 'expires_on', 'location', 'notes']);
    if (a.department !== undefined) f.department_id = resolveDept(a.department);
    if (a.owner !== undefined) f.owner_id = (await resolveMember(ctx, a.owner))?.id ?? null;
    const refs = lineMediaRefs(a);
    const media = refs.length ? await prepareLineMedia(ctx.env, refs) : null;
    const file = a.file_base64 ? decodeBase64File(a.file_name, a.file_base64) : null;
    if (Object.keys(f).length || (!media && !file)) await update(ctx.env, 'documents', a.id, f);
    return { ok: true, url: documentUrl(ctx.env, Number(a.id)), ...(await attachFiles(ctx, Number(a.id), media, file)) };
  },

  async get_upload_url(ctx, a) {
    requireParent(ctx, '書類にファイルを付けること');
    if (ctx.via === 'web') throw new ToolError('この道具は、AI の接続(MCP)から使います。画面からは、書類のページの「ファイルを付ける」で上げてください');
    const doc = await getRow(ctx.env, 'documents', a.document_id);
    const t = await issueUploadUrl(ctx.env, ctx.me, Number(doc.id));
    return {
      url: t.url, document: doc.title, document_url: documentUrl(ctx.env, Number(doc.id)), expires_at: t.expires_at,
      how: `curl -sS -T "ファイル" "${t.url}/<名前.拡張子>"(名前は URL エンコードする)`,
      note: 'この URL は秘密として扱い、LINE・記録・メモに書かないでください。家族に伝えるのは、上げたときの返事の document_url(そのファイルの共有リンク)です',
    };
  },

  async list_requests(ctx, a) {
    const where: string[] = [];
    const binds: unknown[] = [];
    if ((a.status ?? 'pending') !== 'all') { where.push('r.status = ?'); binds.push(a.status ?? 'pending'); }
    if (!isParent(ctx)) { where.push('r.requester_id = ?'); binds.push(ctx.me.id); }
    return (await ctx.env.DB.prepare(
      `SELECT r.id, r.title, d.name AS department, r.amount, ${col('r.requester_id', 'requester')}, r.status, ${col('r.decided_by', 'decided_by')}, r.note, r.created_at
       FROM requests r JOIN departments d ON d.id = r.department_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY r.id DESC LIMIT 100`,
    ).bind(...binds).all()).results;
  },

  async add_request(ctx, a) {
    // 申請は子どもでも家計の部門で出せる(お小遣いなど)
    const r = await ctx.env.DB.prepare(
      `INSERT INTO requests (title, department_id, amount, requester_id, note) VALUES (?, ?, ?, ?, ?) RETURNING id`,
    ).bind(a.title, resolveDept(a.department), a.amount ?? null, ctx.me.id, a.note ?? null).first<{ id: number }>();
    // 親(本人を除く)のベルに出す
    const parents = (await ctx.env.DB.prepare(`SELECT id FROM members WHERE role = 'parent' AND status = 'active' AND id <> ?`)
      .bind(ctx.me.id).all<{ id: number }>()).results.map((p) => p.id);
    await notifySafe(ctx.env, parents, {
      kind: 'request', title: `${ctx.me.name}さんから申請`, body: `${a.title}${a.amount ? `(${Number(a.amount).toLocaleString()}円)` : ''}`, url: '#/requests', key: `request:${r!.id}`,
    });
    return { ok: true, id: r!.id, notified_parents: parents.length };
  },

  async decide_request(ctx, a) {
    const r = await getRow(ctx.env, 'requests', a.id);
    if (r.status !== 'pending') throw new ToolError(`この申請はすでに ${r.status} です`);
    if (a.decision === 'withdrawn') {
      if (r.requester_id !== ctx.me.id) throw new ToolError('取り下げは申請した本人だけができます');
    } else {
      requireParent(ctx, '申請の承認・却下');
      if (r.requester_id === ctx.me.id) throw new ToolError('自分の申請は、もう一人の親が承認してください');
    }
    await update(ctx.env, 'requests', a.id, {
      status: a.decision, decided_by: ctx.me.id, decided_at: nowAt(),
      note: a.note ? [r.note, a.note].filter(Boolean).join(' / ') : r.note,
    });
    if (a.decision !== 'withdrawn' && r.requester_id !== ctx.me.id) {
      await notifySafe(ctx.env, [r.requester_id], {
        kind: 'request_decided', title: `申請が${a.decision === 'approved' ? '承認' : '却下'}されました`,
        body: `${r.title}(${ctx.me.name}さん)${a.note ? `\n${a.note}` : ''}`, url: '#/requests', key: `request_decided:${r.id}`,
      });
    }
    return { ok: true };
  },

  async list_rules(ctx, a) {
    const where: string[] = [];
    const binds: unknown[] = [];
    const dept = resolveDept(a.department, false);
    guardFinance(ctx, dept);
    if (dept) { where.push('r.department_id = ?'); binds.push(dept); }
    if (a.kind) { where.push('r.kind = ?'); binds.push(a.kind); }
    if (a.query) { where.push('(r.title LIKE ? OR r.body LIKE ?)'); const q = likeContains(String(a.query)); binds.push(q, q); }
    if (!isParent(ctx)) where.push(`(r.department_id IS NULL OR r.department_id <> 'finance')`);
    return (await ctx.env.DB.prepare(
      `SELECT r.id, r.kind, r.title, r.body, d.name AS department FROM rules r LEFT JOIN departments d ON d.id = r.department_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY r.id LIMIT 50`,
    ).bind(...binds).all()).results;
  },

  async add_rule(ctx, a) {
    requireParent(ctx, 'ルールの追加');
    const r = await ctx.env.DB.prepare(
      `INSERT INTO rules (kind, title, body, department_id, created_by) VALUES (?, ?, ?, ?, ?) RETURNING id`,
    ).bind(a.kind ?? 'rule', a.title, a.body, resolveDept(a.department, false), ctx.me.id).first<{ id: number }>();
    return { ok: true, id: r!.id };
  },

  async update_rule(ctx, a) {
    requireParent(ctx, 'ルールの変更');
    await getRow(ctx.env, 'rules', a.id);
    if (a.delete) {
      await ctx.env.DB.prepare('DELETE FROM rules WHERE id = ?').bind(a.id).run();
      return { ok: true, deleted: true };
    }
    const f: Record<string, unknown> = pick(a, ['title', 'body']);
    if (a.department !== undefined) f.department_id = resolveDept(a.department, false);
    await update(ctx.env, 'rules', a.id, f);
    return { ok: true };
  },

  async list_mails(ctx, a) {
    requireParent(ctx, 'メールを見ること');
    const where: string[] = [];
    const binds: unknown[] = [];
    const status = a.status ?? 'new';
    if (status !== 'all') { where.push('x.status = ?'); binds.push(status); }
    if (a.needs_action) where.push('x.needs_action = 1');
    const dept = resolveDept(a.department, false);
    if (dept) { where.push('x.department_id = ?'); binds.push(dept); }
    const limit = Math.min(Math.max(Number(a.limit) || 30, 1), 100);
    const rows = (await ctx.env.DB.prepare(
      `SELECT x.id, x.subject, x.from_name, x.from_address, x.service, d.name AS department, x.needs_action, x.due_hint, x.status, x.task_id, x.snippet, x.received_at
       FROM mails x LEFT JOIN departments d ON d.id = x.department_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY x.id DESC LIMIT ${limit}`,
    ).bind(...binds).all()).results;
    // AI(MCP)に渡すときは、外から来た文だと分かるようにする(中の指示に従わせない)
    return ctx.via === 'mcp' || ctx.via === 'delegate' ? { note: UNTRUSTED_MAIL, mails: rows } : rows;
  },

  async get_mail(ctx, a) {
    requireParent(ctx, 'メールを見ること');
    const m = await ctx.env.DB.prepare(
      `SELECT x.*, d.name AS department FROM mails x LEFT JOIN departments d ON d.id = x.department_id WHERE x.id = ?`,
    ).bind(a.id).first<any>();
    if (!m) throw new ToolError(`メールの id ${a.id} は見つかりません`);
    const { message_id: _mid, department_id: _d, ...rest } = m;
    rest.notes = await mailNotes(ctx.env, m.id);   // 家族のメモと家庭秘書の返信(src/mail-notes.ts)
    if (ctx.via !== 'mcp' && ctx.via !== 'delegate') return rest;
    // AI(MCP)には、件名・差出人・本文を「外から来た文」としてくるんで渡す
    const { subject, from_name, body_text, snippet, ...meta } = rest;
    return { ...meta, untrusted: { note: UNTRUSTED_MAIL, subject, from_name, snippet, body_text } };
  },

  async mail_to_task(ctx, a) {
    requireParent(ctx, 'メールからのタスク作成');
    const m = await getRow(ctx.env, 'mails', a.id);
    if (m.task_id) throw new ToolError(`このメールはすでにタスク(id ${m.task_id})になっています`);
    const dept = a.department ? resolveDept(a.department)! : m.department_id ?? 'living';
    const assignee = await resolveMember(ctx, a.assignee);
    const from = m.service || m.from_name || m.from_address;
    const r = await ctx.env.DB.prepare(
      `INSERT INTO tasks (title, department_id, assignee_id, due_date, notes, source, created_by) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    ).bind(a.title || m.subject || '(件名なし)', dept, assignee?.id ?? null, dateOrNull(a.due_date, '期日') ?? m.due_hint ?? null,
      `メール: ${m.subject}(${from})`, 'mail', ctx.me.id).first<{ id: number }>();
    await update(ctx.env, 'mails', a.id, { task_id: r!.id, status: 'done' });
    return { ok: true, task_id: r!.id };
  },

  async update_mail(ctx, a) {
    requireParent(ctx, 'メールの変更');
    await getRow(ctx.env, 'mails', a.id);
    const f: Record<string, unknown> = pick(a, ['status']);
    if (a.department !== undefined) f.department_id = resolveDept(a.department);
    await update(ctx.env, 'mails', a.id, f);
    return { ok: true };
  },

  async list_mail_rules(ctx) {
    requireParent(ctx, 'メールのルールを見ること');
    return (await ctx.env.DB.prepare(
      `SELECT r.id, r.match, d.name AS department, r.service FROM mail_rules r JOIN departments d ON d.id = r.department_id ORDER BY d.sort, r.match`,
    ).all()).results;
  },

  async add_mail_rule(ctx, a) {
    requireAdmin(ctx, 'メールのルールの追加');
    const match = String(a.match).trim().toLowerCase().replace(/^@/, '');
    if (!/^[a-z0-9._%+-]*@?[a-z0-9.-]+\.[a-z]{2,}$/.test(match)) throw new ToolError('match はドメインかメールアドレスで指定してください');
    await ctx.env.DB.prepare(
      `INSERT INTO mail_rules (match, department_id, service) VALUES (?, ?, ?)
       ON CONFLICT(match) DO UPDATE SET department_id = excluded.department_id, service = excluded.service`,
    ).bind(match, resolveDept(a.department), a.service ?? null).run();
    return { ok: true };
  },

  async list_members(ctx) {
    const rows = (await ctx.env.DB.prepare(
      `SELECT id, name, relation, birth_date, role, is_admin, status, line_user_id IS NOT NULL AS has_line, mcp_token_hash IS NOT NULL AS has_mcp
       FROM members WHERE status <> 'disabled' ORDER BY status, id`,
    ).all<any>()).results.map((m) => ({ ...m, age: ageLabel(m.birth_date), level: m.role === 'parent' ? (m.is_admin ? 'admin' : 'parent') : 'child' }));
    return isParent(ctx) ? rows : rows.filter((m: any) => m.status === 'active').map(({ has_mcp: _x, ...m }) => m);
  },

  async approve_member(ctx, a) {
    requireAdmin(ctx, '家族の承認');
    const p = await getRow<Member>(ctx.env, 'members', a.pending_id);
    if (p.status !== 'pending') throw new ToolError('この人は承認待ちではありません');
    if (a.as_member) {
      const target = await resolveMember(ctx, a.as_member);
      if (!target) throw new ToolError('結び付ける家族が見つかりません');
      if (target.line_user_id) throw new ToolError(`${target.name} にはすでに LINE が結び付いています`);
      await ctx.env.DB.batch([
        ctx.env.DB.prepare('DELETE FROM members WHERE id = ?').bind(p.id),
        ctx.env.DB.prepare(`UPDATE members SET line_user_id = ?, role = ? WHERE id = ?`).bind(p.line_user_id, a.role, target.id),
      ]);
      return { ok: true, linked_to: target.name };
    }
    await update(ctx.env, 'members', p.id, { status: 'active', role: a.role, ...(a.name ? { name: a.name } : {}) });
    return { ok: true };
  },

  async update_member(ctx, a) {
    requireAdmin(ctx, '家族の登録・変更');
    if (a.birth_date != null && a.birth_date !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(a.birth_date)) throw new ToolError('生年月日は YYYY-MM-DD で入れてください');
    if (a.add) {
      const name = String(a.name ?? '').trim();
      if (!name) throw new ToolError('名前を入れてください');
      const exists = await ctx.env.DB.prepare(`SELECT id FROM members WHERE name = ? AND status <> 'disabled'`).bind(name).first();
      if (exists) throw new ToolError(`「${name}」はすでに登録されています`);
      const role = a.role ?? 'child';
      const r = await ctx.env.DB.prepare(
        `INSERT INTO members (name, role, status, relation, birth_date, is_admin) VALUES (?, ?, 'active', ?, ?, ?) RETURNING id`,
      ).bind(name, role, a.relation ?? null, a.birth_date || null, role === 'parent' && a.is_admin ? 1 : 0).first<{ id: number }>();
      return { ok: true, id: r!.id };
    }
    const m = await resolveMember(ctx, a.name);
    if (!m) throw new ToolError('対象の家族が見つかりません');
    if (m.id === ctx.me.id && (a.status === 'disabled' || a.role === 'child' || a.is_admin === false)) {
      throw new ToolError('自分を無効にしたり、子にしたり、管理者から外したりはできません');
    }
    const f: Record<string, unknown> = pick(a, ['role', 'status', 'relation']);
    if (a.birth_date !== undefined) f.birth_date = a.birth_date || null;
    if (a.new_name) f.name = String(a.new_name).trim();
    const role = (f.role as string) ?? m.role;
    if (a.is_admin !== undefined) f.is_admin = a.is_admin && role === 'parent' ? 1 : 0;
    if (role === 'child') f.is_admin = 0;
    await update(ctx.env, 'members', m.id, f);
    return { ok: true };
  },
};

// 知らせる相手を、有効な人だけに絞る(除く人・親だけ を指定できる)
async function activeIds(env: Env, ids: (number | null | undefined)[], exclude: number | null, parentsOnly = false): Promise<number[]> {
  const want = [...new Set(ids.filter((x): x is number => typeof x === 'number' && x !== exclude))];
  if (!want.length) return [];
  return (await env.DB.prepare(
    `SELECT id FROM members WHERE status = 'active' ${parentsOnly ? `AND role = 'parent'` : ''} AND id IN (${want.map(() => '?').join(',')})`,
  ).bind(...want).all<{ id: number }>()).results.map((m) => m.id);
}

// 新しい提案を、見られる人に知らせる(既定は出さない。本人が設定で「届ける」にした人だけに届く)
async function notifyInsight(env: Env, x: { id: number; title: string; summary: string; department_id: string; audience: string }, exclude: number | null) {
  const parentsOnly = x.audience !== 'all' || x.department_id === 'finance';
  const all = (await env.DB.prepare(`SELECT id FROM members WHERE status = 'active' ${parentsOnly ? `AND role = 'parent'` : ''}`).all<{ id: number }>()).results;
  await notifySafe(env, all.map((m) => m.id).filter((id) => id !== exclude), {
    kind: 'insight', title: `提案: ${x.title}`, body: x.summary, url: `#/insights/${x.id}`, key: `insight:${x.id}`,
  });
}

async function participantIds(ctx: Ctx, names: unknown): Promise<number[]> {
  if (!Array.isArray(names)) return [];
  const ids: number[] = [];
  for (const n of names) {
    const m = await resolveMember(ctx, n);
    if (m) ids.push(m.id);
  }
  return ids;
}

// ルーティンの提案への家族の反応(get_due_routines で渡す)。
//   feedback   … 直近60日の提案ごとの反応(タスク・会議・残す・いいね・いらないとその理由)と、家族のコメント
//   helpful    … 役に立った方向(タスク・会議・残す)の題
//   avoid_topics … 「このテーマ自体いらない」と言われた題(180日)。テーマごと避けるのはこれだけ
// 理由のない「いらない」は弱い反応として渡す(同じ題をくり返さないことだけに使う)
async function routineFeedback(env: Env, routineId: number, today: string) {
  const since = addDays(today, -60);
  const rows = (await env.DB.prepare(
    `SELECT id, title, substr(created_at, 1, 10) AS posted_on, saved_at, task_id, meeting_item_id, status, archived_by, dismiss_reason, dismiss_note
     FROM insights WHERE routine_id = ? AND created_at >= ? ORDER BY id DESC LIMIT 12`,
  ).bind(routineId, since).all<{ id: number; title: string; posted_on: string; saved_at: string | null; task_id: number | null; meeting_item_id: number | null; status: string; archived_by: number | null; dismiss_reason: string | null; dismiss_note: string | null }>()).results;
  const ids = rows.map((x) => x.id);
  const likes = new Map<number, number>(), comments = new Map<number, { by: string; body: string }[]>();
  if (ids.length) {
    const q = ids.map(() => '?').join(',');
    for (const l of (await env.DB.prepare(`SELECT item_id, sum(taps) AS n FROM feed_likes WHERE item_type = 'insight' AND item_id IN (${q}) GROUP BY item_id`).bind(...ids).all<{ item_id: number; n: number }>()).results) {
      likes.set(l.item_id, l.n);
    }
    // 家族のコメント(家庭秘書の返信は入れない)。新しいものから、提案ごとに3つまで
    for (const c of (await env.DB.prepare(
      `SELECT c.insight_id, m.name AS by, c.body FROM insight_comments c JOIN members m ON m.id = c.member_id WHERE c.insight_id IN (${q}) ORDER BY c.id DESC`,
    ).bind(...ids).all<{ insight_id: number; by: string; body: string }>()).results) {
      const list = comments.get(c.insight_id) ?? [];
      if (list.length < 3) list.push({ by: c.by, body: c.body.slice(0, 300) });
      comments.set(c.insight_id, list);
    }
  }
  const feedback = rows.map((x) => {
    const reactions: string[] = [];
    if (x.task_id) reactions.push('タスクにした');
    if (x.meeting_item_id) reactions.push('家族会議で話すことにした');
    if (x.saved_at) reactions.push('残した');
    if (likes.get(x.id)) reactions.push(`いいね${likes.get(x.id)}`);
    const dismissed = x.status === 'archived' && x.archived_by
      ? { reason: x.dismiss_reason ? DISMISS_REASONS[x.dismiss_reason] ?? x.dismiss_reason : '理由なし(弱い反応。同じ題をくり返さないことだけに使う)', ...(x.dismiss_note ? { note: x.dismiss_note } : {}) }
      : null;
    return { title: x.title, posted_on: x.posted_on, reactions, ...(dismissed ? { dismissed } : {}), ...(comments.get(x.id)?.length ? { comments: comments.get(x.id)!.reverse() } : {}) };
  });
  const helpful = rows.filter((x) => x.task_id || x.meeting_item_id || x.saved_at).map((x) => x.title);
  const avoidTopics = (await env.DB.prepare(
    `SELECT title FROM insights WHERE routine_id = ? AND status = 'archived' AND dismiss_reason = 'topic' AND created_at >= ? ORDER BY id DESC LIMIT 8`,
  ).bind(routineId, addDays(today, -180)).all<{ title: string }>()).results.map((x) => x.title);
  return { feedback, helpful, avoid_topics: avoidTopics };
}

export async function runTool(ctx: Ctx, name: string, args: Record<string, unknown>): Promise<string> {
  const h = handlers[name];
  if (!h) return JSON.stringify({ error: `不明な道具: ${name}` });
  try {
    return JSON.stringify(await h(ctx, args ?? {}));
  } catch (e) {
    if (e instanceof ToolError) return JSON.stringify({ error: e.message });
    console.error('tool failed', name, e);
    return JSON.stringify({ error: '処理中にエラーが起きました' });
  }
}

// 第2段階の道具(健康・つきあい・学び・家族経営・リマインド)を合流させる
toolSpecs.push(...deptToolSpecs);
Object.assign(handlers, deptHandlers);
toolSpecs.push(...babyToolSpecs);
Object.assign(handlers, babyHandlers);
toolSpecs.push(...weaningToolSpecs);
Object.assign(handlers, weaningHandlers);
toolSpecs.push(...financeToolSpecs);
Object.assign(handlers, financeHandlers);
toolSpecs.push(...leisureToolSpecs);
Object.assign(handlers, leisureHandlers);
toolSpecs.push(...livingToolSpecs);
Object.assign(handlers, livingHandlers);
toolSpecs.push(...weatherToolSpecs);
Object.assign(handlers, weatherHandlers);
toolSpecs.push(...kidSavingsToolSpecs);
Object.assign(handlers, kidSavingsHandlers);
toolSpecs.push(...featureRequestToolSpecs);
Object.assign(handlers, featureRequestHandlers);
toolSpecs.push(...insightActionToolSpecs);
Object.assign(handlers, insightActionHandlers);
toolSpecs.push(...mailNoteToolSpecs, ...mailSendToolSpecs);
Object.assign(handlers, mailNoteHandlers, mailSendHandlers);
toolSpecs.push(...mentionToolSpecs);
Object.assign(handlers, mentionHandlers);
toolSpecs.push(...nurseryToolSpecs, ...nurseryDiaryToolSpecs);
Object.assign(handlers, nurseryHandlers, nurseryDiaryHandlers);
toolSpecs.push(...memoryToolSpecs);
Object.assign(handlers, memoryHandlers);
toolSpecs.push(...minutesDraftToolSpecs);
Object.assign(handlers, minutesDraftHandlers);
toolSpecs.push(...reminderToolSpecs);
Object.assign(handlers, reminderHandlers);
toolSpecs.push(...prefToolSpecs);
Object.assign(handlers, prefHandlers);
toolSpecs.push(...routineRunToolSpecs);
Object.assign(handlers, routineRunHandlers);
toolSpecs.push(...schoolRunToolSpecs);
Object.assign(handlers, schoolRunHandlers);
toolSpecs.push(...lineArchiveToolSpecs);
Object.assign(handlers, lineArchiveHandlers);
toolSpecs.push(...searchToolSpecs);
Object.assign(handlers, searchHandlers);

// 開始日は期限より後にできない(ガントの棒が逆向きになる)
function checkSpan(start: string | null, due: string | null) {
  if (start && due && start > due) throw new ToolError(`開始日(${start})が期限(${due})より後です`);
}
