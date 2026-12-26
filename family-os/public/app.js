// 家族OS の画面。データはすべて /api から読み書きする(LINE・MCP と同じ道具と権限)。
'use strict';

// ───────── 部門の見た目(色の点とアイコン) ─────────
const DEPTS = [
  { name: '家族経営', key: 'management', color: '#2337a0', icon: 'M12 3.5 14.6 9l5.9.6-4.4 4 1.3 5.9L12 16.6l-5.4 2.9 1.3-5.9-4.4-4 5.9-.6z' },
  { name: '家計', key: 'finance', color: '#1f7a5c', icon: 'M4.5 7.5h15v11h-15zM4.5 7.5l2-3h11l2 3M15.5 13h1.5' },
  { name: '暮らし', key: 'living', color: '#b26b1c', icon: 'M5 11h14v7.5H5zM7 11V8.5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2V11M5 18.5v1.5M19 18.5v1.5' },
  { name: '学び', key: 'learning', color: '#6b4fbb', icon: 'M3.5 9 12 5l8.5 4-8.5 4zM7 11v4c1.5 1.5 3.2 2 5 2s3.5-.5 5-2v-4' },
  { name: '健康', key: 'health', color: '#c2414b', icon: 'M12 19.5s-7-4.3-7-9.5a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.2-7 9.5-7 9.5zM8.5 12h2l1-2 1.5 4 1-2h1.5' },
  { name: 'つきあい', key: 'relations', color: '#c0558b', icon: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3.5 19c.8-3 2.8-4.5 5.5-4.5s4.7 1.5 5.5 4.5M16 11a2.5 2.5 0 1 0 0-5M17 14.5c2 .3 3.2 1.8 3.8 4.5' },
  { name: '余暇', key: 'leisure', color: '#1a8bb8', icon: 'M12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM12 3v1.5M12 19.5V21M3 12h1.5M19.5 12H21M5.6 5.6l1 1M17.4 17.4l1 1M5.6 18.4l1-1M17.4 6.6l1-1' },
];
const deptByName = (n) => DEPTS.find((d) => d.name === n);
const deptByKey = (k) => DEPTS.find((d) => d.key === k);

// ───────── 小さな道具 ─────────
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const svg = (d, cls = '') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const WEEK = ['日', '月', '火', '水', '木', '金', '土'];

function jstNow() { return new Date(Date.now() + 9 * 3600e3); }
function today() { return jstNow().toISOString().slice(0, 10); }
function addDays(ymd, n) { const d = new Date(ymd + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function weekday(ymd) { return WEEK[new Date(ymd + 'T00:00:00Z').getUTCDay()]; }
// データベースの時刻は日本時間の RFC 3339('YYYY-MM-DDTHH:MM:SS+09:00')。日本時間の日付にして返す。
// 古い形(SQLite の 'YYYY-MM-DD HH:MM:SS' は世界標準時、時差のない 'YYYY-MM-DDTHH:MM' は日本時間)も読める
function jstDay(ts) {
  if (!ts) return '';
  if (ts.length <= 10) return ts;
  const iso = /^\d{4}-\d\d-\d\d \d/.test(ts) ? ts.replace(' ', 'T') + 'Z' : /([zZ]|[+-]\d\d:?\d\d)$/.test(ts) ? ts : null;
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? ts.slice(0, 10) : new Date(t + 9 * 3600e3).toISOString().slice(0, 10);
}
function md(ymd) { if (!ymd) return ''; const [, m, d] = ymd.slice(0, 10).split('-'); return `${+m}/${+d}`; }
function when(s) {
  if (!s) return '';
  const date = s.slice(0, 10);
  const time = s.length > 10 ? ' ' + s.slice(11, 16) : '';
  const t = today();
  const label = date === t ? '今日' : date === addDays(t, 1) ? '明日' : `${md(date)}(${weekday(date)})`;
  return label + time;
}
function ago(iso) {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 60) return 'たった今';
  if (diff < 3600) return `${Math.floor(diff / 60)}分`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}時間`;
  const d = new Date(new Date(iso).getTime() + 9 * 3600e3).toISOString().slice(0, 10);
  if (d === addDays(today(), -1)) return '昨日';
  return md(d);
}
function yen(n) { return n == null ? '' : `${Number(n).toLocaleString()}円`; }

let toastTimer;
function toast(msg, error = false) {
  const el = $('#toast');
  el.textContent = msg;
  el.className = 'fos-toast' + (error ? ' fos-toast--error' : '');
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 3200);
}

async function api(name, args = {}) {
  const res = await fetch(`/api/tools/${name}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args) });
  if (res.status === 401) { showSignedOut(); throw new Error('ログインしていません'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `エラー(${res.status})`);
  return data;
}
async function getJSON(path) {
  const res = await fetch(path);
  if (res.status === 401) { showSignedOut(); throw new Error('ログインしていません'); }
  if (!res.ok) throw new Error(`エラー(${res.status})`);
  return res.json();
}

// ───────── 全体の状態 ─────────
const state = { ctx: null, isParent: false, isAdmin: false };

function deptDot(name) {
  const d = deptByName(name);
  return `<span class="fos-dot" style="--dot:${d ? d.color : '#8e8e93'}"></span>`;
}
function deptChip(name) {
  return name ? `<span class="fos-tag">${deptDot(name)}${esc(name)}</span>` : '';
}
function avatar(name) {
  const d = deptByName(name);
  if (!d) return `<span class="fos-avatar" style="--av:#8e8e93">${svg('M12 12a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM5 20c1.2-3.5 3.8-5 7-5s5.8 1.5 7 5')}</span>`;
  return `<span class="fos-avatar" style="--av:${d.color}">${svg(d.icon)}</span>`;
}
function memberOptions(selected, { allowEmpty = true } = {}) {
  const fam = state.ctx?.family ?? [];
  return (allowEmpty ? '<option value="">担当なし</option>' : '') +
    fam.map((m) => `<option ${m.name === selected ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
}
function deptOptions(selected) {
  return (state.ctx?.departments ?? [])
    .filter((d) => state.isParent || d.name !== '家計')
    .map((d) => `<option ${d.name === selected ? 'selected' : ''}>${esc(d.name)}</option>`).join('');
}
function pageHead(title, sub = '', eyebrow = '', action = '') {
  const text = `${eyebrow ? `<p class="fos-eyebrow">${eyebrow}</p>` : ''}<h1 class="fos-h1">${title}</h1>${sub ? `<p class="fos-sub">${sub}</p>` : ''}`;
  return action ? `<header class="fos-pagehead fos-pagehead--act"><div class="fos-pagehead__text">${text}</div>${action}</header>` : `<header class="fos-pagehead">${text}</header>`;
}
// 足す欄は開いたまま上に置かず、見出しの右の「＋ 〇〇」で開く(スマホで中身が下に押し出されないように)
// スマホでは、この「＋」は右下の丸いボタンになり、足す欄は下から出るシートで開く(育児記録の下のバーと同じ考え方)
const addBtn = (label, id) => `<button class="fos-btn fos-btn--primary fos-btn--sm fos-addbtn" type="button" data-open="${id}" data-label="${esc(label)}" aria-label="${esc(label)}" aria-expanded="false" aria-controls="${id}">${svg('M12 5v14M5 12h14')}<span>${label}</span></button>`;
const isShown = (box) => (box.tagName === 'DETAILS' ? box.open : !box.hidden);
function setSheet(box, open) {
  if (box.tagName === 'DETAILS') box.open = open; else box.hidden = !open;
  document.querySelectorAll(`[data-open="${box.id}"]`).forEach((b) => b.setAttribute('aria-expanded', String(open)));
  if (!open) return;
  if (box.matches('[data-sheet]') && !box.querySelector(':scope > .fos-sheetbar')) {
    const label = document.querySelector(`[data-open="${box.id}"][data-label]`)?.dataset.label ?? '';
    const bar = `<div class="fos-sheetbar"><strong>${esc(label)}</strong><button class="fos-btn fos-btn--ghost fos-btn--sm" type="button" data-open="${box.id}">閉じる</button></div>`;
    const sum = box.querySelector(':scope > summary');
    if (sum) sum.insertAdjacentHTML('afterend', bar); else box.insertAdjacentHTML('afterbegin', bar);
  }
  box.querySelector('input:not([type=hidden]), textarea')?.focus();
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-open]');
  if (b) { const box = document.getElementById(b.dataset.open); if (box) setSheet(box, !isShown(box)); return; }
  // 下のバー(fos-dock)の条件を開け閉めする
  const t = e.target.closest('[data-dock-toggle]');
  if (t) { const dock = t.closest('.fos-dock'); const on = dock.classList.toggle('is-open'); t.setAttribute('aria-expanded', String(on)); return; }
  if (!matchMedia(NAV_OVERLAY).matches || e.target.closest('dialog') || !e.target.isConnected) return;
  // シートの外(暗いところ)を押したら閉じる
  const open = [...document.querySelectorAll('[data-sheet]')].find(isShown);
  if (open && !open.contains(e.target)) setSheet(open, false);
  document.querySelectorAll('.fos-dock.is-open').forEach((d) => { if (!d.contains(e.target)) { d.classList.remove('is-open'); d.querySelector('[data-dock-toggle]')?.setAttribute('aria-expanded', 'false'); } });
  // 下のバー(タスク)の条件・足す欄も、バーの外を押したら閉じる
  const bar = document.querySelector('.fos-filter');
  if (bar && !bar.contains(e.target)) {
    if (bar.classList.contains('is-open')) { bar.classList.remove('is-open'); bar.querySelector('.fos-filter__toggle')?.setAttribute('aria-expanded', 'false'); }
    const d = bar.querySelector('.fos-disclosure[open]'); if (d) { d.open = false; bar.querySelector('.fos-filter__add')?.setAttribute('aria-expanded', 'false'); }
  }
});
// 足したら(入力欄が空に戻ったら)シートを閉じる
document.addEventListener('reset', (e) => {
  const box = e.target.closest?.('[data-sheet]');
  if (box && matchMedia(NAV_OVERLAY).matches) setSheet(box, false);
}, true);
// 下のバー(スマホ・タブレット)。パソコンでは包み(.fos-dock)は見た目に関わらず、中身は元の場所に出る
const ICON_FILTER = 'M4 6h16M7 12h10M10 18h4', ICON_PERSON = 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20a7.5 7.5 0 0 1 15 0';
const dockToggle = (icon, sumId, label) => `<button class="fos-dock__btn fos-dock__m" type="button" data-dock-toggle aria-expanded="false" aria-label="${esc(label)}">${svg(icon)}<span id="${sumId}"></span>${svg('M6 15l6-6 6 6')}</button>`;
const dockAdd = (label, attrs) => `<button class="fos-dock__add fos-dock__m" type="button" aria-label="${esc(label)}" data-label="${esc(label)}" ${attrs}>${svg('M12 5v14M5 12h14')}</button>`;
function emptyState(text) { return `<div class="fos-empty">${esc(text)}</div>`; }

// ───────── 読み込み中の形(スケルトン) ─────────
// データが来るまで、来たあとの形に近い灰色の帯を出しておき、中身が入ったときに表示が跳ねないようにする
const SK_W = ['92%', '74%', '84%', '62%', '88%'];
const sk = (w, h = 12, cls = '') => `<span class="fos-sk ${cls}" style="width:${w};height:${h}px"></span>`;
function skel(kind = 'rows', n = 3) {
  const list = (f) => Array.from({ length: n }, (_, i) => f(i)).join('');
  const wrap = (inner, cls = '') => `<div class="fos-skel ${cls}" role="status" aria-label="読み込んでいます">${inner}</div>`;
  if (kind === 'lines') return wrap(list((i) => sk(SK_W[i % 5])));
  if (kind === 'feed') return wrap(list((i) => `<div class="fos-skel__post">${sk('40px', 40, 'is-round')}<div class="fos-skel__col">${sk('28%', 12)}${sk(SK_W[i % 5])}${sk(SK_W[(i + 3) % 5])}${i === 0 ? sk('100%', 160, 'is-media') : ''}</div></div>`), 'fos-skel--feed');
  if (kind === 'chips') return wrap(list((i) => sk(`${56 + (i * 23) % 40}px`, 30, 'is-pill')), 'fos-skel--chips');
  if (kind === 'tiles') return wrap(`<div class="fos-skel__tiles">${list(() => sk('100%', 0, 'is-tile'))}</div>`);
  if (kind === 'page') return `${wrap(`${sk('9%', 11)}${sk('34%', 28)}${sk('48%', 13)}`, 'fos-skel--page')}<section class="fos-card fos-card--pad">${skel('rows', 4)}</section><section class="fos-card fos-card--pad">${skel('lines', 3)}</section>`;
  return wrap(list((i) => `<div class="fos-skel__row">${sk('32px', 32, 'is-round')}<div class="fos-skel__col">${sk(SK_W[i % 5], 12)}${sk('38%', 10)}</div></div>`));
}
// 画面が先に描いた空の枠(あとでデータを入れる場所)に、スケルトンを入れる。空のままが正しい枠は除く
const SK_SLOTS = 'section.fos-card:empty, section[id]:empty, [data-block]:empty, div[id]:empty';
const SK_SKIP = new Set(['uploads', 'l-add', 'album-hits', 'album-tools', 'f-who', 'pk-err', 'df-unconfirmed', 'tx-rules', 'b-next', 'cal']);
function fillSkeletons(root) {
  for (const el of root.querySelectorAll(SK_SLOTS)) {
    if (SK_SKIP.has(el.id) || el.closest('[hidden]') || !el.offsetParent) continue;
    el.classList.add('is-skel');
    el.innerHTML = el.classList.contains('fos-chips') ? skel('chips', 5) : skel(/album|grid|photo/i.test(el.id) ? 'tiles' : 'rows', 3);
  }
}
// 画面を描いているあいだ見張る: 画面の枠が入れ替わったらスケルトンを入れ、枠に中身が入ったらスケルトンを外す。
// 返す関数で見張りを止め、最後まで埋まらなかった枠のスケルトンも外す(データがない枠でずっと光らないように)
let skWatch = null;
function watchSkeletons(main) {
  skWatch?.();
  const clear = (el) => { el.classList.remove('is-skel'); el.querySelectorAll(':scope > .fos-skel').forEach((x) => x.remove()); };
  const mo = new MutationObserver((recs) => {
    let reshell = false;
    for (const r of recs) {
      if (r.target === main) reshell = true;
      else if (r.target.classList?.contains('is-skel') && [...r.addedNodes].some((n) => !n.classList?.contains('fos-skel'))) clear(r.target);
    }
    if (reshell) fillSkeletons(main);
  });
  mo.observe(main, { childList: true, subtree: true });
  const stop = () => {
    mo.disconnect();
    if (skWatch !== stop) return;   // 次の画面に移ったあと(そちらのスケルトンは消さない)
    skWatch = null;
    main.querySelectorAll('.is-skel').forEach(clear);
    main.removeAttribute('aria-busy');
  };
  main.setAttribute('aria-busy', 'true');
  return (skWatch = stop);
}

// ───────── 枠(上の帯・サイドメニュー) ─────────
function renderNav() {
  $('#nav-depts').innerHTML = DEPTS
    .filter((d) => state.isParent || d.key !== 'finance')
    .map((d) => `<a class="fos-nav__item" href="#/dept/${d.key}" data-route="dept/${d.key}" data-group="${d.key}">${svg(d.icon)}<span>${d.name}</span>${svg('m10 7 5 5-5 5', 'fos-nav__chev')}</a>`
      + (d.key === 'finance' ? `<div class="fos-nav__sub" data-sub="finance">${FIN_TABS.map(([k, l]) => `<a class="fos-nav__item fos-nav__item--sub" href="#/finance/${k}" data-route="finance/${k}">${l}</a>`).join('')}</div>` : '')).join('');
  if (!state.isParent) document.querySelectorAll('[data-parent-only]').forEach((el) => el.remove());
  if (!state.isAdmin) document.querySelectorAll('[data-admin-only]').forEach((el) => el.remove());
  // 育児記録も、家計と同じく配下の画面(記録・まとめ・成長曲線・離乳食)を下に並べる
  const baby = $('#nav [data-group="baby"]');
  if (baby && !$('#nav [data-sub="baby"]')) baby.insertAdjacentHTML('afterend', `<div class="fos-nav__sub" data-sub="baby">${BABY_TABS.map(([k, l]) => `<a class="fos-nav__item fos-nav__item--sub" href="#/baby/${k}" data-route="baby/${k}">${l}</a>`).join('')}</div>`);
  // 開いた折りたたみ端末・タブレットでは、メニューがアイコンだけの列になるので、押す前に名前が分かるようにする
  document.querySelectorAll('.fos-nav__item').forEach((a) => { a.title ||= a.textContent.trim(); });
}
function markNav(route) {
  // 子の項目は、その部門を開いているときだけ出す
  document.querySelectorAll('.fos-nav__sub').forEach((s) => {
    const open = route.startsWith(`${s.dataset.sub}/`) || route === `dept/${s.dataset.sub}`;
    s.classList.toggle('is-open', open);
    document.querySelector(`[data-group="${s.dataset.sub}"]`)?.classList.toggle('is-expanded', open);
  });
  document.querySelectorAll('.fos-nav__item').forEach((a) => {
    const on = a.dataset.route === route || (route.startsWith('dept/') && a.dataset.route === route);
    a.classList.toggle('is-active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}

const THEMES = ['auto', 'light', 'dark'];
const THEME_ICON = {
  auto: 'M12 4.5a7.5 7.5 0 1 0 0 15zM12 4.5a7.5 7.5 0 0 1 0 15',
  light: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4',
  dark: 'M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5z',
};
function paintThemeBtn() {
  const t = document.documentElement.dataset.theme || 'auto';
  const label = { auto: '自動', light: 'ライト', dark: 'ダーク' }[t];
  $('#theme-btn').innerHTML = svg(THEME_ICON[t]);
  $('#theme-btn').title = `表示の色: ${label}`;
}

// app.css の「アイコンの列」「下のバー・シート」と同じ条件(〜900px と、1180px までのタッチの画面)
const NAV_OVERLAY = '(max-width: 900px), (max-width: 1180px) and (pointer: coarse)';
function wireShell() {
  const root = document.documentElement;
  // スマホ・たたんだ画面と、メニューがアイコンの列になる画面(開いた折りたたみ端末・タッチのタブレット)は、≡ でメニューを重ねて開く
  const mobile = () => matchMedia(NAV_OVERLAY).matches;
  const setNav = (open) => {
    if (mobile()) {
      root.dataset.navMobile = open ? 'open' : 'closed';
      $('#scrim').hidden = !open;
    } else {
      root.dataset.nav = open ? 'open' : 'closed';
      try { localStorage.setItem('fos-nav', open ? 'open' : 'closed'); } catch (e) {}
    }
    $('#nav-btn').setAttribute('aria-expanded', String(open));
  };
  $('#nav-btn').onclick = () => setNav(mobile() ? root.dataset.navMobile !== 'open' : root.dataset.nav === 'closed');
  $('#scrim').onclick = () => setNav(false);
  $('#nav').addEventListener('click', (e) => { if (e.target.closest('a') && mobile()) setNav(false); });

  $('#theme-btn').onclick = () => {
    const cur = root.dataset.theme || 'auto';
    const next = THEMES[(THEMES.indexOf(cur) + 1) % THEMES.length];
    root.dataset.theme = next;
    try { localStorage.setItem('fos-theme', next); } catch (e) {}
    paintThemeBtn();
  };
  paintThemeBtn();

  const menu = $('#account-menu');
  $('#account-btn').onclick = (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; $('#account-btn').setAttribute('aria-expanded', String(!menu.hidden)); };
  document.addEventListener('click', (e) => { if (!e.target.closest('.fos-account')) { menu.hidden = true; $('#account-btn').setAttribute('aria-expanded', 'false'); } });
  $('#avatar-item').onclick = async () => {
    menu.hidden = true;
    const id = state.ctx?.family?.find((f) => f.name === state.ctx.me.name)?.id;
    try { if (id && await changeAvatar(id)) route(); } catch (err) { toast(err.message, true); }
  };
}

function showSignedOut() {
  document.body.classList.add('is-signed-out');
  $('#main').innerHTML = `
    <section class="fos-card fos-signin">
      <img src="/logo-180.png" alt="" width="48" height="48" class="fos-signin__logo">
      <h1 class="fos-h2">ログイン</h1>
      <div id="line-grant" hidden></div>
      <div id="signin-main">
      ${passkeySupported() ? `<button class="fos-btn fos-btn--primary" id="pk-login" type="button">パスキーでログイン</button>
        <p class="fos-muted">Face ID・Touch ID・指紋などで入れます(登録した端末だけ)</p>
        <div class="fos-signin__err" id="pk-err" hidden></div>
        <div class="fos-signin__or">はじめての端末は</div>` : ''}
      <div id="line-enter" hidden><a class="fos-btn" href="/auth/line/start?mode=enter">LINE で登録・入り直し</a>
        <p class="fos-muted">はじめての登録と、パスキーをなくしたときの入り直しに使います。LINE で入ったあと、この端末のパスキーを作ります(入り直しは、ほかの親の承認が要ります)</p></div>
      <p>LINE の家族のグループで「<strong>画面を開いて</strong>」と頼んでも入れます。</p>
      <p class="fos-muted">10分だけ使えるログインのリンクが届きます。開くと、この端末では30日間ログインしたままになります。ログインしたあと、この端末をパスキーに登録すると、次からはリンクなしで入れます。</p>
      </div>
    </section>`;
  const btn = $('#pk-login');
  if (btn) btn.onclick = async () => {
    const err = $('#pk-err'); err.hidden = true; btn.disabled = true;
    try { await passkeyLogin(); location.replace('/'); }
    catch (e) { if (e.name !== 'NotAllowedError' && e.name !== 'AbortError') { err.textContent = e.message; err.hidden = false; } }
    finally { btn.disabled = false; }
  };
  lineGrantPanel();
}

// LINE ログイン(src/line-login.ts)で入ってきた人: パスキーを作る・入り直しの承認を待つ
async function lineGrantPanel() {
  const st = await fetch('/auth/line/status', { credentials: 'same-origin' }).then((r) => r.json()).catch(() => null);
  if (!st || !document.body.classList.contains('is-signed-out')) return;
  $('#line-enter').hidden = !st.enabled;
  const g = st.grant, box = $('#line-grant');
  if (!g) return;
  $('#signin-main').hidden = true;
  box.hidden = false;
  const cancel = `<button class="fos-btn fos-btn--ghost" id="lg-cancel" type="button">やめる</button>`;
  if (g.status === 'waiting') {
    box.innerHTML = `<div class="fos-notice">${esc(g.name)}さんの入り直しは、ほかの親の承認を待っています。承認されると、ここでこの端末のパスキーを作れます。</div>
      <p class="fos-muted">${g.auto_ready_at ? `承認できる親がほかにいないので、${esc(new Date(g.auto_ready_at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}を過ぎると作れるようになります。` : 'この画面は開いたままにしておくと、承認されたら切り替わります。'}</p>${cancel}`;
    setTimeout(() => { if (document.body.classList.contains('is-signed-out')) lineGrantPanel(); }, 5000);
  } else if (!passkeySupported()) {
    box.innerHTML = `<div class="fos-notice">${inLineApp() ? LINE_NOTE : 'このブラウザはパスキーに対応していません。Safari か Chrome で、もう一度 LINE で入ってください'}</div>${cancel}`;
  } else {
    box.innerHTML = `<p>${esc(g.name)}さん、この端末のパスキーを作ってください。作ると、そのままログインします。</p>
      <form class="fos-form fos-form--inline" id="lg-add"><input name="name" maxlength="40" value="${esc(deviceName())}" aria-label="端末の名前"><button class="fos-btn fos-btn--primary">パスキーを作る</button></form>
      <div class="fos-signin__err" id="lg-err" hidden></div>${cancel}`;
    $('#lg-add').onsubmit = async (e) => {
      e.preventDefault();
      const err = $('#lg-err'); err.hidden = true;
      try { await passkeyRegister(e.target.name.value.trim()); location.replace('/'); }
      catch (x) { err.textContent = pkError(x); err.hidden = false; }
    };
  }
  $('#lg-cancel').onclick = async () => { await fetch('/auth/line/grant/cancel', { method: 'POST', credentials: 'same-origin' }).catch(() => {}); showSignedOut(); };
}

// ───────── 改善リクエスト(家族OSそのものへの要望。LINE の家庭秘書・MCP からも入る) ─────────
const FR_LABEL = { new: '受付', accepted: '対応する', doing: '対応中', done: '済み', declined: '見送り' };
async function viewFeedback(main) {
  main.innerHTML = `${pageHead('改善リクエスト', `${appName()}を「こうしてほしい」を集める場所です。LINE で「〇〇できるようにして」と頼んでも入ります`, '管理', addBtn('リクエスト', 'fr-box'))}
    <section class="fos-card fos-card--pad" id="fr-box" data-sheet hidden><form class="fos-form" id="fr-add">
      <label class="fos-field fos-field--wide"><span>ひとことで</span><input name="title" required maxlength="120" placeholder="例: タスクを担当ごとに見たい"></label>
      <label class="fos-field"><span>どの画面・機能</span><input name="area" maxlength="40" placeholder="タスク・アルバム など"></label>
      <label class="fos-field fos-field--full"><span>くわしく(困っていること・こうなってほしいこと)</span><textarea name="detail" rows="3" maxlength="4000"></textarea></label>
      <div class="fos-form__actions"><button class="fos-btn fos-btn--primary">リクエストを出す</button></div></form></section>
    <section class="fos-card fos-card--pad" id="fr-list"></section>`;
  const paint = async () => {
    const rows = await api('list_feature_requests', {});
    $('#fr-list').innerHTML = rows.length ? `<ul class="fos-plainlist">${rows.map((r) => `<li><div>
        <div class="fos-plainlist__meta"><strong>${esc(r.title)}</strong>${r.area ? `<span class="fos-badge">${esc(r.area)}</span>` : ''}<span class="fos-muted">${esc(r.requested_by ?? '')} · ${md(jstDay(r.created_at))}${r.via === 'line' ? ' · LINE から' : ''}</span></div>
        ${r.detail ? `<p class="fos-muted fos-pre">${esc(r.detail)}</p>` : ''}
        ${r.response ? `<p class="fos-fr__resp">返事: ${esc(r.response)}</p>` : ''}</div>
      ${state.isAdmin ? `<div class="fos-btnrow"><select class="fos-select--sm" data-fr="${r.id}" aria-label="状態">${Object.entries(FR_LABEL).map(([k, l]) => `<option value="${k}" ${k === r.status ? 'selected' : ''}>${l}</option>`).join('')}</select><button class="fos-btn fos-btn--ghost fos-btn--sm" data-fr-resp="${r.id}">返事</button></div>` : `<span class="fos-badge">${FR_LABEL[r.status]}</span>`}</li>`).join('')}</ul>`
      : emptyState('まだリクエストはありません');
  };
  $('#fr-list').addEventListener('change', async (e) => { const s = e.target.closest('[data-fr]'); if (!s) return; try { await api('update_feature_request', { id: +s.dataset.fr, status: s.value }); toast('変えました'); } catch (err) { toast(err.message, true); } });
  $('#fr-list').addEventListener('click', async (e) => { const b = e.target.closest('[data-fr-resp]'); if (!b) return; const t = await askText('返事'); if (t === null) return; try { await api('update_feature_request', { id: +b.dataset.frResp, response: t }); await paint(); } catch (err) { toast(err.message, true); } });
  onForm(main, '#fr-add', (v) => api('request_feature', v), paint);
  await paint();
}

// ───────── パスキー(WebAuthn) ─────────
const b64u = {
  enc(buf) { let s = ''; for (const x of new Uint8Array(buf)) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); },
  dec(str) { const t = str.replace(/-/g, '+').replace(/_/g, '/'); return Uint8Array.from(atob(t + '='.repeat((4 - (t.length % 4)) % 4)), (c) => c.charCodeAt(0)); },
};
const inLineApp = () => / Line\//i.test(navigator.userAgent);   // LINE アプリの中のブラウザ(パスキーが使えない)
const passkeySupported = () => !inLineApp() && !!(window.PublicKeyCredential && navigator.credentials?.create);
const LINE_NOTE = 'LINE アプリの中の画面ではパスキーを使えません。右上(または右下)のメニューから「ブラウザで開く」を選んで、Safari や Chrome で開いてください';
async function pkPost(path, body = {}) {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || `うまくいきませんでした(${res.status})`);
  return out;
}
async function passkeyLogin() {
  const o = await pkPost('/auth/passkey/login/options');
  const cred = await navigator.credentials.get({ publicKey: { challenge: b64u.dec(o.challenge), rpId: o.rpId, timeout: o.timeout, userVerification: o.userVerification } });
  const r = cred.response;
  await pkPost('/auth/passkey/login', {
    id: cred.id, clientDataJSON: b64u.enc(r.clientDataJSON), authenticatorData: b64u.enc(r.authenticatorData),
    signature: b64u.enc(r.signature), userHandle: r.userHandle ? b64u.enc(r.userHandle) : null,
  });
}
function deviceName() {
  const ua = navigator.userAgent;
  return /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Macintosh/.test(ua) ? (navigator.maxTouchPoints > 1 ? 'iPad' : 'Mac') : /Windows/.test(ua) ? 'Windows' : 'この端末';
}
async function passkeyRegister(name) {
  const o = await pkPost('/auth/passkey/register/options');
  const cred = await navigator.credentials.create({ publicKey: {
    ...o, challenge: b64u.dec(o.challenge), user: { ...o.user, id: b64u.dec(o.user.id) },
    excludeCredentials: o.excludeCredentials.map((c) => ({ ...c, id: b64u.dec(c.id) })),
  } });
  const r = cred.response;
  if (!r.getPublicKey || !r.getAuthenticatorData) throw new Error('このブラウザではパスキーを登録できません。新しい Safari か Chrome で試してください');
  const pub = r.getPublicKey();
  if (!pub) throw new Error('この端末の鍵の形には対応していません');
  await pkPost('/auth/passkey/register', {
    id: cred.id, clientDataJSON: b64u.enc(r.clientDataJSON), authenticatorData: b64u.enc(r.getAuthenticatorData()),
    publicKey: b64u.enc(pub), alg: r.getPublicKeyAlgorithm(), transports: r.getTransports ? r.getTransports() : [], name,
  });
}
const pkError = (e) => (e.name === 'InvalidStateError' ? 'この端末はもう登録されています' : e.name === 'NotAllowedError' ? 'キャンセルされました' : e.message);

// ───────── 通知とタイムラインの設定(本人の分だけ。src/prefs.ts) ─────────
async function viewNotify(main) {
  main.innerHTML = `${pageHead('通知とタイムライン', '何を知らせるか、タイムラインの「すべて」に何を出すかを、自分の分だけ選べます')}
    <section class="fos-card fos-card--pad" id="np-notify"></section>
    <section class="fos-card fos-card--pad" id="np-feed"></section>`;
  const p = await api('get_prefs', {});
  const levelSelect = (k) => `<select class="fos-select--sm" data-np-kind="${k.kind}" aria-label="${esc(k.label)}の通知">${p.levels.map((l) => `<option value="${l.level}" ${l.level === k.level ? 'selected' : ''}>${esc(l.label)}</option>`).join('')}</select>`;
  $('#np-notify').innerHTML = `<div class="fos-cardhead"><h2 class="fos-h3">通知</h2></div>
    <p class="fos-muted">「端末にも届ける」は、ベルに出し、通知を許可した端末にも届けます(端末の許可はベルの下から)。「ベルだけ」は画面のベルにだけ出します。</p>
    <ul class="fos-plainlist">${p.notify.map((k) => `<li><div><strong>${esc(k.label)}</strong><div class="fos-muted">${esc(k.note)}</div></div>${levelSelect(k)}</li>`).join('')}</ul>`;
  $('#np-feed').innerHTML = `<div class="fos-cardhead"><h2 class="fos-h3">タイムラインの「すべて」に出すもの</h2></div>
    <p class="fos-muted">外したものも、タイムラインのそのタブを選べば見られます。</p>
    <ul class="fos-plainlist">${p.feed.map((g) => `<li><label class="fos-field--check"><input type="checkbox" data-np-feed="${g.group}" ${g.show ? 'checked' : ''}><span>${esc(g.label)}</span></label></li>`).join('')}</ul>`;
  // #main は画面ごとに使い回すので、イベントは中の欄に付ける
  const onChange = async (e) => {
    const sel = e.target.closest('[data-np-kind]'), box = e.target.closest('[data-np-feed]');
    try {
      if (sel) { const r = await api('set_pref', { notify: sel.dataset.npKind, level: sel.value }); toast(`${r.label}にしました`); }
      if (box) { await api('set_pref', { feed: box.dataset.npFeed, show: box.checked }); toast(box.checked ? '「すべて」に出します' : '「すべて」に出さないようにしました'); }
    } catch (err) { toast(err.message, true); }
  };
  $('#np-notify').onchange = onChange;
  $('#np-feed').onchange = onChange;
}

async function viewSecurity(main) {
  main.innerHTML = `${pageHead('ログインと端末', 'パスキーを登録した端末は、ログインの画面から Face ID・Touch ID・指紋などで入れます')}
    <div id="lr-notice"></div>
    <section class="fos-card fos-card--pad" id="pk-box"></section>
    <section class="fos-card fos-card--pad" id="line-box" hidden></section>
    <section class="fos-card fos-card--pad"><div class="fos-cardhead"><h2 class="fos-h3">すべての端末からログアウト</h2></div>
      <p class="fos-muted">端末をなくしたときや、ほかの人に触られたかもしれないときに使います。この端末も含めて、ログインしているすべての端末から締め出します。パスキーはそのまま残るので、自分の端末からはまた入れます(なくした端末のパスキーは、上の一覧から消してください)。</p>
      <form method="post" action="/logout?all=1" id="logout-all"><button class="fos-btn" type="submit">すべての端末からログアウト</button></form></section>`;
  const box = $('#pk-box');
  $('#logout-all').onsubmit = async (e) => {
    e.preventDefault();
    if (await askConfirm('すべての端末からログアウトします。この端末も、もう一度ログインが要ります。よろしいですか？', 'ログアウトする')) e.target.submit();
  };
  // LINE ログイン(登録と入り直しだけ。src/line-login.ts)
  fetch('/auth/line/status', { credentials: 'same-origin' }).then((r) => r.json()).then((st) => {
    if (!st.enabled) return;
    const lb = $('#line-box'); if (!lb) return;
    lb.hidden = false;
    lb.innerHTML = `<div class="fos-cardhead"><h2 class="fos-h3">LINE</h2></div>
      ${st.linked ? '<p>LINE を結び付けてあります。パスキーをなくしたときは、ログインの画面の「LINE で登録・入り直し」から入り直せます(ほかの親の承認が要ります)。</p>'
        : '<p>LINE を結び付けると、パスキーをなくしたときに LINE で入り直せます(ほかの親の承認が要ります)。普段のログインには使いません。</p><a class="fos-btn" href="/auth/line/start?mode=link">LINE を結び付ける</a>'}`;
  }).catch(() => {});
  fetch('/api/line-recovery', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : [])).then((list) => {
    const waiting = list.filter((x) => !x.mine);
    if (waiting.length && $('#lr-notice')) $('#lr-notice').innerHTML = `<div class="fos-notice">${waiting.map((x) => esc(x.name)).join('、')}さんが LINE で入り直そうとしています。<a href="#/recovery">承認・却下する</a></div>`;
  }).catch(() => {});
  const paint = async () => {
    const list = await (await fetch('/auth/passkey/list', { credentials: 'same-origin' })).json();
    box.innerHTML = `
      <div class="fos-cardhead"><h2 class="fos-h3">パスキー(${list.length})</h2></div>
      ${list.length ? `<ul class="fos-plainlist">${list.map((p) => `<li><div><strong>${esc(p.name || 'パスキー')}</strong><div class="fos-muted">${jstDay(p.created_at).replace(/-/g, '/')} に登録${p.last_used_at ? ` · ${ago(isoUtc(p.last_used_at))}に使用` : ''}</div></div>
        <button class="fos-btn fos-btn--ghost" data-del="${esc(p.id)}" type="button">消す</button></li>`).join('')}</ul>` : emptyState('まだ登録した端末はありません')}
      ${passkeySupported() ? `<form class="fos-form fos-form--inline" id="pk-add"><input name="name" maxlength="40" value="${esc(deviceName())}" aria-label="端末の名前"><button class="fos-btn fos-btn--primary">この端末を登録する</button></form>
        <p class="fos-muted">iPhone や Mac で登録したパスキーは、iCloud キーチェーンで同じ Apple ID のほかの端末でも使えます。家族の端末は、それぞれの人がログインして登録してください。</p>`
        : `<div class="fos-notice">${inLineApp() ? LINE_NOTE : 'このブラウザはパスキーに対応していません'}</div>`}`;
    const f = $('#pk-add', box);
    if (f) f.onsubmit = async (e) => {
      e.preventDefault();
      try { await passkeyRegister(f.name.value.trim()); toast('この端末を登録しました'); await paint(); } catch (err) { toast(pkError(err), true); }
    };
    box.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => {
      if (!await askConfirm('このパスキーを消します。この端末ではパスキーでログインできなくなります。よろしいですか？')) return;
      try { await pkPost('/auth/passkey/delete', { id: b.dataset.del }); toast('消しました'); await paint(); } catch (err) { toast(err.message, true); }
    }));
  };
  await paint();
}

// LINE ログインでの入り直しの承認(親だけ。本人は承認できない。src/line-login.ts)
async function viewRecovery(main) {
  main.innerHTML = `${pageHead('入り直しの承認', 'パスキーをなくした家族が、LINE で入り直そうとしています。本人に確かめてから承認してください')}
    <section class="fos-card fos-card--pad" id="lr-box"></section>`;
  const box = $('#lr-box');
  const paint = async () => {
    const res = await fetch('/api/line-recovery', { credentials: 'same-origin' });
    const list = res.ok ? await res.json() : [];
    if (!res.ok) { box.innerHTML = `<div class="fos-notice">${res.status === 403 ? '入り直しを承認できるのは親だけです' : '読み込めませんでした'}</div>`; return; }
    box.innerHTML = list.length ? `<ul class="fos-plainlist">${list.map((x) => `<li><div><strong>${esc(x.name)}さん</strong>
        <div class="fos-muted">${esc(new Date(isoUtc(x.created_at)).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}に LINE で入りました${x.mine ? '。自分の入り直しは、ほかの親に承認してもらってください' : ''}</div></div>
        ${x.mine ? '' : `<span><button class="fos-btn fos-btn--primary" data-lr-ok="${x.id}" type="button">承認</button> <button class="fos-btn fos-btn--ghost" data-lr-ng="${x.id}" type="button">却下</button></span>`}</li>`).join('')}</ul>`
      : emptyState('承認を待っている入り直しはありません');
  };
  box.onclick = async (e) => {
    const ok = e.target.closest('[data-lr-ok]'), ng = e.target.closest('[data-lr-ng]');
    if (!ok && !ng) return;
    if (ok && !await askConfirm('本人に確かめましたか？ 承認すると、LINE で入った端末で30分のうちにパスキーを作れるようになります。', '承認する')) return;
    if (ng && !await askConfirm('却下します。本人でなければ、LINE のアカウントが乗っ取られていないか確かめてください。', '却下する')) return;
    try { await apiJSON('POST', '/api/line-recovery', { id: Number((ok ?? ng).dataset[ok ? 'lrOk' : 'lrNg']), approve: !!ok }); toast(ok ? '承認しました' : '却下しました'); await paint(); }
    catch (err) { toast(err.message, true); }
  };
  await paint();
}

// LINE のリンクでログインしてきた人に、1回だけパスキーの登録をすすめる
async function passkeyPrompt(anchor) {
  if (localStorage.getItem('fos-pk-prompt') === 'done') return;
  await state.demoReady?.catch(() => {});
  if (document.documentElement.dataset.demo === 'on') return;   // デモ中は出さない(本当のアカウントに登録してしまうので)
  if (inLineApp()) {   // LINE の中で開いているときは、ブラウザで開き直すよう案内する
    const el = document.createElement('section');
    el.className = 'fos-card fos-card--pad fos-passkey-prompt';
    el.innerHTML = `<p><strong>次からは Face ID などでログイン</strong><br><span class="fos-muted">${LINE_NOTE}。開いた先でこの端末を登録できます</span></p>`;
    anchor.before(el);
    return;
  }
  if (!passkeySupported()) return;
  const list = await (await fetch('/auth/passkey/list', { credentials: 'same-origin' })).json().catch(() => null);
  if (!Array.isArray(list) || list.length) return;
  const el = document.createElement('section');
  el.className = 'fos-card fos-card--pad fos-passkey-prompt';
  el.innerHTML = `<p><strong>次からは Face ID などでログイン</strong><br><span class="fos-muted">この端末をパスキーに登録すると、LINE でリンクをもらわなくても入れます</span></p>
    <button class="fos-btn fos-btn--primary" type="button" data-pk="add">この端末を登録する</button><button class="fos-btn fos-btn--ghost" type="button" data-pk="later">あとで</button>`;
  anchor.before(el);
  el.onclick = async (e) => {
    const b = e.target.closest('[data-pk]'); if (!b) return;
    if (b.dataset.pk === 'later') { localStorage.setItem('fos-pk-prompt', 'done'); el.remove(); return; }
    try { await passkeyRegister(deviceName()); localStorage.setItem('fos-pk-prompt', 'done'); el.remove(); toast('この端末を登録しました。次からはパスキーでログインできます'); }
    catch (err) { toast(pkError(err), true); }
  };
}

// ───────── 全体の検索(src/search.ts の search_all) ─────────
// 上のバーの虫めがね・⌘K(Ctrl+K)・「/」で開く。種類ごとに5件まで出し、「もっと見る」でその種類を20件まで
const SEARCH_ICON = 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5 20 20';
const SEARCH_KIND_ICON = {
  tasks: 'M7 4.5h10a2.5 2.5 0 0 1 2.5 2.5v10a2.5 2.5 0 0 1-2.5 2.5H7A2.5 2.5 0 0 1 4.5 17V7A2.5 2.5 0 0 1 7 4.5zm1.5 7.5 2.5 2.5 4.5-5',
  documents: 'M7 3.5h7l4 4v13H7zM14 3.5v4h4',
  events: 'M6.5 5.5h11a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-10a2 2 0 0 1 2-2zM4.5 10h15M9 3.5v4M15 3.5v4',
  insights: 'M12 3.5l1.9 4.6 4.6 1.9-4.6 1.9L12 16.5l-1.9-4.6L5.5 10l4.6-1.9zM18.5 15l.8 1.9 1.9.8-1.9.8-.8 1.9-.8-1.9-1.9-.8 1.9-.8z',
  mails: 'M5.5 5.5h13a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM4 7l8 6 8-6',
  contacts: 'M12 12a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM5 20c1.2-3.5 3.8-5 7-5s5.8 1.5 7 5',
  minutes: 'M5 5.5h14v10H9.5L5 19.5z',
  rules: 'M5.5 4.5h10a3 3 0 0 1 3 3v12h-10a3 3 0 0 1-3-3zM5.5 16.5a3 3 0 0 1 3-3h10',
  line: 'M4.5 11.5c0-3.9 3.4-7 7.5-7s7.5 3.1 7.5 7-3.4 7-7.5 7c-1 0-2-.2-2.9-.5L5 19.5l1-3.4c-1-1.3-1.5-2.9-1.5-4.6z',
  home: 'M4.5 10.5 12 4.5l7.5 6V19a1 1 0 0 1-1 1h-4v-5.5h-5V20h-4a1 1 0 0 1-1-1z',
  albums: 'M6 5h12a2.5 2.5 0 0 1 2.5 2.5v9A2.5 2.5 0 0 1 18 19H6a2.5 2.5 0 0 1-2.5-2.5v-9A2.5 2.5 0 0 1 6 5zM4 17l5-4.5 4 3.5 3-2.5 4 3.5',
  notes: 'M12 4.5a5.5 5.5 0 0 0-3 10.1V17h6v-2.4a5.5 5.5 0 0 0-3-10.1zM9.5 20h5',
};
const searchState = { q: '' };
function searchHit(kind, h) {
  const img = h.thumb ? `<img src="${photoSrc(h.thumb, true)}" alt="" loading="lazy">` : svg(SEARCH_KIND_ICON[kind] ?? SEARCH_ICON);
  return `<a class="fos-albumhit" href="${esc(h.route)}" data-kind="${esc(kind)}">
    <span class="fos-albumhit__img">${img}</span>
    <span class="fos-albumhit__text"><strong>${esc(h.title ?? '')}</strong>${h.sub ? `<span>${esc(h.sub)}</span>` : ''}${h.snippet ? `<span>${esc(h.snippet)}</span>` : ''}</span></a>`;
}
const searchGroup = (g) => `<section class="fos-card fos-card--pad fos-albumhits" data-group="${esc(g.kind)}"><h2 class="fos-h4">${esc(g.label)} <span class="fos-muted">${g.items.length}${g.more ? '+' : ''}件</span></h2>
  <div class="fos-albumhits__list">${g.items.map((h) => searchHit(g.kind, h)).join('')}</div>
  ${g.more ? `<div class="fos-form__actions"><button type="button" class="fos-btn fos-btn--ghost fos-btn--sm" data-search-more="${esc(g.kind)}">もっと見る</button></div>` : ''}</section>`;
async function viewSearch(main) {
  main.innerHTML = `${pageHead('検索', 'タスク・書類・予定・提案・メール・LINE・アルバムなどを、まとめて探します', '共通の機能')}
    <div class="fos-albumsearch"><span class="fos-albumsearch__icon">${svg(SEARCH_ICON)}</span><input type="search" id="search-q" placeholder="言葉で探す(空白で区切ると、すべてを含むもの)" autocomplete="off" enterkeyhint="search" aria-label="家族OS 全体を探す" value="${esc(searchState.q)}"></div>
    <div id="search-out"></div>`;
  const input = $('#search-q', main), out = $('#search-out', main);
  let seq = 0, timer;
  const load = async () => {
    const q = searchState.q.trim();
    if (!q) { out.innerHTML = emptyState('探したい言葉を入れてください'); return; }
    const my = ++seq;
    out.innerHTML = skel('rows', 3);
    let r; try { r = await api('search_all', { q }); } catch (err) { if (my === seq) out.innerHTML = `<div class="fos-notice fos-notice--error">${esc(err.message)}</div>`; return; }
    if (my !== seq) return;
    out.innerHTML = r.results.length ? r.results.map(searchGroup).join('') : emptyState(`「${q}」に当てはまるものはありません`);
  };
  input.addEventListener('input', () => { searchState.q = input.value; clearTimeout(timer); timer = setTimeout(load, 300); });
  out.addEventListener('click', async (e) => {
    const more = e.target.closest('[data-search-more]');
    if (more) {
      more.disabled = true;
      try {
        const r = await api('search_all', { q: searchState.q.trim(), kinds: [more.dataset.searchMore], limit: 20 });
        const g = r.results[0]; if (g) more.closest('[data-group]').outerHTML = searchGroup({ ...g, more: false });
      } catch (err) { more.disabled = false; toast(err.message, true); }
      return;
    }
    // LINE は1通ずつの画面がないので、会話の画面で同じ言葉を探した状態で開く
    const a = e.target.closest('a[data-kind="line"]'); if (a) lineState.q = searchState.q.trim();
  });
  input.focus();
  await load();
}
// ⌘K(Ctrl+K)、または書く欄の外で「/」を押すと検索を開く
document.addEventListener('keydown', (e) => {
  const typing = e.target.closest?.('input, textarea, select, [contenteditable="true"]');
  if (((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') || (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey)) {
    if (document.body.classList.contains('is-signed-out')) return;
    e.preventDefault();
    if (location.hash === '#/search') $('#search-q')?.focus(); else location.hash = '#/search';
  }
});

// ───────── ルーティング ─────────
const routes = {
  search: viewSearch,
  '': viewHome,
  tasks: viewTasks,
  calendar: viewCalendar,
  meetings: viewMeetings,
  documents: viewDocuments,
  requests: viewRequests,
  rules: viewRules,
  mail: viewMail,
  line: viewLine,
  routines: viewRoutines,
  baby: viewBaby,
  calendars: viewCalendars,
  family: viewFamily,
  brand: viewBrand,
  context: viewContext,
  security: viewSecurity,
  recovery: viewRecovery,
  notify: viewNotify,
  feedback: viewFeedback,
};
let routeSeq = 0;
async function route() {
  const seq = ++routeSeq;
  const path = location.hash.replace(/^#\/?/, '');
  const [head, arg] = path.split('/');
  // 育児記録: #/baby/<タブ>。タブのない #/baby は、前に開いていたタブ
  if (head === 'baby' && BABY_TABS.some(([k]) => k === arg)) babyState.tab = arg;
  // 知らせから開く育児日記: #/baby/day/<日付>/<子の名前>
  if (head === 'baby') {
    const [, , d, who] = path.split('/');
    if (/^\d{4}-\d{2}-\d{2}$/.test(d ?? '') && d <= today()) babyState.day = d;
    const kid = who && decodeURIComponent(who);
    if (kid && state.ctx?.family.some((f) => f.role === '子' && f.name === kid)) babyState.member = kid;
  }
  markNav(path === '' ? 'home' : head === 'albums' ? 'albums' : head === 'routines' ? 'routines' : head === 'documents' ? 'documents' : head === 'finance' ? `finance/${arg || 'pl'}` : head === 'baby' ? `baby/${babyState.tab}` : path);
  const main = $('#main');
  document.title = appName();   // 書類の画面などは、開いたものの名前に変える
  const stopSkel = watchSkeletons(main);
  main.innerHTML = skel('page');
  try {
    if (head === 'dept' && deptByKey(arg)) await viewDept(main, deptByKey(arg));
    else if (head === 'finance') await viewFinance(main, arg || 'pl');
    else if (head === 'routines') await viewRoutines(main, arg);
    else if (head === 'insights' && /^\d+$/.test(arg ?? '')) await viewInsight(main, Number(arg));
    else if (head === 'tasks' && /^\d+$/.test(arg ?? '')) { await viewTasks(main); if (seq === routeSeq) openTaskPanel(Number(arg), () => { if (location.hash === `#/tasks/${arg}`) history.replaceState(null, '', '#/tasks'); }); }
    else if (head === 'albums' && /^\d+$/.test(arg ?? '')) await viewAlbum(main, Number(arg), Number(path.split('/')[2]) || null);
    else if (head === 'albums') await viewAlbums(main);
    else if (head === 'documents' && /^\d+$/.test(arg ?? '')) await viewDocument(main, Number(arg), Number(path.split('/')[2]) || null);
    else if (head === 'mail' && arg === 'poppins') { await viewMail(main); if (seq === routeSeq) $('#mail-poppins')?.click(); }
    else if (head === 'mail' && /^\d+$/.test(arg ?? '')) await viewMail(main, Number(arg));
    else await (routes[head] ?? viewHome)(main);
  } catch (e) {
    if (seq !== routeSeq) return;   // もう次の画面に移っている
    if (!document.body.classList.contains('is-signed-out')) main.innerHTML = `<div class="fos-notice fos-notice--error">${esc(e.message)}</div>`;
  } finally { stopSkel(); }
  if (seq !== routeSeq) return;
  main.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

// ───────── ホーム(タイムライン) ─────────
const FEED_TABS = [
  { kind: 'all', label: 'すべて' },
  { kind: 'insights', label: '提案' },
  { kind: 'tasks', label: 'タスク' },
  { kind: 'events', label: '予定' },
  { kind: 'records', label: '記録' },
  { kind: 'album', label: 'アルバム' },
  { kind: 'family', label: '会議・申請' },
  { kind: 'mail', label: 'メール' },
];

const REPEAT_LABEL = { daily: '毎日', weekly: '毎週', biweekly: '2週ごと', monthly: '毎月', quarterly: '3か月ごと', yearly: '毎年' };
const KIND_LABEL = { research: '調べたこと', proposal: '提案', reminder: 'リマインド', report: 'レポート' };
const CADENCE_LABEL = { daily: '毎日', weekly: '毎週', biweekly: '2週ごと', monthly: '毎月', quarterly: '3か月ごと' };

// 提案の画像(出典のページの代表の画像。なければ消える)
const insightImg = (id, cls = 'fos-icard__img') => `<div class="${cls}"><img src="/api/insights/${id}/image" alt="" loading="lazy" data-gone="parent"></div>`;
// アルバムの写真を小さく並べる(押すとその写真を開く)。ホームの「1年前の今日」と、写真を付けた提案(思い出)で使う
const memoryTiles = (photos) => `<div class="fos-memories__grid">${photos.slice(0, 6).map((p) => `<a class="fos-tile" href="#/albums/${p.album_id}/${p.id}" aria-label="${esc(p.album_title)}の${p.kind === 'video' ? '動画' : '写真'}">
        ${p.has_thumb ? `<img src="${photoSrc(p.id, true)}" alt="" loading="lazy">` : `<span class="fos-tile__ph">${svg(p.kind === 'video' ? PLAY : 'M4 6.5h16v11H4zM4 15l4.5-4 3.5 3 3-2.5L20 15')}</span>`}
        ${p.kind === 'video' ? `<span class="fos-tile__video">${svg(PLAY)}</span>` : ''}
      </a>`).join('')}</div>`;
const insightMini = (iid) => `<a class="fos-imini" href="#/insights/${iid}">${insightImg(iid, 'fos-imini__img')}<span>提案から</span></a>`;
// 次に話すこと(議題)の一覧。提案から入れたものには、提案の小さなカードを付ける
const fromInsightId = (src) => Number(String(src ?? '').match(/^insight:(\d+)$/)?.[1]) || null;
const topicList = (items) => items.length ? `<ul class="fos-plainlist">${items.map((x) => { const iid = fromInsightId(x.source); return `<li><div>${deptChip(x.department)}${iid ? `<div class="fos-topic">${insightMini(iid)}<p>${esc(x.content)}</p></div>` : `<p>${esc(x.content)}</p>`}${x.by ? `<span class="fos-muted">${esc(x.by)}が入れた</span>` : ''}</div><button class="fos-btn fos-btn--ghost fos-btn--sm" data-close="${x.id}">話し終えた</button></li>`; }).join('')}</ul>` : emptyState('議題はありません');
const siteOf = (links) => { try { return new URL((Array.isArray(links) ? links : JSON.parse(links || '[]'))[0]?.url).hostname.replace(/^www\./, ''); } catch { return ''; } };
// ───────── 提案のアクション(残す・タスクにする・会議で話す・いらない) ─────────
// 「いらない」の理由を1タップで(選ばなくてもよい)。理由で、家庭秘書が次にすることが変わる(テーマごと避けるのは「このテーマ自体いらない」だけ)
const DISMISS_CHOICES = [
  ['known', 'もう知っている・済んだ', '同じ話をくり返さない'],
  ['timing', '今は時期じゃない', 'しばらくしたら、また出す'],
  ['quality', '中身が浅い・まちがい', 'テーマはそのまま、調べ方を良くする'],
  ['topic', 'このテーマ自体いらない', 'このテーマは出さない'],
  ['other', 'その他', ''],
];
function askDismiss() {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'fos-modal';
    dlg.innerHTML = `<form method="dialog" class="fos-form fos-form--modal">
      <p class="fos-field--full fos-askmsg">この提案を「いらない」にします。タイムラインと部門のページから消えます。<br><span class="fos-muted">よければ理由を選んでください(選ばなくても大丈夫です)。</span></p>
      <div class="fos-field--full fos-dismiss">${DISMISS_CHOICES.map(([v, label, note]) => `<label class="fos-dismiss__opt"><input type="radio" name="reason" value="${v}"><span><strong>${esc(label)}</strong>${note ? `<small>${esc(note)}</small>` : ''}</span></label>`).join('')}</div>
      <label class="fos-field fos-field--full"><span>ひとこと(任意)</span><input name="note" maxlength="300" placeholder="例: 保育園の情報はもう十分"></label>
      <div class="fos-form__actions fos-field--full"><button class="fos-btn fos-btn--ghost" value="" formnovalidate>やめる</button><button class="fos-btn fos-btn--primary" value="ok">いらないにする</button></div>
    </form>`;
    document.body.appendChild(dlg);
    dlg.showModal();
    dlg.addEventListener('close', () => {
      const f = dlg.querySelector('form');
      const out = dlg.returnValue === 'ok' ? { ...(f.reason.value ? { reason: f.reason.value } : {}), ...(f.note.value.trim() ? { note: f.note.value.trim() } : {}) } : null;
      dlg.remove(); resolve(out);
    });
  });
}
const iaState = (x) => {
  if (typeof x === 'string') { const [sv, t, m] = x.split(','); return { saved: sv === '1', task: +t || null, meeting: +m || null }; }
  return { saved: !!x.saved_at, task: x.task_id || null, meeting: x.meeting_item_id || null };
};
function iaBar(id, st, x = false) {
  if (x) return iaBarX(id, st);
  const b = (act, on, label, onLabel, icon) => `<button type="button" class="fos-iabtn ${on ? 'is-on' : ''}" data-ia="${act}" data-ia-id="${id}" ${on && act !== 'unsave' && act !== 'untask' && act !== 'unmeeting' ? 'disabled' : ''}${on && (act === 'unsave' || act === 'untask' || act === 'unmeeting') ? ' title="もう一度押すと取り消します"' : ''}>${svg(icon)}${on ? onLabel : label}</button>`;
  return `<div class="fos-iabar" data-ia-bar="${id}" data-ia-st="${st.saved ? 1 : 0},${st.task ?? ''},${st.meeting ?? ''}">
    ${b(st.saved ? 'unsave' : 'save', st.saved, '残す', '残した', 'M7 4.5h10v15l-5-3.5-5 3.5z')}
    ${b(st.task ? 'untask' : 'task', st.task, 'タスクにする', 'タスクにした', 'm6 12.5 4 4 8-9')}
    ${b(st.meeting ? 'unmeeting' : 'meeting', st.meeting, '会議で話す', '会議に入れた', 'M5 5.5h14v10H10l-4 3.5v-3.5H5z')}
    ${state.isParent ? b('dismiss', false, 'いらない', '', 'M7 7l10 10M17 7 7 17') : ''}
  </div>`;
}
// タイムライン用: X の投稿の下の段のように、アイコンだけを並べる(コメント・いいねと同じ段に入る)
const IA_X = {
  task: 'M5 5h14v14H5zM8.5 12.2l2.4 2.4 4.6-5',
  meeting: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3.5 19c.6-3 2.8-5 5.5-5s4.9 2 5.5 5M16 11a2.5 2.5 0 1 0 0-5M17.5 14c2 .5 3.3 2.3 3.7 5',
  save: 'M7 4.5h10v15l-5-3.5-5 3.5z',
  dismiss: 'M3.5 3.5l17 17M10.4 6.2A9 9 0 0 1 12 6c5 0 8.5 4.5 9.5 6-.5.8-1.4 2-2.8 3.2M6.6 7.7C4.6 9 3.2 10.8 2.5 12c1 1.5 4.5 6 9.5 6 1.6 0 3.1-.5 4.4-1.2M9.9 9.9a3 3 0 0 0 4.2 4.2',
};
function iaBarX(id, st) {
  const b = (act, on, kind, label, onLabel) => `<button type="button" class="fos-post__cbtn fos-post__cbtn--${kind} ${on ? 'is-on' : ''}" data-ia="${act}" data-ia-id="${id}" aria-label="${on ? onLabel : label}" title="${on ? `${onLabel}(もう一度押すと取り消します)` : label}">${svg(IA_X[kind])}</button>`;
  return `<span class="fos-post__ia" data-ia-bar="${id}" data-ia-x data-ia-st="${st.saved ? 1 : 0},${st.task ?? ''},${st.meeting ?? ''}">${
    b(st.task ? 'untask' : 'task', st.task, 'task', 'タスクにする', 'タスクにした')}${
    b(st.meeting ? 'unmeeting' : 'meeting', st.meeting, 'meeting', '会議で話す', '会議に入れた')}${
    b(st.saved ? 'unsave' : 'save', st.saved, 'save', '残す', '残した')}${
    state.isParent ? b('dismiss', false, 'dismiss', 'いらない(似た調べ物を減らす)', '') : ''}</span>`;
}
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-ia]'); if (!btn) return;
  e.preventDefault(); e.stopPropagation();
  const id = +btn.dataset.iaId, act = btn.dataset.ia, bar = btn.closest('[data-ia-bar]');
  let extra = {};
  if (act === 'dismiss') { const d = await askDismiss(); if (!d) return; extra = d; }
  btn.disabled = true;
  try {
    const r = await api('act_on_insight', { id, action: act, ...extra });
    const st = iaState(bar?.dataset.iaSt ?? '0,,');
    if (act === 'save') { st.saved = true; toast(r.image_saved ? '残しました(画像も保存しました)' : '残しました'); }
    if (act === 'unsave') { st.saved = false; toast('残すのをやめました'); }
    if (act === 'task') { st.task = r.task_id; toast('タスクにしました(担当は自分)。もう一度押すと取り消せます'); }
    if (act === 'untask') { st.task = null; toast(r.cancelled_task_id ? 'タスクにしたのを取り消しました' : '取り消しました'); }
    if (act === 'meeting') { st.meeting = r.meeting_item_id; toast('家族会議の「次に話すこと」に入れました。もう一度押すと取り消せます'); }
    if (act === 'unmeeting') { st.meeting = null; toast('会議に入れたのを取り消しました'); }
    if (act === 'dismiss') {
      toast('いらないにしました');
      const card = btn.closest('[data-ia-card], .fos-post');
      if (card) card.remove(); else if (location.hash.startsWith('#/insights/')) history.back();
      return;
    }
    if (bar) bar.outerHTML = iaBar(id, st, bar.hasAttribute('data-ia-x'));
  } catch (err) { btn.disabled = false; toast(err.message, true); }
});
async function viewInsight(main, id) {
  const x = await api('get_insight', { id });
  const links = x.links ?? [], src = links.find((l) => l.url);
  main.innerHTML = `
    <article class="fos-insightpage">
      <p class="fos-eyebrow"><a href="#/dept/${x.dept_key}">${esc(x.department)}</a> › 提案</p>
      ${x.photos?.length ? '' : insightImg(x.id, 'fos-insightpage__img')}
      <div class="fos-insight__meta"><span class="fos-badge">${KIND_LABEL[x.kind] ?? '提案'}</span>${x.routine ? `<span>${esc(x.routine)}</span>` : ''}<span>${md(jstDay(x.created_at))}</span>${x.saved_at ? `<span>${esc(x.saved_by ?? '')}が残した</span>` : ''}</div>
      <h1 class="fos-h1 fos-insightpage__title">${esc(x.title)}</h1>
      ${x.status === 'archived' ? `<div class="fos-notice">「いらない」にした提案です。${x.can_dismiss ? '<button class="fos-linkbtn" data-ia="restore" data-ia-id="' + x.id + '">戻す</button>' : ''}</div>` : ''}
      <p class="fos-insightpage__lead">${esc(x.summary)}</p>
      <div class="fos-insightpage__actions">${src ? `<a class="fos-btn fos-btn--primary" href="${esc(src.url)}" target="_blank" rel="noopener noreferrer">${x.format === 'menu' ? 'チラシを開く' : '元の記事を開く'}${svg('M14 5h5v5M19 5l-8 8M17 14v5H5V7h5')}</a>` : ''}${iaBar(x.id, iaState(x))}</div>
      ${x.photos?.length ? memoryTiles(x.photos) : ''}
      ${x.format === 'menu' && x.data ? menuView(x) : x.body ? `<div class="fos-md fos-insightpage__body">${mdLite(x.body)}</div>` : ''}
      ${links.length ? `<h2 class="fos-h3">出典</h2><ul class="fos-insight__links">${links.map((l) => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.title || l.url)}</a> <span class="fos-muted">${esc(siteOf([l]))}</span></li>`).join('')}</ul>` : ''}
      <section class="fos-insightpage__comments" id="i-comments"></section>
    </article>`;
  // コメント: 書いたらこの欄だけ描き直す
  const box = $('#i-comments', main);
  const paint = (cs) => {
    box.innerHTML = `<h2 class="fos-h3">コメント${cs.length ? ` <span class="fos-muted">${cs.length}</span>` : ''}</h2>
      ${cs.length ? `<ul class="fos-panel__comments">${cs.map((c) => `<li><div class="fos-panel__cmeta"><strong>${esc(c.by ?? '')}</strong><span class="fos-muted">${jstStamp(c.created_at)}</span></div>${richText(c.body)}</li>`).join('')}</ul>` : ''}
      <form class="fos-panel__cform" data-i-comment><textarea name="body" rows="2" required placeholder="コメントを書く(感想・疑問・決めたことなど)"></textarea>
        <div class="fos-form__actions"><button class="fos-btn fos-btn--primary fos-btn--sm">コメントする</button></div></form>`;
    const form = box.querySelector('[data-i-comment]');
    wireMention(form.body);
    form.onsubmit = async (e) => {
      e.preventDefault();
      const body = form.body.value.trim(); if (!body) return;
      const btn = form.querySelector('button'); btn.disabled = true;
      try { await api('add_insight_comment', { id, body }); toast('コメントしました'); paint((await api('get_insight', { id })).comments ?? []); }
      catch (err) { btn.disabled = false; toast(err.message, true); }
    };
  };
  paint(x.comments ?? []);
  if (x.format === 'menu' && x.data) wireMenu(main, x);
}
// DB の日時(日本時間の RFC 3339。古い UTC の 'YYYY-MM-DD HH:MM:SS' も)を日本時間の 'YYYY/MM/DD HH:MM' で出す
const jstStamp = (s) => {
  if (!s) return '';
  const d = new Date(/[TZ]/.test(s) ? s : `${s.replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) return s;
  return new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ').replace(/-/g, '/');
};
const cmtBadge = (n, id) => n ? `<a class="fos-insight__cmt" href="#/insights/${id}">${svg('M5 5.5h14v10H10l-4 3.5v-3.5H5z')}${n}</a>` : '';

// 部門のページの上の段に並べる、短いカード。サムネ・題・一行の中身だけを出し、要点と操作(残す・タスクにする…)は「ひらく」に畳む
function insightCardCompact(x) {
  const links = Array.isArray(x.links) ? x.links : [];
  const t = today();
  let sub = esc(x.summary);
  if (x.format === 'menu' && x.data?.days?.length) {
    const days = x.data.days, cur = days.find((d) => d.date >= t) ?? days[days.length - 1];
    const k = dayOf(cur.date);
    const c = menuCost(x.data);
    sub = `<strong>${cur.date === t ? '今日' : `${k.m}/${k.d}(${k.w})`}</strong> ${esc(cur.main)} <span class="fos-muted">· ${days.length}日分${c ? ` · ${yenK(c.total)}` : ''}</span>`;
  }
  return `<article class="fos-icompact" data-ia-card>
    <a class="fos-icompact__link" href="#/insights/${x.id}">
      ${insightImg(x.id, 'fos-icompact__thumb')}
      <div class="fos-icompact__text">
        <div class="fos-insight__meta"><span class="fos-badge">${KIND_LABEL[x.kind] ?? '提案'}</span><span>${md(jstDay(x.created_at))}</span>${x.comments ? `<span>${svg('M5 5.5h14v10H10l-4 3.5v-3.5H5z')}${x.comments}</span>` : ''}</div>
        <h3 class="fos-icompact__title">${esc(x.title)}</h3>
        <p class="fos-icompact__sub">${sub}</p>
      </div>
    </a>
    <details class="fos-icompact__more"><summary>ひらく</summary>
      ${x.format === 'menu' && x.data?.days ? menuStrip(x) : `<p class="fos-icompact__summary">${esc(x.summary)}</p>${links.length ? `<ul class="fos-insight__links">${links.slice(0, 3).map((l) => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.title || l.url)}</a></li>`).join('')}</ul>` : ''}<a class="fos-link" href="#/insights/${x.id}">くわしく見る ›</a>`}
      ${iaBar(x.id, iaState(x))}
    </details>
  </article>`;
}

function insightCard(x) {
  const links = Array.isArray(x.links) ? x.links : [];
  return `<article class="fos-insight" data-ia-card>
    <a href="#/insights/${x.id}" class="fos-insight__imglink">${insightImg(x.id, 'fos-insight__img')}</a>
    <div class="fos-insight__meta"><span class="fos-badge">${KIND_LABEL[x.kind] ?? '提案'}</span>${x.routine ? `<span>${esc(x.routine)}</span>` : ''}<span>${md(jstDay(x.created_at))}</span>${cmtBadge(x.comments, x.id)}</div>
    <h3 class="fos-insight__title"><a href="#/insights/${x.id}">${esc(x.title)}</a></h3>
    ${x.format === 'menu' && x.data?.days ? menuStrip(x) : `<p class="fos-insight__summary">${esc(x.summary)}</p>`}
    ${iaBar(x.id, iaState(x))}
    ${x.format !== 'menu' && (x.body || links.length) ? `<details class="fos-insight__more"><summary>くわしく</summary>
      ${x.body ? `<div class="fos-insight__body">${esc(x.body)}</div>` : ''}
      ${links.length ? `<ul class="fos-insight__links">${links.map((l) => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.title || l.url)}</a></li>`).join('')}</ul>` : ''}
    </details>` : ''}
  </article>`;
}


// ───────── 献立の提案(format: menu)─────────
// data: { store, notes, days: [{ date, main, sides, tip, kid, minutes, sale }], shopping: [{ group, items: [{ name, qty, price, note, pal }] }] }
const WD = ['日', '月', '火', '水', '木', '金', '土'];
const dayOf = (d) => { const t = new Date(`${d}T00:00:00Z`); return { m: t.getUTCMonth() + 1, d: t.getUTCDate(), w: WD[t.getUTCDay()], sat: t.getUTCDay() === 6, sun: t.getUTCDay() === 0 }; };
// 献立の推定の金額(円)。total_cost がなければ買い物リストの cost を足す
const yenK = (n) => `約${Math.round(n).toLocaleString()}円`;
function menuCost(data) {
  const items = (data.shopping ?? []).flatMap((g) => g.items ?? []);
  const sum = items.reduce((t, it) => t + (Number(it.cost) || 0), 0);
  const total = Number(data.total_cost) || sum;
  return total > 0 ? { total, perDay: data.days?.length ? total / data.days.length : null } : null;
}
// カード: 日ごとの主菜を並べた短い一覧
function menuStrip(x) {
  const t = today();
  return `<ol class="fos-menustrip">${x.data.days.slice(0, 7).map((d) => { const k = dayOf(d.date); return `<li class="${d.date === t ? 'is-today' : d.date < t ? 'is-past' : ''}"><span class="fos-menustrip__day">${k.m}/${k.d}<small>${k.w}</small></span><span class="fos-menustrip__main">${esc(d.main)}</span></li>`; }).join('')}</ol>
    ${(() => { const c = menuCost(x.data); return c ? `<p class="fos-menustrip__cost">推定 <strong>${yenK(c.total)}</strong>${c.perDay ? ` <span class="fos-muted">(1日あたり${yenK(c.perDay)})</span>` : ''}</p>` : ''; })()}
    <a class="fos-link fos-menustrip__more" href="#/insights/${x.id}">献立と買い物リストを見る ›</a>`;
}
// くわしい画面: 今週の方針 → 日ごとの献立 → 買い物リスト
function menuView(x) {
  const data = x.data, t = today();
  const st = data.store;
  const days = data.days.map((d) => {
    const k = dayOf(d.date);
    return `<li class="fos-menuday ${d.date === t ? 'is-today' : d.date < t ? 'is-past' : ''}">
      <div class="fos-menuday__date ${k.sat ? 'is-sat' : k.sun ? 'is-sun' : ''}"><span>${k.m}/${k.d}</span><strong>${k.w}</strong>${d.date === t ? '<em>今日</em>' : ''}</div>
      <div class="fos-menuday__body">
        <h3 class="fos-menuday__main">${esc(d.main)}</h3>
        ${d.sides?.length ? `<p class="fos-menuday__sides">${d.sides.map(esc).join('<span>・</span>')}</p>` : ''}
        <div class="fos-menuday__tags">${d.cost ? `<span class="fos-tag">${yenK(d.cost)}</span>` : ''}${Number(d.minutes) > 0 ? `<span class="fos-tag">${svg('M12 7v5l3 2M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18z')}${Math.round(Number(d.minutes))}分</span>` : ''}${(d.sale ?? []).map((v) => `<span class="fos-tag fos-tag--sale">特売 ${esc(v)}</span>`).join('')}</div>
        ${d.tip ? `<p class="fos-menuday__tip">${esc(d.tip)}</p>` : ''}
        ${d.kid ? `<p class="fos-menuday__kid"><span>取り分け</span>${esc(d.kid)}</p>` : ''}
      </div></li>`;
  }).join('');
  const groups = (data.shopping ?? []).map((g, gi) => `<section class="fos-shop__group"><h3 class="fos-h4 fos-shop__ghead"><span>${esc(g.group ?? '')}</span>${(() => { const sub = (g.items ?? []).reduce((t, it) => t + (Number(it.cost) || 0), 0); return sub ? `<span class="fos-muted">${yenK(sub)}</span>` : ''; })()}</h3><ul class="fos-shop__list">${(g.items ?? []).map((it, ii) => `
      <li><label><input type="checkbox" data-shop="${gi}-${ii}"><span class="fos-shop__name">${esc(it.name)}${it.qty ? `<small>${esc(it.qty)}</small>` : ''}</span></label>
        <span class="fos-shop__meta">${it.cost ? `<span class="fos-shop__cost">${yenK(it.cost)}</span>` : ''}${it.price ? `<span class="fos-tag fos-tag--sale">${esc(it.price)}</span>` : ''}${it.pal ? '<span class="fos-tag">パルシステムでも可</span>' : ''}${it.note ? `<span class="fos-muted">${esc(it.note)}</span>` : ''}</span></li>`).join('')}</ul></section>`).join('');
  const cost = menuCost(data);
  return `<div class="fos-menu">
    ${cost ? `<div class="fos-menu__cost"><div><span>推定の材料費</span><strong>${yenK(cost.total)}</strong></div>${cost.perDay ? `<div><span>1日あたり</span><strong>${yenK(cost.perDay)}</strong></div>` : ''}<p class="fos-muted">特売はチラシの値段、それ以外はふだんの値段からの見積もり。家にある調味料は入っていません</p></div>` : ''}
    ${st ? `<a class="fos-menu__store" ${/^https:\/\//.test(st.url ?? '') ? `href="${esc(st.url)}" target="_blank" rel="noopener noreferrer"` : ''}>${svg('M4 7h16l-1.5 9h-13zM7 7l2-3h6l2 3M9 20h.01M16 20h.01')}<span><strong>${esc(st.name ?? '')}</strong>${st.flyer ? `<small>${esc(st.flyer)}</small>` : ''}</span></a>` : ''}
    ${data.notes?.length ? `<details class="fos-menu__notes"><summary>今週の方針(${data.notes.length})</summary><ul>${data.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></details>` : ''}
    <h2 class="fos-h3">日ごとの献立</h2><ol class="fos-menudays">${days}</ol>
    ${groups ? `<div class="fos-sechead fos-shop__head"><h2 class="fos-h3">買い物リスト</h2><button class="fos-btn fos-btn--ghost fos-btn--sm" data-shop-add>チェックしていないものを買い物リストに入れる</button></div><div class="fos-card fos-card--pad fos-shop">${groups}</div>` : ''}
    ${x.body ? `<details class="fos-menu__raw"><summary>元の文を見る</summary><div class="fos-md">${mdLite(x.body)}</div></details>` : ''}
  </div>`;
}
// 買い物リストのチェックはこの端末に覚える。まとめて家族OSの買い物リスト(暮らしのタスク)にも入れられる
function wireMenu(main, x) {
  const key = `fos-menu-${x.id}`;
  const saved = new Set(JSON.parse(localStorage.getItem(key) ?? '[]'));
  main.querySelectorAll('[data-shop]').forEach((c) => { c.checked = saved.has(c.dataset.shop); c.closest('li').classList.toggle('is-done', c.checked); });
  main.addEventListener('change', (e) => {
    const c = e.target.closest('[data-shop]'); if (!c) return;
    c.checked ? saved.add(c.dataset.shop) : saved.delete(c.dataset.shop);
    c.closest('li').classList.toggle('is-done', c.checked);
    localStorage.setItem(key, JSON.stringify([...saved]));
  });
  const btn = main.querySelector('[data-shop-add]');
  if (btn) btn.onclick = async () => {
    const items = [];
    (x.data.shopping ?? []).forEach((g, gi) => (g.items ?? []).forEach((it, ii) => { if (!saved.has(`${gi}-${ii}`)) items.push({ name: it.name, note: [it.qty, it.price ? `特売 ${it.price}` : ''].filter(Boolean).join(' ') || undefined }); }));
    if (!items.length) { toast('チェックしていないものはありません'); return; }
    btn.disabled = true;
    try { const r = await api('add_shopping', { items, store: x.data.store?.name?.split(/\s/)[0] }); toast(`買い物リストに入れました${Array.isArray(r.added) ? `(${r.added.length}件)` : ''}`); }
    catch (err) { toast(err.message, true); } finally { btn.disabled = false; }
  };
}

function feedItem(it) {
  const actor = it.actor ? esc(san(it.actor)) : '';
  const src = it.type === 'mail_received' || it.type === 'insight_posted' ? null : it.d4; // メールの d4 は期限らしい日付、提案の d4 は誰向けか
  // 提案から作ったタスク・議題は、取り込みではなく、提案の小さなカードを付けて出す
  const fromInsight = Number(String(src ?? '').match(/^insight:(\d+)$/)?.[1]) || null;
  // 「取り込み」の印は、外から取り込んだものだけに付ける(家族OSの中で作ったものには付けない)
  const srcText = String(src ?? '');
  const imported = fromInsight ? '' : srcText.startsWith('notion') ? 'Notionから取り込み' : srcText === 'mail' ? 'メールから' : srcText === 'grok' ? 'Grokから取り込み' : srcText === 'csv' ? 'CSVから取り込み' : '';
  let verb = '', title = esc(it.title), quote = '', action = '', tweet = '';
  switch (it.type) {
    case 'task_added':
      verb = actor ? `${actor}が${fromInsight ? '提案から' : ''}タスクを追加` : 'タスク';
      quote = [it.d1 && `期限 ${when(it.d1)}`, it.d2 && (it.actor && it.actor !== it.d2 ? `${actor}→${esc(it.d2)}に依頼` : `担当 ${esc(it.d2)}`), REPEAT_LABEL[it.d5] && `${REPEAT_LABEL[it.d5]}くり返し`].filter(Boolean).join(' · ');
      if (it.d3 === 'open') action = `<button class="fos-btn fos-btn--ghost fos-btn--sm" data-done="${it.id}">${svg('m6 12.5 4 4 8-9')}完了にする</button>`;
      else if (it.d3 === 'done') action = '<span class="fos-badge fos-badge--done">完了</span>';
      if (fromInsight) action = `${insightMini(fromInsight)}<div>${action}</div>`;
      break;
    case 'task_done': verb = `${actor || ''}完了しました`; quote = [it.d1 && `期限 ${when(it.d1)}`, REPEAT_LABEL[it.d4] && `${REPEAT_LABEL[it.d4]}くり返し · 次の回を作りました`].filter(Boolean).join(' · '); break;
    case 'event_added':
      verb = actor ? `${actor}が予定を追加` : '予定';
      quote = [when(it.d1), it.d2 && esc(it.d2), it.d3 && `送迎 ${esc(it.d3)}`].filter(Boolean).join(' · ');
      break;
    case 'meeting_decision': verb = '決めたこと'; quote = it.d1 ? `${md(it.d1)} に決定` : ''; break;
    case 'meeting_topic':
      verb = actor ? `${actor}が${fromInsight ? '提案を' : ''}次の家族会議の議題に追加` : '次に話すこと';
      title = `<a href="#/meetings">${esc(it.title)}</a>`;
      quote = it.d2 === 'closed' ? '話し終えた' : '';
      if (fromInsight) action = insightMini(fromInsight);
      break;
    case 'request_added': verb = `${actor}が申請`; quote = [yen(it.d1), { pending: '承認待ち', approved: '承認済み', rejected: '却下', withdrawn: '取り下げ' }[it.d2]].filter(Boolean).join(' · '); break;
    case 'request_decided': verb = `${actor}が${it.d2 === 'approved' ? '承認' : '却下'}`; quote = it.d3 ? `申請者 ${esc(it.d3)}さん` : ''; break;
    case 'rule_added': verb = it.d1 === 'procedure' ? '手順を追加' : 'ルールを追加'; break;
    case 'document_added': verb = '書類を登録'; quote = [it.d1 && `期限 ${md(it.d1)}`, it.d2 && `${esc(it.d2)}さんの書類`].filter(Boolean).join(' · '); break;
    case 'visit_logged': verb = `${actor}が通院を記録`; title = `${esc(it.d1)}: ${esc(it.title)}`; quote = [it.d2 && esc(it.d2), md(it.d3), it.d4 && `次回 ${md(it.d4)}`].filter(Boolean).join(' · '); break;
    case 'growth_logged': verb = `${actor}が成長を記録`; title = `${esc(it.title)}の身長・体重`; quote = [md(it.d1), it.d2 && `${it.d2}cm`, it.d3 && `${it.d3}kg`, it.d4 && `頭囲 ${it.d4}cm`].filter(Boolean).join(' · '); break;
    case 'gift_logged': verb = `${actor}が${it.d1 === 'received' ? 'いただきものを記録' : '贈り物を記録'}`; quote = [it.d2 && `${esc(it.d2)}さん`, it.d3 && esc(it.d3)].filter(Boolean).join(' · '); break;
    case 'baby_milestone': verb = `${esc(it.d1)}の「できた」`; title = `<a href="#/baby">${esc(it.title)}</a>`; quote = `${md(it.d2.slice(0, 10))} ${it.d2.slice(11, 16)} · ${actor}が記録`; break;
    case 'baby_diary': {
      // 日記の本文は題ではないので、ふつうの文の見た目(太字にしない・改行を残す)で出す
      verb = `${esc(it.d1)}の育児日記 · ${md(it.d2)}`; title = ''; tweet = esc(it.title ?? '');
      action = it.d3 ? `<a class="fos-postgrid fos-postgrid--1" href="#/baby"><span><img src="/api/photos/${it.d3}/file?v=thumb" alt="" loading="lazy" data-gone="self"></span></a>` : '';
      break;
    }
    case 'minutes_added': verb = `${actor}が議事録を追加`; title = `<a href="#/dept/management">${esc(it.title)}</a>`; quote = `${md(it.d1)} · 決めたこと ${it.d2}件 · タスク ${it.d3}件`; break;
    case 'goal_added': verb = `${actor}が${it.d2 === 'policy' ? '方針' : '目標'}を決定`; quote = [esc(it.d1), it.d3 && `達成の基準: ${esc(it.d3)}`].filter(Boolean).join(' · '); break;
    case 'insight_posted': {
      // 画像付きのカード(X のリンクのカードのように): 画像・題・要点・出典のサイト
      verb = `${KIND_LABEL[it.d2] ?? '提案'}${it.d3 ? ` · ${esc(it.d3)}` : ''}`;
      title = '';
      action = `<a class="fos-icard" href="#/insights/${it.id}">${insightImg(it.id)}<div class="fos-icard__body"><strong>${esc(it.title)}</strong><p>${esc(it.d1)}</p></div></a>`;
      break;
    }
    case 'photos_added': {
      verb = `${actor || ''}がアルバムに${it.d1}件追加`;
      title = `<a href="#/albums/${it.d3}">${esc(it.title)}</a>`;
      const ids = String(it.d2 || '').split(',').map(Number).sort((a, b) => b - a);
      const shown = ids.slice(0, 4);
      quote = '';
      action = `<a class="fos-postgrid fos-postgrid--${shown.length}" href="#/albums/${it.d3}">${shown.map((pid, k) => `<span><img src="/api/photos/${pid}/file?v=thumb" alt="" loading="lazy" data-gone="self">${k === 3 && ids.length > 4 ? `<em>+${ids.length - 4}</em>` : ''}</span>`).join('')}</a>`;
      break;
    }
    case 'album_created': verb = actor ? `${actor}がアルバムを作成` : 'アルバム'; title = `<a href="#/albums/${it.id}">${esc(it.title)}</a>`; quote = it.d1 ? md(it.d1) : ''; break;
    case 'photo_liked':
    case 'photo_commented': {
      // ツイートのように: コメントは本文、その下に写真、写真の下にアルバム名
      const liked = it.type === 'photo_liked';
      verb = liked ? `${actor}が${it.d3 && !String(actor).startsWith(it.d3) ? `${esc(it.d3)}さんの` : ''}写真にいいね` : `${actor}が写真にコメント`;
      title = '';
      tweet = liked ? '' : esc(it.d3);
      action = `<figure class="fos-postphoto"><a class="fos-postgrid fos-postgrid--1 fos-postgrid--photo" href="#/albums/${it.d2}/${it.d1}"><span><img src="/api/photos/${it.d1}/file?v=thumb" alt="" loading="lazy" data-gone="self">${liked ? `<em class="fos-postgrid__heart">${svg('M12 20s-7-4.3-7-9.5a4 4 0 0 1 7-2.6 4 4 0 0 1 7 2.6C19 15.7 12 20 12 20z')}</em>` : ''}</span></a>
        <figcaption><a href="#/albums/${it.d2}">${svg('M4 6.5h16v11H4zM4 15l4.5-4 3.5 3 3-2.5L20 15')}${esc(it.title)}</a></figcaption></figure>`;
      break;
    }
    case 'mail_received':
      verb = `メール · ${esc(it.d1)}${it.d3 === 'action' ? '<span class="fos-badge fos-badge--pending">要対応</span>' : ''}`;
      title = esc(it.title || '(件名なし)');
      quote = [it.d4 && `期限らしい日付 ${when(it.d4)}`, esc(it.d2)].filter(Boolean).join('<br>');
      action = mailActions(it.id, it.d3);
      break;
  }
  const dname = (deptByKey(it.dept)?.name ?? (it.type === 'mail_received' ? '未分類' : '家族')) + (it.type === 'insight_posted' ? ` · ${it.actor}` : '');
  // コメントの投稿で、いちばん新しいコメントがその投稿の本文なら、下に重ねて出さない
  const lr = (it.lr ?? (it.lc ? [it.lc] : [])).filter((c) => !(tweet && c.body && esc(c.body) === tweet));
  const replied = lr.length ? `<div class="fos-post__ctx">${svg(CMT_ICON)}${esc(san(lr[lr.length - 1].by ?? '家族'))}が返信しました</div>` : '';
  return postShell([{ type: it.type, id: it.id }], it.th, `
      ${replied}
      ${postSide(avatar(deptByKey(it.dept)?.name))}
      <div class="fos-post__body">
        <div class="fos-post__meta"><strong>${esc(dname)}</strong><span>· ${ago(it.at)}</span>${imported ? `<span class="fos-post__src">· ${imported}</span>` : ''}</div>
        <div class="fos-post__verb">${verb}</div>
        ${title ? `<p class="fos-post__title">${title}</p>` : ''}
        ${tweet ? `<p class="fos-post__tweet">${tweet}</p>` : ''}
        ${quote ? `<div class="fos-post__quote">${quote}</div>` : ''}
        ${action ? `<div class="fos-post__actions">${action}</div>` : ''}
        ${commentFoot(it.th, it.cc, it.lk, it.liked, it.type === 'insight_posted' ? iaBar(it.id, iaState(it.d5 ?? '0,,'), true) : '')}
      </div>
      ${replyBlock(it.th, it.cc, lr, tweet ? 1 : 0)}`);
}

// ───── タイムラインの投稿の外側: しまうボタンとスワイプ、コメント ─────
const CMT_ICON = 'M5 5.5h14v10H10l-4 3.5v-3.5H5z';
const ARCHIVE_ICON = 'M4 5h16v4H4zM6 9v10h12V9M10 13h4';
function postShell(items, th, inner) {
  return `<article class="fos-post${/class="fos-reply\b/.test(inner) ? ' has-replies' : ''}" data-items="${esc(JSON.stringify(items))}"${th ? ` data-th="${esc(th)}"` : ''}>
      <button class="fos-post__hide" data-hide aria-label="しまう" title="しまう(自分のタイムラインから外す)">${svg(ARCHIVE_ICON)}</button>
      ${inner}
    </article>`;
}
// いいねのハート(丸みのある形。タイムライン・アルバムの写真・拡大表示で同じものを使う)
const HEART = 'M12 20.3c-.3 0-.6-.1-.8-.3C6.7 16.3 3.5 13.3 3.5 9.4c0-2.7 2.1-4.8 4.7-4.8 1.5 0 2.9.7 3.8 1.9.9-1.2 2.3-1.9 3.8-1.9 2.6 0 4.7 2.1 4.7 4.8 0 3.9-3.2 6.9-7.7 10.6-.2.2-.5.3-.8.3z';
function commentFoot(th, cc, lk, liked, extra = '') {
  if (!th) return '';
  // X の投稿の下の段のように: アイコンと数だけ(コメント・いいね・提案ならタスク・会議・残す・いらない)
  return `<div class="fos-post__foot"><button class="fos-post__cbtn fos-post__cbtn--cmt" type="button" data-cmt aria-label="返信" title="返信">${svg(CMT_ICON)}<span>${cc || ''}</span></button><button class="fos-post__cbtn fos-post__like ${liked ? 'is-on' : ''}" type="button" data-like aria-pressed="${!!liked}" aria-label="いいね" title="いいね">${svg(HEART)}<span>${lk || ''}</span></button>${extra}</div>`;
}
// ───── 返信(コメント): X のスレッドのように、投稿のアイコンから縦の線でつないで下に並べる ─────
// 左の列(アイコンと、下の返信へつなぐ線)
const postSide = (av) => `<div class="fos-post__side">${av}<i class="fos-post__line"></i></div>`;
// 家族の丸いアイコン(名前の1文字目。色は家族ごと)
// 提案へのコメントに返信する AI(src/insight-reply.ts)。家族ではないので「さん」を付けない
const SECRETARY = '家庭秘書';
const san = (name) => (name === SECRETARY ? name : `${name}さん`);
const SECRETARY_ICON = 'M12 3.5l1.9 4.6 4.6 1.9-4.6 1.9L12 16.5l-1.9-4.6L5.5 10l4.6-1.9zM18.5 15l.8 1.9 1.9.8-1.9.8-.8 1.9-.8-1.9-1.9-.8 1.9-.8z';
// アイコンを入れた家族は、その画像(src/member-avatar.ts)
const memberAvatar = (name) => state.ctx?.family?.find((f) => f.name === name)?.avatar ?? null;
function personAv(name, cls = '') {
  const n = String(name ?? '').trim();
  const ch = (n.split(/\s+/).pop() || '?').slice(0, 1);
  if (n === SECRETARY) return `<span class="fos-pav fos-pav--ai ${cls}" aria-hidden="true">${svg(SECRETARY_ICON)}</span>`;
  const url = n ? memberAvatar(n) : null;
  return `<span class="fos-pav ${cls}${url ? ' has-img' : ''}" style="--av:${n ? memberColor(n) : '#8e8e93'}" aria-hidden="true">${url ? `<img src="${esc(url)}" alt="" loading="lazy" decoding="async">` : esc(ch)}</span>`;
}
const replyRow = (c) => `<div class="fos-reply">${personAv(c.by)}<div class="fos-reply__body">
    <div class="fos-post__meta"><strong>${esc(c.by ?? '家族')}</strong>${c.at ? `<span>· ${ago(isoUtc(c.at))}</span>` : ''}</div>
    <div class="fos-reply__text">${richText(c.body, true)}</div>${c.files?.length ? commentFiles(c.files) : ''}</div></div>`;
// 返信・メモに付けた写真・動画・ファイル(src/comment-files.ts)。写真は縮小画像で並べて押すと開き、動画はその場で再生、ほかは名前と大きさのボタン
const commentFileUrl = (f, v = '') => `/api/comment-files/${f.id}/file${v}`;
function commentFiles(files) {
  const media = files.filter((f) => f.kind !== 'file'), docs = files.filter((f) => f.kind === 'file');
  return `<div class="fos-cfiles">${media.map((f) => (f.kind === 'video'
    ? `<video class="fos-cfiles__media" src="${commentFileUrl(f, f.has_view ? '?v=view' : '')}"${f.has_thumb ? ` poster="${commentFileUrl(f, '?v=thumb')}"` : ''} controls preload="none" playsinline></video>`
    : `<a class="fos-cfiles__media" href="${commentFileUrl(f)}" target="_blank" rel="noopener"><img src="${commentFileUrl(f, f.has_thumb ? '?v=thumb' : '')}" alt="${esc(f.name)}" loading="lazy"></a>`)).join('')}
    ${docs.map((f) => `<a class="fos-btn fos-btn--ghost fos-btn--sm" href="${commentFileUrl(f)}" target="_blank" rel="noopener">${svg(CLIP_ICON)}${esc(f.name)}(${fmtBytes(f.size)})</a>`).join('')}</div>`;
}
const CLIP_ICON = 'M8 12.5l6-6a3 3 0 1 1 4.2 4.2l-7.4 7.4a5 5 0 0 1-7-7L11 4';
const COMMENT_FILE_MAX = 95 * 1024 * 1024;   // サーバー(src/comment-files.ts)の MAX_SIZE と同じ
// コメント欄に付いたファイルを、コメントの id ごとに
async function threadFiles(th) {
  const { files } = await getJSON(`/api/comment-files?th=${encodeURIComponent(th)}`).catch(() => ({ files: [] }));
  const by = new Map();
  for (const f of files) by.set(f.comment_id, [...(by.get(f.comment_id) ?? []), f]);
  return by;
}
// 書いたコメント(commentId)にファイルを付ける。写真・動画は画面で縮小画像を作って一緒に送る。1つずつ送り、送れなかったものは片づけて知らせる
async function sendCommentFiles(th, commentId, files, onStep) {
  let failed = 0;
  for (const [i, file] of files.entries()) {
    onStep?.(i + 1, files.length);
    const type = mediaTypeOf(file);
    const isVideo = type.startsWith('video/'), isImage = type.startsWith('image/');
    const meta = isVideo ? await videoMeta(file) : isImage ? await imageMeta(file) : {};
    let id = null;
    try {
      ({ id } = await apiJSON('POST', '/api/comment-files', { th, comment_id: commentId, file_name: file.name, content_type: type, size: file.size, width: meta.width, height: meta.height }));
      if (meta.thumb) await putBlob(`/api/comment-files/${id}/thumb`, meta.thumb, 'image/jpeg');
      await putBlob(`/api/comment-files/${id}/original`, file, type);
    } catch (err) {
      failed++;
      if (id) apiJSON('DELETE', `/api/comment-files/${id}`).catch(() => {});
      toast(`${file.name}: ${err.message}`, true);
    }
  }
  return failed;
}
// たたんでいるとき: 新しい返信を2つまで(古い順)。ほかにもあれば「返信をすべて見る」
// skip … 投稿の本文そのものがコメントのとき(提案へのコメントの投稿)、その分は数えない
function replyBlock(th, cc, lr, skip = 0) {
  if (!th) return '';
  const rest = cc - skip - lr.length;
  return `<div class="fos-post__replies"${lr.length ? ' data-cmt' : ''}>${lr.map(replyRow).join('')}${lr.length && rest > 0 ? `<button type="button" class="fos-reply fos-reply--more" data-cmt><span></span><span>返信をすべて見る(${cc - skip}件)</span></button>` : ''}</div>
    <div class="fos-post__thread" hidden></div>`;
}
// 連続したタスクの投稿(追加・完了)は1つにまとめ、1件1行で出す
function groupTasks(items) {
  const out = [];
  for (const it of items) {
    const isTask = it.type === 'task_added' || it.type === 'task_done';
    const last = out[out.length - 1];
    if (isTask && last && (last.type === 'task_group' || last.type === 'task_added' || last.type === 'task_done')) {
      if (last.type === 'task_group') last.items.push(it);
      else out[out.length - 1] = { type: 'task_group', at: last.at, items: [last, it] };
    } else out.push(it);
  }
  return out;
}
function taskGroupItem(g) {
  // 同じタスクの追加と完了がどちらも入っていたら、1行にする
  const rows = new Map();
  for (const it of g.items) {
    const r = rows.get(it.id) ?? { it, added: null, done: null };
    if (it.type === 'task_added') r.added = it; else r.done = it;
    rows.set(it.id, r);
  }
  const nAdd = g.items.filter((x) => x.type === 'task_added').length, nDone = g.items.length - nAdd;
  const depts = new Set(g.items.map((x) => x.dept));
  const dname = depts.size === 1 ? (deptByKey([...depts][0])?.name ?? '家族') : 'タスク';
  const li = [...rows.values()].map(({ it, added, done }) => {
    const base = done ?? added;
    const isDone = !!done || base.d3 === 'done';
    const req = added?.actor ?? done?.d5;   // 依頼した人(作った人)
    const asg = base.d2;
    const flow = req && asg && req !== asg ? `${esc(req)}→${esc(asg)}` : '';
    const who = done ? `${done.actor ? `${esc(done.actor)}さんが` : ''}完了${flow ? `(${flow}の依頼)` : ''}`
      : flow ? `${flow}に依頼` : `${added.actor ? `${esc(added.actor)}さんが` : ''}追加${asg ? ` · 担当 ${esc(asg)}` : ''}`;
    const meta = [who, base.d1 && `期限 ${when(base.d1)}`, ago(base.at)].filter(Boolean).join(' · ');
    return `<li class="fos-tline ${isDone ? 'is-done' : ''}">
        <span class="fos-tline__mark">${isDone ? svg('m6 12.5 4 4 8-9') : ''}</span>
        <div class="fos-tline__main"><button type="button" class="fos-tline__title" data-task-open="${it.id}">${esc(base.title)}</button><span class="fos-tline__meta">${meta}${base.cc ? ` · ${svg(CMT_ICON)}${base.cc}` : ''}</span></div>
        ${!isDone && base.d3 === 'open' ? `<button class="fos-btn fos-btn--ghost fos-btn--sm" data-done="${it.id}">完了</button>` : ''}
      </li>`;
  }).join('');
  return postShell(g.items.map((x) => ({ type: x.type, id: x.id })), null, `
      ${avatar(depts.size === 1 ? dname : null)}
      <div class="fos-post__body">
        <div class="fos-post__meta"><strong>${esc(dname)}</strong><span>· ${ago(g.at)}</span></div>
        <div class="fos-post__verb">タスク ${rows.size}件${nAdd ? ` · 追加 ${nAdd}` : ''}${nDone ? ` · 完了 ${nDone}` : ''}</div>
        <ul class="fos-tlines">${li}</ul>
      </div>`);
}
const renderFeed = (items) => groupTasks(items).map((x) => (x.type === 'task_group' ? taskGroupItem(x) : feedItem(x))).join('');

// いいね: 押すたびに1つ増える(取り消しはない)。数はその場で増やし、続けて押した分は止まってから1回にまとめて送る。
// key は投稿(th)ごと。send(n) は n 回分を送って { likes } を返す。done は送り終えた合計で画面を合わせる
const likeTaps = new Map();
function tapLike(key, b, send, done) {
  const st = likeTaps.get(key) ?? { n: 0, t: 0 };
  likeTaps.set(key, st);
  st.n++;
  const span = b.querySelector('span');
  span.textContent = (Number(span.textContent) || 0) + 1;
  b.classList.add('is-on'); b.setAttribute('aria-pressed', 'true');
  b.classList.remove('is-pop'); void b.offsetWidth; b.classList.add('is-pop');   // 押すたびにハートを弾ませる
  clearTimeout(st.t);
  st.t = setTimeout(async () => {
    const n = st.n; st.n = 0;
    try { const r = await send(n); if (!st.n) done(r.likes); }
    catch (err) { toast(err.message, true); if (!st.n) done(null, n); }
    finally { if (!st.n) likeTaps.delete(key); }
  }, 600);
}
function likePost(b) {
  const th = b.closest('.fos-post')?.dataset.th; if (!th) return;
  const span = b.querySelector('span');
  tapLike(th, b, (n) => apiJSON('POST', '/api/feed/like', { th, n }), (likes, failed) => {
    span.textContent = (likes ?? Math.max((Number(span.textContent) || 0) - failed, 0)) || '';
  });
}
// コメント欄(th)ごとに、読む・書く先を分ける
async function threadComments(th) {
  const [k, id] = [th.split(':')[0], Number(th.split(':').pop())];
  if (k === 'task') return (await api('get_task', { id })).comments ?? [];
  if (k === 'insight') return (await api('get_insight', { id })).comments ?? [];
  if (k === 'photo') return apiJSON('GET', `/api/photos/${id}/comments`);
  return (await getJSON(`/api/feed/comments?th=${encodeURIComponent(th)}`)).comments;
}
async function postThreadComment(th, body) {
  const [k, id] = [th.split(':')[0], Number(th.split(':').pop())];
  if (k === 'task') return api('add_task_comment', { id, body });
  if (k === 'insight') return api('add_insight_comment', { id, body });
  if (k === 'photo') return apiJSON('POST', `/api/photos/${id}/comments`, { body: body.slice(0, 500) });
  return apiJSON('POST', '/api/feed/comments', { th, body });
}
async function openThread(post) {
  const box = post.querySelector('.fos-post__thread');
  if (!box) return;
  const folded = post.querySelector('.fos-post__replies');
  if (!box.hidden) {
    box.hidden = true; folded?.removeAttribute('hidden');
    post.classList.toggle('has-replies', !!folded?.querySelector('.fos-reply'));
    return;
  }
  box.hidden = false;
  folded?.setAttribute('hidden', '');
  post.classList.add('has-replies');
  mountThread(box, post.dataset.th, {
    onCount: (n) => { const label = post.querySelector('.fos-post__cbtn--cmt span'); if (label) label.textContent = n || ''; if (folded) folded.innerHTML = ''; },
  });
}
// コメント欄(th)を box に描く(タイムラインの投稿・メールのメモ)。書くと、家庭秘書に返信を頼んだときは届くまで待つ
// placeholder・submit は欄の文言、onCount は書いたあとのコメントの数、focus は空のときに書く欄へ入るか
async function mountThread(box, th, { placeholder = '返信を書く', submit = '返信', onCount, focus = true } = {}) {
  box.innerHTML = skel('rows', 2);
  let files = new Map();   // コメントの id → 付いたファイル
  let picked = [];         // 書く欄で選んだ、まだ送っていないファイル
  const paint = (cs, waiting = false) => {
    box.innerHTML = `${cs.map((c) => replyRow({ by: c.by, body: c.body, at: c.created_at, files: files.get(c.id) })).join('')}
      ${waiting ? `<div class="fos-reply fos-reply--typing">${personAv(SECRETARY)}<div class="fos-reply__body"><div class="fos-post__meta"><strong>${SECRETARY}</strong></div><div class="fos-reply__text"><span class="fos-typing"><i></i><i></i><i></i></span><span class="fos-ai-text">返信を考えています</span></div></div></div>` : ''}
      <form class="fos-reply fos-reply--form">${personAv(state.ctx?.me?.name)}<div class="fos-reply__body fos-thread__form"><label class="fos-iconbtn fos-thread__attach" title="写真・動画・ファイルを付ける" aria-label="写真・動画・ファイルを付ける">${svg(CLIP_ICON)}<input type="file" multiple accept="image/*,video/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt" hidden></label><textarea name="body" rows="1" placeholder="${esc(placeholder)}"></textarea><button class="fos-btn fos-btn--primary fos-btn--sm">${esc(submit)}</button></div><div class="fos-thread__picked" hidden></div></form>`;
    const form = box.querySelector('form');
    const ta = form.body;
    // 付けるファイル: 選ぶと欄の下に名前を並べ、× で外せる。95MB を超えるものは選べない(長い動画はアルバムへ)
    const pickedBox = form.querySelector('.fos-thread__picked'), fileIn = form.querySelector('input[type="file"]');
    const showPicked = () => {
      pickedBox.hidden = !picked.length;
      pickedBox.innerHTML = picked.map((f, i) => `<span class="fos-chip"><span class="fos-thread__pname">${esc(f.name)}</span><span class="fos-chip__n">${fmtBytes(f.size)}</span><button type="button" data-unpick="${i}" aria-label="${esc(f.name)}を外す">${svg('M6 6l12 12M18 6 6 18')}</button></span>`).join('');
    };
    showPicked();
    fileIn.onchange = () => {
      for (const f of fileIn.files) {
        if (f.size > COMMENT_FILE_MAX) toast(`${f.name} は大きすぎます(1つ95MBまで。長い動画はアルバムに上げてください)`, true);
        else picked.push(f);
      }
      picked = picked.slice(0, 10);
      fileIn.value = '';
      showPicked();
    };
    pickedBox.onclick = (e) => { const b = e.target.closest('[data-unpick]'); if (b) { picked.splice(Number(b.dataset.unpick), 1); showPicked(); } };
    wireMention(ta);
    ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = `${ta.scrollHeight + ta.offsetHeight - ta.clientHeight}px`; });   // 枠線の分も足す(scrollHeight は枠線を含まない)
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) form.requestSubmit(); });
    form.onsubmit = async (e) => {
      e.preventDefault();
      const sendBtn = form.querySelector('button.fos-btn');
      let body = ta.value.trim();
      if (!body && !picked.length) return;
      // ファイルだけのときは、何を送ったかを本文にする(通知や家庭秘書にも伝わるように)
      if (!body) {
        const n = (k) => picked.filter((f) => mediaTypeOf(f).startsWith(k)).length;
        const [img, vid] = [n('image/'), n('video/')];
        body = [img && `写真${img}枚`, vid && `動画${vid}本`, picked.length - img - vid && `ファイル${picked.length - img - vid}つ`].filter(Boolean).join('・') + 'を送りました';
      }
      sendBtn.disabled = true;
      try {
        const res = await postThreadComment(th, body);
        if (picked.length && res?.id) {
          const label = sendBtn.textContent;
          await sendCommentFiles(th, res.id, picked, (i, n) => { sendBtn.textContent = `送信中 ${i}/${n}`; });
          sendBtn.textContent = label;
          picked = [];
        }
        const [next, fs] = await Promise.all([threadComments(th), threadFiles(th)]);
        files = fs;
        paint(next, !!res?.secretary);
        onCount?.(next.length);
        if (res?.secretary) waitSecretaryReply(th, next.length, async (cs) => { files = await threadFiles(th).catch(() => files); paint(cs); onCount?.(cs.length); }, () => box.isConnected && !box.hidden);
      } catch (err) { sendBtn.disabled = false; toast(err.message, true); }
    };
    if (!cs.length && focus) ta.focus();
  };
  try { const [cs, fs] = await Promise.all([threadComments(th), threadFiles(th)]); files = fs; paint(cs); } catch (err) { box.innerHTML = `<p class="fos-muted">${esc(err.message)}</p>`; }
}
// 家庭秘書に返信を頼んだあと、届くまで(長くて3分)ときどき見に行く。after は頼んだときのコメントの数、done は届いた(または待ちきった)ときの描き直し、alive は欄がまだ画面にあるか
function waitSecretaryReply(th, after, done, alive) {
  const until = Date.now() + 180000;
  const poll = async () => {
    if (!alive()) return;
    const cs = await threadComments(th).catch(() => null);
    if (!alive()) return;
    const got = cs && cs.slice(after).some((c) => c.by === SECRETARY);
    if (got || Date.now() > until) { if (cs) done(cs); return; }
    setTimeout(poll, 5000);
  };
  setTimeout(poll, 5000);
}
// タスクのコメント欄はアイコンも枝もない平らな並びなので、「考えています」もコメントと同じ形で出す(タイムラインの返信は mountThread の形)
const secretaryTypingItem = () => `<li class="fos-panel__typing fos-reply--typing"><div class="fos-panel__cmeta"><strong>${SECRETARY}</strong></div><div class="fos-reply__text"><span class="fos-typing"><i></i><i></i><i></i></span><span class="fos-ai-text">返信を考えています</span></div></li>`;
// サーバーの時刻を Date で読める形に(今は RFC 3339 のまま。古い「YYYY-MM-DD HH:MM:SS」の UTC も読む)
const isoUtc = (t) => (!t ? t : t.includes('T') ? t : `${t.replace(' ', 'T')}Z`);

// しまう: 自分のタイムラインから外す。すぐ下に「元に戻す」を出す
async function hidePost(post, reload) {
  const items = JSON.parse(post.dataset.items || '[]');
  post.style.height = `${post.offsetHeight}px`;
  post.classList.add('is-leaving');
  requestAnimationFrame(() => { post.style.height = '0px'; });
  setTimeout(() => post.remove(), 260);
  try { await apiJSON('POST', '/api/feed/hide', { items }); }
  catch (err) { toast(err.message, true); reload(); return; }
  const el = $('#toast');
  el.className = 'fos-toast';
  el.innerHTML = `<span>しまいました</span><button class="fos-toast__act" type="button">元に戻す</button>`;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 5000);
  el.querySelector('button').onclick = async () => {
    el.hidden = true;
    try { await apiJSON('POST', '/api/feed/hide', { items, undo: true }); reload(); } catch (err) { toast(err.message, true); }
  };
}
// スマホ: 投稿を左にスワイプしてしまう(縦のスクロールはじゃましない)
function wireSwipe(feed, reload) {
  let post = null, x0 = 0, y0 = 0, dx = 0, mode = null;
  feed.addEventListener('touchstart', (e) => {
    const p = e.target.closest('.fos-post');
    if (!p || e.target.closest('textarea, input, .fos-postgrid, .fos-icard')) { post = null; return; }
    post = p; x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; mode = null;
  }, { passive: true });
  feed.addEventListener('touchmove', (e) => {
    if (!post) return;
    const mx = e.touches[0].clientX - x0, my = e.touches[0].clientY - y0;
    if (!mode) { if (Math.abs(mx) < 8 && Math.abs(my) < 8) return; mode = Math.abs(mx) > Math.abs(my) * 1.3 && mx < 0 ? 'swipe' : 'scroll'; }
    if (mode !== 'swipe') return;
    dx = Math.min(0, mx);
    post.classList.add('is-swiping');
    post.style.transform = `translateX(${dx}px)`;
    post.style.setProperty('--swipe', String(Math.min(1, -dx / 110)));
  }, { passive: true });
  const end = () => {
    if (!post || mode !== 'swipe') { post = null; return; }
    const p = post; post = null;
    p.classList.remove('is-swiping');
    if (dx < -110) { p.style.transform = 'translateX(-100%)'; hidePost(p, reload); }
    else { p.style.transform = ''; p.style.removeProperty('--swipe'); }
  };
  feed.addEventListener('touchend', end);
  feed.addEventListener('touchcancel', end);
}

function mailActions(id, st) {
  if (st === 'task') return '<span class="fos-badge fos-badge--done">タスクにした</span>';
  if (st === 'done') return '<span class="fos-badge fos-badge--done">処理済み</span>';
  if (st === 'archived') return '<span class="fos-badge">しまった</span>';
  return `<div class="fos-btnrow"><button class="fos-btn fos-btn--ghost fos-btn--sm" data-mail-task="${id}">${svg('M12 5v14M5 12h14')}タスクにする</button><button class="fos-btn fos-btn--ghost fos-btn--sm" data-mail-done="${id}">処理済みにする</button></div>`;
}
// メールのボタン(タイムラインとメールの画面で共通)
function wireMailActions(root, after) {
  root.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-mail-task]'), d = e.target.closest('[data-mail-done]');
    const b = t || d; if (!b) return;
    b.disabled = true;
    try {
      if (t) { await api('mail_to_task', { id: +t.dataset.mailTask, assignee: state.ctx.me.name }); toast('タスクにしました'); }
      else { await api('update_mail', { id: +d.dataset.mailDone, status: 'done' }); toast('処理済みにしました'); }
      const row = b.closest('.fos-btnrow'); if (row) row.outerHTML = mailActions(0, t ? 'task' : 'done');
      if (after) await after();
    } catch (err) { b.disabled = false; toast(err.message, true); }
  });
}

// ───────── 天気 ─────────
// ホームの上の帯。今日の天気だけを出し、押すとこれからの時間ごとと7日間を開く(src/weather.ts)
const CLOUD = 'M7 18.5h9.5a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 6.6 11.6 3.5 3.5 0 0 0 7 18.5z';
const CLOUD_UP = 'M7 14.5h9.5a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 6.6 7.6 3.5 3.5 0 0 0 7 14.5z';
const WX_ICONS = {
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4',
  partly: `M8 3v1.5M3.5 5.5l1 1M2.5 10H4M12.5 5.5l-1 1M5.2 11.2A3.2 3.2 0 0 1 10.6 8.2${CLOUD}`,
  cloud: CLOUD,
  fog: `${CLOUD_UP}M6 18h12M8 21h8`,
  rain: `${CLOUD_UP}M8.5 17.5l-1 3M12.5 17.5l-1 3M16.5 17.5l-1 3`,
  snow: `${CLOUD_UP}M8 18v.01M12 18v.01M16 18v.01M10 21v.01M14 21v.01`,
  thunder: `${CLOUD_UP}M12.5 14.5l-2.5 3.5h4l-2.5 3.5`,
};
const wxIcon = (k) => svg(WX_ICONS[k] ?? CLOUD, `fos-wx fos-wx--${k}`);
const wxRain = (n) => (n == null ? '–' : `${n}%`);
async function renderWeather(box) {
  let w;
  try { w = await api('get_weather'); }
  catch (err) { box.innerHTML = `<p class="fos-weather__msg">${esc(err.message)}</p>`; return; }
  if (!w.available) {
    if (!state.isParent) { box.hidden = true; return; }
    box.innerHTML = `<p class="fos-weather__msg"><a href="#/dept/living">${esc(w.reason)}</a></p>`;
    return;
  }
  const d = w.days[0], t = today();
  box.innerHTML = `<details>
    <summary>
      ${wxIcon(w.now.icon)}
      <span class="fos-weather__now"><strong>${w.now.temp}°</strong>${esc(w.now.label)}</span>
      ${d ? `<span class="fos-weather__day"><span><span class="fos-weather__max">${d.max}°</span> / <span class="fos-weather__min">${d.min}°</span></span><span>降水 ${wxRain(d.rain)}</span></span>` : ''}
      ${svg('m6 9 6 6 6-6', 'fos-weather__chev')}
    </summary>
    <h2 class="fos-weather__h">これからの24時間</h2>
    <ol class="fos-weather__hours" tabindex="0" aria-label="時間ごとの天気">${w.hourly.map((h, i) => `<li><span>${i ? `${+h.time.slice(11, 13)}時` : '今'}</span><span title="${esc(h.label)}">${wxIcon(h.icon)}<span class="fos-weather__sr">${esc(h.label)}</span></span><strong>${h.temp}°</strong><span class="fos-weather__rain">${wxRain(h.rain)}</span></li>`).join('')}</ol>
    <h2 class="fos-weather__h">7日間</h2>
    <ul class="fos-weather__days">${w.days.map((x) => `<li><span>${x.date === t ? '今日' : `${md(x.date)}(${x.weekday})`}</span>${wxIcon(x.icon)}<span class="fos-weather__label">${esc(x.label)}</span><span class="fos-weather__rain">${wxRain(x.rain)}</span><span><span class="fos-weather__max">${x.max}°</span> / <span class="fos-weather__min">${x.min}°</span></span></li>`).join('')}</ul>
    <p class="fos-weather__src">${esc(w.area)} · ${w.fetched_at.slice(11, 16)} 時点${w.stale ? '(新しい予報を取れませんでした)' : ''} · <a href="${esc(w.source.url)}" target="_blank" rel="noopener">Weather data by ${esc(w.source.name)}</a></p>
  </details>`;
}

async function viewHome(main) {
  const name = state.ctx.me.name;
  const t = today();
  const hour = jstNow().getUTCHours();
  const greet = hour < 10 ? 'おはようございます' : hour < 18 ? 'こんにちは' : 'おつかれさまです';
  main.innerHTML = `
    ${pageHead(`${greet}、${esc(name)}さん`, `${t.replace(/-/g, '/')} ${weekday(t)}曜日`)}
    <section class="fos-card fos-weather" id="weather-card" aria-label="天気">${skel('lines', 1)}</section>
    <div class="fos-home">
      <section class="fos-card fos-feed">
        <div class="fos-tabs" role="tablist">${FEED_TABS.filter((x) => state.isParent || x.kind !== 'mail').map((x, i) => `<button class="fos-tab ${i === 0 ? 'is-active' : ''}" role="tab" data-kind="${x.kind}" aria-selected="${i === 0}">${x.label}</button>`).join('')}</div>
        <div id="feed"></div>
        <div class="fos-feed__more"><button class="fos-btn fos-btn--ghost" id="feed-more" hidden>もっと見る</button></div>
      </section>
      <aside class="fos-aside">
        <section class="fos-card fos-card--pad fos-memories" id="memories-card" hidden></section>
        <section class="fos-card fos-card--pad" id="today-card"><h2 class="fos-h3">今日</h2>${skel('lines', 3)}</section>
        ${state.isParent ? '<section class="fos-card fos-card--pad" id="soon-card" hidden></section>' : ''}
        <section class="fos-card fos-card--pad">
          <h2 class="fos-h3">7つの部門</h2>
          <ul class="fos-deptlist" id="dept-list"></ul>
        </section>
        <section class="fos-card fos-card--pad">
          <h2 class="fos-h3">主なページ</h2>
          <div class="fos-chips">
            <a class="fos-chip" href="#/tasks">タスク</a><a class="fos-chip" href="#/calendar">カレンダー</a><a class="fos-chip" href="#/albums">アルバム</a>
            <a class="fos-chip" href="#/meetings">家族会議</a>${state.isParent ? '<a class="fos-chip" href="#/documents">書類</a>' : ''}
            <a class="fos-chip" href="#/requests">申請</a><a class="fos-chip" href="#/rules">ルールブック</a>
          </div>
        </section>
      </aside>
    </div>`;

  renderWeather($('#weather-card'));

  // 1年前の今日(同じ月日に撮った写真)。なければ出さない
  getJSON('/api/albums/memories').then((m) => {
    const box = $('#memories-card');
    if (!box || !m.photos?.length) return;
    const years = [...new Set(m.photos.map((p) => p.years_ago))];
    box.innerHTML = `<h2 class="fos-h3">${years.length === 1 ? `${years[0]}年前の今日` : '前の年の今日'}</h2>
      ${memoryTiles(m.photos)}
      <p class="fos-muted">${esc([...new Set(m.photos.map((p) => `${p.taken_at.slice(0, 4)}年「${p.album_title}」`))].slice(0, 3).join('・'))}${kidsAgesOn(m.photos[0].taken_at.slice(0, 10)) ? ` · ${esc(kidsAgesOn(m.photos[0].taken_at.slice(0, 10)))}` : ''}</p>`;
    box.hidden = false;
  }).catch(() => {});

  let kind = 'all', next = null;
  const shown = new Set();   // 出した提案(返信で上がった提案が、次のページにもう一度出ないように)
  const feed = $('#feed'), more = $('#feed-more');
  const load = async (append) => {
    if (kind === 'tasks') { more.hidden = true; feed.innerHTML = '<div></div>'; await renderTaskBoard(feed.firstChild); return; }
    if (!append) { feed.innerHTML = skel('feed', 3); shown.clear(); }
    const q = new URLSearchParams({ kind }); if (append && next) q.set('before', next);
    const data = await getJSON(`/api/timeline?${q}`);
    const items = data.items.filter((it) => !(it.th?.startsWith('insight:') && (shown.has(it.th) || !shown.add(it.th))));
    const html = renderFeed(items);
    if (append) feed.insertAdjacentHTML('beforeend', html); else feed.innerHTML = html || emptyState('まだ何もありません');
    next = data.next; more.hidden = !next;
  };
  main.querySelectorAll('.fos-tab').forEach((b) => (b.onclick = () => {
    main.querySelectorAll('.fos-tab').forEach((x) => { x.classList.toggle('is-active', x === b); x.setAttribute('aria-selected', String(x === b)); });
    kind = b.dataset.kind; load(false);
  }));
  more.onclick = () => load(true);
  wireMailActions(feed);
  wireSwipe(feed, () => load(false));
  feed.addEventListener('click', (e) => {
    if (e.target.closest('.fos-board')) return;   // タスクのタブは renderTaskBoard が受ける
    const h = e.target.closest('[data-hide]');
    if (h) { hidePost(h.closest('.fos-post'), () => load(false)); return; }
    const lb = e.target.closest('[data-like]');
    if (lb) { likePost(lb); return; }
    const c = e.target.closest('[data-cmt]');
    if (c) { openThread(c.closest('.fos-post')); return; }
    const t = e.target.closest('[data-task-open]');
    if (t) openTaskPanel(+t.dataset.taskOpen, () => {});
  });
  feed.addEventListener('click', async (e) => {
    if (e.target.closest('.fos-board')) return;
    const b = e.target.closest('[data-done]'); if (!b) return;
    b.disabled = true;
    // 繰り返しのタスクは次の回が自動で作られる。押し直して先の回まで完了にしないよう、次の回の期限を伝える
    try { const r = await api('update_task', { id: +b.dataset.done, status: 'done' }); b.outerHTML = '<span class="fos-badge fos-badge--done">完了</span>'; toast(r.next_due ? `完了にしました。次の回(${when(r.next_due)})を作りました` : '完了にしました'); }
    catch (err) { b.disabled = false; toast(err.message, true); }
  });

  if (state.isParent) {
    api('get_reminders', { days: 21 }).then((r) => {
      const box = $('#soon-card'); if (!box || !r.items.length) return;
      const link = { 健康: '#/dept/health', つきあい: '#/dept/relations', 家族経営: '#/dept/management' };
      box.innerHTML = `<h2 class="fos-h3">もうすぐ</h2><ul class="fos-minilist">${r.items.slice(0, 8).map((x) => `<li>${deptDot(x.department)}<a href="${link[x.department] ?? '#/'}">${esc(x.title)}</a><span class="${x.overdue ? 'fos-late' : 'fos-minilist__date'}">${x.overdue ? '過ぎています' : x.now ? `今が時期(〜${md(x.date)})` : when(x.date)}</span></li>`).join('')}</ul>${r.items.length > 8 ? `<p class="fos-muted">ほか${r.items.length - 8}件</p>` : ''}`;
      box.hidden = false;
    }).catch(() => {});
  }
  if ($('.fos-home', main)) passkeyPrompt($('.fos-home', main)).catch(() => {});
  // ホームのタスクは自分が担当のものだけ(タスクの画面の既定と同じ)
  const [tasks, events] = await Promise.all([api('list_tasks', { assignee: state.ctx.me.name }), api('list_events', { from: t, to: addDays(t, 6) }), load(false)]);
  // 今日のカード
  const dueToday = tasks.filter((x) => x.due_date && x.due_date <= t);
  const evToday = events.filter((e) => e.starts_at.slice(0, 10) === t);
  $('#today-card').innerHTML = `<h2 class="fos-h3">今日</h2>
    <div class="fos-metrics">
      <a class="fos-metric" href="#/tasks"><span class="fos-metric__num">${dueToday.length}</span><span class="fos-metric__label">今日までの自分のタスク</span></a>
      <a class="fos-metric" href="#/calendar"><span class="fos-metric__num">${evToday.length}</span><span class="fos-metric__label">今日の予定</span></a>
    </div>
    ${evToday.length ? `<ul class="fos-minilist">${evToday.map((e) => `<li><span class="fos-minilist__time">${e.starts_at.length > 10 ? e.starts_at.slice(11, 16) : '終日'}</span>${esc(e.title)}</li>`).join('')}</ul>` : ''}
    ${dueToday.length ? `<ul class="fos-minilist">${dueToday.slice(0, 5).map((x) => `<li>${deptDot(x.department)}${esc(x.title)}${x.due_date < t ? '<span class="fos-late">遅れ</span>' : ''}</li>`).join('')}</ul>` : ''}`;
  // 部門ごとの、自分のまだ済んでいないタスクの数
  const count = (n) => tasks.filter((x) => x.department === n).length;
  $('#dept-list').innerHTML = (state.ctx.departments)
    .filter((d) => state.isParent || d.name !== '家計')
    .map((d) => { const m = deptByName(d.name); return `<li><a href="#/dept/${m.key}">${deptDot(d.name)}<span class="fos-deptlist__name">${esc(d.name)}</span><span class="fos-deptlist__scope">${esc(d.scope)}</span><span class="fos-deptlist__num">${count(d.name)}</span></a></li>`; }).join('');
}

// ───────── タスク ─────────
// だれから だれへの依頼か(作った人 → 担当)。自分で作った自分のタスクは担当だけ
const ARROW = 'M5 12h13M13 7l5 5-5 5';
function taskFlow(x, { short = false } = {}) {
  const me = state.ctx.me.name;
  const nm = (n) => (n === me ? '自分' : esc(n));
  const from = x.created_by, to = x.assignee;
  if (!to) return `<span class="fos-flow fos-flow--none">${from ? `${nm(from)} · ` : ''}担当なし</span>`;
  if (!from || from === to) return `<span class="fos-flow">${short ? '' : personAv(to, 'fos-pav--xs')}${nm(to)}</span>`;
  const cls = to === me ? 'fos-flow--in' : from === me ? 'fos-flow--out' : '';
  return `<span class="fos-flow ${cls}" title="${esc(from)}さんから${esc(to)}さんへの依頼">${short ? '' : personAv(from, 'fos-pav--xs')}${nm(from)}<svg class="fos-flow__arrow" viewBox="0 0 24 24" aria-label="から"><path d="${ARROW}"/></svg>${short ? '' : personAv(to, 'fos-pav--xs')}${nm(to)}</span>`;
}
// 期限の札: 遅れ(赤)・今日(橙)・明日以降
function dueTag(x) {
  if (!x.due_date) return '';
  const t = today();
  if (x.status === 'open' && x.due_date < t) {
    const n = Math.round((Date.parse(t) - Date.parse(x.due_date)) / 86400000);
    return `<span class="fos-due fos-due--late">${md(x.due_date)} · ${n}日遅れ</span>`;
  }
  if (x.status === 'open' && x.due_date === t) return '<span class="fos-due fos-due--today">今日まで</span>';
  return `<span class="fos-due">${when(x.due_date)}</span>`;
}

// ホームの「タスク」タブ: 時系列ではなく、いま手をつけるものを期限ごとに並べる
const BOARD_VIEWS = [['mine', '自分の担当'], ['req', '依頼したもの'], ['all', '全員']];
function boardRow(x) {
  const done = x.status === 'done';
  const st = taskState(x);
  return `<li class="fos-trow ${done ? 'is-done' : ''}" data-task-open="${x.id}">
    <button class="fos-check ${done ? 'is-on' : ''}" data-toggle="${x.id}" data-status="${x.status}" aria-label="${done ? '未完了に戻す' : '完了にする'}">${svg('m6 12.5 4 4 8-9')}</button>
    <div class="fos-trow__main">
      <div class="fos-trow__title">${deptDot(x.department)}<span>${esc(x.title)}</span></div>
      <div class="fos-trow__meta">${taskFlow(x)}${done ? `<span class="fos-due">${x.completed_by ? `${esc(x.completed_by === state.ctx.me.name ? '自分' : x.completed_by)}が` : ''}完了 ${ago(x.completed_at)}</span>` : dueTag(x)}${st === 'doing' ? '<span class="fos-badge fos-badge--doing">進行中</span>' : ''}${x.recurrence ? `<span class="fos-badge">${REPEAT_LABEL[x.recurrence] ?? ''}</span>` : ''}${x.comments ? `<span class="fos-trow__cmt">${svg('M5 5.5h14v10H10l-4 3.5v-3.5H5z')}${x.comments}</span>` : ''}</div>
    </div>
  </li>`;
}
// 期限ごとの並び(遅れ・今日・7日以内・それより先・期限なし)と、いつかやる・完了のたたみ。ホームのタスクタブとタスクのページで使う
//   extra … 数の並びの最後に足すもの(「依頼中」のボタンなど)
function boardBody(rows, { empty = 'まだ済んでいないタスクはありません', doneLabel = 'この7日で完了', extra = '' } = {}) {
  const t = today(), wk = addDays(t, 7);
  const open = rows.filter((x) => x.status === 'open');
  const someday = open.filter((x) => x.progress === 'someday');
  const act = open.filter((x) => x.progress !== 'someday');
  const groups = [
    ['late', '遅れ', act.filter((x) => x.due_date && x.due_date < t)],
    ['today', '今日', act.filter((x) => x.due_date === t)],
    ['week', '7日以内', act.filter((x) => x.due_date > t && x.due_date <= wk)],
    ['later', 'それより先', act.filter((x) => x.due_date > wk)],
    ['none', '期限なし', act.filter((x) => !x.due_date)],
  ];
  const n = (k) => groups.find(([g]) => g === k)[2].length;
  const done = rows.filter((x) => x.status === 'done').sort((a, b) => String(b.completed_at).localeCompare(String(a.completed_at)));
  const shown = groups.filter(([, , xs]) => xs.length);
  return `<div class="fos-board__stats">
      <span class="${n('late') ? 'is-late' : ''}"><strong>${n('late')}</strong>遅れ</span>
      <span><strong>${n('today')}</strong>今日まで</span>
      <span><strong>${n('week')}</strong>7日以内</span>
      ${extra}
    </div>
    ${shown.length ? shown.map(([k, l, xs]) => `<section class="fos-board__group fos-board__group--${k}"><h3>${l}<span>${xs.length}</span></h3><ul class="fos-trows">${xs.map(boardRow).join('')}</ul></section>`).join('') : emptyState(empty)}
    ${someday.length ? `<details class="fos-board__group fos-board__fold"><summary>いつかやる<span>${someday.length}</span></summary><ul class="fos-trows">${someday.map(boardRow).join('')}</ul></details>` : ''}
    ${done.length ? `<details class="fos-board__group fos-board__fold"><summary>${doneLabel}<span>${done.length}</span></summary><ul class="fos-trows">${done.map(boardRow).join('')}</ul></details>` : ''}`;
}
async function renderTaskBoard(box) {
  const me = state.ctx.me.name;
  let view = localStorage.getItem('fos-board-view') || 'mine';
  if (!BOARD_VIEWS.some(([k]) => k === view)) view = 'mine';
  const t = today();
  box.classList.add('fos-board-wrap');
  box.innerHTML = `<div class="fos-board">${skel('rows', 4)}</div>`;
  let all;
  try { all = await api('list_tasks', { done_since: addDays(t, -7) }); } catch (err) { box.innerHTML = `<div class="fos-notice fos-notice--error">${esc(err.message)}</div>`; return; }
  if (!box.isConnected) return;
  const inView = (x, v) => v === 'mine' ? x.assignee === me : v === 'req' ? x.created_by === me && x.assignee !== me : true;
  const paint = () => {
    const rows = all.filter((x) => inView(x, view));
    const cnt = (v) => all.filter((x) => x.status === 'open' && x.progress !== 'someday' && inView(x, v)).length;
    const waiting = all.filter((x) => x.status === 'open' && inView(x, 'req')).length;
    box.innerHTML = `<div class="fos-board">
      <div class="fos-board__bar">
        <div class="fos-seg fos-seg--fill" role="tablist">${BOARD_VIEWS.map(([k, l]) => `<button class="${k === view ? 'is-active' : ''}" data-view="${k}" role="tab" aria-selected="${k === view}">${l}<span class="fos-seg__n">${cnt(k)}</span></button>`).join('')}</div>
      </div>
      ${boardBody(rows, {
        empty: view === 'req' ? '人に頼んでいるタスクはありません' : 'まだ済んでいないタスクはありません',
        extra: view !== 'req' && waiting ? `<button type="button" data-view="req"><strong>${waiting}</strong>依頼中</button>` : '',
      })}
      <div class="fos-board__foot">${addTaskForm()}<a class="fos-link" href="#/tasks">絞り込む・表で見る</a></div>
    </div>`;
    wireAddTask(box, load);
  };
  const load = async () => { all = await api('list_tasks', { done_since: addDays(today(), -7) }); paint(); };
  box.onclick = async (e) => {
    const v = e.target.closest('[data-view]');
    if (v) { view = v.dataset.view; localStorage.setItem('fos-board-view', view); paint(); return; }
    const b = e.target.closest('[data-toggle]');
    if (b) {
      b.disabled = true;
      const reopen = b.dataset.status === 'done';
      try { const r = await api('update_task', { id: +b.dataset.toggle, status: reopen ? 'open' : 'done' }); toast(reopen ? '未完了に戻しました' : r.next_due ? `完了にしました。次の回(${when(r.next_due)})を作りました` : '完了にしました'); await load(); }
      catch (err) { b.disabled = false; toast(err.message, true); }
      return;
    }
    if (e.target.closest('a, button, select, input, textarea, summary, form')) return;
    const row = e.target.closest('[data-task-open]');
    if (row) openTaskPanel(+row.dataset.taskOpen, load);
  };
  paint();
}

// タスクの状態: 未完了(open)の中に いつかやる・未着手・進行中、ほかに 完了・中止
const TASK_STATES = [['someday', 'いつかやる'], ['todo', '未着手'], ['doing', '進行中'], ['done', '完了'], ['cancelled', '中止']];
const taskState = (x) => (x.status === 'done' ? 'done' : x.status === 'cancelled' ? 'cancelled' : x.progress || 'todo');
const stateArgs = (st) => (st === 'done' || st === 'cancelled' ? { status: st } : { status: 'open', progress: st });
const stateSelect = (x) => `<select class="fos-tstate fos-tstate--${taskState(x)}" data-state="${x.id}" aria-label="状態">${TASK_STATES.map(([k, l]) => `<option value="${k}" ${k === taskState(x) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
function taskRows(tasks) {
  const t = today();
  if (!tasks.length) return emptyState('タスクはありません');
  return `<div class="fos-table fos-table--tasks" role="table">
    <div class="fos-table__head" role="row"><span role="columnheader"></span><span role="columnheader">期限</span><span role="columnheader">やること</span><span role="columnheader">部門</span><span role="columnheader">依頼 → 担当</span><span role="columnheader">状態</span></div>
    ${tasks.map((x) => `
      <div class="fos-table__row ${x.status !== 'open' ? 'is-done' : ''}" role="row" data-task-open="${x.id}">
        <span role="cell"><button class="fos-check ${x.status === 'done' ? 'is-on' : ''}" data-toggle="${x.id}" data-status="${x.status}" aria-label="${x.status === 'done' ? '未完了に戻す' : '完了にする'}">${svg('m6 12.5 4 4 8-9')}</button></span>
        <span role="cell" class="fos-table__date ${x.status === 'open' && x.due_date && x.due_date < t ? 'is-late' : ''}">${x.due_date ? (x.status === 'open' && x.due_date < t ? dueTag(x) : when(x.due_date)) : '—'}</span>
        <span role="cell" class="fos-table__title">${x.kind === 'shopping' ? '<span class="fos-badge">買い物</span>' : ''}${esc(x.title)}${x.recurrence ? `<span class="fos-badge">${{ daily: '毎日', weekly: '毎週', monthly: '毎月', yearly: '毎年' }[x.recurrence]}</span>` : ''}${x.comments ? `<span class="fos-table__cmt">${svg('M5 5.5h14v10H10l-4 3.5v-3.5H5z')}${x.comments}</span>` : ''}${x.notes ? `<span class="fos-table__note">${esc(x.notes)}</span>` : ''}</span>
        <span role="cell">${deptChip(x.department)}</span>
        <span role="cell" class="fos-table__who">${taskFlow(x, { short: true })}</span>
        <span role="cell" class="fos-table__state">${stateSelect(x)}</span>
      </div>`).join('')}
  </div>`;
}
function wireTaskToggles(root, reload) {
  root.addEventListener('change', async (e) => {
    const sel = e.target.closest('[data-state]'); if (!sel) return;
    try { await api('update_task', { id: +sel.dataset.state, ...stateArgs(sel.value) }); toast(`「${TASK_STATES.find(([k]) => k === sel.value)[1]}」にしました`); await reload(); } catch (err) { toast(err.message, true); }
  });
  root.addEventListener('click', async (e) => {
    // 行のどこかをタップ(チェック・状態の切り替え以外)で、くわしく
    if (!e.target.closest('[data-toggle], [data-state], a, button, select')) {
      const row = e.target.closest('[data-task-open]');
      if (row) { openTaskPanel(+row.dataset.taskOpen, reload); return; }
    }
    const b = e.target.closest('[data-toggle]'); if (!b) return;
    b.disabled = true;
    try {
      const r = await api('update_task', { id: +b.dataset.toggle, status: b.dataset.status === 'done' ? 'open' : 'done' });
      toast(b.dataset.status === 'done' ? '未完了に戻しました' : r?.next_due ? `完了にしました。次の回(${when(r.next_due)})を作りました` : '完了にしました');
      await reload();
    } catch (err) { b.disabled = false; toast(err.message, true); }
  });
}
// ───────── タスクの詳しい表示(右から開く) ─────────
async function openTaskPanel(id, onChange) {
  document.querySelector('.fos-panel')?.remove(); document.querySelector('.fos-panel-scrim')?.remove();
  const scrim = document.createElement('div'); scrim.className = 'fos-panel-scrim';
  const panel = document.createElement('aside'); panel.className = 'fos-panel'; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'タスク');
  panel.innerHTML = `<div class="fos-skel-pad">${skel('lines', 6)}</div>`;
  document.body.append(scrim, panel);
  void panel.offsetWidth;   // いったん描いてから開く(アニメーションのため)
  scrim.classList.add('is-open'); panel.classList.add('is-open');
  let changed = false;
  const close = () => { panel.classList.remove('is-open'); scrim.classList.remove('is-open'); setTimeout(() => { panel.remove(); scrim.remove(); }, 200); document.removeEventListener('keydown', onKey); if (changed) onChange?.(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  scrim.onclick = close;
  // スマホのシート: 中身がいちばん上のときに下へ引くとついてきて、90px より引いたら閉じる(書く欄から始めたときは動かさない)
  let y0 = null;
  panel.addEventListener('touchstart', (e) => { y0 = matchMedia('(max-width: 759.98px)').matches && panel.scrollTop <= 0 && !e.target.closest('textarea, input, select') ? e.touches[0].clientY : null; }, { passive: true });
  panel.addEventListener('touchmove', (e) => { if (y0 == null) return; const dy = e.touches[0].clientY - y0; panel.style.transition = 'none'; panel.style.transform = dy > 0 ? `translateY(${dy}px)` : ''; }, { passive: true });
  panel.addEventListener('touchend', (e) => { if (y0 == null) return; const dy = e.changedTouches[0].clientY - y0; y0 = null; panel.style.transition = ''; panel.style.transform = ''; if (dy > 90) close(); });
  const save = async (args, msg) => { try { await api('update_task', { id, ...args }); changed = true; if (msg) toast(msg); await paint(); } catch (err) { toast(err.message, true); } };
  const stamp = (s) => s ? s.replace('T', ' ').replace(/\.\d+Z?$|Z$/, '').slice(0, 16).replace(/-/g, '/') : '';
  const paint = async () => {
    let t;
    try { t = await api('get_task', { id }); } catch (err) { panel.innerHTML = `<div class="fos-notice fos-notice--error">${esc(err.message)}</div>`; return; }
    const ro = !t.can_edit;
    panel.innerHTML = `
      <div class="fos-panel__top"><span class="fos-muted">${deptChip(t.department)}</span><button class="fos-iconbtn" data-close aria-label="閉じる">${svg('M7 7l10 10M17 7 7 17')}</button></div>
      <textarea class="fos-panel__title" rows="1" ${ro ? 'readonly' : ''} aria-label="やること">${esc(t.title)}</textarea>
      <div class="fos-panel__flow">${t.created_by && t.assignee && t.created_by !== t.assignee ? `<span class="fos-muted">依頼</span>` : ''}${taskFlow(t)}${t.status === 'open' ? dueTag(t) : ''}</div>
      ${t.created_by && t.assignee && t.created_by !== t.assignee ? `<p class="fos-panel__hint">コメント・完了・期限の変更は${esc(t.created_by === state.ctx.me.name ? t.assignee : t.created_by)}さんにも通知されます</p>` : ''}
      <div class="fos-panel__props">
        ${stateSelect(t).replace('data-state=', 'data-p-state=')}
        <select class="fos-select--sm" data-p-assignee ${ro ? 'disabled' : ''} aria-label="担当"><option value="">担当なし</option>${state.ctx.family.map((m) => `<option ${m.name === t.assignee ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
        <label class="fos-panel__due"><span class="fos-muted">開始</span><input type="date" data-p-start value="${esc(t.start_date ?? '')}" ${t.due_date ? `max="${t.due_date}"` : ''} ${ro ? 'disabled' : ''}></label>
        <label class="fos-panel__due"><span class="fos-muted">期日</span><input type="date" data-p-due value="${esc(t.due_date ?? '')}" ${t.start_date ? `min="${t.start_date}"` : ''} ${ro ? 'disabled' : ''}></label>
        ${t.recurrence ? `<span class="fos-badge">${{ daily: '毎日', weekly: '毎週', monthly: '毎月', yearly: '毎年' }[t.recurrence]}</span>` : ''}
        ${t.kind === 'shopping' ? '<span class="fos-badge">買い物</span>' : ''}
      </div>
      <h3 class="fos-panel__h">メモ</h3>
      ${ro ? `<div class="fos-md">${t.notes ? mdLite(t.notes) : '<p class="fos-muted">なし</p>'}</div>` : `<textarea class="fos-panel__notes" data-p-notes rows="5" placeholder="くわしいこと・背景・やり方など">${esc(t.notes ?? '')}</textarea>
      <div class="fos-form__actions"><button class="fos-btn fos-btn--ghost fos-btn--sm" data-p-save-notes>メモを保存</button></div>`}
      <h3 class="fos-panel__h">コメント${t.comments.length ? ` <span class="fos-muted">${t.comments.length}</span>` : ''}</h3>
      <ul class="fos-panel__comments">${t.comments.map((c) => `<li><div class="fos-panel__cmeta"><strong>${esc(c.by ?? '')}</strong><span class="fos-muted">${stamp(c.created_at)}</span></div>${richText(c.body)}</li>`).join('')}</ul>
      <form class="fos-panel__cform" data-p-comment><textarea name="body" rows="2" required placeholder="コメントを書く"></textarea>
        <div class="fos-form__actions"><button class="fos-btn fos-btn--primary fos-btn--sm">コメントする</button>${ro || t.status === 'done' ? '' : '<button type="button" class="fos-btn fos-btn--ghost fos-btn--sm" data-p-comment-done>書いて完了</button>'}</div></form>
      <h3 class="fos-panel__h">アクティビティ</h3>
      <ul class="fos-panel__activity">
        <li><strong>${esc(t.created_by ?? '')}</strong> ${t.assignee && t.created_by && t.assignee !== t.created_by ? `${esc(t.assignee)}さんに依頼` : '作成'} <span class="fos-muted">${stamp(t.created_at)}${t.source ? ` · ${esc(t.source)}から` : ''}</span></li>
        ${t.completed_at ? `<li>${t.completed_by ? `<strong>${esc(t.completed_by)}</strong> ` : ''}完了 <span class="fos-muted">${stamp(t.completed_at)}</span></li>` : ''}
      </ul>`;
    const title = panel.querySelector('.fos-panel__title');
    const fit = () => { title.style.height = 'auto'; title.style.height = `${title.scrollHeight}px`; }; fit();
    title.oninput = fit;
    if (!ro) title.onchange = () => { const v = title.value.trim(); if (v && v !== t.title) save({ title: v }, 'やることを直しました'); };
    panel.querySelector('[data-close]').onclick = close;
    panel.querySelector('[data-p-state]').onchange = (e) => save(stateArgs(e.target.value), `「${TASK_STATES.find(([k]) => k === e.target.value)[1]}」にしました`);
    panel.querySelector('[data-p-assignee]').onchange = (e) => save({ assignee: e.target.value || '' }, '担当を変えました');
    panel.querySelector('[data-p-due]').onchange = (e) => save({ due_date: e.target.value || null }, '期日を変えました');
    panel.querySelector('[data-p-start]').onchange = (e) => save({ start_date: e.target.value || null }, '開始日を変えました');
    panel.querySelector('[data-p-save-notes]')?.addEventListener('click', () => save({ notes: panel.querySelector('[data-p-notes]').value.trim() || null }, 'メモを保存しました'));
    const form = panel.querySelector('[data-p-comment]');
    wireMention(form.body);
    const post = async (done) => {
      const body = form.body.value.trim(); if (!body) return;
      try {
        const r = await api('add_task_comment', { id, body }); if (done) await api('update_task', { id, status: 'done' }); changed = true;
        toast(r?.secretary ? '家庭秘書に頼みました。返信が届いたら知らせます' : done ? '書いて完了にしました' : 'コメントしました');
        await paint();
        // 家庭秘書に頼んだときは、返信が届くまで「考えています」を出し、届いたら描き直す
        if (r?.secretary) {
          const list = panel.querySelector('.fos-panel__comments');
          list?.insertAdjacentHTML('beforeend', secretaryTypingItem());
          const n = list ? list.querySelectorAll('li:not(.fos-panel__typing)').length : 0;
          waitSecretaryReply(`task:${id}`, n, () => paint(), () => panel.isConnected);
        }
      } catch (err) { toast(err.message, true); }
    };
    form.onsubmit = (e) => { e.preventDefault(); post(false); };
    panel.querySelector('[data-p-comment-done]')?.addEventListener('click', () => post(true));
  };
  await paint();
}

function addTaskForm(dept = '') {
  return `<details class="fos-disclosure"><summary>${svg('M12 5v14M5 12h14')}タスクを足す</summary>
    <form class="fos-form" id="add-task">
      <label class="fos-field fos-field--wide"><span>やること</span><input name="title" required maxlength="200" placeholder="例: 保育園の書類を出す"></label>
      <label class="fos-field"><span>部門</span><select name="department">${deptOptions(dept || '暮らし')}</select></label>
      <label class="fos-field"><span>担当</span><select name="assignee">${memberOptions(state.ctx.me.name)}</select></label>
      <label class="fos-field"><span>期限</span><input name="due_date" type="date"></label>
      <div class="fos-form__actions"><button class="fos-btn fos-btn--primary" type="submit">追加する</button></div>
    </form></details>`;
}
function wireAddTask(root, reload) {
  const f = $('#add-task', root); if (!f) return;
  f.onsubmit = async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(f));
    const args = { title: v.title.trim(), department: v.department };
    if (v.assignee) args.assignee = v.assignee;
    if (v.due_date) args.due_date = v.due_date;
    try { await api('add_task', args); toast('タスクを足しました'); f.reset(); await reload(); }
    catch (err) { toast(err.message, true); }
  };
}

// ───────── タスクのガント ─────────
// 横に日付、縦にタスク。棒は開始日から期限まで(開始日がないときは、作った日から期限まで を薄く)。色は部門。
// 遅れているタスクは、期限から今日までを赤い斜線でつなぐ。期限のないタスクは棒にできないので、下にたたんで並べる。
// 目盛りは 日・週・月・四半期 から選ぶ(覚えておく)。見える範囲は、タスクのある日と今日の前後に合わせて目盛りごとに広げ、開いたら今日のところまで横に動かす
// gd は1日の幅(px)。日の目盛りだけは CSS の --gd(スマホでは 28)を使う。back・fwd は今日から広げる上限、minBack・minFwd はいつも見せる幅(日数)
const GANTT_DAY = 30;
const GANTT_SCALES = {
  day: { label: '日', back: 60, fwd: 120, minBack: 7, minFwd: 21 },
  week: { label: '週', gd: 8, back: 120, fwd: 365, minBack: 14, minFwd: 56 },
  month: { label: '月', gd: 2.4, back: 365, fwd: 730, minBack: 31, minFwd: 150 },
  quarter: { label: '四半期', gd: 0.8, back: 730, fwd: 1095, minBack: 92, minFwd: 365 },
};
const dayIdx = (from, d) => Math.round((Date.parse(d) - Date.parse(from)) / 86400000);
const monthAdd = (ymd, n) => { const d = new Date(ymd.slice(0, 8) + '01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };
function ganttBody(rows, scale = 'day') {
  const sc = GANTT_SCALES[scale] ?? GANTT_SCALES.day;
  const t = today();
  const dated = rows.filter((x) => x.due_date).map((x) => {
    const made = String(x.created_at ?? '').slice(0, 10) || x.due_date;
    let s = x.start_date || (made < x.due_date ? made : x.due_date);
    if (s > x.due_date) s = x.due_date;
    return { x, s, e: x.due_date, implied: !x.start_date };
  }).sort((a, b) => a.s.localeCompare(b.s) || a.e.localeCompare(b.e));
  const undated = rows.filter((x) => !x.due_date);
  const clampD = (d, lo, hi) => (d < lo ? lo : d > hi ? hi : d);
  const lo = clampD([addDays(t, -sc.minBack), ...dated.map((r) => r.s)].sort()[0], addDays(t, -sc.back), t);
  const hi = clampD([addDays(t, sc.minFwd), ...dated.map((r) => r.e)].sort().at(-1), t, addDays(t, sc.fwd));
  // 日・週は月曜から週ごと、月は月の1日から月末まで、四半期は 1・4・7・10月の1日から
  const qStart = (d) => monthAdd(d, -((+d.slice(5, 7) - 1) % 3));
  const from = scale === 'month' ? monthAdd(lo, 0) : scale === 'quarter' ? qStart(lo)
    : addDays(lo, -((new Date(lo + 'T00:00:00Z').getUTCDay() + 6) % 7));
  const end = scale === 'month' ? addDays(monthAdd(hi, 1), -1) : scale === 'quarter' ? addDays(monthAdd(qStart(hi), 3), -1)
    : addDays(from, Math.ceil((dayIdx(from, hi) + 1) / 7) * 7 - 1);
  const days = dayIdx(from, end) + 1;
  const ti = dayIdx(from, t);
  // 見出し: 日は1日ずつ(曜日と日付)。週・月・四半期は区切りごとの帯にして、今日を含む区切りを赤くする
  const segs = [];
  if (scale === 'week') for (let i = 0; i < days; i += 7) { const d = addDays(from, i); segs.push({ s: i, n: 7, label: md(d), mark: i === 0 || d.slice(5, 7) !== addDays(d, -7).slice(5, 7) ? `${+d.slice(5, 7)}月` : '' }); }
  if (scale === 'month' || scale === 'quarter') {
    const step = scale === 'month' ? 1 : 3;
    for (let d = from; d <= end; d = monthAdd(d, step)) {
      const m = +d.slice(5, 7), s = dayIdx(from, d);
      segs.push({ s, n: dayIdx(d, monthAdd(d, step)), label: step === 1 ? `${m}月` : `${m}〜${m + 2}月`, mark: s === 0 || m === 1 ? `${d.slice(0, 4)}年` : '' });
    }
  }
  const head = scale === 'day' ? Array.from({ length: days }, (_, i) => {
    const d = addDays(from, i), dd = +d.slice(8);
    const wd = new Date(d + 'T00:00:00Z').getUTCDay();
    return `<span class="fos-gantt__day ${wd === 0 || wd === 6 ? 'is-off' : ''} ${d === t ? 'is-today' : ''}">${i === 0 || dd === 1 ? `<b>${+d.slice(5, 7)}月</b>` : ''}<i>${'日月火水木金土'[wd]}</i><span>${dd}</span></span>`;
  }).join('') : segs.map((g) => `<span class="fos-gantt__seg ${ti >= g.s && ti < g.s + g.n ? 'is-today' : ''}" style="--s:${g.s};--n:${g.n}">${g.mark ? `<b>${g.mark}</b>` : ''}<span>${g.label}</span></span>`).join('');
  // 本文の下地: 日は土日を薄く塗り、ほかは区切りに細い線。今日の赤い縦線もここに引く(スマホで件名の行をまたいでも途切れない)
  const bg = `<div class="fos-gantt__bg ${scale === 'day' ? 'is-day' : ''}" aria-hidden="true">${segs.filter((g) => g.s > 0).map((g) => `<i style="--s:${g.s}"></i>`).join('')}<b></b></div>`;
  const bar = ({ x, s, e, implied }) => {
    const done = x.status !== 'open', late = !done && e < t;
    const si = Math.max(0, dayIdx(from, s)), ei = Math.min(days - 1, dayIdx(from, e));
    const color = deptByName(x.department)?.color ?? '#8e8e93';
    let h = '';
    if (ei >= 0 && si <= days - 1) {
      h += `<span class="fos-gantt__bar ${s === e ? 'is-dot' : ''} ${implied ? 'is-implied' : ''} ${done ? 'is-done' : ''} ${s < from ? 'is-cutl' : ''} ${e > end ? 'is-cutr' : ''}" style="--s:${si};--e:${ei};--c:${color}" title="${esc(`${md(s)}〜${md(e)}${implied ? '(開始日なし。作った日から)' : ''}`)}"></span>`;
    } else {
      h += `<span class="fos-gantt__off ${e > end ? 'is-r' : ''}">${e > end ? `${md(s)}〜 ›` : `‹ 〜${md(e)}`}</span>`;
    }
    if (late) h += `<span class="fos-gantt__late ${s === e ? 'is-dot' : ''}" style="--s:${Math.max(0, dayIdx(from, e) + 1)};--e:${Math.min(days - 1, ti)}" title="${esc(`${dayIdx(e, t)}日遅れ`)}"></span>`;
    return h;
  };
  const row = (r) => {
    const x = r.x, late = x.status === 'open' && r.e < t;
    return `<div class="fos-gantt__row ${x.status !== 'open' ? 'is-done' : ''}" data-task-open="${x.id}">
      <div class="fos-gantt__label"><span class="fos-gantt__title" title="${esc(x.title)}">${deptDot(x.department)}<span>${esc(x.title)}</span></span>
        <span class="fos-gantt__meta"><span class="${late ? 'is-late' : ''}">${md(r.e)}まで</span>${x.assignee ? ` · ${esc(x.assignee === state.ctx.me.name ? '自分' : x.assignee)}` : ''}${taskState(x) === 'doing' ? ' · 進行中' : ''}</span></div>
      <div class="fos-gantt__track">${bar(r)}</div></div>`;
  };
  const fine = scale === 'day' || scale === 'week';
  return `<div class="fos-gantt" data-scale="${scale}" style="--days:${days};--t:${ti >= 0 && ti < days ? ti : -99}${sc.gd ? `;--gd:${sc.gd}px;--in:1px` : ''}">
    <div class="fos-gantt__bar-top"><span class="fos-gantt__range">${fine ? `${+t.slice(5, 7)}月` : `${t.slice(0, 4)}年`}<small>${md(from)}〜${md(end)}</small></span>
      <div class="fos-seg fos-gantt__scale" role="group" aria-label="目盛り">${Object.entries(GANTT_SCALES).map(([k, v]) => `<button type="button" class="${k === scale ? 'is-active' : ''}" data-gantt-scale="${k}" aria-pressed="${k === scale}">${v.label}</button>`).join('')}</div>
      <button class="fos-btn fos-btn--ghost fos-btn--sm" type="button" data-gantt-today>今日</button></div>
    ${dated.length ? `<div class="fos-gantt__scroll"><div class="fos-gantt__grid">
      <div class="fos-gantt__row fos-gantt__row--head"><div class="fos-gantt__label">やること</div><div class="fos-gantt__track ${scale === 'day' ? 'fos-gantt__days' : 'fos-gantt__segs'}">${head}</div></div>
      <div class="fos-gantt__body">${bg}
      ${dated.map(row).join('')}
      </div>
    </div></div>` : emptyState('期限のあるタスクはありません')}
    ${undated.length ? `<details class="fos-board__group fos-board__fold"><summary>期限なし(ガントに出ません)<span>${undated.length}</span></summary><ul class="fos-trows">${undated.map(boardRow).join('')}</ul></details>` : ''}
    <p class="fos-gantt__legend"><span><i class="fos-gantt__sw"></i>開始日から期限</span><span><i class="fos-gantt__sw is-implied"></i>開始日なし(作った日から)</span><span><i class="fos-gantt__sw is-late"></i>遅れ(期限から今日まで)</span><span>開始日と期限は、タスクを開いて変えられます</span></p>
  </div>`;
}
// ───────── 優先順位(緊急×重要) ─────────
// 自分が担当のタスクを4つの箱に分ける。緊急は期限から決める(遅れ・3日以内)。重要は☆で付ける(tasks.important)
const MATRIX = [
  ['do', '今やる', '急ぐ・大事'],
  ['plan', '予定を立てる', '急がない・大事'],
  ['quick', 'さっと片付けるか頼む', '急ぐ・大事ではない'],
  ['later', 'あとで・やめる', '急がない・大事ではない'],
];
function matrixRow(x) {
  return `<li class="fos-trow fos-trow--star" data-task-open="${x.id}">
    <button class="fos-star ${x.important ? 'is-on' : ''}" type="button" data-star="${x.id}" data-on="${x.important ? 1 : 0}" aria-label="${x.important ? '重要を外す' : '重要にする'}" aria-pressed="${!!x.important}">${svg('M12 3.8l2.5 5.2 5.7.7-4.2 3.9 1.1 5.6L12 16.4l-5.1 2.8 1.1-5.6-4.2-3.9 5.7-.7z')}</button>
    <div class="fos-trow__main">
      <div class="fos-trow__title">${deptDot(x.department)}<span>${esc(x.title)}</span></div>
      <div class="fos-trow__meta">${dueTag(x) || '<span class="fos-due">期限なし</span>'}${taskState(x) === 'doing' ? '<span class="fos-badge fos-badge--doing">進行中</span>' : ''}</div>
    </div>
  </li>`;
}
function matrixBody(rows) {
  const soon = addDays(today(), 3);
  const mine = rows.filter((x) => x.status === 'open' && x.assignee === state.ctx.me.name);
  const box = (x) => {
    const urgent = x.progress !== 'someday' && x.due_date && x.due_date <= soon;
    return x.important ? (urgent ? 'do' : 'plan') : urgent ? 'quick' : 'later';
  };
  const by = (k) => mine.filter((x) => box(x) === k).sort((a, b) => String(a.due_date ?? '9').localeCompare(String(b.due_date ?? '9')));
  return `<div class="fos-matrix">
    <p class="fos-matrix__lead">自分が担当のタスクです。急ぐかどうかは期限で決め(遅れ・3日以内)、大事なものには☆を付けます。</p>
    <div class="fos-matrix__grid">${MATRIX.map(([k, l, sub]) => { const xs = by(k); return `<section class="fos-matrix__box fos-matrix__box--${k}"><h3>${l}<small>${sub}</small><span>${xs.length}</span></h3>${xs.length ? `<ul class="fos-trows">${xs.map(matrixRow).join('')}</ul>` : '<p class="fos-matrix__none">なし</p>'}</section>`; }).join('')}</div>
  </div>`;
}

// 今日が左の端から少し入ったところに来るように横に動かす(日の目盛りは2日目、ほかは見える幅の2割)
function scrollGanttToToday(root, smooth = false) {
  const sc = root.querySelector('.fos-gantt__scroll'), g = root.querySelector('.fos-gantt');
  if (!sc || !g) return;
  const ti = +getComputedStyle(g).getPropertyValue('--t');
  if (ti < 0) return;
  const gd = parseFloat(getComputedStyle(g).getPropertyValue('--gd')) || GANTT_DAY;
  const tr = sc.querySelector('.fos-gantt__row--head .fos-gantt__track');
  const gl = tr ? tr.getBoundingClientRect().left - sc.querySelector('.fos-gantt__grid').getBoundingClientRect().left : 0;
  const pad = g.dataset.scale === 'day' ? 2 * gd : (sc.clientWidth - gl) * 0.2;
  sc.scrollTo({ left: Math.max(0, ti * gd - pad), behavior: smooth ? 'smooth' : 'auto' });
}

async function viewTasks(main) {
  // 開いたときは自分のタスクだけ(「全員」に切り替えられる)。並べ方はホームのタスクタブと同じ期限ごとのボード(「表」に切り替えられる。覚えておく)
  const filt = { q: '', dept: '', who: state.ctx.me.name, done: false, view: ['table', 'gantt', 'matrix'].includes(localStorage.getItem('fos-tasks-view')) ? localStorage.getItem('fos-tasks-view') : 'board' };
  filt.scale = GANTT_SCALES[localStorage.getItem('fos-gantt-scale')] ? localStorage.getItem('fos-gantt-scale') : 'day';
  main.innerHTML = `
    ${pageHead('タスク', '', 'タスク')}
    <section class="fos-card fos-card--pad fos-filter" id="t-filter">
      <div class="fos-filter__top"><input class="fos-search" id="q" type="search" placeholder="やることで絞る"><span class="fos-count" id="count"></span></div>
      <button class="fos-filter__toggle" type="button" id="f-toggle" aria-expanded="false" aria-controls="f-more">${svg('M4 6h16M7 12h10M10 18h4')}<span id="f-sum"></span>${svg('M6 9l6 6 6-6')}</button>
      <button class="fos-filter__add" type="button" id="f-add" aria-label="タスクを足す" aria-expanded="false">${svg('M12 5v14M5 12h14')}</button>
      <div class="fos-filter__more" id="f-more">
      <div class="fos-filter__row"><span class="fos-filter__label">部門</span><div class="fos-chips" id="f-dept"></div></div>
      <div class="fos-filter__row"><span class="fos-filter__label">担当</span><div class="fos-seg" id="f-who"></div></div>
      <div class="fos-filter__row"><span class="fos-filter__label">状態</span><div class="fos-seg" id="f-done"><button class="is-active" data-v="">未完了</button><button data-v="1">完了も出す</button></div></div>
      <div class="fos-filter__row"><span class="fos-filter__label">表示</span><div class="fos-seg" id="f-view"><button class="${filt.view === 'board' ? 'is-active' : ''}" data-v="board">期限ごと</button><button class="${filt.view === 'table' ? 'is-active' : ''}" data-v="table">表</button><button class="${filt.view === 'gantt' ? 'is-active' : ''}" data-v="gantt">ガント</button><button class="${filt.view === 'matrix' ? 'is-active' : ''}" data-v="matrix">優先順位</button></div></div>
      </div>
      ${addTaskForm()}
    </section>
    <section class="fos-card" id="task-table"></section>`;

  let all = [];
  const paint = () => {
    const me = state.ctx.me.name;
    const whoOk = (x) => !filt.who || (filt.who === '@req' ? x.created_by === me && x.assignee !== me : x.assignee === filt.who);
    // 「未完了」のときも、ボードには この7日で完了したものを たたんで出す。件数・部門の数・表は未完了だけ
    const pool = filt.done ? all : all.filter((x) => x.status === 'open');
    const hit = (x) => (!filt.dept || x.department === filt.dept) && whoOk(x) && (!filt.q || x.title.includes(filt.q));
    const rows = pool.filter(hit);
    $('#count').innerHTML = `<strong>${rows.length}</strong> 件`;
    // 狭い画面では条件をたたんで、いまの条件だけを1行で見せる
    $('#f-sum').textContent = [filt.who === '@req' ? '自分が依頼' : filt.who ? (filt.who === state.ctx.me.name ? '自分' : filt.who) : '全員', filt.dept || '', filt.done ? '完了も' : '未完了', `${rows.length}件`].filter(Boolean).join(' · ');
    const waiting = filt.who === '@req' ? 0 : all.filter((x) => x.status === 'open' && x.created_by === me && x.assignee !== me).length;
    if (filt.view === 'gantt') { $('#task-table').innerHTML = ganttBody(rows, filt.scale); scrollGanttToToday($('#task-table')); }
    else if (filt.view === 'matrix') $('#task-table').innerHTML = matrixBody(pool.filter((x) => (!filt.dept || x.department === filt.dept) && (!filt.q || x.title.includes(filt.q))));
    else $('#task-table').innerHTML = filt.view === 'table' ? taskRows(rows) : `<div class="fos-board">${boardBody(all.filter(hit), {
      empty: filt.q || filt.dept ? '条件に合うタスクはありません' : filt.who === '@req' ? '人に頼んでいるタスクはありません' : 'まだ済んでいないタスクはありません',
      doneLabel: filt.done ? '完了' : 'この7日で完了',
      extra: waiting ? `<button type="button" data-req><strong>${waiting}</strong>依頼中</button>` : '',
    })}</div>`;
    const n = (d) => pool.filter((x) => x.department === d).length;
    $('#f-dept').innerHTML = `<button class="fos-chip ${!filt.dept ? 'is-active' : ''}" data-v="">すべて</button>` +
      DEPTS.filter((d) => state.isParent || d.key !== 'finance').map((d) => `<button class="fos-chip ${filt.dept === d.name ? 'is-active' : ''}" data-v="${d.name}">${deptDot(d.name)}${d.name}<span class="fos-chip__n">${n(d.name)}</span></button>`).join('');
  };
  const load = async () => { all = await api('list_tasks', filt.done ? { include_done: true } : { done_since: addDays(today(), -7) }); paint(); };
  $('#f-who').innerHTML = `<button class="${!filt.who ? 'is-active' : ''}" data-v="">全員</button>` + state.ctx.family.map((m) => `<button class="${filt.who === m.name ? 'is-active' : ''}" data-v="${esc(m.name)}">${esc(m.name)}${m.name === state.ctx.me.name ? '(自分)' : ''}</button>`).join('') + `<button class="${filt.who === '@req' ? 'is-active' : ''}" data-v="@req">自分が依頼</button>`;
  const seg = (id, fn) => $(id).addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; $(id).querySelectorAll('button').forEach((x) => x.classList.toggle('is-active', x === b)); fn(b.dataset.v); });
  seg('#f-who', (v) => { filt.who = v; paint(); });
  seg('#f-done', async (v) => { filt.done = !!v; await load(); });
  seg('#f-view', (v) => { filt.view = v; localStorage.setItem('fos-tasks-view', v); paint(); });
  // ボードの「依頼中」: 担当を「自分が依頼」にする。ガントの「今日」: 今日のところまで動かす
  $('#task-table').addEventListener('click', (e) => {
    if (e.target.closest('[data-gantt-today]')) { scrollGanttToToday($('#task-table'), true); return; }
    // 優先順位の☆: 重要の印を付ける・外す
    const star = e.target.closest('[data-star]');
    if (star) {
      const on = star.dataset.on !== '1';
      api('update_task', { id: +star.dataset.star, important: on })
        .then(() => { toast(on ? '重要にしました' : '重要を外しました'); return load(); }).catch((err) => toast(err.message, true));
      return;
    }
    const gs = e.target.closest('[data-gantt-scale]');
    if (gs) { filt.scale = gs.dataset.ganttScale; try { localStorage.setItem('fos-gantt-scale', filt.scale); } catch {} paint(); return; }
    if (!e.target.closest('[data-req]')) return;
    filt.who = '@req';
    $('#f-who').querySelectorAll('button').forEach((x) => x.classList.toggle('is-active', x.dataset.v === '@req'));
    paint();
  });
  $('#f-dept').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; filt.dept = b.dataset.v; paint(); });
  $('#q').oninput = (e) => { filt.q = e.target.value.trim(); paint(); };
  // スマホの下のバー: 条件と足す欄は、どちらか一方だけをバーの上に開く
  const addBox = $('#t-filter .fos-disclosure');
  const setOpen = (filter, add) => {
    $('#t-filter').classList.toggle('is-open', filter); $('#f-toggle').setAttribute('aria-expanded', String(filter));
    addBox.open = add; $('#f-add').setAttribute('aria-expanded', String(add));
    if (add) addBox.querySelector('input')?.focus();
  };
  $('#f-toggle').onclick = () => setOpen(!$('#t-filter').classList.contains('is-open'), false);
  $('#f-add').onclick = () => setOpen(false, !addBox.open);
  addBox.addEventListener('reset', () => { if (matchMedia(NAV_OVERLAY).matches) setOpen(false, false); }, true);
  wireTaskToggles($('#task-table'), load);
  wireAddTask(main, load);
  await load();
}

// ───────── カレンダー ─────────
// カレンダーの予定は、家族ごとの色で塗る(Google カレンダーのように)。赤は祝日に使うので避ける
const MEMBER_COLORS = ['#3f6fd8', '#2e9e6b', '#8e5cc4', '#e8890c', '#1a9aa8', '#7a8a2a'];
const FAMILY_COLOR = '#5b6b82';
const memberColor = (name) => { const i = state.ctx.family.findIndex((f) => f.name === name); return i >= 0 ? MEMBER_COLORS[i % MEMBER_COLORS.length] : FAMILY_COLOR; };
async function viewCalendar(main) {
  let cursor = today().slice(0, 7); // YYYY-MM
  let selected = today();
  main.innerHTML = `
    ${pageHead('カレンダー', '', 'カレンダー')}
    <div class="fos-cal-layout">
      <section class="fos-card fos-card--pad">
        <div class="fos-cal__nav">
          <button class="fos-iconbtn" id="prev" aria-label="前の月">${svg('m14 7-5 5 5 5')}</button>
          <h2 class="fos-h2" id="month"></h2>
          <button class="fos-iconbtn" id="next" aria-label="次の月">${svg('m10 7 5 5-5 5')}</button>
          <button class="fos-btn fos-btn--ghost fos-btn--sm" id="this-month">今月</button>
        </div>
        <div class="fos-dock fos-dock--noq">
        ${dockToggle(ICON_PERSON, 'cal-who-sum', '人で絞り込む')}
        ${dockAdd('予定を足す', 'data-open="event-box"')}
        <div class="fos-chips fos-calwho fos-dock__panel" id="cal-who" role="group" aria-label="人で絞り込む">
          <button class="fos-chip" data-who="" aria-pressed="false">全員</button>
          ${state.ctx.family.map((f) => `<button class="fos-chip" data-who="${esc(f.name)}" aria-pressed="false"><i class="fos-evsw" style="--ev:${memberColor(f.name)}"></i>${esc(f.name)}</button>`).join('')}
          <span class="fos-callegend"><span><i class="fos-evsw" style="--ev:${FAMILY_COLOR}"></i>家族</span><span><i class="fos-evsw fos-evsw--hol"></i>祝日</span></span>
        </div>
        </div>
        <div class="fos-cal" id="cal"></div>
      </section>
      <section class="fos-card fos-card--pad">
        <h2 class="fos-h3" id="day-title"></h2>
        <div id="day-list"></div>
        <details class="fos-disclosure fos-card--sheetable" id="event-box" data-sheet><summary>${svg('M12 5v14M5 12h14')}予定を足す</summary>
          <form class="fos-form" id="add-event">
            <label class="fos-field fos-field--wide"><span>予定</span><input name="title" required maxlength="200" placeholder="例: 陽菜のスイミング"></label>
            <label class="fos-field"><span>日付</span><input name="date" type="date" required></label>
            <label class="fos-field"><span>開始</span><input name="time" type="time"></label>
            <label class="fos-field"><span>部門</span><select name="department">${deptOptions('余暇')}</select></label>
            <label class="fos-field"><span>送迎</span><select name="driver">${memberOptions('', {}).replace('担当なし', 'なし')}</select></label>
            <label class="fos-field fos-field--wide"><span>場所</span><input name="location" maxlength="200"></label>
            <div class="fos-form__actions"><button class="fos-btn fos-btn--primary" type="submit">追加する</button></div>
          </form>
        </details>
      </section>
    </div>`;

  let events = [], lessons = null, holidaysByDate = {};
  // 人で絞り込む(選んだ人が参加・送迎する予定、その人の外のカレンダー・習い事、家族みんなの予定)。選んだ人は覚えておく
  let who = localStorage.getItem('fos-cal-who') || '';
  if (who && !state.ctx.family.some((f) => f.name === who)) who = '';
  const shown = (e) => !who || e.who === who || e.driver === who || e.participants?.includes(who) || (!e.busy && !e.lesson && !e.driver && !e.participants?.length);
  const paintWho = () => {
    $('#cal-who').querySelectorAll('[data-who]').forEach((b) => { const on = b.dataset.who === who; b.classList.toggle('is-active', on); b.setAttribute('aria-pressed', String(on)); });
    $('#cal-who-sum').textContent = who || '全員';
  };
  $('#cal-who').onclick = (e) => {
    const b = e.target.closest('[data-who]'); if (!b) return;
    who = b.dataset.who === who ? '' : b.dataset.who;
    if (who) localStorage.setItem('fos-cal-who', who); else localStorage.removeItem('fos-cal-who');
    paintWho(); paintMonth(); paintDay();
  };
  paintWho();
  const paintDay = () => {
    $('#day-title').textContent = `${md(selected)}(${weekday(selected)})の予定${holidaysByDate[selected] ? ` · ${holidaysByDate[selected]}` : ''}`;
    $('#add-event').date.value = selected;
    const list = events.filter((e) => e.starts_at.slice(0, 10) === selected && shown(e));
    $('#day-list').innerHTML = list.length ? `<ul class="fos-eventlist">${list.map((e) => `
      <li><span class="fos-eventlist__time"><i class="fos-evsw" style="--ev:${memberColor(e.who)}"></i>${e.starts_at.length > 10 ? e.starts_at.slice(11, 16) : '終日'}</span>
        <div><div class="fos-eventlist__title">${esc(e.title)}${e.lesson ? '<span class="fos-badge">習い事</span>' : ''}</div>
        <div class="fos-eventlist__meta">${deptChip(e.department)}${e.location ? `<span>${esc(e.location)}</span>` : ''}${e.driver ? `<span>送迎 ${esc(e.driver)}</span>` : ''}${e.participants?.length ? `<span>${e.participants.map(esc).join('・')}</span>` : ''}</div></div></li>`).join('')}</ul>` : emptyState('予定はありません');
  };
  const paint = async () => {
    const [y, m] = cursor.split('-').map(Number);
    $('#month').textContent = `${y}年${m}月`;
    const first = `${cursor}-01`;
    const start = addDays(first, -new Date(first + 'T00:00:00Z').getUTCDay());
    const end = addDays(start, 41);
    events = (await api('list_events', { from: start, to: end })).map((e) => ({ ...e, who: e.participants?.length === 1 ? e.participants[0] : null }));
    // 外のカレンダーの予定(「予定あり」)と祝日を重ねる
    const [busy, hol] = await Promise.all([api('list_busy', { from: start, to: end }).catch(() => []), api('list_holidays', { from: start, to: end }).catch(() => [])]);
    holidaysByDate = Object.fromEntries(hol.map((h) => [h.date, h.name]));
    for (const b of busy) {
      for (let d = b.start_at.slice(0, 10); d <= b.end_at.slice(0, 10); d = addDays(d, 1)) {
        events.push({ title: `${b.title}(${b.who})`, department: null, starts_at: b.all_day || d !== b.start_at.slice(0, 10) ? d : b.start_at, ends_at: b.end_at, busy: true, who: b.who });
      }
    }
    // 習い事を毎週の予定として重ねる
    lessons ??= await api('list_lessons', {}).catch(() => []);
    for (let i = 0; i < 42; i++) {
      const d = addDays(start, i), wd = new Date(d + 'T00:00:00Z').getUTCDay();
      for (const l of lessons) {
        if (l.status !== 'active' || l.weekday !== wd || (l.started_on && d < l.started_on)) continue;
        events.push({ title: `${l.name}(${l.member})`, department: '学び', starts_at: l.start_time ? `${d}T${l.start_time}` : d, location: l.provider, lesson: true, who: l.member });
      }
    }
    events.sort((a, b) => (a.starts_at < b.starts_at ? -1 : 1));
    paintMonth();
  };
  const paintMonth = () => {
    const first = `${cursor}-01`;
    const start = addDays(first, -new Date(first + 'T00:00:00Z').getUTCDay());
    const t = today();
    let html = WEEK.map((w, i) => `<div class="fos-cal__wd ${i === 0 ? 'is-sun' : i === 6 ? 'is-sat' : ''}">${w}</div>`).join('');
    for (let i = 0; i < 42; i++) {
      const d = addDays(start, i);
      const evs = events.filter((e) => e.starts_at.slice(0, 10) === d && shown(e));
      const hol = holidaysByDate[d];
      html += `<button class="fos-cal__day ${d.slice(0, 7) !== cursor ? 'is-out' : ''} ${d === t ? 'is-today' : ''} ${d === selected ? 'is-selected' : ''} ${hol ? 'is-holiday' : ''}" data-d="${d}">
        <span class="fos-cal__num">${+d.slice(8)}</span>${hol ? `<span class="fos-cal__hol">${esc(hol)}</span>` : ''}
        ${evs.slice(0, 3).map((e) => `<span class="fos-cal__ev ${e.busy ? 'is-busy' : ''}" style="--ev:${memberColor(e.who)}">${esc(e.title)}</span>`).join('')}
        ${evs.length > 3 ? `<span class="fos-cal__more">+${evs.length - 3}</span>` : ''}</button>`;
    }
    $('#cal').innerHTML = html;
    paintDay();
  };
  $('#cal').onclick = (e) => { const b = e.target.closest('[data-d]'); if (!b) return; selected = b.dataset.d; $('#cal').querySelectorAll('.fos-cal__day').forEach((x) => x.classList.toggle('is-selected', x === b)); paintDay(); };
  const shift = (n) => { const [y, m] = cursor.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); cursor = d.toISOString().slice(0, 7); paint(); };
  $('#prev').onclick = () => shift(-1);
  $('#next').onclick = () => shift(1);
  $('#this-month').onclick = () => { cursor = today().slice(0, 7); selected = today(); paint(); };
  const f = $('#add-event');
  f.onsubmit = async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(f));
    const args = { title: v.title.trim(), department: v.department, starts_at: v.time ? `${v.date}T${v.time}` : v.date };
    if (v.driver) args.driver = v.driver;
    if (v.location) args.location = v.location.trim();
    try { await api('add_event', args); toast('予定を足しました'); f.reset(); selected = v.date; cursor = v.date.slice(0, 7); await paint(); }
    catch (err) { toast(err.message, true); }
  };
  await paint();
}

// ───────── 部門 ─────────
// 部門ごとに、いちばん見たいものを左(広い列)の上に置く。右の列は どの部門でも タスク・予定・提案・ルール の順で同じ場所
//   finance: 収支のチャート / baby: 今日の育児 / extra: DEPT_EXTRA の中身
// 部門のページの並び: 上に提案(横に送るカード)、その下に左=部門ごとの中身、右=タスク・予定・ルール。ルーティンは一番下に畳む
const DEPT_LAYOUT = {
  finance: { top: ['insights'], main: ['finance'], side: ['tasks', 'events', 'rules'] },
  health: { top: ['insights'], main: ['baby', 'extra'], side: ['tasks', 'events', 'rules'] },
  living: { top: ['insights'], main: ['extra'], side: ['tasks', 'events', 'rules'] },
  learning: { top: ['insights'], main: ['extra'], side: ['tasks', 'events', 'rules'] },
  relations: { top: ['insights'], main: ['extra'], side: ['tasks', 'events', 'rules'] },
  leisure: { top: ['insights'], main: ['extra'], side: ['events', 'tasks', 'rules'] },
  management: { top: ['insights'], main: ['extra'], side: ['tasks', 'events', 'rules'] },
};
const SIDE_LIMIT = { tasks: 8, events: 6, insights: 3, rules: 4 };
const INSIGHT_NOTE = 'ルーティンで調べた結果';

function sideTaskRows(tasks) {
  const t = today();
  if (!tasks.length) return emptyState('タスクはありません');
  return `<ul class="fos-sidelist">${tasks.map((x) => `<li class="${x.status !== 'open' ? 'is-done' : ''}">
    <button class="fos-check" data-toggle="${x.id}" data-status="${x.status}" aria-label="完了にする">${svg('m6 12.5 4 4 8-9')}</button>
    <div><div class="fos-sidelist__title">${esc(x.title)}</div>
      <div class="fos-sidelist__meta"><span class="${x.due_date && x.due_date < t ? 'is-late' : ''}">${x.due_date ? when(x.due_date) : '期限なし'}</span>${x.assignee ? `<span>${esc(x.assignee)}</span>` : ''}</div></div></li>`).join('')}</ul>`;
}
function eventList(events) {
  return events.length ? `<ul class="fos-eventlist">${events.map((e) => `<li><span class="fos-eventlist__time">${when(e.starts_at)}</span><div><div class="fos-eventlist__title">${esc(e.title)}</div>${e.location ? `<div class="fos-eventlist__meta"><span>${esc(e.location)}</span></div>` : ''}</div></li>`).join('')}</ul>` : emptyState('予定はありません');
}
// 右の列の提案: 題をひらくと要点と出典が出る
function sideInsight(x) {
  const links = Array.isArray(x.links) ? x.links : [];
  return `<details class="fos-sidedetail" data-ia-card>${insightImg(x.id, 'fos-sidedetail__img')}<summary><span class="fos-sidedetail__meta">${md(jstDay(x.created_at))}${x.routine ? ` · ${esc(x.routine)}` : ''}</span><span class="fos-sidedetail__title">${esc(x.title)}</span></summary>
    <p>${esc(x.summary)}</p>
    ${links.length ? `<ul class="fos-insight__links">${links.map((l) => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.title || l.url)}</a></li>`).join('')}</ul>` : ''}
    <a class="fos-link" href="#/insights/${x.id}">くわしく見る</a>${iaBar(x.id, iaState(x))}</details>`;
}
function sideRule(r) {
  return `<details class="fos-sidedetail"><summary><span class="fos-sidedetail__meta">${r.kind === 'procedure' ? '手順' : 'ルール'}</span><span class="fos-sidedetail__title">${esc(r.title)}</span></summary><div class="fos-rule__body fos-md">${mdLite(r.body)}</div></details>`;
}
// 決まった件数より多いときは「ほか N件」で開く
const moreList = (items, n, one, label = 'ほか') => items.length > n ? `${items.slice(0, n).map(one).join('')}<details class="fos-sidemore"><summary>${label} ${items.length - n}件</summary>${items.slice(n).map(one).join('')}</details>` : items.map(one).join('');

// 健康の上: 子ども(3歳まで)ごとの今日の育児記録
async function deptBaby(box) {
  const t = today();
  const list = kids().filter((k) => k.birth_date && k.birth_date <= t && k.birth_date > addDays(t, -365 * 3 - 1));
  if (!list.length) { box.innerHTML = ''; return; }
  const days = await Promise.all(list.map((k) => api('get_baby_day', { member: k.name }).catch(() => null)));
  const rhythms = await Promise.all(list.map((k) => api('baby_rhythm', { member: k.name }).catch(() => null)));
  const hm = (min) => `${Math.floor(min / 60)}時間${min % 60}分`;
  const card = (k, d, rh) => {
    if (!d) return '';
    const nudge = rh?.now?.[0];
    const f = d.summary.feeds, milk = (f.formula?.count ?? 0) + (f.pumped?.count ?? 0), ml = (f.formula?.ml ?? 0) + (f.pumped?.ml ?? 0);
    const now = d.sleeping_since ? `${d.sleeping_since.slice(11, 16)}から寝ています` : d.last_feed ? `前の${d.last_feed.label}は${d.last_feed.minutes_ago < 60 ? `${d.last_feed.minutes_ago}分` : hm(d.last_feed.minutes_ago).replace(/0分$/, '')}前` : '';
    const stat = (code, label, value) => `<div class="fos-babystat">${babyIcon(code)}<div><span>${label}</span><strong>${value}</strong></div></div>`;
    return `<a class="fos-card fos-card--pad fos-babytoday" href="#/baby">
      <div class="fos-cardhead"><h2 class="fos-h3">${esc(k.name)}の今日<span class="fos-muted"> ${esc(d.age ?? '')}</span></h2><span class="fos-muted">${esc(now)}</span></div>
      <div class="fos-babystats">${stat('formula', 'ミルク', `${milk}回${ml ? ` ${ml}ml` : ''}`)}${stat('breast', '母乳', `${f.breast?.count ?? 0}回`)}${stat('sleep', '睡眠', hm(d.summary.sleep_min))}${stat('pee', 'おしっこ', `${d.summary.pee}回`)}${stat('poop', 'うんち', `${d.summary.poop}回`)}</div>
      ${nudge ? `<p class="fos-rhythm__now ${RHYTHM_TONE[nudge.status] ?? ''}">${esc(nudge.message)}</p>` : ''}</a>`;
  };
  box.innerHTML = `${sec('今日の育児', 'くわしくは育児記録へ')}${list.map((k, i) => card(k, days[i], rhythms[i])).join('')}`;
}

// 家計の上: 年度の着地見込みとチャート + 確認待ちの取引
async function deptFinance(box) {
  box.innerHTML = `<div id="df-unconfirmed"></div><div id="df-pl"></div>`;
  const [tx] = await Promise.all([api('list_transactions', { unconfirmed: true, limit: 100 }).catch(() => []), finPL($('#df-pl', box), { compact: true })]);
  const n = Array.isArray(tx) ? tx.length : (tx?.transactions?.length ?? 0);
  if (n) $('#df-unconfirmed', box).innerHTML = `<a class="fos-notice fos-notice--link" href="#/finance/tx">確認待ちの取引が ${n}件 あります(家族メールのカードの利用通知)。分類を確かめて確定してください ›</a>`;
}

async function viewDept(main, d) {
  const info = state.ctx.departments.find((x) => x.name === d.name);
  const t = today();
  const L = DEPT_LAYOUT[d.key] ?? { top: ['insights'], main: ['extra'], side: ['tasks', 'events', 'rules'] };
  const slot = (b) => `<div data-block="${b}"></div>`;
  main.innerHTML = `
    <header class="fos-pagehead fos-pagehead--dept"><p class="fos-eyebrow">7つの部門</p>
      <div class="fos-pagehead__row">${avatar(d.name)}<div><h1 class="fos-h1">${d.name}</h1><p class="fos-sub">${esc(info?.scope ?? '')}</p></div></div></header>
    ${(L.top ?? []).map(slot).join('')}
    <div class="fos-home fos-deptpage">
      <div class="fos-deptpage__main">${L.main.map(slot).join('')}</div>
      <aside class="fos-aside fos-deptpage__side">${L.side.map(slot).join('')}</aside>
    </div>
    ${state.isParent ? `<details class="fos-deptroutines"><summary><span class="fos-h3">ルーティン</span><span class="fos-muted" id="dept-routines-note">家庭秘書が時期が来たものを調べて「提案」に投稿します</span></summary><div class="fos-deptroutines__body" id="dept-routines"></div></details>` : ''}`;
  const box = (b) => main.querySelector(`[data-block="${b}"]`);
  const inSide = (b) => L.side.includes(b);
  const fail = (el) => (e) => { el.innerHTML = `<div class="fos-notice fos-notice--error">${esc(e.message)}</div>`; };

  // タスク(広い列では表、右の列では短い一覧)
  const tasksBox = box('tasks');
  const loadTasks = async () => {
    const tasks = await api('list_tasks', { department: d.name });
    if (inSide('tasks')) {
      $('#dept-tasks', tasksBox).innerHTML = sideTaskRows(tasks.slice(0, SIDE_LIMIT.tasks));
      $('#dept-tasks-all', tasksBox).textContent = tasks.length > SIDE_LIMIT.tasks ? `すべて(${tasks.length})` : 'タスクの一覧';
    } else $('#dept-tasks', tasksBox).innerHTML = taskRows(tasks);
  };
  if (tasksBox) {
    tasksBox.innerHTML = inSide('tasks')
      ? `<section class="fos-card fos-card--pad"><div class="fos-cardhead"><h2 class="fos-h3">タスク</h2><a class="fos-link" id="dept-tasks-all" href="#/tasks">タスクの一覧</a></div><div id="dept-tasks"></div>${addTaskForm(d.name)}</section>`
      : `${sec('タスク')}<section class="fos-card fos-card--pad">${addTaskForm(d.name)}</section><section class="fos-card" id="dept-tasks"></section>`;
    wireTaskToggles(tasksBox, loadTasks);
    wireAddTask(tasksBox, loadTasks);
  }

  const jobs = [
    tasksBox ? loadTasks().catch(fail($('#dept-tasks', tasksBox))) : null,
    state.isParent ? paintRoutines($('#dept-routines'), d.name).then(() => {
      // 畳んだ見出しに、件数と次に回すもの
      const n = $('#dept-routines').querySelectorAll('.fos-routines > li').length;
      const next = $('#dept-routines').querySelector('.fos-routines__when')?.textContent ?? '';
      if (n) $('#dept-routines-note').textContent = `${n}件 · ${next.split('·')[0].trim()}`;
    }) : null,
  ];
  if (box('extra') && DEPT_EXTRA[d.key]) jobs.push(DEPT_EXTRA[d.key](box('extra')).catch(fail(box('extra'))));
  if (box('baby')) jobs.push(deptBaby(box('baby')).catch(fail(box('baby'))));
  if (box('finance')) jobs.push(state.isParent ? deptFinance(box('finance')).catch(fail(box('finance'))) : null);

  if (box('events')) jobs.push(api('list_events', { department: d.name, from: t, to: addDays(t, 120) }).then((events) => {
    const n = SIDE_LIMIT.events;
    box('events').innerHTML = `<section class="fos-card fos-card--pad"><div class="fos-cardhead"><h2 class="fos-h3">これからの予定</h2><a class="fos-link" href="#/calendar">カレンダー</a></div>
      ${eventList(events.slice(0, n))}${events.length > n ? `<details class="fos-sidemore"><summary>ほか ${events.length - n}件</summary>${eventList(events.slice(n))}</details>` : ''}</section>`;
  }).catch(fail(box('events'))));

  if (box('insights')) jobs.push(Promise.all([api('list_insights', { department: d.name, limit: 12 }), api('list_insights', { department: d.name, saved: true, limit: 30 })]).then(([insights, saved]) => {
    const empty = emptyState('まだ提案はありません。ルーティンが回ると、ここに並びます');
    // 残したもの(流れても消えない)は、提案の上にまとめる
    const savedBlock = saved.length ? `<section class="fos-card fos-card--pad fos-savedlist"><div class="fos-cardhead"><h2 class="fos-h3">残したもの <span class="fos-muted">${saved.length}</span></h2></div>
      <ul class="fos-plainlist">${saved.map((x) => `<li><a href="#/insights/${x.id}"><strong>${esc(x.title)}</strong></a><span class="fos-muted">${md(jstDay(x.created_at))}</span></li>`).join('')}</ul></section>` : '';
    insights = insights.filter((x) => !x.saved_at);
    if (!inSide('insights') && !L.main.includes('insights')) {
      // 上の段: 提案を横に送るカードで並べる。残したものは小さく下に
      const savedRow = saved.length ? `<details class="fos-sidemore fos-sidemore--wide fos-savedrow"><summary>残したもの ${saved.length}件</summary><ul class="fos-plainlist">${saved.map((x) => `<li><a href="#/insights/${x.id}"><strong>${esc(x.title)}</strong></a><span class="fos-muted">${md(jstDay(x.created_at))}</span></li>`).join('')}</ul></details>` : '';
      box('insights').innerHTML = `${sec('提案', INSIGHT_NOTE)}${insights.length ? `<div class="fos-insightrow">${insights.map(insightCardCompact).join('')}</div>` : `<p class="fos-muted fos-insightrow__empty">まだ提案はありません。ルーティンが回ると、ここに並びます</p>`}${savedRow}`;
      return;
    }
    box('insights').innerHTML = savedBlock + (inSide('insights')
      ? `<section class="fos-card fos-card--pad"><div class="fos-cardhead"><h2 class="fos-h3">提案</h2><span class="fos-muted">${INSIGHT_NOTE}</span></div>${insights.length ? moreList(insights, SIDE_LIMIT.insights, sideInsight, 'すべて表示 ・ ほか') : empty}</section>`
      : `${sec('提案', INSIGHT_NOTE)}${insights.length ? `<div class="fos-insights">${insights.slice(0, 4).map(insightCard).join('')}</div>${insights.length > 4 ? `<details class="fos-sidemore fos-sidemore--wide"><summary>ほか ${insights.length - 4}件</summary><div class="fos-insights">${insights.slice(4).map(insightCard).join('')}</div></details>` : ''}` : `<section class="fos-card">${empty}</section>`}`);
  }).catch(fail(box('insights'))));

  if (box('rules')) jobs.push(api('list_rules', { department: d.name }).then((rules) => {
    box('rules').innerHTML = inSide('rules')
      ? `<section class="fos-card fos-card--pad"><div class="fos-cardhead"><h2 class="fos-h3">ルールと手順</h2><a class="fos-link" href="#/rules">ルールブック</a></div>${rules.length ? moreList(rules, SIDE_LIMIT.rules, sideRule) : emptyState('まだありません')}</section>`
      : `${sec('ルールと手順')}${rules.length ? `<div class="fos-rules">${rules.map(ruleCard).join('')}</div>` : `<section class="fos-card">${emptyState('まだありません')}</section>`}`;
  }).catch(fail(box('rules'))));

  await Promise.all(jobs);
}

// ───────── 部門ごとの中身(第2段階) ─────────
const sec = (title, note = '') => `<div class="fos-sechead"><h2 class="fos-h2">${title}</h2>${note ? `<span class="fos-muted">${note}</span>` : ''}</div>`;
const kids = () => state.ctx.family.filter((f) => f.role === '子');
const memberSelect = (name, selected, only) => `<select name="${name}">${(only ?? state.ctx.family).map((f) => `<option ${f.name === selected ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select>`;
// 1つのフォームを送って、そのあと描き直す
function onForm(root, sel, fn, after) {
  const f = $(sel, root); if (!f) return;
  f.onsubmit = async (e) => {
    e.preventDefault();
    const v = Object.fromEntries([...new FormData(f)].map(([k, x]) => [k, typeof x === 'string' ? x.trim() : x]).filter(([, x]) => x !== ''));
    try { await fn(v); f.reset(); toast('記録しました'); await after(); } catch (err) { toast(err.message, true); }
  };
}
// 線のグラフ。置いた場所の実際の幅で描く(viewBox を幅に合わせるので、文字は11px・線は2pxのまま大きくも小さくもならない)
// name は吹き出しに出す値の名前(省略で「値」)
function lineChart(points, unit, color, name) {
  if (points.length < 1) return `<div class="fos-chart fos-chart--empty">まだ記録がありません</div>`;
  return fitChart((W) => lineChartSvg({ points, unit, color, name }, W), 'fos-lchart');
}

// ── グラフの吹き出し ──
// 見た目は「オンチェーン金融動向DB」のグラフに合わせる: 濃い半透明の地に白い文字、見出し(太字)と合計、
// 色の四角・名前・値の行。ホバー(スマホはタップ)した月の列・点には薄い帯を敷く。
// 要素に tipAttr(見出し, 行, 見出しの右) を付けると出る。行は [色, 名前, 値]。色は 'hatch'(見込みの斜線)か空でもよい
const tipAttr = (h, rows = [], sub = '') => `data-tip="${esc(JSON.stringify({ h, s: sub, r: rows }))}"`;
const tipEl = document.createElement('div');
tipEl.className = 'fos-tip';
tipEl.setAttribute('role', 'tooltip');
document.body.append(tipEl);
let tipOn = null;
const swatch = (c) => (c === 'hatch' ? '<i class="fos-tip__hatch"></i>' : c && /^[#\w(),.%\s-]+$/.test(c) ? `<i style="background:${c}"></i>` : '');
function showTip(el, x, y, touch = false) {
  if (tipOn !== el) {
    tipOn?.classList.remove('is-tip');
    tipOn = el; el.classList.add('is-tip');
    let t; try { t = JSON.parse(el.dataset.tip); } catch { return; }
    tipEl.innerHTML = `<div class="fos-tip__h"><b>${esc(t.h)}</b>${t.s ? `<span>${esc(t.s)}</span>` : ''}</div>`
      + (t.r ?? []).map(([c, n, v]) => `<div class="fos-tip__row"><span>${swatch(c)}${esc(n)}</span><b>${esc(v)}</b></div>`).join('');
    tipEl.classList.add('is-on');
  }
  // カーソルの右下に出す(タッチは指で隠れないよう指の上)。画面からはみ出すときは左・上・下に回す
  const r = tipEl.getBoundingClientRect(), g = 14;
  let left = x + g, top = touch ? y - g * 2 - r.height : y + g;
  if (top < 8) top = y + g * 2;
  if (left + r.width > innerWidth - 8) left = x - g - r.width;
  if (top + r.height > innerHeight - 8) top = y - g - r.height;
  tipEl.style.transform = `translate(${Math.round(Math.max(8, left))}px, ${Math.round(Math.max(8, top))}px)`;
}
function hideTip() {
  tipOn?.classList.remove('is-tip');
  tipOn = null;
  tipEl.classList.remove('is-on');
}
document.addEventListener('pointermove', (e) => {
  const el = e.target.closest?.('[data-tip]');
  if (el) showTip(el, e.clientX, e.clientY, e.pointerType === 'touch');
  else if (tipOn && e.pointerType === 'mouse') hideTip();
}, { passive: true });
document.addEventListener('pointerdown', (e) => {
  const el = e.target.closest?.('[data-tip]');
  if (el) showTip(el, e.clientX, e.clientY, e.pointerType === 'touch'); else hideTip();
}, { passive: true });
document.addEventListener('pointerleave', hideTip);
addEventListener('scroll', hideTip, { passive: true, capture: true });
addEventListener('hashchange', hideTip);
// グラフの月の見出し(2026-10 → 2026年10月)
const ymLabel = (m) => `${m.slice(0, 4)}年${+m.slice(5, 7)}月`;
// 幅に合わせて描くグラフ。draw(W) は幅 W(px)の SVG を返す関数。置いた場所の実際の幅で描き、幅が変わったら描き直す
// (viewBox を実際の幅にするので、文字や線の太さが画面の幅で大きくも小さくもならない)
const fitDraws = new Map();
let fitSeq = 0;
function fitChart(draw, cls = '') {
  const id = `fc${++fitSeq}`;
  fitDraws.set(id, draw);
  return `<div class="fos-fitchart ${cls}" data-fit="${id}"></div>`;
}
// 目盛りの切りのいい間隔(1・2・2.5・5 × 10のべき)
function niceStep(range, count) {
  const raw = range / Math.max(1, count), p = 10 ** Math.floor(Math.log10(raw || 1));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? 10 * p;
}
function lineChartSvg({ points, unit, color, name = '値' }, W) {
  const H = 180, P = { l: 48, r: 14, t: 12, b: 26 };
  const xs = points.map((p) => new Date(p.x + 'T00:00:00Z').getTime()), ys = points.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const step = niceStep((y1 - y0) || Math.abs(y1) * 0.1 || 1, 4);
  const lo = Math.floor((y0 - step * 0.3) / step) * step, hi = Math.ceil((y1 + step * 0.3) / step) * step;
  const X = (t) => (x1 === x0 ? (P.l + W - P.r) / 2 : P.l + ((t - x0) / (x1 - x0)) * (W - P.l - P.r)), Y = (v) => H - P.b - ((v - lo) / (hi - lo)) * (H - P.t - P.b);
  const dec = (String(+step.toFixed(10)).split('.')[1] ?? '').length; // 0.5 なら1桁、2.5 なら1桁、10 なら0桁
  const ticks = Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => +(lo + step * i).toFixed(10));
  // 横の目盛り: 毎月1日の点だけなら「月」、それ以外は「月/日」。幅に入る数(70pxに1つ)まで間引く
  const monthly = points.every((p) => p.x.slice(8, 10) === '01');
  const xl = (s, i) => (monthly ? (i === 0 || s.slice(5, 7) === '01' ? `${s.slice(0, 4)}/${+s.slice(5, 7)}` : `${+s.slice(5, 7)}月`) : md(s));
  const every = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor((W - P.l - P.r) / 70))));
  const lastI = points.length - 1;
  return `<svg class="fos-chart" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(unit)}の推移">
    ${ticks.map((t) => `<line x1="${P.l}" x2="${W - P.r}" y1="${Y(t)}" y2="${Y(t)}" class="fos-chart__grid"/><text x="${P.l - 6}" y="${Y(t) + 4}" text-anchor="end" class="fos-chart__axis">${t.toLocaleString(undefined, { minimumFractionDigits: dec, maximumFractionDigits: dec })}</text>`).join('')}
    ${points.map((p, i) => ((i % every === 0 && lastI - i >= every * 0.75) || i === lastI ? `<text x="${X(xs[i])}" y="${H - 6}" text-anchor="${points.length > 1 && i === 0 ? 'start' : points.length > 1 && i === lastI ? 'end' : 'middle'}" class="fos-chart__axis">${xl(p.x, i)}</text>` : '')).join('')}
    <polyline points="${points.map((p, i) => `${X(xs[i]).toFixed(1)},${Y(p.y).toFixed(1)}`).join(' ')}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    ${points.map((p, i) => {
      // ホバーの帯は、となりの点との中間まで
      const cx = X(xs[i]), l = i ? (X(xs[i - 1]) + cx) / 2 : P.l, r = i < lastI ? (cx + X(xs[i + 1])) / 2 : W - P.r;
      return `<g class="fos-hpt" ${tipAttr(monthly ? ymLabel(p.x) : p.x.replace(/-/g, '/'), [[color, name, p.label ?? `${p.y.toLocaleString()}${unit}`]])}><rect class="fos-hz" x="${l.toFixed(1)}" y="${P.t}" width="${Math.max(1, r - l).toFixed(1)}" height="${H - P.t - P.b}"/>
        <circle cx="${cx.toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="4" fill="${color}" stroke="var(--layer)" stroke-width="2"/></g>`;
    }).join('')}
  </svg>`;
}
// 画面に .fos-fitchart が出てきたら描き、幅が変わったら描き直す
const fitResize = new ResizeObserver((entries) => {
  for (const e of entries) {
    const el = e.target, w = Math.round(el.clientWidth);
    if (!w || w === el._w || !el._draw) continue;
    el._w = w;
    try { el.innerHTML = el._draw(Math.max(200, w)); } catch (err) { console.error(err); el.textContent = ''; }
  }
});
new MutationObserver(() => {
  document.querySelectorAll('.fos-fitchart:not([data-on])').forEach((el) => {
    el.dataset.on = '1';
    el._draw = fitDraws.get(el.dataset.fit); fitDraws.delete(el.dataset.fit);
    fitResize.observe(el);
  });
  // 画面に出なかったもの(すぐ描き替えられた部分)の関数は捨てる
  if (fitDraws.size > 50) for (const k of [...fitDraws.keys()].slice(0, fitDraws.size - 50)) fitDraws.delete(k);
}).observe(document.body, { childList: true, subtree: true });

const STATUS_LABEL = { done: ['済み', 'done'], due: ['時期です', 'pending'], soon: ['もうすぐ', 'info'], overdue: ['時期を過ぎています', 'late'], later: ['この先', ''] };

async function renderHealth(box) {
  const parent = state.isParent;
  box.innerHTML = `${sec('予防接種・健診', '生年月日から計算した標準的な目安です。実際の時期は自治体の案内とかかりつけ医に合わせてください')}<div id="h-imm"></div>
    ${sec('成長の記録')}<section class="fos-card fos-card--pad" id="h-growth"></section>
    ${sec('通院の記録')}<section class="fos-card fos-card--pad" id="h-visits"></section>`;
  const paintImm = async () => {
    const data = await api('get_immunization_schedule', {});
    $('#h-imm', box).innerHTML = data.children.length ? data.children.map((c) => {
      const near = c.items.filter((i) => !['later', 'done'].includes(i.status)), later = c.items.filter((i) => i.status === 'later'), doneItems = c.items.filter((i) => i.status === 'done');
      const row = (i) => `<li><div><div class="fos-plainlist__meta"><strong>${esc(i.name)}</strong><span class="fos-badge">${i.group}</span><span class="fos-badge fos-badge--${STATUS_LABEL[i.status][1]}">${STATUS_LABEL[i.status][0]}</span></div>
        <p class="fos-muted">目安 ${i.from.replace(/-/g, '/')}〜${i.to.replace(/-/g, '/')}${i.note ? ` · ${esc(i.note)}` : ''}${i.done_on ? ` · ${i.done_on} 済み` : ''}</p></div>
        ${parent && i.status !== 'done' ? `<button class="fos-btn fos-btn--ghost fos-btn--sm" data-imm="${i.code}" data-member="${esc(c.member)}">済みにする</button>` : ''}</li>`;
      return `<section class="fos-card fos-card--pad"><div class="fos-cardhead"><h3 class="fos-h3">${esc(c.member)}<span class="fos-muted"> ${esc(c.age ?? '')}</span></h3>
        ${parent && c.items.some((i) => i.status === 'overdue') ? `<button class="fos-btn fos-btn--ghost fos-btn--sm" data-imm-past="${esc(c.member)}">過去の分をまとめて済みに</button>` : ''}</div>
        <ul class="fos-plainlist">${near.map(row).join('') || '<li class="fos-muted">いま時期のものはありません</li>'}</ul>
        ${later.length ? `<details class="fos-disclosure"><summary>この先の予定(${later.length})</summary><ul class="fos-plainlist">${later.map(row).join('')}</ul></details>` : ''}
        ${doneItems.length ? `<details class="fos-disclosure"><summary>済み(${doneItems.length})</summary><ul class="fos-plainlist">${doneItems.map(row).join('')}</ul></details>` : ''}</section>`;
    }).join('') : `<section class="fos-card">${emptyState('子どもの生年月日が登録されていません(管理 › 家族 で登録できます)')}</section>`;
  };
  $('#h-imm', box).addEventListener('click', async (e) => {
    const b = e.target.closest('[data-imm]'), p = e.target.closest('[data-imm-past]');
    try {
      if (b) { const d = await askText('受けた日', today(), { type: 'date' }); if (!d) return; await api('log_immunization', { member: b.dataset.member, code: b.dataset.imm, done_on: d }); toast('済みにしました'); }
      else if (p) { if (!await askConfirm(`${p.dataset.immPast}の、時期を過ぎた分をまとめて「済み」にします。よろしいですか？`)) return; const r = await api('mark_past_immunizations_done', { member: p.dataset.immPast }); toast(`${r.marked}件を済みにしました`); }
      else return;
      await paintImm();
    } catch (err) { toast(err.message, true); }
  });

  let growthWho = kids()[0]?.name ?? state.ctx.me.name;
  const paintGrowth = async () => {
    const g = (await api('list_health', { kind: 'growth', member: growthWho })).growth;
    const pt = (k) => g.filter((r) => r[k] != null).map((r) => ({ x: r.measured_on, y: r[k] }));
    $('#h-growth', box).innerHTML = `<div class="fos-seg" id="g-who">${state.ctx.family.map((f) => `<button class="${f.name === growthWho ? 'is-active' : ''}" data-v="${esc(f.name)}">${esc(f.name)}</button>`).join('')}</div>
      <div class="fos-charts"><div><h4 class="fos-h4">身長(cm)</h4>${lineChart(pt('height_cm'), 'cm', '#2337a0', '身長')}</div><div><h4 class="fos-h4">体重(kg)</h4>${lineChart(pt('weight_kg'), 'kg', '#1f7a5c', '体重')}</div></div>
      ${g.length ? `<details class="fos-disclosure"><summary>記録の一覧(${g.length})</summary><ul class="fos-plainlist">${g.slice().reverse().map((r) => `<li><span>${r.measured_on}</span><span>${[r.height_cm && `${r.height_cm}cm`, r.weight_kg && `${r.weight_kg}kg`, r.head_cm && `頭囲${r.head_cm}cm`].filter(Boolean).join(' · ')}</span></li>`).join('')}</ul></details>` : ''}
      ${parent ? `<form class="fos-form" id="g-add">
        <label class="fos-field"><span>測った日</span><input name="measured_on" type="date" value="${today()}" required></label>
        <label class="fos-field"><span>身長(cm)</span><input name="height_cm" type="number" step="0.1" min="30" max="220"></label>
        <label class="fos-field"><span>体重(kg)</span><input name="weight_kg" type="number" step="0.01" min="1" max="200"></label>
        <label class="fos-field"><span>頭囲(cm)</span><input name="head_cm" type="number" step="0.1" min="20" max="70"></label>
        <div class="fos-form__actions"><button class="fos-btn fos-btn--primary">${esc(growthWho)}の記録を足す</button></div></form>` : ''}`;
    $('#g-who', box).onclick = (e) => { const b = e.target.closest('button'); if (b) { growthWho = b.dataset.v; paintGrowth(); } };
    onForm(box, '#g-add', (v) => api('log_growth', { member: growthWho, ...v, height_cm: v.height_cm && +v.height_cm, weight_kg: v.weight_kg && +v.weight_kg, head_cm: v.head_cm && +v.head_cm }), paintGrowth);
  };

  const paintVisits = async () => {
    const v = (await api('list_health', { kind: 'visits', limit: 30 })).visits;
    $('#h-visits', box).innerHTML = `${v.length ? `<ul class="fos-plainlist">${v.map((x) => `<li><div><div class="fos-plainlist__meta"><strong>${esc(x.member)}</strong><span>${x.visited_on}</span>${x.facility ? `<span>${esc(x.facility)}</span>` : ''}${x.next_visit ? `<span class="fos-badge fos-badge--pending">次回 ${md(x.next_visit)}</span>` : ''}</div>
      <p>${esc(x.reason)}${x.diagnosis ? ` → ${esc(x.diagnosis)}` : ''}</p>${x.treatment ? `<p class="fos-muted">${esc(x.treatment)}</p>` : ''}</div></li>`).join('')}</ul>` : emptyState('まだ通院の記録はありません')}
      ${parent ? `<details class="fos-disclosure"><summary>${svg('M12 5v14M5 12h14')}通院を記録する</summary><form class="fos-form" id="v-add">
        <label class="fos-field"><span>誰が</span>${memberSelect('member', kids()[0]?.name)}</label>
        <label class="fos-field"><span>受診した日</span><input name="visited_on" type="date" value="${today()}" required></label>
        <label class="fos-field fos-field--wide"><span>病院・クリニック</span><input name="facility" maxlength="100"></label>
        <label class="fos-field fos-field--wide"><span>症状・目的</span><input name="reason" required maxlength="300" placeholder="例: 発熱と咳"></label>
        <label class="fos-field fos-field--wide"><span>診断</span><input name="diagnosis" maxlength="300"></label>
        <label class="fos-field fos-field--wide"><span>処方・処置</span><input name="treatment" maxlength="500"></label>
        <label class="fos-field"><span>次の受診日</span><input name="next_visit" type="date"></label>
        <div class="fos-form__actions"><button class="fos-btn fos-btn--primary">記録する</button></div></form></details>` : ''}`;
    onForm(box, '#v-add', (x) => api('log_visit', x), paintVisits);
  };
  await Promise.all([paintImm(), paintGrowth(), paintVisits()]);
}

async function renderRelations(box) {
  if (!state.isParent) { box.innerHTML = ''; return; }
  box.innerHTML = `${sec('お返し待ち')}<section class="fos-card fos-card--pad" id="r-pending"></section>
    ${sec('もらった・贈った')}<section class="fos-card fos-card--pad" id="r-gifts"></section>
    ${sec('親族・知人の名簿')}<section class="fos-card fos-card--pad" id="r-contacts"></section>`;
  const SIDE = { husband: '夫側', wife: '妻側', both: '両方', friend: '友人', other: 'その他' };
  let contacts = [];
  const paintPending = async () => {
    const g = await api('list_gifts', { pending_only: true });
    $('#r-pending', box).innerHTML = g.length ? `<ul class="fos-plainlist">${g.map((x) => `<li><div><div class="fos-plainlist__meta"><strong>${esc(x.who)}さん</strong>${x.occasion ? `<span>${esc(x.occasion)}</span>` : ''}<span class="fos-badge ${x.return_due && x.return_due < today() ? 'fos-badge--late' : 'fos-badge--pending'}">期限 ${x.return_due ? md(x.return_due) : '—'}</span></div><p>もらったもの: ${esc(x.item)}${x.amount ? `(${yen(x.amount)}くらい)` : ''}</p></div>
      <button class="fos-btn fos-btn--ghost fos-btn--sm" data-returned="${x.id}">お返しした</button></li>`).join('')}</ul>` : emptyState('お返し待ちはありません');
  };
  $('#r-pending', box).addEventListener('click', async (e) => {
    const b = e.target.closest('[data-returned]'); if (!b) return;
    const item = await askText('お返しの品(わかれば)', ''); if (item === null) return;
    try { await api('update_gift', { id: +b.dataset.returned, return_status: 'done', return_item: item || undefined }); toast('お返し済みにしました'); await Promise.all([paintPending(), paintGifts()]); } catch (err) { toast(err.message, true); }
  });
  const paintGifts = async () => {
    const g = await api('list_gifts', {});
    $('#r-gifts', box).innerHTML = `${g.length ? `<ul class="fos-plainlist">${g.slice(0, 30).map((x) => `<li><div><div class="fos-plainlist__meta"><span class="fos-badge">${x.direction === 'received' ? 'もらった' : '贈った'}</span><strong>${esc(x.who)}さん</strong><span>${md(x.gift_on)}</span>${x.occasion ? `<span>${esc(x.occasion)}</span>` : ''}${x.return_status === 'done' ? '<span class="fos-badge fos-badge--done">お返し済み</span>' : ''}</div><p>${esc(x.item)}${x.amount ? `(${yen(x.amount)}くらい)` : ''}${x.return_item ? ` → お返し: ${esc(x.return_item)}` : ''}</p></div></li>`).join('')}</ul>` : emptyState('まだ記録はありません')}
      <details class="fos-disclosure"><summary>${svg('M12 5v14M5 12h14')}記録する</summary><form class="fos-form" id="g2-add">
        <label class="fos-field"><span>向き</span><select name="direction"><option value="received">もらった</option><option value="given">贈った</option></select></label>
        <label class="fos-field"><span>相手</span><input name="contact" list="r-names" required maxlength="60"></label>
        <label class="fos-field"><span>きっかけ</span><input name="occasion" maxlength="40" placeholder="出産祝い・お歳暮 など"></label>
        <label class="fos-field"><span>日付</span><input name="gift_on" type="date" value="${today()}" required></label>
        <label class="fos-field fos-field--wide"><span>品物</span><input name="item" required maxlength="200"></label>
        <label class="fos-field"><span>金額(円)</span><input name="amount" type="number" min="0"></label>
        <div class="fos-form__actions"><button class="fos-btn fos-btn--primary">記録する</button></div></form>
        <datalist id="r-names">${contacts.map((c) => `<option value="${esc(c.name)}">`).join('')}</datalist></details>`;
    onForm(box, '#g2-add', (v) => api('log_gift', { ...v, amount: v.amount && +v.amount }), () => Promise.all([paintPending(), paintGifts()]));
  };
  const paintContacts = async () => {
    contacts = await api('list_contacts', {});
    $('#r-contacts', box).innerHTML = `${contacts.length ? `<div class="fos-table fos-table--contacts" role="table"><div class="fos-table__head" role="row"><span>名前</span><span>続柄</span><span>側</span><span>世帯</span><span>誕生日</span><span>メモ</span></div>
      ${contacts.map((c) => `<div class="fos-table__row" role="row"><span class="fos-table__title">${esc(c.name)}${c.kana ? `<span class="fos-table__note">${esc(c.kana)}</span>` : ''}</span><span>${esc(c.relation ?? '—')}</span><span>${SIDE[c.side] ?? '—'}</span><span>${esc(c.household ?? '—')}</span><span>${c.birthday ? c.birthday.replace(/^--/, '') : '—'}</span><span class="fos-muted">${esc(c.notes ?? '')}</span></div>`).join('')}</div>` : emptyState('まだ名簿はありません')}
      <details class="fos-disclosure"><summary>${svg('M12 5v14M5 12h14')}名簿に足す</summary><form class="fos-form" id="c-add">
        <label class="fos-field"><span>名前</span><input name="name" required maxlength="60"></label>
        <label class="fos-field"><span>よみ</span><input name="kana" maxlength="60"></label>
        <label class="fos-field"><span>続柄</span><input name="relation" maxlength="40" placeholder="夫の父 など"></label>
        <label class="fos-field"><span>側</span><select name="side">${Object.entries(SIDE).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
        <label class="fos-field"><span>世帯</span><input name="household" maxlength="60" placeholder="〇〇家"></label>
        <label class="fos-field"><span>誕生日</span><input name="birthday" type="date"></label>
        <label class="fos-field fos-field--wide"><span>メモ(好み・アレルギー)</span><input name="notes" maxlength="1000"></label>
        <div class="fos-form__actions"><button class="fos-btn fos-btn--primary">足す</button></div></form></details>`;
    onForm(box, '#c-add', (v) => api('add_contact', v), async () => { await paintContacts(); await paintGifts(); });
  };
  await paintContacts();
  await Promise.all([paintPending(), paintGifts()]);
}

async function renderLearning(box) {
  const parent = state.isParent;
  box.innerHTML = `${sec('習い事', '毎週の曜日と時間を入れると、カレンダーにも出ます')}<div class="fos-insights" id="l-list"></div><div id="l-add"></div>`;
  const paint = async () => {
    const rows = await api('list_lessons', { include_ended: true });
    $('#l-list', box).innerHTML = rows.length ? rows.map((l) => `<article class="fos-insight ${l.status !== 'active' ? 'is-off' : ''}">
      <div class="fos-insight__meta"><span class="fos-badge">${esc(l.member)}</span>${l.status !== 'active' ? `<span class="fos-badge">${l.status === 'paused' ? '休み中' : 'やめた'}</span>` : ''}</div>
      <h3 class="fos-insight__title">${esc(l.name)}</h3>
      <p class="fos-insight__summary">${[l.weekday_label, l.start_time && esc(`${l.start_time}${l.end_time ? `〜${l.end_time}` : ''}`)].filter(Boolean).join(' ') || '曜日未設定'}${l.provider ? ` · ${esc(l.provider)}` : ''}</p>
      ${l.fee_monthly != null ? `<p class="fos-muted">月謝 ${yen(l.fee_monthly)}</p>` : ''}${l.notes ? `<p class="fos-muted">${esc(l.notes)}</p>` : ''}
      ${parent && l.status !== 'ended' ? `<div class="fos-btnrow">${l.status === 'active' ? `<button class="fos-btn fos-btn--ghost fos-btn--sm" data-l="${l.id}" data-s="paused">休む</button>` : `<button class="fos-btn fos-btn--ghost fos-btn--sm" data-l="${l.id}" data-s="active">再開</button>`}<button class="fos-btn fos-btn--ghost fos-btn--sm" data-l="${l.id}" data-s="ended">やめた</button></div>` : ''}
    </article>`).join('') : `<section class="fos-card">${emptyState('まだ習い事は登録されていません')}</section>`;
  };
  $('#l-list', box).addEventListener('click', async (e) => {
    const b = e.target.closest('[data-l]'); if (!b) return;
    if (b.dataset.s === 'ended' && !await askConfirm('やめたことにします。よろしいですか？')) return;
    try { await api('update_lesson', { id: +b.dataset.l, status: b.dataset.s }); await paint(); } catch (err) { toast(err.message, true); }
  });
  if (parent) {
    $('#l-add', box).innerHTML = `<section class="fos-card fos-card--pad"><details class="fos-disclosure" style="margin-top:0"><summary>${svg('M12 5v14M5 12h14')}習い事を登録する</summary><form class="fos-form" id="les-add">
      <label class="fos-field"><span>誰の</span>${memberSelect('member', kids()[0]?.name)}</label>
      <label class="fos-field"><span>習い事</span><input name="name" required maxlength="60" placeholder="スイミング"></label>
      <label class="fos-field fos-field--wide"><span>教室・場所</span><input name="provider" maxlength="100"></label>
      <label class="fos-field"><span>曜日</span><select name="weekday"><option value="">なし</option>${WEEK.map((w, i) => `<option value="${i}">${w}曜</option>`).join('')}</select></label>
      <label class="fos-field"><span>始まり</span><input name="start_time" type="time"></label>
      <label class="fos-field"><span>終わり</span><input name="end_time" type="time"></label>
      <label class="fos-field"><span>月謝(円)</span><input name="fee_monthly" type="number" min="0"></label>
      <label class="fos-field fos-field--wide"><span>メモ(振替・持ち物など)</span><input name="notes" maxlength="1000"></label>
      <div class="fos-form__actions"><button class="fos-btn fos-btn--primary">登録する</button></div></form></details></section>`;
    onForm(box, '#les-add', (v) => api('add_lesson', { ...v, fee_monthly: v.fee_monthly && +v.fee_monthly }), paint);
  }
  await paint();
}

// 議事録を直すダイアログ。保存したら true
function editMinutes(m) {
  return new Promise((resolve, reject) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'fos-modal fos-modal--wide';
    const items = (k) => m.items.filter((i) => i.kind === k).map((i) => i.content).join('\n');
    dlg.innerHTML = `<form method="dialog" class="fos-form fos-form--modal">
      <h2 class="fos-h2 fos-field--full">議事録を直す</h2>
      <label class="fos-field"><span>話した日</span><input name="held_on" type="date" value="${esc(m.held_on)}" required></label>
      <label class="fos-field"><span>出た人</span><input name="attendees" maxlength="200" value="${esc(m.attendees ?? '')}"></label>
      <label class="fos-field fos-field--full"><span>題</span><input name="title" maxlength="100" required value="${esc(m.title)}"></label>
      <label class="fos-field fos-field--full"><span>本文</span><textarea name="body" rows="7" maxlength="20000">${esc(m.body ?? '')}</textarea></label>
      <label class="fos-field fos-field--full"><span>決めたこと(1行に1つ)</span><textarea name="decisions" rows="3">${esc(items('decision'))}</textarea></label>
      <label class="fos-field fos-field--full"><span>次に話すこと(1行に1つ)</span><textarea name="topics" rows="2">${esc(items('topic'))}</textarea></label>
      ${m.tasks.length ? `<div class="fos-field fos-field--full"><span>この議事録のタスク(直すのはタスクの画面で)</span><ul class="fos-insight__links">${m.tasks.map((t) => `<li>${esc(t.title)}${t.assignee ? ` @${esc(t.assignee)}` : ''}${t.due_date ? ` ~${md(t.due_date)}` : ''}${t.status === 'done' ? '(完了)' : ''}</li>`).join('')}</ul></div>` : ''}
      <label class="fos-field fos-field--full"><span>やることを足す(1行に1つ。「@担当」「~期限」も書ける)</span><textarea name="add_tasks" rows="2"></textarea></label>
      ${m.transcript != null ? `<details class="fos-field fos-field--full fos-min-transcript"><summary>文字起こしの全文</summary><textarea name="transcript" rows="8" maxlength="100000">${esc(m.transcript)}</textarea></details>` : ''}
      <div class="fos-form__actions fos-field--full"><button class="fos-btn fos-btn--ghost" value="cancel" formnovalidate>やめる</button><button class="fos-btn fos-btn--primary" value="save">保存する</button></div>
    </form>`;
    document.body.appendChild(dlg);
    dlg.showModal();
    dlg.addEventListener('close', async () => {
      const v = Object.fromEntries(new FormData(dlg.querySelector('form')));
      dlg.remove();
      if (dlg.returnValue !== 'save') return resolve(false);
      const lines = (x) => (x ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
      const add_tasks = lines(v.add_tasks).map((l) => ({ title: l.replace(/@\S+/, '').replace(/~\d{4}-\d{2}-\d{2}/, '').trim(), assignee: l.match(/@(\S+)/)?.[1], due_date: l.match(/~(\d{4}-\d{2}-\d{2})/)?.[1] }));
      try {
        await api('update_minutes', { id: m.id, held_on: v.held_on, title: v.title.trim(), attendees: v.attendees, body: v.body, decisions: lines(v.decisions), topics: lines(v.topics), add_tasks, ...(v.transcript !== undefined ? { transcript: v.transcript } : {}) });
        toast('議事録を直しました'); resolve(true);
      } catch (err) { reject(err); }
    });
  });
}

// ───────── 家族会議の録音 → 文字起こし → 議事録の下書き(src/minutes-audio.ts) ─────────
// 録音は30秒ずつに区切り、16kHz モノラルの WAV にして送る(Whisper がどの端末の録音でも読めるように)。
// 文字起こしは区切りごとに順番に返ってくるので、会議の途中から読める。途中の文字起こしは端末に残し、閉じても続きから使える
const REC_KEY = 'fos-minutes-transcript';
const REC_SECONDS = 30;
const recClock = (sec) => `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
async function decode16k(blob) {
  const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const buf = await new Ctx(1, 1, 16000).decodeAudioData(await blob.arrayBuffer());
  if (buf.numberOfChannels === 1) return buf.getChannelData(0);
  const out = new Float32Array(buf.length);
  for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) out[i] += d[i] / buf.numberOfChannels; }
  return out;
}
function wav16k(x) {
  const v = new DataView(new ArrayBuffer(44 + x.length * 2));
  const w = (o, t) => [...t].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + x.length * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, x.length * 2, true);
  for (let i = 0; i < x.length; i++) { const s = Math.max(-1, Math.min(1, x[i])); v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
  return new Blob([v], { type: 'audio/wav' });
}
const quiet = (x) => { let t = 0; for (let i = 0; i < x.length; i += 4) t += x[i] * x[i]; return Math.sqrt(t / Math.ceil(x.length / 4)) < 0.004; };

function minutesRecorder(el, opts) {
  let lines = (() => { try { return JSON.parse(localStorage.getItem(REC_KEY) || '[]'); } catch { return []; } })();
  let phase = 'idle', t0 = 0, stream = null, rec = null, cut = null, tick = null, lock = null, waiting = 0, queue = Promise.resolve(), lastStop = Promise.resolve(), progress = '';
  const save = () => localStorage.setItem(REC_KEY, JSON.stringify(lines));
  const transcript = () => lines.map((l) => `[${recClock(l.at)}] ${l.text}`).join('\n');
  const paint = () => {
    const text = lines.length ? `<div class="fos-rec__text">${lines.map((l) => `<p><time>${recClock(l.at)}</time>${esc(l.text)}</p>`).join('')}</div>` : '';
    // 議事録にまとめるのは、既定では Cloudflare の中(Workers AI)。外の AI(頼み先)に頼むのは、選んだときだけ(会話の全文が外に出るため)
    const viaAgent = `<label class="fos-field--check fos-rec__note"><input type="checkbox" data-rec="agent" ${localStorage.getItem('fos-minutes-agent') === '1' ? 'checked' : ''}><span>頼み先の AI(Grok など)にまとめてもらう(会議の文字起こしの全文が外の AI に送られます)</span></label>`;
    if (phase === 'idle') {
      el.innerHTML = (lines.length
        ? `<div class="fos-rec__row"><strong>文字起こしが残っています</strong><span class="fos-muted">${transcript().length}文字</span></div>${text}
           <div class="fos-btnrow"><button class="fos-btn fos-btn--primary" data-rec="draft">議事録にまとめる</button><button class="fos-btn fos-btn--ghost" data-rec="more">続けて録音する</button><button class="fos-btn fos-btn--ghost" data-rec="discard">捨てる</button></div>`
        : `<div class="fos-btnrow"><button class="fos-btn fos-btn--primary" data-rec="start"><i class="fos-rec__dot"></i>録音して議事録を作る</button>
             <label class="fos-btn fos-btn--ghost">音声ファイルから<input type="file" accept="audio/*,video/mp4,.m4a" hidden data-rec="file"></label></div>
           <p class="fos-muted fos-rec__note">話しているあいだに30秒ずつ文字にして、終わったら議事録の下書きを作ります。音声は残しません。</p>`) + viaAgent;
    } else if (phase === 'rec') {
      el.innerHTML = `<div class="fos-rec__row"><i class="fos-rec__dot is-live"></i><strong class="fos-rec__time">${recClock((Date.now() - t0) / 1000)}</strong><span class="fos-muted">録音中${waiting ? ` · 文字にしています` : ''}</span>
        <button class="fos-btn fos-btn--primary fos-btn--sm" data-rec="stop">終わる</button></div>
        <p class="fos-muted fos-rec__note">録音中は画面を閉じたり、ほかのアプリに切り替えたりしないでください(止まります)。</p>${text}`;
      const t = el.querySelector('.fos-rec__text'); if (t) t.scrollTop = t.scrollHeight;
    } else {
      el.innerHTML = `<div class="fos-rec__row"><span class="fos-ai-spark" aria-hidden="true"></span><strong class="fos-ai-text">${esc(progress)}</strong></div>${text}`;
    }
  };
  const transcribe = (samples, at) => {
    waiting++;
    queue = queue.then(async () => {
      if (quiet(samples)) return;
      const prev = lines.at(-1)?.text ?? '';
      let res, tries = 0;
      // 前の区切りの終わり(会話の中身)は URL に載せず、本文で送る(URL はログに残るため)
      const form = () => { const f = new FormData(); f.append('audio', new Blob([wav16k(samples)], { type: 'audio/wav' }), 'part.wav'); f.append('prev', prev.slice(-120)); return f; };
      do { res = await fetch('/api/minutes/transcribe', { method: 'POST', body: form() }); } while (!res.ok && res.status >= 500 && ++tries < 2);
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `文字起こしに失敗しました(${res.status})`);
      if (d.text) { lines.push({ at, text: d.text }); save(); }
    }).catch((err) => toast(err.message, true)).finally(() => { waiting--; if (phase !== 'idle') paint(); });
    return queue;
  };
  // 録音を区切りごとに作り直す(どの区切りも、それだけで読める音声のファイルになる)
  const cycle = () => {
    const at = (Date.now() - t0) / 1000;
    const mime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find((t) => window.MediaRecorder?.isTypeSupported?.(t));
    const r = new MediaRecorder(stream, mime ? { mimeType: mime } : {});
    const parts = [];
    r.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    lastStop = new Promise((resolve) => {
      r.onstop = async () => {
        try { if (parts.length) await transcribe(await decode16k(new Blob(parts, { type: r.mimeType })), at); } catch (err) { console.error(err); }
        resolve();
      };
    });
    r.start();
    rec = r;
    cut = setTimeout(() => { if (phase === 'rec') { r.stop(); cycle(); } }, REC_SECONDS * 1000);
  };
  const start = async () => {
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
    catch { return toast('マイクを使えません。ブラウザの設定でマイクを許可してください', true); }
    // 続けて録音するときは、前の終わりの時刻から数える
    t0 = Date.now() - (lines.length ? lines.at(-1).at + REC_SECONDS : 0) * 1000;
    phase = 'rec';
    try { lock = await navigator.wakeLock?.request('screen'); } catch { /* なくても録音はできる */ }
    cycle();
    tick = setInterval(() => { if (!el.isConnected) return stop(false); const t = el.querySelector('.fos-rec__time'); if (t) t.textContent = recClock((Date.now() - t0) / 1000); }, 1000);
    paint();
  };
  const stop = async (draftAfter = true) => {
    if (phase !== 'rec') return;
    phase = 'busy'; progress = '最後の区切りを文字にしています';
    clearTimeout(cut); clearInterval(tick);
    if (rec?.state === 'recording') rec.stop();
    stream?.getTracks().forEach((t) => t.stop());
    lock?.release?.().catch(() => {}); lock = null;
    if (el.isConnected) paint();
    await lastStop; await queue;
    if (draftAfter && el.isConnected) return draft();
    phase = 'idle'; if (el.isConnected) paint();
  };
  const fromFile = async (file) => {
    phase = 'busy'; progress = '音声を読み込んでいます'; paint();
    try {
      const x = await decode16k(file);
      const n = Math.ceil(x.length / (16000 * REC_SECONDS));
      if (n > 240) throw new Error('2時間までの音声にしてください');
      lines = []; save();
      for (let k = 0; k < n; k++) {
        progress = `文字にしています(${k + 1} / ${n})`; paint();
        await transcribe(x.subarray(k * 16000 * REC_SECONDS, (k + 1) * 16000 * REC_SECONDS), k * REC_SECONDS);
      }
      await draft();
    } catch (err) { toast(err.message || 'この音声は読めませんでした', true); phase = 'idle'; paint(); }
  };
  const draft = async () => {
    if (!lines.length) { phase = 'idle'; paint(); return toast('文字にできる声がありませんでした', true); }
    phase = 'busy'; progress = '議事録にまとめています'; paint();
    try {
      const tx = transcript();
      const req = { transcript: tx, held_on: opts.held_on?.(), attendees: opts.attendees?.(), via_agent: localStorage.getItem('fos-minutes-agent') === '1' };
      let d = await apiJSON('POST', '/api/minutes/draft', req);
      // 家庭秘書(頼み先)に頼んだときは、返ってくるまで見に行く。4分たっても来なければ、家族OSの中で作る
      if (d.waiting) {
        progress = '家庭秘書が議事録にまとめています'; paint();
        const until = Date.now() + 240000;
        let got = null;
        while (!got && Date.now() < until && el.isConnected) {
          await new Promise((r) => setTimeout(r, 4000));
          const st = await getJSON(`/api/minutes/drafts/${d.id}`).catch(() => null);
          if (st?.status === 'ready') got = st.draft;
          else if (st?.status === 'failed') break;
        }
        if (!el.isConnected) return;
        if (!got) { progress = '頼み先の AI から返ってこないので、こちらでまとめています'; paint(); got = await apiJSON('POST', '/api/minutes/draft', { ...req, direct: true }); }
        d = got;
      }
      phase = 'idle'; paint();
      opts.fill(d, tx);
    } catch (err) { toast(err.message, true); phase = 'idle'; paint(); }
  };
  el.onclick = async (e) => {
    const b = e.target.closest('[data-rec]'); if (!b || b.dataset.rec === 'file' || b.dataset.rec === 'agent') return;
    const a = b.dataset.rec;
    if (a === 'start' || a === 'more') return start();
    if (a === 'stop') return stop();
    if (a === 'draft') return draft();
    if (a === 'discard' && await askConfirm('残っている文字起こしを捨てます。よろしいですか？', '捨てる')) { lines = []; save(); localStorage.removeItem(REC_KEY); paint(); }
  };
  el.onchange = (e) => {
    const ag = e.target.closest('[data-rec="agent"]');
    if (ag) { localStorage.setItem('fos-minutes-agent', ag.checked ? '1' : '0'); return; }
    const f = e.target.closest('[data-rec="file"]')?.files?.[0]; if (f) fromFile(f);
  };
  paint();
}

async function renderManagement(box) {
  const parent = state.isParent;
  const PT = { year: '今年', half: '今の半期', month: '今月' };
  box.innerHTML = `${sec('次の家族会議で話すこと', '全部門の、まだ話していない議題。お知らせの「会議で話す」もここに入ります')}<section class="fos-card fos-card--pad" id="m-topics"></section>
    ${sec('方針と目標', '月次・半期・年で決めて、期末に振り返ります')}<section class="fos-card fos-card--pad" id="m-goals"></section>
    ${sec('議事録', '家族会議の記録。決めたこととタスクを洗い出して登録します')}${parent ? '<section class="fos-card fos-card--pad fos-rec" id="m-rec"></section>' : ''}<section class="fos-card fos-card--pad" id="m-minutes"></section>`;
  const paintGoals = async () => {
    const g = await api('list_goals', { include_closed: true });
    const by = (t) => g.filter((x) => x.period_type === t);
    $('#m-goals', box).innerHTML = `<div class="fos-goals">${['year', 'half', 'month'].map((t) => `<div><h3 class="fos-h4">${PT[t]}<span class="fos-muted"> ${by(t)[0]?.period ?? ''}</span></h3>
      ${by(t).length ? `<ul class="fos-plainlist">${by(t).map((x) => `<li class="${x.status !== 'active' ? 'is-off' : ''}"><div><div class="fos-plainlist__meta"><span class="fos-badge">${x.kind === 'policy' ? '方針' : '目標'}</span>${x.department ? deptChip(x.department) : ''}${x.owner ? `<span class="fos-muted">${esc(x.owner)}</span>` : ''}${x.status !== 'active' ? `<span class="fos-badge fos-badge--${x.status === 'achieved' ? 'done' : ''}">${{ achieved: '達成', missed: '届かず', dropped: 'やめた' }[x.status]}</span>` : ''}</div>
        <p><strong>${esc(x.title)}</strong></p>${x.target ? `<p class="fos-muted">達成の基準: ${esc(x.target)}</p>` : ''}${x.review ? `<p class="fos-muted">振り返り: ${esc(x.review)}</p>` : ''}</div>
        ${parent && x.status === 'active' && x.kind === 'goal' ? `<div class="fos-btnrow"><button class="fos-btn fos-btn--ghost fos-btn--sm" data-goal="${x.id}" data-s="achieved">達成</button><button class="fos-btn fos-btn--ghost fos-btn--sm" data-goal="${x.id}" data-s="missed">届かず</button></div>` : ''}</li>`).join('')}</ul>` : '<p class="fos-muted">まだありません</p>'}</div>`).join('')}</div>
      ${parent ? `<details class="fos-disclosure"><summary>${svg('M12 5v14M5 12h14')}方針・目標を決める</summary><form class="fos-form" id="goal-add">
        <label class="fos-field"><span>期間</span><select name="period_type"><option value="month">今月</option><option value="half">今の半期</option><option value="year">今年</option></select></label>
        <label class="fos-field"><span>種類</span><select name="kind"><option value="goal">目標</option><option value="policy">方針</option></select></label>
        <label class="fos-field"><span>部門</span><select name="department"><option value="">全体</option>${deptOptions('')}</select></label>
        <label class="fos-field"><span>担当</span><select name="owner"><option value="">なし</option>${state.ctx.family.filter((f) => f.role !== '子').map((f) => `<option>${esc(f.name)}</option>`).join('')}</select></label>
        <label class="fos-field fos-field--full"><span>方針・目標</span><input name="title" required maxlength="200" placeholder="例: 毎週日曜に家族会議を15分やる"></label>
        <label class="fos-field fos-field--full"><span>達成の基準</span><input name="target" maxlength="500"></label>
        <div class="fos-form__actions"><button class="fos-btn fos-btn--primary">決める</button></div></form></details>` : ''}`;
    onForm(box, '#goal-add', (v) => api('add_goal', v), paintGoals);
  };
  $('#m-goals', box).addEventListener('click', async (e) => {
    const b = e.target.closest('[data-goal]'); if (!b) return;
    const review = await askText('振り返り(ひとこと)', ''); if (review === null) return;
    try { await api('update_goal', { id: +b.dataset.goal, status: b.dataset.s, review: review || undefined }); await paintGoals(); } catch (err) { toast(err.message, true); }
  });
  const paintMinutes = async () => {
    const rows = await api('list_minutes', {});
    $('#m-minutes', box).innerHTML = `${rows.length ? `<ul class="fos-plainlist">${rows.map((m) => `<li class="fos-minutes"><div><div class="fos-plainlist__meta"><strong>${esc(m.title)}</strong><span>${m.held_on}</span>${m.attendees ? `<span class="fos-muted">${esc(m.attendees)}</span>` : ''}<span class="fos-badge">決めたこと ${m.decisions}</span><span class="fos-badge">タスク ${m.tasks}</span></div>
      <button class="fos-linkbtn" data-min="${m.id}">開く</button><div class="fos-minutes__body" hidden></div></div></li>`).join('')}</ul>` : emptyState('まだ議事録はありません')}
      ${parent ? `<details class="fos-disclosure"><summary>${svg('M12 5v14M5 12h14')}議事録を書く</summary><form class="fos-form" id="min-add">
        <label class="fos-field"><span>話した日</span><input name="held_on" type="date" value="${today()}" required></label>
        <label class="fos-field fos-field--wide"><span>題</span><input name="title" required maxlength="100" value="${+today().slice(5, 7)}月の家族会議"></label>
        <label class="fos-field"><span>出た人</span><input name="attendees" maxlength="200" value="${esc(state.ctx.family.filter((f) => f.role !== '子').map((f) => f.name).join(','))}"></label>
        <label class="fos-field fos-field--full"><span>本文</span><textarea name="body" rows="5" maxlength="20000"></textarea></label>
        <label class="fos-field fos-field--full"><span>決めたこと(1行に1つ)</span><textarea name="decisions" rows="3"></textarea></label>
        <label class="fos-field fos-field--full"><span>次に話すこと(1行に1つ)</span><textarea name="topics" rows="2"></textarea></label>
        <label class="fos-field fos-field--full"><span>やること(1行に1つ。「@担当」「~期限」も書ける 例: 内祝いを選ぶ @美咲 ~2026-12-20)</span><textarea name="tasks" rows="3"></textarea></label>
        <details class="fos-field fos-field--full fos-min-transcript" hidden><summary>文字起こしの全文(議事録と一緒に残します)</summary><textarea name="transcript" rows="8" maxlength="100000"></textarea></details>
        <div class="fos-form__actions"><button class="fos-btn fos-btn--primary">残す</button></div></form></details>` : ''}`;
    onForm(box, '#min-add', (v) => {
      const lines = (s) => (s ?? '').split('\n').map((x) => x.trim()).filter(Boolean);
      const tasks = lines(v.tasks).map((l) => {
        const who = l.match(/@(\S+)/)?.[1], due = l.match(/~(\d{4}-\d{2}-\d{2})/)?.[1];
        return { title: l.replace(/@\S+/, '').replace(/~\d{4}-\d{2}-\d{2}/, '').trim(), assignee: who, due_date: due };
      });
      return api('add_minutes', { held_on: v.held_on, title: v.title, attendees: v.attendees, body: v.body, decisions: lines(v.decisions), topics: lines(v.topics), tasks, transcript: v.transcript || undefined })
        .then((r) => { if (v.transcript) { localStorage.removeItem(REC_KEY); paintRec(); } return r; });
    }, paintMinutes);
  };
  // 録音から作った下書きを、議事録のフォームに入れる
  const fillMinutes = (d, transcript) => {
    const f = $('#min-add', box);
    if (!f) return;
    if (d.title) f.title.value = d.title;
    f.body.value = d.body ?? '';
    f.decisions.value = (d.decisions ?? []).join('\n');
    f.topics.value = (d.topics ?? []).join('\n');
    f.tasks.value = (d.tasks ?? []).map((t) => [t.title, t.assignee ? `@${t.assignee.trim().split(/\s+/).pop()}` : '', t.due_date ? `~${t.due_date}` : ''].filter(Boolean).join(' ')).join('\n');
    f.transcript.value = transcript;
    f.querySelector('.fos-min-transcript').hidden = false;
    f.closest('details').open = true;
    f.scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast('議事録の下書きを入れました。直してから「残す」を押してください');
  };
  const paintRec = () => { const el = $('#m-rec', box); if (el) minutesRecorder(el, { held_on: () => $('#min-add', box)?.held_on.value, attendees: () => $('#min-add', box)?.attendees.value, fill: fillMinutes }); };
  paintRec();
  $('#m-minutes', box).addEventListener('click', async (e) => {
    const ed = e.target.closest('[data-min-edit]'), del = e.target.closest('[data-min-del]');
    if (ed || del) {
      try {
        const id = +(ed ?? del).dataset[ed ? 'minEdit' : 'minDel'];
        if (del) {
          if (!await askConfirm('この議事録を消します。決めたこと・次に話すことも消えます(タスクは残ります)。元に戻せません。よろしいですか？', '消す')) return;
          await api('update_minutes', { id, delete: true }); toast('議事録を消しました');
        } else if (!await editMinutes(await api('list_minutes', { id }))) return;
        await paintMinutes();
      } catch (err) { toast(err.message, true); }
      return;
    }
    const b = e.target.closest('[data-min]'); if (!b) return;
    const body = b.nextElementSibling;
    if (!body.hidden) { body.hidden = true; b.textContent = '開く'; return; }
    try {
      const m = await api('list_minutes', { id: +b.dataset.min });
      body.innerHTML = `${m.body ? `<div class="fos-insight__body">${esc(m.body)}</div>` : ''}
        ${m.transcript ? `<details class="fos-disclosure fos-min-tx"><summary>文字起こしの全文</summary><div class="fos-pre">${esc(m.transcript)}</div></details>` : ''}
        ${m.items.length ? `<ul class="fos-insight__links">${m.items.map((i) => `<li>${i.kind === 'decision' ? '決めたこと' : '次に話すこと'}: ${esc(i.content)}</li>`).join('')}</ul>` : ''}
        ${m.tasks.length ? `<ul class="fos-insight__links">${m.tasks.map((t) => `<li>タスク: ${esc(t.title)}${t.assignee ? ` @${esc(t.assignee)}` : ''}${t.due_date ? ` ~${md(t.due_date)}` : ''}${t.status === 'done' ? '(完了)' : ''}</li>`).join('')}</ul>` : ''}
        ${parent ? `<div class="fos-btnrow fos-minutes__acts"><button class="fos-btn fos-btn--ghost fos-btn--sm" data-min-edit="${m.id}">直す</button><button class="fos-btn fos-btn--ghost fos-btn--sm" data-min-del="${m.id}">消す</button></div>` : ''}`;
      body.hidden = false; b.textContent = '閉じる';
    } catch (err) { toast(err.message, true); }
  });
  const paintTopics = async () => {
    const rows = await api('list_meeting_items', { kind: 'topic' });
    $('#m-topics', box).innerHTML = `${topicList(rows)}<form class="fos-form fos-form--inline" id="m-topic-add"><input name="content" required maxlength="300" placeholder="次の家族会議で話したいこと"><button class="fos-btn fos-btn--primary">議題に足す</button></form>`;
  };
  $('#m-topics', box).addEventListener('click', async (e) => { const b = e.target.closest('[data-close]'); if (!b) return; try { await api('update_meeting_item', { id: +b.dataset.close, status: 'closed' }); await paintTopics(); } catch (err) { toast(err.message, true); } });
  $('#m-topics', box).addEventListener('submit', async (e) => { e.preventDefault(); const f = e.target; try { await api('add_meeting_item', { kind: 'topic', content: f.content.value.trim(), department: '家族経営' }); toast('議題に足しました'); await paintTopics(); } catch (err) { toast(err.message, true); } });
  await Promise.all([paintTopics(), paintGoals(), paintMinutes()]);
}

// ───────── 余暇(第4段階) ─────────
const TRIP_STATUS = { idea: ['アイデア', ''], planned: ['計画', 'info'], booked: ['予約済み', 'pending'], done: ['行った', 'done'], dropped: ['やめた', ''] };
async function renderLeisure(box) {
  const parent = state.isParent;
  box.innerHTML = `${sec('空いている連休', '土日祝のうち、家族の予定と仕事のカレンダーの予定(日中)が入っていない日')}<section class="fos-card fos-card--pad" id="lz-free"></section>
    ${sec('旅行')}<section class="fos-card fos-card--pad" id="lz-trips"></section>`;
  const paintFree = async () => {
    const r = await api('find_free_days', { min_days: 2 });
    $('#lz-free', box).innerHTML = r.windows.length ? `<ul class="fos-plainlist">${r.windows.slice(0, 10).map((w) => `<li><div><div class="fos-plainlist__meta"><strong>${esc(w.label)}</strong>${w.holidays.length ? `<span class="fos-badge fos-badge--info">${esc(w.holidays.join('・'))}</span>` : ''}</div>
      ${w.lesson_notes.length ? `<p class="fos-muted">${esc(w.lesson_notes.join(' / '))}</p>` : ''}</div>
      ${parent ? `<button class="fos-btn fos-btn--ghost fos-btn--sm" data-plan="${w.start}|${w.end}">旅行の計画にする</button>` : ''}</li>`).join('')}</ul>
      <p class="fos-muted">外のカレンダー(仕事など)は「管理 › カレンダー連携」で登録すると、ここに反映されます。</p>` : emptyState('この先150日に、まとまった空きは見つかりませんでした');
  };
  const paintTrips = async () => {
    const rows = await api('list_trips', { include_past: true });
    $('#lz-trips', box).innerHTML = `${rows.length ? `<ul class="fos-plainlist">${rows.map((t) => `<li class="${['done', 'dropped'].includes(t.status) ? 'is-off' : ''}"><div>
        <div class="fos-plainlist__meta"><span class="fos-badge fos-badge--${TRIP_STATUS[t.status][1]}">${TRIP_STATUS[t.status][0]}</span><strong>${esc(t.title)}</strong>${t.destination ? `<span class="fos-muted">${esc(t.destination)}</span>` : ''}${t.start_on ? `<span>${md(t.start_on)}${t.end_on && t.end_on !== t.start_on ? `〜${md(t.end_on)}` : ''}</span>` : ''}</div>
        ${t.budget != null || t.cost != null ? `<p class="fos-muted">${t.budget != null ? `予算 ${yen(t.budget)}` : ''}${t.cost != null ? ` · 実際 ${yen(t.cost)}` : ''}</p>` : ''}${t.notes ? `<p class="fos-muted">${esc(t.notes)}</p>` : ''}
        ${t.album_id ? `<a href="#/albums/${t.album_id}">アルバム(${t.photo_count}枚)</a>` : ''}</div>
        ${parent ? `<div class="fos-btnrow">${t.status === 'idea' ? `<button class="fos-btn fos-btn--ghost fos-btn--sm" data-trip="${t.id}" data-s="planned">計画にする</button>` : ''}${['idea', 'planned'].includes(t.status) ? `<button class="fos-btn fos-btn--ghost fos-btn--sm" data-trip="${t.id}" data-s="booked">予約した</button>` : ''}${t.status === 'booked' ? `<button class="fos-btn fos-btn--ghost fos-btn--sm" data-trip="${t.id}" data-s="done">行った</button>` : ''}${!t.album_id ? `<button class="fos-btn fos-btn--ghost fos-btn--sm" data-album="${t.id}">アルバムを作る</button>` : ''}</div>` : ''}</li>`).join('')}</ul>` : emptyState('まだ旅行はありません。家庭秘書が毎月、空いている連休と家計を見て提案します')}
      ${parent ? `<details class="fos-disclosure" id="trip-add-box"><summary>${svg('M12 5v14M5 12h14')}旅行を足す</summary><form class="fos-form" id="trip-add">
        <label class="fos-field fos-field--wide"><span>名前</span><input name="title" required maxlength="100" placeholder="冬の軽井沢"></label>
        <label class="fos-field fos-field--wide"><span>行き先</span><input name="destination" maxlength="100"></label>
        <label class="fos-field"><span>出発</span><input name="start_on" type="date"></label>
        <label class="fos-field"><span>帰り</span><input name="end_on" type="date"></label>
        <label class="fos-field"><span>状態</span><select name="status">${['idea', 'planned', 'booked', 'done'].map((s) => `<option value="${s}">${TRIP_STATUS[s][0]}</option>`).join('')}</select></label>
        <label class="fos-field"><span>予算(円)</span><input name="budget" type="number" min="0"></label>
        <label class="fos-field fos-field--full"><span>メモ(宿・交通・予約番号)</span><input name="notes" maxlength="2000"></label>
        <div class="fos-form__actions"><button class="fos-btn fos-btn--primary">足す</button></div></form></details>` : ''}`;
    onForm(box, '#trip-add', (v) => api('add_trip', { ...v, budget: v.budget ? Number(v.budget) : undefined }), paintTrips);
  };
  box.addEventListener('click', async (e) => {
    const plan = e.target.closest('[data-plan]'), tr = e.target.closest('[data-trip]'), al = e.target.closest('[data-album]');
    try {
      if (plan) {
        const [s, en] = plan.dataset.plan.split('|');
        const f = $('#trip-add', box); $('#trip-add-box', box).open = true; f.start_on.value = s; f.end_on.value = en; f.status.value = 'planned'; f.title.focus(); return;
      }
      if (tr) {
        const args = { id: +tr.dataset.trip, status: tr.dataset.s };
        if (tr.dataset.s === 'done') { const c = await askText('実際にかかった費用(円・わかれば)', ''); if (c === null) return; if (c) args.cost = Number(c.replace(/[,円\s]/g, '')); }
        await api('update_trip', args); toast('更新しました');
      } else if (al) { const r = await api('update_trip', { id: +al.dataset.album, create_album: true }); toast('アルバムを作りました'); location.hash = `#/albums/${r.album_id}`; return; }
      else return;
      await paintTrips();
    } catch (err) { toast(err.message, true); }
  });
  await Promise.all([paintFree(), paintTrips()]);
}

const CAL_SCOPE = { owner: '持ち主だけに見せる(家族には「予定あり」)', family: '家族にも見せる', none: '取り込まない(みんな「予定あり」)' };
async function viewCalendars(main) {
  main.innerHTML = `${pageHead('カレンダー連携', 'Google カレンダーなどを読み込んで、家族のカレンダーと空いている日の計算に使います', '管理')}
    <section class="fos-card fos-card--pad" id="cal-list"></section>
    ${state.isAdmin ? `<section class="fos-card fos-card--pad">
      <h2 class="fos-h3">カレンダーを登録する</h2>
      <ol class="fos-steps">
        <li>パソコンで Google カレンダーを開き、右上の歯車 › 設定 を開く</li>
        <li>左の「マイカレンダーの設定」から、読み込みたいカレンダーを選ぶ</li>
        <li>「カレンダーの統合」の <strong>「iCal 形式の非公開 URL」</strong> をコピーして、下に貼る</li>
      </ol>
      <p class="fos-muted">この URL を知っている人は予定を読めるので、ほかの人には見せないでください。URL は画面にも LINE にも出しません。予定名は既定で持ち主だけに見え、家族には「予定あり」と出ます。LINE には、どの設定でも予定名を出しません。</p>
      <form class="fos-form" id="cal-add">
        <label class="fos-field"><span>誰のカレンダー</span>${memberSelect('member', state.ctx.me.name, state.ctx.family.filter((f) => f.role !== '子'))}</label>
        <label class="fos-field"><span>名前</span><input name="name" maxlength="40" value="仕事" required></label>
        <label class="fos-field fos-field--full"><span>iCal 形式の非公開 URL</span><input name="add_url" type="url" required placeholder="https://calendar.google.com/calendar/ical/.../private-.../basic.ics" autocomplete="off"></label>
        <label class="fos-field fos-field--full"><span>予定名</span><select name="titles">${Object.entries(CAL_SCOPE).map(([k, l]) => `<option value="${k}" ${k === 'owner' ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <div class="fos-form__actions"><button class="fos-btn fos-btn--primary">登録して読み込む</button></div>
      </form></section>` : '<div class="fos-notice">登録と変更は管理者が行います</div>'}`;
  const paint = async () => {
    const r = state.isAdmin ? await api('manage_calendars', {}) : { calendars: [] };
    $('#cal-list').innerHTML = r.calendars.length ? `<ul class="fos-plainlist">${r.calendars.map((c) => `<li><div><div class="fos-plainlist__meta"><strong>${esc(c.who)}の${esc(c.name)}</strong>${c.status !== 'active' ? '<span class="fos-badge">止めている</span>' : ''}</div>
      <p class="fos-muted">${c.last_synced_at ? `${c.last_synced_at.slice(5, 16)} に読み込み · ${c.event_count ?? 0}件` : 'まだ読み込んでいません'}${c.last_error ? ` · <span class="is-neg">${esc(c.last_error)}</span>` : ''}</p>
      <label class="fos-field--check"><input type="checkbox" data-invite="${c.id}" ${c.send_invites ? 'checked' : ''} ${c.invite_to ? '' : 'disabled'}><span>${esc(c.who)}が担当の送り・お迎えを、このカレンダーに招待で送る</span></label>
      <p class="fos-muted">宛先: ${c.invite_to ? esc(c.invite_to) : 'URL から読み取れません'}。会社側には「私用」と出ます。宛先は Cloudflare の Email Routing で確認済みにしておく必要があります</p></div>
      <div class="fos-btnrow"><select class="fos-select--sm" data-scope="${c.id}" aria-label="予定名を誰に見せるか">${Object.entries(CAL_SCOPE).map(([k, l]) => `<option value="${k}" ${k === c.title_scope ? 'selected' : ''}>${l}</option>`).join('')}</select><button class="fos-btn fos-btn--ghost fos-btn--sm" data-c="${c.id}" data-a="${c.status === 'active' ? 'pause' : 'resume'}">${c.status === 'active' ? '止める' : '再開'}</button><button class="fos-btn fos-btn--ghost fos-btn--sm" data-c="${c.id}" data-a="delete">消す</button></div></li>`).join('')}</ul>
      <div class="fos-btnrow"><button class="fos-btn fos-btn--ghost fos-btn--sm" id="cal-sync">今すぐ読み込む</button><span class="fos-muted">ふだんは3時間ごとに読み込みます</span></div>` : emptyState('まだ登録されていません');
    $('#cal-sync')?.addEventListener('click', async () => { try { await api('manage_calendars', { sync: true }); toast('読み込みました'); await paint(); } catch (err) { toast(err.message, true); } });
  };
  $('#cal-list').addEventListener('change', async (e) => {
    const inv = e.target.closest('[data-invite]');
    if (inv) { try { const r = await api('manage_calendars', { id: +inv.dataset.invite, send_invites: inv.checked }); toast(inv.checked ? '招待を送るようにしました' : '招待を止めました(送ったものは取り消します)'); await paint(); } catch (err) { toast(err.message, true); } return; }
    const sel = e.target.closest('[data-scope]'); if (!sel) return;
    try { await api('manage_calendars', { id: +sel.dataset.scope, titles: sel.value }); toast('変えました'); await paint(); } catch (err) { toast(err.message, true); }
  });
  $('#cal-list').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-c]'); if (!b) return;
    const a = b.dataset.a;
    if (a === 'delete' && !await askConfirm('このカレンダーの連携を消します。読み込んだ予定も消えます。よろしいですか？')) return;
    try { await api('manage_calendars', { id: +b.dataset.c, ...(a === 'delete' ? { delete: true } : { status: a === 'pause' ? 'paused' : 'active' }) }); await paint(); } catch (err) { toast(err.message, true); }
  });
  onForm(main, '#cal-add', async (v) => { const r = await api('manage_calendars', v); if (r.sync?.error) throw new Error(`登録しましたが読み込めませんでした: ${r.sync.error}`); }, paint);
  await paint();
}

// ───────── 暮らし: 買い物(暮らしのタスク)・住まいの期限 ─────────
const HOME_KIND = { stock: '防災の備え', maintenance: '交換・点検', warranty: '保証', contract: '契約の更新', other: 'その他' };
const livingState = { homeKind: '' };
async function renderLiving(box) {
  const parent = state.isParent;
  box.innerHTML = `<section class="fos-card fos-card--pad fos-residence" id="lv-home-info"></section>
    ${sec('買い物', '暮らしのタスクとして入ります。LINE で「牛乳買っといて」と頼んでも足せます')}
    <section class="fos-card fos-card--pad" id="lv-shop"></section>
    ${sec('住まいの期限', '防災の備え・交換や点検・保証・契約の更新。期限が近づくと毎朝のリマインドに出ます')}
    <section class="fos-card fos-card--pad" id="lv-home"></section>`;

  // 買い物リスト
  const shop = $('#lv-shop', box);
  const paintShop = async () => {
    const rows = await api('list_shopping', { include_bought: true });
    const open = rows.filter((r) => r.status === 'open'), bought = rows.filter((r) => r.status === 'bought');
    const item = (r) => `<li class="${r.status === 'bought' ? 'is-done' : ''}">
      <button class="fos-check ${r.status === 'bought' ? 'is-on' : ''}" data-buy="${r.id}" data-bought="${r.status === 'bought' ? 1 : ''}" aria-label="${r.status === 'bought' ? '買っていないに戻す' : '買った'}">${svg('m6 12.5 4 4 8-9')}</button>
      <div><div class="fos-sidelist__title">${esc(r.name)}${r.note ? `<span class="fos-muted"> ${esc(r.note)}</span>` : ''}</div>
        <div class="fos-sidelist__meta">${r.due_date && r.status === 'open' ? `<span class="${r.due_date < today() ? 'is-late' : ''}">${when(r.due_date)}まで</span>` : ''}${r.assignee ? `<span>担当 ${esc(r.assignee)}</span>` : ''}<span>${r.status === 'bought' ? `${md(r.bought_at.slice(0, 10))}に買った` : `${esc(r.added_by ?? '')}が追加`}</span></div></div>
      ${r.status === 'open' ? `<button class="fos-iconbtn fos-iconbtn--sm" data-del="${r.id}" aria-label="リストから取り消す">${svg('M7 7l10 10M17 7 7 17')}</button>` : ''}</li>`;
    shop.innerHTML = `<div class="fos-cardhead"><h2 class="fos-h3">買い物リスト<span class="fos-muted"> ${open.length}件</span></h2></div>
      <form class="fos-quickadd" id="shop-add"><input name="items" maxlength="200" placeholder="牛乳、卵 など(、で区切って まとめて)" required aria-label="買うもの"><button class="fos-btn fos-btn--primary fos-btn--sm">足す</button></form>
      ${open.length ? `<ul class="fos-sidelist fos-shoplist">${open.map(item).join('')}</ul>` : emptyState('買うものはありません')}
      ${bought.length ? `<details class="fos-sidemore"><summary>この7日に買ったもの(${bought.length})</summary><ul class="fos-sidelist fos-shoplist">${bought.map(item).join('')}</ul></details>` : ''}`;
    $('#shop-add', shop).onsubmit = async (e) => {
      e.preventDefault();
      const names = new FormData(e.target).get('items').split(/[、,，\n]+/).map((x) => x.trim()).filter(Boolean);
      try { const r = await api('add_shopping', { items: names.map((name) => ({ name })) }); toast(r.already_on_list?.length ? `${r.already_on_list.join('、')}はもうリストにあります` : '足しました'); await paintShop(); } catch (err) { toast(err.message, true); }
    };
  };
  shop.onclick = async (e) => {
    const b = e.target.closest('[data-buy]'), d = e.target.closest('[data-del]');
    if (!b && !d) return;
    try {
      if (b) await api('check_shopping', { ids: [+b.dataset.buy], undo: !!b.dataset.bought });
      else await api('check_shopping', { ids: [+d.dataset.del], remove: true });
      await paintShop();
    } catch (err) { toast(err.message, true); }
  };


  // 住まいの期限
  const home = $('#lv-home', box);
  const paintHome = async () => {
    const rows = await api('list_home_items', livingState.homeKind ? { kind: livingState.homeKind } : {});
    const state2 = { overdue: ['期限を過ぎています', 'late'], soon: ['30日以内', 'pending'] };
    const row = (r) => `<li><div><div class="fos-plainlist__meta"><span class="fos-badge">${esc(r.kind_label)}</span><strong>${esc(r.name)}</strong>${r.state && state2[r.state] ? `<span class="fos-badge fos-badge--${state2[r.state][1]}">${state2[r.state][0]}</span>` : ''}</div>
        <p class="fos-muted">${[r.due_on && `${r.kind === 'stock' ? '期限' : r.kind === 'warranty' ? '保証は' : r.kind === 'contract' ? '更新' : '次'} ${r.due_on.replace(/-/g, '/')}${r.kind === 'warranty' ? 'まで' : ''}`, r.cycle_months && `${r.cycle_months}か月ごと`, r.last_done_on && `前回 ${r.last_done_on.replace(/-/g, '/')}`, r.place && esc(r.place)].filter(Boolean).join(' · ')}</p>
        ${r.note ? `<p class="fos-muted">${esc(r.note)}</p>` : ''}</div>
      <div class="fos-btnrow"><button class="fos-btn fos-btn--ghost fos-btn--sm" data-home-done="${r.id}">${r.cycle_months ? '済み(次へ)' : r.kind === 'stock' ? '入れ替えた' : '済み'}</button>
        ${parent ? `<button class="fos-linkbtn" data-home-due="${r.id}" data-due="${r.due_on ?? ''}">日付を直す</button><button class="fos-linkbtn" data-home-archive="${r.id}">しまう</button>` : ''}</div></li>`;
    home.innerHTML = `<div class="fos-seg fos-seg--sm" id="home-kind">${[['', 'すべて'], ...Object.entries(HOME_KIND).slice(0, 4)].map(([k, l]) => `<button class="${livingState.homeKind === k ? 'is-active' : ''}" data-v="${k}">${l}</button>`).join('')}</div>
      ${rows.length ? `<ul class="fos-plainlist fos-homelist">${rows.map(row).join('')}</ul>` : emptyState('まだありません。保存水や非常食の期限、エアコンのフィルター掃除、家電の保証、保険の更新などを入れておくと、近づいたときに知らせます')}
      ${parent ? `<details class="fos-disclosure"><summary>${svg('M12 5v14M5 12h14')}期限を足す</summary><form class="fos-form" id="home-add">
        <label class="fos-field"><span>種類</span><select name="kind">${Object.entries(HOME_KIND).map(([k, l]) => `<option value="${k}" ${k === (livingState.homeKind || 'stock') ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="fos-field fos-field--wide"><span>なに</span><input name="name" required maxlength="100" placeholder="例: 保存水 2L×6本 / エアコンのフィルター掃除"></label>
        <label class="fos-field"><span>期限・次の日</span><input name="due_on" type="date"></label>
        <label class="fos-field"><span>くり返す(月ごと)</span><input name="cycle_months" type="number" min="1" max="120" placeholder="例: 1"></label>
        <label class="fos-field"><span>どこに</span><input name="place" maxlength="100" placeholder="例: 玄関の収納"></label>
        <label class="fos-field fos-field--wide"><span>メモ</span><input name="note" maxlength="300" placeholder="型番・連絡先・更新の手続き など"></label>
        <div class="fos-form__actions"><button class="fos-btn fos-btn--primary">足す</button></div></form></details>` : ''}`;
    $('#home-kind', home).onclick = (e) => { const b = e.target.closest('button'); if (b) { livingState.homeKind = b.dataset.v; paintHome(); } };
    onForm(home, '#home-add', (v) => api('add_home_item', { ...v, cycle_months: v.cycle_months ? +v.cycle_months : undefined }), paintHome);
  };
  home.onclick = async (e) => {
    const done = e.target.closest('[data-home-done]'), due = e.target.closest('[data-home-due]'), arc = e.target.closest('[data-home-archive]');
    try {
      if (done) { const r = await api('update_home_item', { id: +done.dataset.homeDone, done: true }); toast(r.status === 'done' ? '済みにしました' : `次は ${r.due_on.replace(/-/g, '/')} です`); }
      else if (due) { const v = await askText('期限・次の日', due.dataset.due || today(), { type: 'date' }); if (!v) return; await api('update_home_item', { id: +due.dataset.homeDue, due_on: v }); toast('直しました'); }
      else if (arc) { if (!await askConfirm('この期限をしまいます(一覧から外します)。よろしいですか？')) return; await api('update_home_item', { id: +arc.dataset.homeArchive, status: 'archived' }); }
      else return;
      await paintHome();
    } catch (err) { toast(err.message, true); }
  };

  // 住まい(住所・管理会社)と、暮らしの書類の保管場所
  const info = $('#lv-home-info', box);
  const paintInfo = async (edit = false) => {
    const { residence: r, documents } = await api('get_residence', {});
    if (edit && parent) {
      const f = (k, l, ph = '', wide = false, type = 'text') => `<label class="fos-field ${wide ? 'fos-field--wide' : ''}"><span>${l}</span><input name="${k}" type="${type}" maxlength="300" value="${esc(r?.[k] ?? '')}" placeholder="${ph}"></label>`;
      info.innerHTML = `<h2 class="fos-h3">住まい</h2><form class="fos-form" id="res-form">
        ${f('postal_code', '郵便番号', '123-4567')}${f('address', '住所', '東京都〇〇区〇〇1-2-3', true)}${f('building', '建物名・部屋', '〇〇マンション 501')}${f('moved_in_on', '入居日', '', false, 'date')}
        ${f('manager', '管理会社・大家')}${f('manager_contact', '連絡先', '電話・緊急連絡先')}${f('notes', 'メモ', 'ゴミの日・駐輪場・鍵の本数 など', true)}
        <div class="fos-form__actions"><button class="fos-btn fos-btn--primary">保存</button><button type="button" class="fos-btn fos-btn--ghost" id="res-cancel">やめる</button></div></form>`;
      $('#res-cancel', info).onclick = () => paintInfo();
      $('#res-form', info).onsubmit = async (e) => {
        e.preventDefault();
        const v = Object.fromEntries([...new FormData(e.target)].map(([k, x]) => [k, x.trim()]));
        try { await api('set_residence', v); toast('保存しました'); await paintInfo(); } catch (err) { toast(err.message, true); }
      };
      return;
    }
    const row = (l, v) => v ? `<div><dt>${l}</dt><dd>${v}</dd></div>` : '';
    info.innerHTML = `<div class="fos-cardhead"><h2 class="fos-h3">住まい</h2>${parent ? `<button class="fos-linkbtn" id="res-edit">${r ? '直す' : '住所を入れる'}</button>` : ''}</div>
      ${r ? `<dl class="fos-dl">${row('住所', esc([r.postal_code && `〒${r.postal_code}`, r.address, r.building].filter(Boolean).join(' ')))}${row('入居日', r.moved_in_on?.replace(/-/g, '/'))}
        ${row('管理会社・大家', esc([r.manager, r.manager_contact].filter(Boolean).join(' · ')))}${row('メモ', esc(r.notes))}</dl>` : emptyState('住所がまだ入っていません。入れておくと、LINE で「住所なんだっけ」と聞いたときに答えられます')}
      ${parent ? `<div class="fos-residence__docs"><div class="fos-cardhead"><h3 class="fos-h4">暮らしの書類と保管場所</h3><a class="fos-link" href="#/documents">書類のページ</a></div>
        ${documents.length ? `<ul class="fos-sidelist">${documents.map((d) => `<li class="fos-residence__doc"><div><div class="fos-sidelist__title">${esc(d.title)}</div><div class="fos-sidelist__meta">${d.location ? `<span>${esc(d.location)}</span>` : '<span>保管場所 未登録</span>'}${d.expires_on ? `<span>期限 ${d.expires_on.replace(/-/g, '/')}</span>` : ''}</div>${d.notes ? `<div class="fos-muted fos-residence__note">${esc(d.notes)}</div>` : ''}</div></li>`).join('')}</ul>`
          : `<p class="fos-muted">賃貸の契約書などは、スキャンしなくても大丈夫です。書類のページで「原本の場所」と、更新日・更新料・解約の予告期間など大事な条件だけメモしておけば十分です。</p>`}</div>` : ''}`;
    $('#res-edit', info)?.addEventListener('click', () => paintInfo(true));
  };

  await Promise.all([paintInfo(), paintShop(), paintHome()]);
}

const DEPT_EXTRA = { health: renderHealth, relations: renderRelations, learning: renderLearning, management: renderManagement, leisure: renderLeisure, living: renderLiving };

// ───────── 育児記録 ─────────
const BABY_GROUPS = [
  { name: '食事', color: '#d98a1c', kinds: [['breast', '母乳', ['left_min', 'right_min']], ['formula', 'ミルク', ['amount_ml']], ['pumped', '搾母乳', ['amount_ml']], ['solids', '離乳食', ['text']], ['snack', 'おやつ', ['text']], ['meal', 'ごはん', ['text']], ['drink', 'のみもの', ['amount_ml']]] },
  { name: '睡眠', color: '#6b5fd6', kinds: [['sleep', '寝る', []], ['wake', '起きる', []]] },
  { name: '排泄', color: '#8a6a3a', kinds: [['pee', 'おしっこ', []], ['poop', 'うんち', ['note']], ['both', '両方', ['note']]] },
  { name: '体調', color: '#d0504f', kinds: [['temp', '体温', ['value']], ['cough', 'せき', ['note']], ['vomit', '吐く', ['note']], ['rash', '発疹', ['note']], ['injury', 'けが', ['note']], ['medicine', 'くすり', ['text']], ['hospital', '病院', ['note']], ['vaccine', '予防接種', ['text']]] },
  { name: 'ケア', color: '#1f8f84', kinds: [['bath', 'お風呂', []], ['walk', 'さんぽ', []], ['pump', '搾乳', ['amount_ml']], ['milestone', 'できた', ['text']]] },
  { name: '成長', color: '#1a8bb8', kinds: [['身長', '身長', ['value']], ['体重', '体重', ['value']], ['頭囲', '頭囲', ['value']], ['胸囲', '胸囲', ['value']], ['足サイズ', '足サイズ', ['value']]] },
  { name: 'その他', color: '#8e8e93', kinds: [['other', 'その他', ['note']], ['memo', 'メモ', ['note']]] },
];
// 育児記録のアイコン(家族OSのオリジナル。色は種類ごとに、ひと目で分かるように)
const BABY_ICON = {
  breast: ['#e891a8', 'M12 20s-6.5-4-6.5-9a3.5 3.5 0 0 1 6.5-1.8A3.5 3.5 0 0 1 18.5 11c0 5-6.5 9-6.5 9z'],
  formula: ['#f0a73a', 'M10 3h4M10.5 3v2.5L8.5 8v11a2 2 0 0 0 2 2h3a2 2 0 0 0 2-2V8l-2-2.5V3M8.5 11h7M11 14h2M11 17h2'],
  pumped: ['#d6b552', 'M10 3h4M10.5 3v2.5L8.5 8v11a2 2 0 0 0 2 2h3a2 2 0 0 0 2-2V8l-2-2.5V3M12 12c-1 1.3-1.6 2.2-1.6 2.9a1.6 1.6 0 0 0 3.2 0c0-.7-.6-1.6-1.6-2.9z'],
  solids: ['#9cc95a', 'M4 12h16a8 8 0 0 1-16 0zM15 3.5l-3 6.5M9 20.5h6'],
  snack: ['#c58a52', 'M12 4a8 8 0 1 0 8 8 3 3 0 0 1-3-3 3 3 0 0 1-3-3 2 2 0 0 1-2-2zM9 11h.01M12 15h.01M15.5 14.5h.01M8.5 15.5h.01'],
  meal: ['#e0a85a', 'M4 12h16a8 8 0 0 1-16 0zM7.5 12a4.5 3 0 0 1 9 0M14 3l-3.5 8M19 4l-5.5 7'],
  drink: ['#5fb0d8', 'M6 7h12l-1.6 12.1a2 2 0 0 1-2 1.9H9.6a2 2 0 0 1-2-1.9zM10 7l1-4h3'],
  sleep: ['#8468cf', 'M18 15.5A7 7 0 0 1 8.5 6a7 7 0 1 0 9.5 9.5zM15 3.5h4l-4 4h4'],
  wake: ['#5cbde6', 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4'],
  pee: ['#5fc49c', 'M12 3.5s6 6.5 6 10.5a6 6 0 0 1-12 0c0-4 6-10.5 6-10.5z'],
  poop: ['#c19a3e', 'M7 19.5h10a3 3 0 0 0 0-6h-.4a3 3 0 0 0-2.6-4.5h-.4A2.6 2.6 0 0 0 11.5 4.5a4 4 0 0 1-1.2 4.5H10A3 3 0 0 0 7.4 13.5H7a3 3 0 0 0 0 6z'],
  both: ['#9daf55', 'M9 20h8a2.5 2.5 0 0 0 0-5h-.3a2.5 2.5 0 0 0-2.2-3.5 2.2 2.2 0 0 0-1.5-3.5 3 3 0 0 1-1 3.5A2.5 2.5 0 0 0 9.8 15H9a2.5 2.5 0 0 0 0 5zM6 3.5s3 3.3 3 5.3a3 3 0 0 1-6 0c0-2 3-5.3 3-5.3z'],
  temp: ['#e35d5d', 'M10 13.5V5a2 2 0 0 1 4 0v8.5a4 4 0 1 1-4 0zM12 9v7'],
  cough: ['#9a82d6', 'M10 12a5 5 0 1 1-.01 0M15.5 8.5l3-2M16 12h3.5M15.5 15.5l3 2M8 11h.01M8.5 14h3'],
  vomit: ['#e3b52f', 'M12 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM9 9.5h.01M15 9.5h.01M9 13.5h6M12 13.5v7'],
  rash: ['#e58a5a', 'M7 7.5h.01M12 5.5h.01M17 8.5h.01M9 12.5h.01M14.5 13h.01M7.5 17h.01M12 17.5h.01M17 17h.01'],
  injury: ['#d4775f', 'M5.5 14.5l9-9a3 3 0 0 1 4.2 4.2l-9 9a3 3 0 0 1-4.2-4.2zM9.5 9.5l5 5M11.5 12h.01M12.5 11h.01'],
  medicine: ['#7cba45', 'M7.5 16.5l9-9a3.2 3.2 0 1 0-4.5-4.5l-9 9a3.2 3.2 0 1 0 4.5 4.5zM8 7.5l4.5 4.5'],
  hospital: ['#a27a52', 'M5 20.5V7l7-3 7 3v13.5zM12 9v5M9.5 11.5h5M10 20.5v-3h4v3'],
  vaccine: ['#3fbcd4', 'M17 3l4 4M19 5l-9 9M14 6l4 4M7.5 12.5l4 4M4 20l3.5-3.5M9.5 10.5l4 4'],
  bath: ['#4ea8de', 'M3 12h18v2a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5zM6 12V6a2 2 0 0 1 4 0M7 19l-1 2M17 19l1 2'],
  walk: ['#55b35a', 'M8 3.5c1.5 0 2 1.5 2 3s-.6 4-2 4-2-2.5-2-4 .5-3 2-3zM16 9.5c1.5 0 2 1.5 2 3s-.6 4-2 4-2-2.5-2-4 .5-3 2-3zM7 13.5h2M15 19.5h2'],
  pump: ['#efbd34', 'M12 3.5s6 6.5 6 10.5a6 6 0 0 1-12 0c0-4 6-10.5 6-10.5zM9.5 14a2.5 2.5 0 0 0 2.5 2.5'],
  milestone: ['#e5533f', 'M6 21V4M6 4.5h11l-2 4 2 4H6'],
  other: ['#9b9ba3', 'M6 12h.01M12 12h.01M18 12h.01'],
  memo: ['#5c5c66', 'M6 3h9l4 4v14H6zM9 10h7M9 14h7M9 18h4'],
  身長: ['#5487de', 'M8 3h8v18H8zM8 7h3M8 11h4M8 15h3M8 19h4'],
  体重: ['#43a96c', 'M5 20.5h14l-2-12H7zM9 8.5a3 3 0 0 1 6 0M12 12.5l2-2'],
  頭囲: ['#9668cf', 'M12 5a7 7 0 1 0 7 7h-3.5A3.5 3.5 0 1 1 12 8.5zM19 12h2.5v3'],
  胸囲: ['#ee8a3a', 'M12 5a7 7 0 1 0 7 7h-3.5A3.5 3.5 0 1 1 12 8.5zM19 12h2.5v3'],
  足サイズ: ['#d394df', 'M9.5 3.5c2 0 3 2 3 5s-1 6-1 8-1 3.5-2.5 3.5S6 18.5 6 15.5s.5-12 3.5-12zM15 6h.01M17 8h.01M18 10.5h.01'],
};
const STAR = 'M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z';
function babyIcon(code, customColor, size = '') {
  const [c, d] = BABY_ICON[code] ?? [customColor ?? '#9b9ba3', STAR];
  return `<span class="fos-bicon ${size}" style="--c:${c}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg></span>`;
}
// 下のバーに先に並べる順(よく使うもの)。ここにない種類はそのあとに部門の順で続く
const BABY_BAR_ORDER = ['breast', 'formula', 'pumped', 'pee', 'poop', 'both', 'sleep', 'wake', 'solids', 'temp', 'bath', 'medicine', 'memo'];
const BABY_KIND = {};
for (const g of BABY_GROUPS) for (const [code, label, fields] of g.kinds) BABY_KIND[code] = { code, label, fields, color: BABY_ICON[code]?.[0] ?? g.color, group: g.name };
const FIELD_LABEL = { amount_ml: '量(ml)', left_min: '左(分)', right_min: '右(分)', value: '値', text: '内容', note: 'メモ' };
const VALUE_UNIT = { temp: '℃', 身長: 'cm', 体重: 'kg', 頭囲: 'cm', 胸囲: 'cm', 足サイズ: 'cm' };
const hm = (min) => `${Math.floor(min / 60)}時間${String(min % 60).padStart(2, '0')}分`;
const nowLocal = () => jstNow().toISOString().slice(0, 16);

const babyState = { member: null, day: null, tab: 'day', weekEnd: null, kinds: null };
// 育児記録の中の画面。画面の上の切り替えと、サイドメニューの配下(#/baby/<タブ>)に使う
const BABY_TABS = [['day', '記録'], ['summary', 'まとめ'], ['growth', '成長曲線'], ['foods', '離乳食']];

function babyDetail(e) {
  const unit = VALUE_UNIT[e.kind] ?? '';
  return [
    e.amount_ml != null && `${e.amount_ml}ml`,
    (e.left_min || e.right_min) && `左${e.left_min ?? 0}分 右${e.right_min ?? 0}分`,
    e.value != null && `${e.value}${unit}`,
    e.slept_min != null && hm(e.slept_min),
    e.text && esc(e.text), e.mood && MOOD_L[e.mood], e.note && `<span class="fos-muted">${esc(e.note)}</span>`,
  ].filter(Boolean).join(' · ');
}

async function viewBaby(main) {
  const kids = state.ctx.family.filter((f) => f.role === '子');
  if (!kids.length) { main.innerHTML = `${pageHead('育児記録')}<section class="fos-card">${emptyState('子どもが登録されていません(管理 › 家族 で登録できます)')}</section>`; return; }
  babyState.member ??= (kids.find((k) => k.birth_date && k.birth_date <= today()) ?? kids[0]).name;
  babyState.day ??= today();
  babyState.weekEnd ??= today();
  babyState.kinds ??= await api('manage_baby_kinds', {}).catch(() => []);
  main.innerHTML = `
    <header class="fos-pagehead fos-babyhead">
      <div><p class="fos-eyebrow">健康</p><h1 class="fos-h1">育児記録</h1></div>
      <div class="fos-seg" id="b-kid">${kids.map((k) => `<button class="${k.name === babyState.member ? 'is-active' : ''}" data-v="${esc(k.name)}">${esc(k.name)}</button>`).join('')}</div>
    </header>
    <div id="b-next"></div>
    <div class="fos-seg fos-seg--fill fos-babytabs" id="b-tabs" role="tablist">${BABY_TABS.map(([k, l]) => `<button class="${babyState.tab === k ? 'is-active' : ''}" role="tab" aria-selected="${babyState.tab === k}" data-v="${k}">${l}</button>`).join('')}</div>
    <div id="b-body"></div>`;
  $('#b-kid').onclick = (e) => { const b = e.target.closest('button'); if (b) { babyState.member = b.dataset.v; viewBaby(main); } };
  // タブを切り替えたら、サイドメニューの配下の印も動くように、#/baby/<タブ> へ移る
  $('#b-tabs').onclick = (e) => { const b = e.target.closest('button'); if (b) location.hash = `#/baby/${b.dataset.v}`; };
  const body = $('#b-body');
  if (babyState.tab === 'day') await babyDay(body);
  else if (babyState.tab === 'summary') await babySummary(body);
  else if (babyState.tab === 'growth') await babyGrowth(body);
  else await babyFoods(body);
  // 今日の記録の画面は自分で出す。それ以外のタブ・前の日は、今日の目安をここで
  if (babyState.tab !== 'day' || babyState.day !== today()) {
    const rh = await api('baby_rhythm', { member: babyState.member }).catch(() => null);
    const box = $('#b-next', main);
    if (box) box.innerHTML = babyNext(rh);
  }
}

async function babyDay(body) {
  const [d, rh] = await Promise.all([
    api('get_baby_day', { member: babyState.member, date: babyState.day }),
    api('baby_rhythm', { member: babyState.member, date: babyState.day }).catch(() => null),
  ]);
  const s = d.summary, isToday = babyState.day === today(), parent = state.isParent;
  const feedMl = ['formula', 'pumped', 'drink'].reduce((n, k) => n + s.feeds[k].ml, 0);
  const chip = (label, val, color) => `<span class="fos-bchip" style="--c:${color}"><span>${label}</span><strong>${val}</strong></span>`;
  const customs = babyState.kinds ?? [];
  const groups = [...BABY_GROUPS, { name: 'じぶんで作った種類', color: '#8e8e93', kinds: customs.map((c) => [`custom:${c.id}`, c.label, ['note'], c.color]) }].filter((g) => g.kinds.length);
  const qbtn = ([code, label, , color], g) => `<button class="fos-qbtn" style="--c:${BABY_ICON[code]?.[0] ?? color ?? g.color}" data-kind="${esc(code)}">${babyIcon(code, color, 'is-lg')}<span>${esc(label)}</span></button>`;
  const quickGroups = groups.map((g) => `
            <div class="fos-quick__group"><span class="fos-quick__name">${g.name}</span><div class="fos-quick__btns">
              ${g.kinds.map((k) => qbtn(k, g)).join('')}
            </div></div>`).join('');
  const quickHint = isToday ? '押すと今の時刻で残ります' : `${md(babyState.day)}の記録として残します`;
  // スマホでは、よく使う種類から順に下の1行のバーに並べる(横にすべらせると残りも出る)
  const all = groups.flatMap((g) => g.kinds.map((k) => [k, g]));
  const rank = (code) => { const i = BABY_BAR_ORDER.indexOf(code); return i < 0 ? BABY_BAR_ORDER.length : i; };
  const barKinds = all.map((x, i) => [x, i]).sort((a, b) => rank(a[0][0][0]) - rank(b[0][0][0]) || a[1] - b[1]).map(([x]) => x);
  body.innerHTML = `
    <div class="fos-dayhead">
      <button class="fos-iconbtn" data-day="-1" aria-label="前の日">${svg('m14 7-5 5 5 5')}</button>
      <div class="fos-dayhead__label"><strong>${+babyState.day.slice(5, 7)}月${+babyState.day.slice(8)}日(${weekday(babyState.day)})</strong>${d.age ? `<span>${esc(d.age)}</span>` : ''}</div>
      <button class="fos-iconbtn" data-day="1" aria-label="次の日" ${isToday ? 'disabled' : ''}>${svg('m10 7 5 5-5 5')}</button>
      ${isToday ? '' : '<button class="fos-pill" data-day="0">今日</button>'}
    </div>
    <div class="fos-bchips">
      ${chip('ミルク', `${s.feeds.formula.count}回 ${s.feeds.formula.ml}ml`, BABY_ICON.formula[0])}
      ${s.feeds.breast.count ? chip('母乳', `${s.feeds.breast.count}回 左${s.breast_left_min}分 右${s.breast_right_min}分`, BABY_ICON.breast[0]) : ''}
      ${feedMl !== s.feeds.formula.ml ? chip('合計', `${feedMl}ml`, '#d98a1c') : ''}
      ${s.feeds.solids.count + s.feeds.meal.count ? chip('食事', `${s.feeds.solids.count + s.feeds.meal.count}回`, '#d98a1c') : ''}
      ${chip('睡眠', hm(s.sleep_min), BABY_ICON.sleep[0])}${chip('おしっこ', `${s.pee}回`, BABY_ICON.pee[0])}${chip('うんち', `${s.poop}回`, BABY_ICON.poop[0])}
      ${s.temps.length ? chip('体温', `${Math.max(...s.temps.map((t) => t.value))}℃`, BABY_ICON.temp[0]) : ''}
    </div>
    ${isToday && !rh?.now?.length ? babyNowLine(d) : ''}
    <div class="fos-babygrid">
      ${babyTimeline(d, rh, isToday, parent, customs)}
      <div class="fos-babyside">
        ${parent ? `<section class="fos-card fos-card--pad fos-quick">
          <div class="fos-cardhead"><h2 class="fos-h3">記録する</h2><span class="fos-muted">${quickHint}</span></div>
          ${quickGroups}
          <form class="fos-form fos-form--inline fos-quick__add" id="b-kind-add"><input name="label" maxlength="20" placeholder="種類を足す(例: 爪切り)" required><button class="fos-btn fos-btn--ghost fos-btn--sm">足す</button></form>
        </section>` : ''}
        <section class="fos-card fos-card--pad">
          <h2 class="fos-h3">育児日記</h2>
          ${d.diary?.photo_id ? `<img class="fos-diaryphoto" src="/api/photos/${d.diary.photo_id}/file?v=thumb" alt="">` : ''}
          ${parent ? `<form id="b-diary"><textarea name="body" rows="4" maxlength="5000" placeholder="今日のできごと">${esc(d.diary?.body ?? '')}</textarea>
            <div class="fos-btnrow"><label class="fos-btn fos-btn--ghost fos-btn--sm">${svg('M4 7.5h3l1.5-2h7L17 7.5h3v11H4zM12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6z')}写真<input type="file" accept="image/*" hidden id="b-photo"></label><button class="fos-btn fos-btn--primary fos-btn--sm">保存</button></div></form>`
            : `<p>${esc(d.diary?.body ?? 'まだありません')}</p>`}
        </section>
      </div>
    </div>
    ${parent ? `<nav class="fos-bbar" aria-label="記録する">
      <div class="fos-bbar__row">${barKinds.map(([k, g]) => qbtn(k, g)).join('')}</div>
      <button class="fos-bbar__more" type="button" id="b-more" aria-label="種類を一覧で選ぶ">${svg('M5 6h.01M12 6h.01M19 6h.01M5 12h.01M12 12h.01M19 12h.01M5 18h.01M12 18h.01M19 18h.01')}<span>一覧</span></button>
    </nav>` : ''}`;

  fitBabyTimeline(body, (tall) => babyTimeline(d, rh, isToday, parent, customs, tall));
  body.querySelectorAll('[data-day]').forEach((b) => (b.onclick = () => {
    const n = +b.dataset.day; babyState.day = n === 0 ? today() : addDays(babyState.day, n);
    if (babyState.day > today()) babyState.day = today();
    babyDay(body);
  }));
  if (isToday) { const nx = $('#b-next'); if (nx) nx.innerHTML = babyNext(rh); }
  const reload = (focusId) => babyDay(body).then(() => {
    const row = focusId && body.querySelector(`[data-id="${focusId}"]`);
    if (row) row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });
  // 今日を開いたときは、今の時刻が画面の上から3分の1に来るように(描き直したときは動かさない)
  const key = `${babyState.member}:${babyState.day}`;
  if (isToday && babyState.scrolledTo !== key) {
    babyState.scrolledTo = key;
    const now = $('.fos-tl__now', body);
    // 画面を開いたあとにルーターが一番上へ戻すので、そのあとで動かす
    if (now) setTimeout(() => window.scrollTo({ top: Math.max(0, now.getBoundingClientRect().top + window.scrollY - window.innerHeight / 3) }), 0);
  }
  if (!parent) return;
  const onQuick = async (e) => {
    const b = e.target.closest('[data-kind]'); if (!b) return;
    b.closest('dialog')?.close();
    const code = b.dataset.kind, k = BABY_KIND[code] ?? { code, label: b.textContent, fields: ['note'] };
    if (MEAL_KIND_CODES.includes(code)) { await weanLogMeal(code, null, null, reload); return; }
    if (isToday && !k.fields.length) {
      try { const r = await api('log_baby', { member: babyState.member, kind: code }); toast(`${k.label}を記録しました`); await reload(r.id); } catch (err) { toast(err.message, true); }
      return;
    }
    const v = await babyDialog(k, null); if (!v) return;
    try { const r = await api('log_baby', { member: babyState.member, kind: code, ...v }); toast(r.new_foods ? `記録しました(はじめての食材: ${r.new_foods.join('・')})` : `${k.label}を記録しました`); await reload(r.id); } catch (err) { toast(err.message, true); }
  };
  body.querySelector('.fos-quick').addEventListener('click', onQuick);
  body.querySelector('.fos-bbar__row').addEventListener('click', onQuick);
  // 一覧: 下から出るシートに、部門ごとの全種類と「種類を足す」を出す
  $('#b-more', body).onclick = () => {
    const dlg = document.createElement('dialog');
    dlg.className = 'fos-modal fos-sheet';
    dlg.innerHTML = `<div class="fos-cardhead"><h2 class="fos-h3">記録する</h2><button class="fos-iconbtn" type="button" data-close aria-label="閉じる">${svg('M6 6l12 12M18 6 6 18')}</button></div>
      <p class="fos-muted fos-sheet__hint">${quickHint}</p>${quickGroups}
      <form class="fos-form fos-form--inline fos-quick__add" id="b-kind-add2"><input name="label" maxlength="20" placeholder="種類を足す(例: 爪切り)" required><button class="fos-btn fos-btn--ghost fos-btn--sm">足す</button></form>`;
    document.body.appendChild(dlg);
    dlg.addEventListener('close', () => dlg.remove());
    dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.closest('[data-close]')) dlg.close(); else onQuick(e); });
    onForm(dlg, '#b-kind-add2', async (v) => { babyState.kinds = await api('manage_baby_kinds', { add: v.label }); dlg.close(); }, reload);
    dlg.showModal();
  };
  body.querySelector('.fos-tl').addEventListener('click', async (e) => {
    // いつもの予定の行: その種類の入力を今の時刻で開く(保存するまでは残らない)
    const g = e.target.closest('[data-ghost]');
    if (g) {
      const code = g.dataset.ghost;
      if (MEAL_KIND_CODES.includes(code)) { await weanLogMeal(code, null, null, reload); return; }
      const k = BABY_KIND[code];
      const v = await babyDialog(k, null); if (!v) return;
      try { const r = await api('log_baby', { member: babyState.member, kind: code, ...v }); toast(`${k.label}を記録しました`); await reload(r.id); } catch (err) { toast(err.message, true); }
      return;
    }
    const b = e.target.closest('[data-edit]'); if (!b) return;
    const ev = JSON.parse(b.dataset.edit);
    if (MEAL_KIND_CODES.includes(ev.kind)) { await weanLogMeal(ev.kind, ev, null, reload); return; }
    const k = BABY_KIND[ev.kind] ?? { code: ev.kind, label: ev.label, fields: ['note'] };
    const v = await babyDialog(k, ev); if (!v) return;
    try { await api('update_baby_log', v === 'delete' ? { id: ev.id, delete: true } : { id: ev.id, ...v }); toast(v === 'delete' ? '消しました' : '直しました'); await reload(); } catch (err) { toast(err.message, true); }
  });
  onForm(body, '#b-kind-add', async (v) => { babyState.kinds = await api('manage_baby_kinds', { add: v.label }); }, reload);
  const diary = $('#b-diary', body);
  diary.onsubmit = async (e) => { e.preventDefault(); try { await api('set_baby_diary', { member: babyState.member, date: babyState.day, body: diary.body.value }); toast('日記を保存しました'); } catch (err) { toast(err.message, true); } };
  $('#b-photo', body).onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      toast('写真を上げています…');
      const title = `${babyState.member}の育児日記`;
      const albums = await apiJSON('GET', '/api/albums');
      const albumId = albums.find((a) => a.title === title)?.id ?? (await apiJSON('POST', '/api/albums', { title })).id;
      const photoId = await uploadOne(albumId, f, () => {});
      await api('set_baby_diary', { member: babyState.member, date: babyState.day, photo_id: photoId, body: diary.body.value });
      toast('写真を日記に付けました(アルバムにも入っています)'); await reload();
    } catch (err) { toast(err.message, true); }
  };
}

// 記録の入力・修正のダイアログ。保存で値、消すで 'delete'、やめるで null
const RHYTHM_TONE = { now: 'is-soon', soon: 'is-soon', later: '', sleeping: 'is-sleeping' };

// 育児記録の見出しの下: 今どの時間帯か・次は何か(src/baby-rhythm.ts)。部門ページの「今日の育児」と同じ形の枠で。
// 寝ている様子が先、あとは時間帯が早い順
function babyNext(rh) {
  if (!rh?.now?.length) return '';
  const icon = (n) => babyIcon(n.what === 'eat' ? 'formula' : n.what === 'wake' ? 'wake' : 'sleep');
  const list = [...rh.now].sort((a, b) => (a.status === 'sleeping' ? -1 : 0) - (b.status === 'sleeping' ? -1 : 0) || a.minutes - b.minutes);
  return `<div class="fos-babynext">${list.map((n) => `<p class="fos-rhythm__now ${RHYTHM_TONE[n.status] ?? ''}">${icon(n)}<span>${esc(n.message)}</span></p>`).join('')}</div>`;
}
// 目安が出せない(記録が足りない)ときの今日の1行
function babyNowLine(d) {
  const parts = [];
  if (d.sleeping_since) parts.push(`${md(d.sleeping_since.slice(0, 10))} ${d.sleeping_since.slice(11)} から寝ています`);
  if (d.last_feed) parts.push(`前回の${d.last_feed.label}から <strong>${hm(Math.max(0, d.last_feed.minutes_ago))}</strong>`);
  return parts.length ? `<p class="fos-babynow">${parts.join(' · ')}</p>` : '';
}

// お腹すく頃の中身 → 予定の行を押したときに開く記録の種類
const EAT_KIND = { ミルク: 'formula', 授乳: 'breast', ごはん: 'meal', おやつ: 'snack' };

// 1日の時間軸。記録の行と、いつもの時間帯の塗り、実際に寝ていた時間を、同じ軸に置く。
// 15分ごとに高さを決める: 何もない15分は細く、いつもの時間帯にかかる15分は少し、記録がある15分は行が入るぶん。
// tall は、メモが長くて1行の高さに入らない記録の高さ(記録の id → px。メモは2行まで。app.css の .fos-tl__item .fos-blist__detail)。画面に出してから測って、描き直すときに渡す(fitBabyTimeline)
function babyTimeline(d, rh, isToday, parent, customs, tall = {}) {
  const mobile = matchMedia('(max-width: 900px)').matches;
  const ROW = mobile ? 34 : 46, EMPTY = 3, WIN = 7, SLOTS = 96;
  const minOf = (at) => +at.slice(11, 13) * 60 + +at.slice(14, 16);
  const win = rh?.windows ?? { sleep: [], eat: [] };
  const clamp = (m) => Math.max(0, Math.min(1440, m));
  // いつもの予定の行(今日だけ): その時間帯(ほとんどの日の幅)に、今日まだ寝た・食べた記録がないもの
  const inRange = (w, kinds) => d.events.some((e) => kinds.includes(e.kind) && minOf(e.at) >= w.lo - 30 && minOf(e.at) <= w.hi + 30);
  const EAT_KINDS = ['breast', 'formula', 'pumped', 'solids', 'snack', 'meal'];
  const ghosts = !isToday ? [] : [
    ...win.sleep.filter((w) => !inRange(w, w.kind === 'wake' ? ['wake'] : ['sleep'])).map((w) => ({
      t: clamp(w.from), code: w.kind === 'wake' ? 'wake' : 'sleep',
      text: `いつも ${w.window} ${w.label}${w.len ? ` · ${w.len >= 50 ? `${Math.round(w.len / 30) / 2}時間`.replace('.5時間', '時間半') : `${w.len}分`}ほど` : ''}`,
    })),
    ...win.eat.filter((w) => !inRange(w, EAT_KINDS)).map((w) => ({ t: clamp(w.from), code: EAT_KIND[w.label] ?? 'formula', text: `いつも ${w.window} お腹すく頃(${w.label})` })),
  ];
  const items = [
    ...d.events.map((e) => ({ t: minOf(e.at), e })),
    ...ghosts.map((g) => ({ t: g.t, g })),
  ].sort((a, b) => a.t - b.t || (a.g ? 1 : 0) - (b.g ? 1 : 0));
  // 15分ごとの高さ
  const h = new Array(SLOTS).fill(EMPTY);
  const mark = (a, b) => { for (let i = Math.floor(clamp(a) / 15); i < Math.ceil(clamp(b) / 15); i++) h[i] = Math.max(h[i], WIN); };
  for (const w of win.sleep) mark(w.lo, w.hi);
  for (const w of win.eat) mark(w.lo, w.hi);
  const rowH = (it) => (it.e ? Math.max(ROW, tall[it.e.id] ?? 0) : ROW);
  const filled = new Array(SLOTS).fill(0);
  for (const it of items) filled[Math.min(SLOTS - 1, Math.floor(it.t / 15))] += rowH(it);
  for (let i = 0; i < SLOTS; i++) h[i] = Math.max(h[i], filled[i]);
  const top = [0];
  for (let i = 0; i < SLOTS; i++) top.push(top[i] + h[i]);
  // 時刻 → 縦の位置。記録のある15分の中は、その記録の行の真ん中を通るように折れ線でつなぐ(寝ていた帯と「寝る」の行がそろう)
  // 15分の中の各記録の [時刻, 行の真ん中の高さ]
  const inSlot = Array.from({ length: SLOTS }, () => []);
  const acc = new Array(SLOTS).fill(0);
  for (const it of items) { const i = Math.min(SLOTS - 1, Math.floor(it.t / 15)), rh2 = rowH(it); inSlot[i].push([it.t, acc[i] + rh2 / 2]); acc[i] += rh2; }
  const y = (m) => {
    const t = clamp(m), i = Math.min(SLOTS - 1, Math.floor(t / 15));
    const knots = [[i * 15, top[i]], ...inSlot[i].map(([tt, mid]) => [tt, top[i] + mid]), [(i + 1) * 15, top[i] + h[i]]];
    // 記録が15分ちょうど(:00・:15・:30・:45)のときは、枠の上端ではなく、その記録の行の真ん中にする
    if (knots.length > 2 && knots[1][0] === knots[0][0]) knots.shift();
    for (let k = 1; k < knots.length; k++) {
      const [t0, y0] = knots[k - 1], [t1, y1] = knots[k];
      if (t <= t1) return t1 === t0 ? y0 : y0 + ((t - t0) / (t1 - t0)) * (y1 - y0);
    }
    return top[i] + h[i];
  };
  const box = (a, b) => `top:${y(a).toFixed(1)}px;height:${Math.max(2, y(b) - y(a)).toFixed(1)}px`;
  // いつもの時間帯は、左の列の細いカプセルで(ヘルスケアの睡眠グラフのように)。外側の薄い部分がほとんどの日、内側の濃い部分が半分の日。
  // 実際に寝ていた時間は濃い帯、食べた(ミルク・授乳・ごはん・おやつ)時刻は、お腹すく頃の列にドットで重ねる
  const capsule = (w, lane) => `<i class="fos-tl__cap ${lane} is-range" style="${box(w.lo, w.hi)}"></i><i class="fos-tl__cap ${lane}" style="${box(w.from, w.to)}"></i>`;
  // 時刻のめもり(詰まっているところは間引く)
  let lastLabel = -99;
  const hours = [];
  const nowY = isToday ? y(minOf(nowLocal())) : -99;
  for (let hr = 0; hr < 24; hr++) { const yy = y(hr * 60); if (yy - lastLabel >= 12 && Math.abs(yy - nowY) >= 12) { hours.push(`<span class="fos-tl__hour" style="top:${yy.toFixed(1)}px">${hr}</span>`); lastLabel = yy; } }
  // 行の位置: 同じ15分の中は上から順に積む
  const used = new Array(SLOTS).fill(0);
  const rows = items.map((it) => {
    const i = Math.min(SLOTS - 1, Math.floor(it.t / 15));
    const rh2 = rowH(it);
    const pos = `top:${(top[i] + used[i]).toFixed(1)}px;height:${rh2}px`;
    used[i] += rh2;
    if (it.g) {
      return `<li class="fos-tl__item" style="${pos}"><button class="fos-tl__ghost" data-ghost="${esc(it.g.code)}" ${parent ? '' : 'disabled'}><span>${esc(it.g.text)}</span></button></li>`;
    }
    const e = it.e, k = BABY_KIND[e.kind];
    const color = k?.color ?? customs.find((c) => `custom:${c.id}` === e.kind)?.color ?? '#8e8e93';
    return `<li class="fos-tl__item" style="${pos}"><button class="fos-blist__row" data-id="${e.id}" data-edit='${esc(JSON.stringify(e))}' ${parent ? '' : 'disabled'}>
      <time>${e.at.slice(11)}</time>${babyIcon(e.kind, color)}
      <span class="fos-blist__label">${esc(e.label)}</span><span class="fos-blist__detail">${babyDetail(e)}</span></button></li>`;
  }).join('');
  const nowMin = minOf(nowLocal());
  return `<section class="fos-card fos-tlcard">
    <div class="fos-tl" style="height:${Math.max(top[SLOTS] + 14, 120)}px">
      <div class="fos-tl__gutter" aria-hidden="true">${hours.join('')}
        ${win.sleep.map((w) => capsule(w, 'is-usual')).join('')}
        ${d.summary.sleep.map(([a, b]) => `<i class="fos-tl__cap is-slept" style="${box(a, b)}"></i>`).join('')}
        ${win.eat.map((w) => capsule(w, 'is-eat')).join('')}
        ${d.events.filter((e) => EAT_KINDS.includes(e.kind)).map((e) => `<i class="fos-tl__dot is-ate" style="top:${(y(minOf(e.at)) - 4).toFixed(1)}px" title="${esc(e.at.slice(11))} ${esc(e.label ?? '')}"></i>`).join('')}
      </div>
      ${isToday ? `<i class="fos-tl__now" style="top:${y(nowMin).toFixed(1)}px"><span>${nowLocal().slice(11)}</span></i>` : ''}
      <ol class="fos-tl__list">${rows || '<li class="fos-empty">まだ記録はありません</li>'}</ol>
    </div></section>`;
}

// 時間軸の記録の行に、メモが長くて入らないものがあれば、その行を中身の高さにして描き直す(下の行はその分ずれる)
function fitBabyTimeline(body, render) {
  const card = body.querySelector('.fos-tlcard'); if (!card) return;
  const tall = {};
  for (const b of card.querySelectorAll('.fos-tl__item > [data-id]')) {
    const cs = getComputedStyle(b);
    const inner = Math.max(...[...b.children].map((c) => c.getBoundingClientRect().height));
    const need = Math.ceil(inner + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + parseFloat(cs.borderBottomWidth) + 8);
    if (need > b.clientHeight + 1) tall[b.dataset.id] = need;
  }
  if (Object.keys(tall).length) card.outerHTML = render(tall);
}

function babyDialog(k, ev) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'fos-modal';
    const at = ev?.at ?? (babyState.day === today() ? nowLocal() : `${babyState.day}T12:00`);
    const field = (f) => {
      const label = f === 'value' ? `値(${VALUE_UNIT[k.code] ?? ''})` : f === 'text' && ['solids', 'snack', 'meal'].includes(k.code) ? '食べたもの(読点区切り)' : FIELD_LABEL[f];
      const type = ['amount_ml', 'left_min', 'right_min', 'value'].includes(f) ? `type="number" step="${f === 'value' ? '0.1' : '1'}" min="0"` : 'maxlength="300"';
      return `<label class="fos-field ${['text', 'note'].includes(f) ? 'fos-field--full' : ''}"><span>${label}</span><input name="${f}" ${type} value="${esc(ev?.[f] ?? '')}"></label>`;
    };
    dlg.innerHTML = `<form method="dialog" class="fos-form fos-form--modal">
      <h2 class="fos-h2 fos-field--full">${esc(k.label)}${ev ? 'を直す' : ''}</h2>
      <label class="fos-field fos-field--full"><span>日時</span><input name="at" type="datetime-local" value="${esc(at)}" required></label>
      ${k.fields.map(field).join('')}
      ${!k.fields.includes('note') ? field('note') : ''}
      <div class="fos-form__actions fos-field--full">${ev ? '<button class="fos-btn fos-btn--ghost" value="delete" formnovalidate>消す</button>' : ''}<button class="fos-btn fos-btn--ghost" value="cancel" formnovalidate>やめる</button><button class="fos-btn fos-btn--primary" value="save">保存する</button></div>
    </form>`;
    document.body.appendChild(dlg);
    dlg.showModal();
    dlg.querySelector('input:not([name=at])')?.focus();
    dlg.addEventListener('close', () => {
      const v = Object.fromEntries([...new FormData(dlg.querySelector('form'))].filter(([, x]) => x !== ''));
      dlg.remove();
      if (dlg.returnValue === 'delete') return askConfirm('この記録を消しますか？', '消す').then((ok) => resolve(ok ? 'delete' : null));
      if (dlg.returnValue !== 'save') return resolve(null);
      for (const f of ['amount_ml', 'left_min', 'right_min', 'value']) if (v[f] != null) v[f] = Number(v[f]);
      resolve(v);
    });
  });
}

async function babySummary(body) {
  const to = babyState.weekEnd, from = addDays(to, -6);
  const data = await api('baby_summary', { member: babyState.member, from, to });
  let tab = babyState.sumTab ?? 'feed';
  const W = 700, H = 260, P = { l: 40, r: 10, t: 20, b: 28 }, cw = (W - P.l - P.r) / 7;
  const xl = (i) => P.l + cw * i + cw / 2;
  const axis = (max, unit) => [0, 0.5, 1].map((f) => { const y = H - P.b - f * (H - P.t - P.b); return `<line x1="${P.l}" x2="${W - P.r}" y1="${y}" y2="${y}" class="fos-chart__grid"/><text x="${P.l - 6}" y="${y + 4}" text-anchor="end" class="fos-chart__axis">${Math.round(max * f)}${unit}</text>`; }).join('')
    + data.days.map((d, i) => `<text x="${xl(i)}" y="${H - 8}" text-anchor="middle" class="fos-chart__axis${d.date === today() ? ' is-today' : ''}">${md(d.date)}</text>`).join('');
  const charts = {
    feed: () => {
      const parts = [['formula', '#e9a640', 'ミルク'], ['pumped', '#c9b45a', '搾母乳'], ['drink', '#6fb3d6', 'のみもの']];
      const tot = data.days.map((d) => parts.reduce((n, [k]) => n + d.feeds[k].ml, 0));
      const max = Math.max(200, ...tot) * 1.15, Y = (v) => ((H - P.t - P.b) * v) / max;
      return `<svg class="fos-chart" viewBox="0 0 ${W} ${H}">${axis(max, 'ml')}${data.days.map((d, i) => { let y = H - P.b; return parts.map(([k, c]) => { const h = Y(d.feeds[k].ml); y -= h; return h ? `<rect x="${xl(i) - cw * 0.3}" y="${y}" width="${cw * 0.6}" height="${h}" rx="4" fill="${c}"><title>${d.feeds[k].ml}ml</title></rect>` : ''; }).join('') + (tot[i] ? `<text x="${xl(i)}" y="${y - 6}" text-anchor="middle" class="fos-chart__val">${tot[i]}ml</text>` : ''); }).join('')}</svg>
        <div class="fos-legend">${parts.map(([, c, l]) => `<span><i style="background:${c}"></i>${l}</span>`).join('')}</div>
        <div class="fos-table fos-table--week"><div class="fos-table__head"><span></span>${data.days.map((d) => `<span>${md(d.date)}</span>`).join('')}</div>
          ${[['母乳', (d) => `${d.feeds.breast.count}回`], ['左/右', (d) => `${d.breast_left_min}/${d.breast_right_min}分`], ['ミルク', (d) => `${d.feeds.formula.count}回`], ['離乳食', (d) => `${d.feeds.solids.count}回`], ['ごはん', (d) => `${d.feeds.meal.count}回`]].map(([l, f]) => `<div class="fos-table__row"><span class="fos-muted">${l}</span>${data.days.map((d) => `<span>${f(d)}</span>`).join('')}</div>`).join('')}</div>`;
    },
    sleep: () => {
      const rows = data.days.map((d, i) => { const y = P.t + i * 30; return `<text x="${P.l - 6}" y="${y + 15}" text-anchor="end" class="fos-chart__axis">${md(d.date)}</text><rect x="${P.l}" y="${y + 4}" width="${W - P.l - 90}" height="16" rx="4" class="fos-chart__track"/>${d.sleep.map(([a, b]) => `<rect x="${P.l + ((W - P.l - 90) * a) / 1440}" y="${y + 4}" width="${Math.max(2, ((W - P.l - 90) * (b - a)) / 1440)}" height="16" rx="3" fill="#6b5fd6"/>`).join('')}<text x="${W - 80}" y="${y + 16}" class="fos-chart__val">${hm(d.sleep_min)}</text>`; }).join('');
      const ticks = [0, 6, 12, 18, 24].map((h) => `<text x="${P.l + ((W - P.l - 90) * h) / 24}" y="${P.t + 7 * 30 + 14}" text-anchor="middle" class="fos-chart__axis">${h}時</text>`).join('');
      return `<svg class="fos-chart" viewBox="0 0 ${W} ${P.t + 7 * 30 + 24}">${rows}${ticks}</svg>`;
    },
    toilet: () => {
      const max = Math.max(6, ...data.days.map((d) => Math.max(d.pee, d.poop))) * 1.2, Y = (v) => ((H - P.t - P.b) * v) / max;
      return `<svg class="fos-chart" viewBox="0 0 ${W} ${H}">${axis(max, '回')}${data.days.map((d, i) => `<rect x="${xl(i) - cw * 0.3}" y="${H - P.b - Y(d.pee)}" width="${cw * 0.28}" height="${Y(d.pee)}" rx="3" fill="#e2c35a"/><rect x="${xl(i) + cw * 0.02}" y="${H - P.b - Y(d.poop)}" width="${cw * 0.28}" height="${Y(d.poop)}" rx="3" fill="#8a6a3a"/>`).join('')}</svg>
        <div class="fos-legend"><span><i style="background:#e2c35a"></i>おしっこ</span><span><i style="background:#8a6a3a"></i>うんち</span></div>`;
    },
    temp: () => {
      const pts = data.days.flatMap((d, i) => d.temps.map((t) => ({ x: xl(i) - cw * 0.35 + (cw * 0.7 * (+t.at.slice(11, 13) * 60 + +t.at.slice(14, 16))) / 1440, v: t.value })));
      if (!pts.length) return emptyState('この週の体温の記録はありません');
      const lo = 35, hi = 40, Y = (v) => H - P.b - ((H - P.t - P.b) * (v - lo)) / (hi - lo);
      const grid = [36, 37, 38, 39].map((v) => `<line x1="${P.l}" x2="${W - P.r}" y1="${Y(v)}" y2="${Y(v)}" class="fos-chart__grid${v === 37.5 ? ' is-warn' : ''}"/><text x="${P.l - 6}" y="${Y(v) + 4}" text-anchor="end" class="fos-chart__axis">${v}℃</text>`).join('');
      return `<svg class="fos-chart" viewBox="0 0 ${W} ${H}">${grid}<line x1="${P.l}" x2="${W - P.r}" y1="${Y(37.5)}" y2="${Y(37.5)}" stroke="#d0504f" stroke-dasharray="4 4" stroke-width="1"/>${data.days.map((d, i) => `<text x="${xl(i)}" y="${H - 8}" text-anchor="middle" class="fos-chart__axis">${md(d.date)}</text>`).join('')}
        <polyline points="${pts.map((p) => `${p.x},${Y(p.v)}`).join(' ')}" fill="none" stroke="#d0504f" stroke-width="2"/>${pts.map((p) => `<circle cx="${p.x}" cy="${Y(p.v)}" r="3.5" fill="#d0504f"><title>${p.v}℃</title></circle>`).join('')}</svg>`;
    },
  };
  const paint = () => {
    body.innerHTML = `<div class="fos-daynav">
        <button class="fos-iconbtn" data-w="-7" aria-label="前の週">${svg('m14 7-5 5 5 5')}</button>
        <div class="fos-daynav__label"><strong>${from.replace(/-/g, '/')}〜${to.replace(/-/g, '/')}</strong></div>
        <button class="fos-iconbtn" data-w="7" aria-label="次の週" ${to >= today() ? 'disabled' : ''}>${svg('m10 7 5 5-5 5')}</button></div>
      <section class="fos-card fos-card--pad"><div class="fos-seg" id="s-tab">${[['feed', '食事'], ['sleep', '睡眠'], ['toilet', '排泄'], ['temp', '体温']].map(([k, l]) => `<button class="${tab === k ? 'is-active' : ''}" data-v="${k}">${l}</button>`).join('')}</div>
      <div class="fos-sumchart">${charts[tab]()}</div></section>`;
    $('#s-tab', body).onclick = (e) => { const b = e.target.closest('button'); if (b) { tab = babyState.sumTab = b.dataset.v; paint(); } };
    body.querySelectorAll('[data-w]').forEach((b) => (b.onclick = () => { babyState.weekEnd = addDays(babyState.weekEnd, +b.dataset.w); if (babyState.weekEnd > today()) babyState.weekEnd = today(); babySummary(body); }));
  };
  paint();
}

// 成長曲線: 令和5年 乳幼児身体発育調査のパーセンタイル帯(growth-ref.js)に、記録を重ねる
const GROWTH_KINDS = [['weight', '体重', 'weight_kg', 'kg', '#1f7a5c'], ['height', '身長', 'height_cm', 'cm', '#2337a0'], ['head', '頭囲', 'head_cm', 'cm', '#8a5a14']];
const PCT = [3, 10, 25, 50, 75, 90, 97];
function growthSexOf(kid) {
  if (/(女|娘)/.test(kid.relation ?? '')) return { sex: 'girl', fixed: true };
  if (/(男|息子)/.test(kid.relation ?? '')) return { sex: 'boy', fixed: true };
  return { sex: localStorage.getItem(`fos-growth-sex:${kid.name}`), fixed: false };
}
// 月齢 m の パーセンタイル値 7つ(表のあいだは直線でつなぐ)
function growthRefAt(kind, sex, m) {
  const rows = GROWTH_REF[kind], o = sex === 'girl' ? 8 : 1;
  if (m <= rows[0][0]) return rows[0].slice(o, o + 7);
  for (let i = 1; i < rows.length; i++) {
    if (m <= rows[i][0]) { const [a, b] = [rows[i - 1], rows[i]], t = (m - a[0]) / (b[0] - a[0]); return a.slice(o, o + 7).map((v, j) => v + (b[o + j] - v) * t); }
  }
  return null;   // 表の範囲(体重・身長は6歳半、頭囲は3歳)より先
}
function growthPctLabel(ref, v) {
  if (v < ref[0]) return '3パーセンタイル未満';
  if (v > ref[6]) return '97パーセンタイルより上';
  for (let i = 0; i < 6; i++) if (v <= ref[i + 1]) return `${PCT[i]}〜${PCT[i + 1]}パーセンタイル`;
  return '';
}

async function babyGrowth(body) {
  const kid = state.ctx.family.find((f) => f.name === babyState.member);
  const g = (await api('list_health', { kind: 'growth', member: babyState.member })).growth;
  if (!kid?.birth_date) { body.innerHTML = `<section class="fos-card">${emptyState('生年月日を登録すると、月齢で成長曲線を描けます')}</section>`; return; }
  const months = (date) => (Date.parse(date) - Date.parse(kid.birth_date)) / (86400000 * 30.4375);
  const sx = growthSexOf(kid);
  const kindKey = (babyState.growthKind ??= 'weight');
  const [, kLabel, col, unit, color] = GROWTH_KINDS.find((k) => k[0] === kindKey);
  const rows = g.filter((r) => r[col] != null).map((r) => ({ m: months(r.measured_on), v: r[col], on: r.measured_on })).filter((r) => r.m >= -0.1).sort((a, b) => a.m - b.m);
  const refEnd = GROWTH_REF[kindKey].at(-1)[0];
  const maxAge = Math.min(refEnd, Math.max(12, Math.ceil((Math.max(0, ...rows.map((r) => r.m)) + 3) / 6) * 6));
  const sex = sx.sex;

  // 帯(3〜97・10〜90・25〜75)と中央値の線
  const xs = []; for (let m = 0; m < maxAge; m += 0.25) xs.push(m); xs.push(maxAge);
  const ref = sex ? xs.map((m) => [m, growthRefAt(kindKey, sex, m)]).filter(([, r]) => r) : [];
  const vals = [...rows.filter((r) => r.m <= maxAge).map((r) => r.v), ...ref.flatMap(([, r]) => [r[0], r[6]])];
  const lo = Math.min(...vals), hi = Math.max(...vals), pad = (hi - lo) * 0.06 || 1;
  const yMin = Math.max(0, lo - pad), yMax = hi + pad;
  const W = 700, H = 380, P = { l: 44, r: 92, t: 16, b: 34 };
  const X = (m) => P.l + ((W - P.l - P.r) * m) / maxAge, Y = (v) => H - P.b - ((H - P.t - P.b) * (v - yMin)) / (yMax - yMin);
  const band = (i, j, op) => ref.length ? `<polygon points="${[...ref.map(([m, r]) => `${X(m).toFixed(1)},${Y(r[i]).toFixed(1)}`), ...ref.slice().reverse().map(([m, r]) => `${X(m).toFixed(1)},${Y(r[j]).toFixed(1)}`)].join(' ')}" fill="${color}" fill-opacity="${op}"/>` : '';
  const pline = (i, dash) => `<polyline points="${ref.map(([m, r]) => `${X(m).toFixed(1)},${Y(r[i]).toFixed(1)}`).join(' ')}" fill="none" stroke="${color}" stroke-opacity="${i === 3 ? 0.7 : 0.25}" stroke-width="${i === 3 ? 1.4 : 0.8}" ${dash ? 'stroke-dasharray="4 3"' : ''}/>`;
  const last = ref.at(-1)?.[1];
  const pLabels = last ? PCT.map((p, i) => `<text x="${W - P.r + 6}" y="${Y(last[i]) + 4}" class="fos-chart__axis">${p}</text>`).join('') + `<text x="${W - P.r + 26}" y="${Y(last[3]) + 4}" class="fos-chart__axis">中央値</text>` : '';
  const step = maxAge > 36 ? 12 : maxAge > 18 ? 6 : 2;
  const xt = Array.from({ length: Math.floor(maxAge / step) + 1 }, (_, i) => i * step).map((m) => `<line x1="${X(m)}" x2="${X(m)}" y1="${P.t}" y2="${H - P.b}" class="fos-chart__grid"/><text x="${X(m)}" y="${H - 12}" text-anchor="middle" class="fos-chart__axis">${m}</text>`).join('');
  const yStep = (yMax - yMin) > 40 ? 10 : (yMax - yMin) > 16 ? 5 : (yMax - yMin) > 6 ? 2 : 1;
  const yt = []; for (let v = Math.ceil(yMin / yStep) * yStep; v <= yMax; v += yStep) yt.push(`<line x1="${P.l}" x2="${W - P.r}" y1="${Y(v)}" y2="${Y(v)}" class="fos-chart__grid"/><text x="${P.l - 6}" y="${Y(v) + 4}" text-anchor="end" class="fos-chart__axis">${v}</text>`);
  const pts = rows.filter((r) => r.m <= maxAge);
  const kidLine = pts.length ? `<polyline points="${pts.map((r) => `${X(r.m)},${Y(r.v)}`).join(' ')}" fill="none" stroke="${color}" stroke-width="2.2"/>${pts.map((r) => `<circle cx="${X(r.m)}" cy="${Y(r.v)}" r="3.6" fill="#fff" stroke="${color}" stroke-width="2"><title>${r.on}(${Math.floor(r.m)}か月) ${r.v}${unit}</title></circle>`).join('')}` : '';

  const latest = rows.at(-1);
  const latestRef = latest && sex ? growthRefAt(kindKey, sex, latest.m) : null;
  const summary = latest
    ? `<p class="fos-growth__now"><strong>${latest.v}${unit}</strong><span class="fos-muted">${latest.on}(${Math.floor(latest.m)}か月${Math.round((latest.m % 1) * 30.4)}日)</span>${latestRef ? `<span>${growthPctLabel(latestRef, latest.v)}</span><span class="fos-muted">中央値 ${latestRef[3].toFixed(unit === 'kg' ? 2 : 1)}${unit}</span>` : ''}</p>`
    : `<p class="fos-muted">${kLabel}の記録はまだありません</p>`;
  const sexSeg = sx.fixed ? '' : `<div class="fos-seg fos-seg--sm" id="g-sex">${[['boy', '男の子'], ['girl', '女の子']].map(([k, l]) => `<button class="${sex === k ? 'is-active' : ''}" data-v="${k}">${l}</button>`).join('')}</div>`;

  body.innerHTML = `<section class="fos-card fos-card--pad">
    <div class="fos-cardhead"><div class="fos-seg" id="g-kind">${GROWTH_KINDS.map(([k, l]) => `<button class="${k === kindKey ? 'is-active' : ''}" data-v="${k}">${l}</button>`).join('')}</div>${sexSeg}</div>
    ${!sex ? `<div class="fos-notice">${esc(kid.name)}さんの続柄が登録されていないので、男の子・女の子を選ぶと標準の帯が出ます(男女で基準がちがいます)</div>` : ''}
    ${summary}
    <svg class="fos-chart" viewBox="0 0 ${W} ${H}">${xt}${yt.join('')}${band(0, 6, 0.08)}${band(1, 5, 0.1)}${band(2, 4, 0.12)}${ref.length ? PCT.map((_, i) => pline(i, i === 3)).join('') : ''}${pLabels}${kidLine}<text x="${W - P.r}" y="${H - 1}" text-anchor="end" class="fos-chart__axis">(か月)</text><text x="${P.l - 6}" y="${P.t - 4}" text-anchor="end" class="fos-chart__axis">${unit}</text></svg>
    <p class="fos-muted">帯は 令和5年 乳幼児身体発育調査(こども家庭庁)の${sex === 'girl' ? '女子' : sex === 'boy' ? '男子' : ''}パーセンタイル値です。いちばん外の帯(3〜97パーセンタイル)に94%の子が入ります。帯から外れたり、線が帯をまたいで上がり下がりするときは、健診で相談しましょう。${kindKey === 'head' ? '頭囲の基準は3歳までです。' : ''}</p>
    ${g.length ? `<details class="fos-disclosure"><summary>記録の一覧(${g.length})</summary><ul class="fos-plainlist">${g.slice().reverse().map((r) => `<li><span>${r.measured_on}(${Math.floor(months(r.measured_on))}か月)</span><span>${[r.height_cm && `${r.height_cm}cm`, r.weight_kg && `${r.weight_kg}kg`, r.head_cm && `頭囲${r.head_cm}`, r.chest_cm && `胸囲${r.chest_cm}`, r.foot_cm && `足${r.foot_cm}`].filter(Boolean).join(' · ')}</span></li>`).join('')}</ul></details>` : ''}
  </section>`;
  $('#g-kind', body).onclick = (e) => { const b = e.target.closest('button'); if (b) { babyState.growthKind = b.dataset.v; babyGrowth(body); } };
  const se = $('#g-sex', body);
  if (se) se.onclick = (e) => { const b = e.target.closest('button'); if (b) { localStorage.setItem(`fos-growth-sex:${kid.name}`, b.dataset.v); babyGrowth(body); } };
}

// ───────── 離乳食(食材リスト・食べた履歴・カレンダー・進め方・レポート) ─────────
const WEAN_TABS = [['list', '食材リスト'], ['eaten', '食べた履歴'], ['cal', 'カレンダー'], ['guide', '進め方'], ['report', 'レポート']];
const WEAN_CATS = [['energy', 'エネルギー源'], ['protein', 'たんぱく質源'], ['vitamin', 'ビタミン・ミネラル源'], ['other', 'その他']];
const WEAN_STAGE_COLS = [['ゴックン期', '5〜6か月'], ['モグモグ期', '7〜8か月'], ['カミカミ期', '9〜11か月'], ['パクパク期', '1歳〜1歳6か月'], ['幼児期', '1歳7か月〜2歳']];
const WEAN_STAGE_FROM = [5, 7, 9, 12, 19];
const LIKING_L = { like: 'すき', normal: 'ふつう', dislike: 'にがて' };
const REACT_L = { ok: '問題なし', caution: '様子見', allergy: 'アレルギーの疑い' };
const MOOD_L = { good: 'いい感じ', soso: 'まあまあ', bad: 'ぜんぜんダメ' };
const MEAL_KIND_CODES = ['solids', 'snack', 'meal'];
const MARK_CLS = { '○': 'is-o', '△': 'is-t', '×': 'is-x' };
const AMOUNTS = ['小さじ1', '小さじ2', '大さじ1', '1さじ', '2さじ', '3さじ', '少し', 'ひとくち', '半分', '10g', '20g', '30g', '50g', '80g'];
const weanState = { tab: 'list', cat: 'energy', q: '', status: 'all', allergen: '', mark: '', allergyOnly: false, month: null, day: null };

// 子どもの、その日の時期(0〜4。5か月より前は null)
function weanStageOn(kidName, day) {
  const kid = state.ctx.family.find((f) => f.name === kidName);
  if (!kid?.birth_date) return null;
  const [by, bm, bd] = kid.birth_date.split('-').map(Number), [y, m, d] = day.split('-').map(Number);
  const months = (y - by) * 12 + (m - bm) - (d < bd ? 1 : 0);
  let idx = null; WEAN_STAGE_FROM.forEach((f, i) => { if (months >= f) idx = i; });
  return idx;
}
const weanMark = (mk) => (mk ? `<span class="fos-wmark ${MARK_CLS[mk]}">${mk}</span>` : '<span class="fos-wmark"></span>');
// 食材リストの右端に出す、いまの時期の目安(○△×)。印だけでなく言葉を添えて「食べたか」のチェックと見分けやすくする
const GUIDE_L = { '○': '適量', '△': '少し', '×': 'まだ' };
const weanGuideTag = (mk) => (mk ? `<span class="fos-wguide ${MARK_CLS[mk]}" title="いまの時期の目安"><b>${mk}</b>${GUIDE_L[mk]}</span>` : '<span class="fos-wguide"></span>');
const allergyTag = (f) => (f.allergens?.length ? `<span class="fos-wallergy" title="アレルギー表示の対象: ${esc(f.allergens.join('・'))}">ア</span>` : '');
const likingTag = (l) => (l ? `<span class="fos-wlike is-${l}">${LIKING_L[l]}</span>` : '');
const reactTag = (r) => (r && r !== 'ok' ? `<span class="fos-badge fos-badge--${r === 'allergy' ? 'late' : 'pending'}">${REACT_L[r]}</span>` : '');
const moodTag = (m) => (m ? `<span class="fos-wmood is-${m}">${MOOD_L[m]}</span>` : '');
const mealItemsHtml = (items, text) => (items?.length ? items.map((i) => `${esc(i.food)}${i.amount ? ` <span class="fos-muted">${esc(i.amount)}</span>` : ''}`).join('、') : esc(text ?? ''));

// 食材の名前の候補(見本の一覧とその子の食材)。食べたもの記録の入力に使う
async function weanFoodNames() {
  if (babyState.foodNames?.member === babyState.member) return babyState.foodNames.names;
  const r = await api('list_baby_foods', { member: babyState.member, status: 'all' });
  babyState.foodNames = { member: babyState.member, names: r.foods.map((f) => f.food) };
  return babyState.foodNames.names;
}

async function babyFoods(body) {
  const w = await api('get_weaning', { member: babyState.member });
  babyState.weaning = w;
  const parent = state.isParent;
  const st = w.stage;
  body.innerHTML = `
    <section class="fos-card fos-card--pad fos-whead">
      <div class="fos-whead__stage ${st ? `is-s${st.index}` : ''}"><span class="fos-muted">いまの時期</span><strong>${st ? '<i class="fos-whead__dot" aria-hidden="true"></i>' : ''}${st ? esc(st.label) : 'まだ始める前'}</strong><span class="fos-muted">${st ? esc(st.range) : w.next_stage ? `${esc(w.next_stage.range)}から` : '生年月日を登録すると時期が出ます'}</span></div>
      <div class="fos-whead__num"><span class="fos-muted">${esc(w.age ?? '')}</span><strong>${w.day_no ? `離乳食 ${w.day_no}日目` : '—'}</strong><span class="fos-muted">${w.debut_on ? `${w.debut_on.replace(/-/g, '/')} デビュー` : 'まだ記録がありません'}</span></div>
      <div class="fos-whead__num"><span class="fos-muted">食べた食材は</span><strong class="fos-whead__big">${w.eaten_count}<small>品目</small></strong><span class="fos-muted">アレルギー表示の28品目のうち ${w.allergens_tried.length}</span></div>
      ${parent ? `<button class="fos-btn fos-btn--primary" id="w-log">${svg('M12 5v14M5 12h14')}食べたもの記録</button>` : ''}
    </section>
    <div class="fos-seg fos-wtabs" id="w-tabs">${WEAN_TABS.map(([k, l]) => `<button class="${weanState.tab === k ? 'is-active' : ''}" data-v="${k}">${l}</button>`).join('')}</div>
    <div id="w-body"></div>`;
  $('#w-tabs', body).onclick = (e) => { const b = e.target.closest('button'); if (b) { weanState.tab = b.dataset.v; babyFoods(body); } };
  const reload = () => babyFoods(body);
  if (parent) $('#w-log', body).onclick = () => weanLogMeal('solids', null, null, reload);
  const wb = $('#w-body', body);
  if (weanState.tab === 'list') await weanList(wb, reload);
  else if (weanState.tab === 'eaten') await weanEaten(wb, reload);
  else if (weanState.tab === 'cal') await weanCalendar(wb, reload);
  else if (weanState.tab === 'guide') weanGuide(wb, w, reload);
  else await weanReport(wb);
}

async function weanList(wb, reload) {
  const r = await api('list_baby_foods', { member: babyState.member, status: 'all' });
  const all = r.foods;
  const paint = () => {
    const q = weanState.q.trim();
    let list = all.filter((f) => (f.category ?? 'other') === weanState.cat);
    if (q) list = all.filter((f) => f.food.includes(q));
    if (weanState.status === 'eaten') list = list.filter((f) => f.eaten);
    if (weanState.status === 'untried') list = list.filter((f) => !f.eaten);
    if (weanState.allergen === 'only') list = list.filter((f) => f.allergens.length);
    if (weanState.allergen === 'exclude') list = list.filter((f) => !f.allergens.length);
    if (weanState.mark) list = list.filter((f) => f.mark === weanState.mark);
    const count = (k) => { const c = all.filter((f) => (f.category ?? 'other') === k); return `${c.filter((f) => f.eaten).length}/${c.length}`; };
    const dockOpen = !!wb.querySelector('.fos-dock.is-open');   // 下のバーの条件を開いたまま絞り直す
    const seg = (id, opts, cur) => `<div class="fos-seg fos-seg--sm" id="${id}">${opts.map(([k, l]) => `<button class="${cur === k ? 'is-active' : ''}" data-v="${k}">${l}</button>`).join('')}</div>`;
    wb.innerHTML = `<section class="fos-card fos-card--pad">
      <div class="fos-wcats" id="w-cat">${WEAN_CATS.map(([k, l]) => `<button class="fos-chip ${!q && weanState.cat === k ? 'is-active' : ''}" data-v="${k}">${l}<span class="fos-chip__n">${count(k)}</span></button>`).join('')}</div>
      <div class="fos-wfilters fos-dock${dockOpen ? ' is-open' : ''}">
        <input type="search" id="w-q" class="fos-dock__q" placeholder="食材を探す" value="${esc(weanState.q)}">
        ${dockToggle(ICON_FILTER, 'w-sum', '食材を絞り込む')}
        ${state.isParent ? dockAdd('食べたもの記録', 'id="w-log-m"') : ''}
        <div class="fos-wfilters__segs fos-dock__panel">
        ${seg('w-status', [['all', 'すべて'], ['untried', 'これから'], ['eaten', 'たべた']], weanState.status)}
        ${seg('w-allergen', [['', 'アレルギーも'], ['exclude', 'ア抜き'], ['only', 'アだけ']], weanState.allergen)}
        ${r.stage ? seg('w-mark', [['', '目安すべて'], ['○', '○'], ['△', '△'], ['×', '×']], weanState.mark) : ''}
        </div>
      </div>
      <p class="fos-muted fos-wnote">${r.stage ? `左の丸は食べたかどうか、右の印は いまの時期(${esc(r.stage.label)})の目安です。○ 食べやすくすれば適量でよい・△ 様子を見ながらごく少量・× まだ向かない` : '生年月日を登録すると、いまの時期の目安(○△×)が出ます'}。「ア」はアレルギー表示の28品目です。</p>
      ${list.length ? `<ul class="fos-wlist">${list.map((f) => `<li><button class="fos-wrow ${f.eaten ? 'is-eaten' : ''}" data-food="${esc(f.food)}">
        <span class="fos-wcheck" aria-label="${f.eaten ? 'たべた' : 'まだ'}">${f.eaten ? svg('M5 12.5l4.5 4.5L19 7.5') : ''}</span>
        <span class="fos-wrow__name">${allergyTag(f)}${esc(f.food)}</span>
        <span class="fos-wrow__meta">${reactTag(f.reaction)}${likingTag(f.liking)}${f.first_on ? `<span class="fos-muted">${f.first_on.replace(/-/g, '/')}</span>` : ''}</span>${weanGuideTag(f.mark)}</button></li>`).join('')}</ul>` : emptyState('合う食材がありません')}
      ${state.isParent ? `<div class="fos-btnrow fos-wadd"><button class="fos-btn fos-btn--ghost fos-btn--sm" id="w-add">${svg('M12 5v14M5 12h14')}一覧にない食材を足す</button></div>` : ''}
    </section>`;
    $('#w-cat', wb).onclick = (e) => { const b = e.target.closest('[data-v]'); if (b) { weanState.cat = b.dataset.v; weanState.q = ''; paint(); } };
    for (const [id, key] of [['w-status', 'status'], ['w-allergen', 'allergen'], ['w-mark', 'mark']]) {
      const el = $(`#${id}`, wb);
      if (el) el.onclick = (e) => { const b = e.target.closest('button'); if (b) { weanState[key] = b.dataset.v; paint(); } };
    }
    const qi = $('#w-q', wb);
    qi.oninput = () => { weanState.q = qi.value; const pos = qi.selectionStart; paint(); const n = $('#w-q', wb); n.focus(); n.setSelectionRange(pos, pos); };
    $('.fos-wlist', wb)?.addEventListener('click', (e) => { const b = e.target.closest('[data-food]'); if (b) weanFoodDialog(all.find((f) => f.food === b.dataset.food), reload); });
    const add = $('#w-add', wb); if (add) add.onclick = () => weanAddDialog(reload);
    const logM = $('#w-log-m', wb); if (logM) logM.onclick = () => weanLogMeal('solids', null, null, reload);
    $('#w-sum', wb).textContent = [['すべて', 'これから', 'たべた'][['all', 'untried', 'eaten'].indexOf(weanState.status)], { exclude: 'ア抜き', only: 'アだけ' }[weanState.allergen], weanState.mark && `目安${weanState.mark}`].filter(Boolean).join(' · ');
  };
  paint();
}

async function weanEaten(wb, reload) {
  const r = await api('list_baby_foods', { member: babyState.member, status: 'eaten' });
  const paint = () => {
    const list = weanState.allergyOnly ? r.foods.filter((f) => f.allergens.length) : r.foods;
    wb.innerHTML = `<section class="fos-card fos-card--pad">
      <div class="fos-cardhead"><h2 class="fos-h3">食べた食材 ${r.eaten_count}品目</h2>
        <label class="fos-field--check"><input type="checkbox" id="w-aonly" ${weanState.allergyOnly ? 'checked' : ''}><span>アレルギー表示の食材だけ</span></label></div>
      ${list.length ? `<ul class="fos-wlist">${list.map((f) => `<li><button class="fos-wrow is-eaten" data-food="${esc(f.food)}">
        <span class="fos-wcheck">${svg('M5 12.5l4.5 4.5L19 7.5')}</span>
        <span class="fos-wrow__name">${allergyTag(f)}${esc(f.food)}<small class="fos-muted">${esc(f.category_label ?? '')}</small></span>
        <span class="fos-wrow__meta">${reactTag(f.reaction)}${likingTag(f.liking)}<span class="fos-muted">${f.first_on.replace(/-/g, '/')}</span></span></button></li>`).join('')}</ul>` : emptyState('まだ食材の記録はありません')}
    </section>`;
    $('#w-aonly', wb).onchange = (e) => { weanState.allergyOnly = e.target.checked; paint(); };
    $('.fos-wlist', wb)?.addEventListener('click', (e) => { const b = e.target.closest('[data-food]'); if (b) weanFoodDialog(r.foods.find((f) => f.food === b.dataset.food), reload); });
  };
  paint();
}

async function weanCalendar(wb, reload) {
  weanState.month ??= today().slice(0, 7);
  const c = await api('weaning_calendar', { member: babyState.member, month: weanState.month });
  const first = `${weanState.month}-01`;
  const startPad = new Date(first + 'T00:00:00Z').getUTCDay();
  const last = addDays(`${(() => { const [y, m] = weanState.month.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; })()}-01`, -1);
  const byDay = new Map(c.days.map((d) => [d.date, d]));
  weanState.day = weanState.day?.startsWith(weanState.month) ? weanState.day : (weanState.month === today().slice(0, 7) ? today() : c.days.at(-1)?.date ?? first);
  const cells = [];
  for (let i = 0; i < startPad; i++) cells.push('<span></span>');
  for (let d = first; d <= last; d = addDays(d, 1)) {
    const x = byDay.get(d), wd = new Date(d + 'T00:00:00Z').getUTCDay();
    cells.push(`<button class="fos-cal__day fos-wcal__day ${d === today() ? 'is-today' : ''} ${d === weanState.day ? 'is-selected' : ''} ${x?.meals ? 'has-meal' : ''}" data-d="${d}">
      <span class="fos-wcal__top"><span class="fos-cal__num ${wd === 0 ? 'is-sun' : wd === 6 ? 'is-sat' : ''}">${+d.slice(8)}</span>${x?.new_foods.length ? `<span class="fos-wstar" title="はじめて: ${esc(x.new_foods.join('・'))}">★</span>` : ''}</span>
      ${x?.day_no && x.meals ? `<span class="fos-wcal__no">${x.day_no}日目</span>` : ''}${x?.meals ? `<span class="fos-wcal__n">${x.meals}回</span>` : ''}</button>`);
  }
  const shift = (n) => { const [y, m] = weanState.month.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1 + n, 1)); weanState.month = t.toISOString().slice(0, 7); weanState.day = null; weanCalendar(wb, reload); };
  const dayMeals = c.meals.filter((m) => m.at.startsWith(weanState.day));
  const dayInfo = byDay.get(weanState.day);
  wb.innerHTML = `<div class="fos-cal-layout">
    <section class="fos-card fos-card--pad">
      <div class="fos-cal__nav"><button class="fos-iconbtn" data-m="-1" aria-label="前の月">${svg('m14 7-5 5 5 5')}</button><h2 class="fos-h2">${weanState.month.replace('-', '年')}月</h2><button class="fos-iconbtn" data-m="1" aria-label="次の月">${svg('m10 7 5 5-5 5')}</button></div>
      <div class="fos-cal">${WEEK.map((w, i) => `<span class="fos-cal__wd ${i === 0 ? 'is-sun' : i === 6 ? 'is-sat' : ''}">${w}</span>`).join('')}${cells.join('')}</div>
      <p class="fos-muted fos-wnote">★ はじめての食材があった日。「◯日目」は離乳食を始めた日(${c.debut_on ? c.debut_on.replace(/-/g, '/') : 'まだ'})から数えています。</p>
    </section>
    <section class="fos-card fos-card--pad">
      <div class="fos-cardhead"><h2 class="fos-h3">${md(weanState.day)}(${weekday(weanState.day)})${dayInfo?.day_no ? ` · ${dayInfo.day_no}日目` : ''}</h2>
        ${state.isParent && weanState.day <= today() ? '<button class="fos-btn fos-btn--ghost fos-btn--sm" id="w-dlog">この日に記録</button>' : ''}</div>
      ${dayInfo?.new_foods.length ? `<p class="fos-wnew">★ はじめて: ${dayInfo.new_foods.map(esc).join('・')}</p>` : ''}
      ${dayMeals.length ? `<ul class="fos-eventlist">${dayMeals.map((m) => `<li><span class="fos-eventlist__time">${m.at.slice(11)} ${esc(m.kind_label)}</span><div>
        <div>${mealItemsHtml(m.items, m.text)}</div>${m.mood || m.note ? `<div class="fos-wmeal__meta">${moodTag(m.mood)}${m.note ? `<span class="fos-muted">${esc(m.note)}</span>` : ''}</div>` : ''}
        ${state.isParent ? `<div class="fos-btnrow fos-wmeal__btns"><button class="fos-btn fos-btn--ghost fos-btn--sm" data-copy="${m.id}">${svg('M8 8h11v11H8zM5 16V5h11')}コピーして記録</button><button class="fos-btn fos-btn--ghost fos-btn--sm" data-edit="${m.id}">直す</button></div>` : ''}</div></li>`).join('')}</ul>` : emptyState('この日の食べたもの記録はありません')}
    </section></div>`;
  wb.querySelectorAll('[data-m]').forEach((b) => (b.onclick = () => shift(+b.dataset.m)));
  $('.fos-cal', wb).onclick = (e) => { const b = e.target.closest('[data-d]'); if (b) { weanState.day = b.dataset.d; weanCalendar(wb, reload); } };
  const dl = $('#w-dlog', wb);
  if (dl) dl.onclick = () => weanLogMeal('solids', null, { at: weanState.day === today() ? nowLocal() : `${weanState.day}T12:00` }, reload);
  wb.onclick = (e) => {
    const cp = e.target.closest('[data-copy]'), ed = e.target.closest('[data-edit]');
    const m = c.meals.find((x) => x.id === +(cp?.dataset.copy ?? ed?.dataset.edit));
    if (!m) return;
    if (cp) weanLogMeal(m.kind, null, { items: m.items, mood: null }, reload);
    else weanLogMeal(m.kind, m, null, reload);
  };
}

function weanGuide(wb, w, reload) {
  const cur = w.stage?.index;
  wb.innerHTML = `
    ${w.suggestions.length ? `<section class="fos-card fos-card--pad">
      <div class="fos-cardhead"><h2 class="fos-h3">次に試すとよい食材</h2><span class="fos-muted">いまの時期に ○ で、まだ食べていない食材から</span></div>
      <div class="fos-chips">${w.suggestions.map((f) => `<button class="fos-chip" data-food="${esc(f.food)}">${allergyTag(f)}${esc(f.food)}<span class="fos-chip__n">${esc(f.category_label)}</span></button>`).join('')}</div>
    </section>` : ''}
    <section class="fos-card fos-card--pad">
      <h2 class="fos-h3">食べた品目(分類ごと)</h2>
      <ul class="fos-wprog">${w.by_category.map((c) => `<li><span>${esc(c.label)}</span><span class="fos-wprog__bar"><i style="width:${Math.min(100, Math.round((c.eaten / c.catalog) * 100))}%"></i></span><span class="fos-muted">${c.eaten} / ${c.catalog}</span></li>`).join('')}</ul>
      <p class="fos-muted">アレルギー表示の28品目のうち、食べたことがあるもの: ${w.allergens_tried.length ? w.allergens_tried.map(esc).join('・') : 'まだありません'}</p>
    </section>
    <section class="fos-card fos-card--pad">
      <h2 class="fos-h3">新しい食材を試すときの決まり</h2>
      <ul class="fos-wrules">${w.rules.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
    </section>
    <div class="fos-wstages">${w.stages.map((s) => `<section class="fos-card fos-card--pad fos-wstage is-s${s.index} ${s.index === cur ? 'is-now' : ''}">
      <div class="fos-wstage__head"><h2 class="fos-h3">${esc(s.label)}</h2><span class="fos-muted">${esc(s.range)}</span>${s.index === cur ? '<span class="fos-badge fos-badge--info">いまここ</span>' : ''}</div>
      <dl class="fos-wdl"><dt>回数</dt><dd>${esc(s.times)}</dd><dt>かたさ</dt><dd>${esc(s.texture)}</dd><dt>主食</dt><dd>${esc(s.staple)}</dd><dt>量の目安</dt><dd>${esc(s.amount)}</dd></dl>
      <h3 class="fos-wsub">進めてよい目安</h3><ul class="fos-wchecks">${s.signs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      <h3 class="fos-wsub">ポイント</h3><ul class="fos-wrules">${s.tips.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
    </section>`).join('')}</div>
    <p class="fos-muted fos-wnote">目安は厚生労働省「授乳・離乳の支援ガイド(2019年改定版)」をもとにしています。進み方には個人差があるので、子どもの様子と、健診・かかりつけの先生の話を優先してください。</p>`;
  wb.querySelector('.fos-chips')?.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-food]'); if (!b) return;
    const r = await api('list_baby_foods', { member: babyState.member, status: 'all', q: b.dataset.food });
    const f = r.foods.find((x) => x.food === b.dataset.food); if (f) weanFoodDialog(f, reload);
  });
}

async function weanReport(wb) {
  const r = await api('weaning_report', { member: babyState.member });
  const kid = state.ctx.family.find((f) => f.name === babyState.member);
  const jp = (d) => (d ? `${+d.slice(0, 4)}年${+d.slice(5, 7)}月${+d.slice(8, 10)}日` : '—');
  const inner = `<div class="fos-wreport__head"><h2>${esc(r.member)}の食べた食材の記録</h2>
      <dl><dt>誕生日</dt><dd>${jp(kid?.birth_date)}</dd><dt>離乳食デビュー</dt><dd>${jp(r.debut_on)}</dd><dt>食べた食材</dt><dd>${r.eaten_count}品目</dd></dl></div>
    ${r.groups.map((g) => `<section class="fos-wreport__group"><h3>${esc(g.label)}<small>${jp(g.from)}〜${jp(g.to)}・${g.foods.length}品目</small></h3>
      <table><tbody>${g.foods.map((f) => `<tr><td>${f.allergens.length ? '<span class="fos-wallergy">ア</span>' : ''}${esc(f.food)}</td><td>${esc(f.category_label ?? '')}</td><td>${f.first_on.replace(/-/g, '/')}</td><td>${f.liking_label ?? ''}${f.reaction !== 'ok' ? ` ${esc(f.reaction_label)}` : ''}</td></tr>`).join('')}</tbody></table></section>`).join('')}`;
  wb.innerHTML = `<section class="fos-card fos-card--pad fos-wreport">
    <div class="fos-cardhead"><span class="fos-muted">月齢ごとに、はじめて食べた食材をまとめています</span><button class="fos-btn fos-btn--ghost fos-btn--sm" id="w-print">${svg('M7 9V4h10v5M7 17H5V10h14v7h-2M8 14h8v6H8z')}印刷・PDF</button></div>
    ${r.groups.length ? inner : emptyState('まだ食材の記録はありません')}</section>`;
  $('#w-print', wb).onclick = () => {
    const win = window.open('', '_blank'); if (!win) { toast('ポップアップを許可してください', true); return; }
    win.document.write(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${esc(r.member)}の食べた食材の記録</title><style>
      body{font-family:-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;color:#1d1d1f;margin:32px;font-size:12px}
      h2{font-size:20px;margin:0 0 8px}dl{display:grid;grid-template-columns:auto 1fr;gap:2px 16px;margin:0 0 20px}dt{color:#6e6e73}dd{margin:0}
      h3{font-size:15px;border-bottom:2px solid #9ccbe8;padding-bottom:4px;margin:24px 0 6px}h3 small{font-weight:400;color:#6e6e73;margin-left:10px;font-size:11px}
      table{width:100%;border-collapse:collapse}td{padding:6px 4px;border-bottom:1px solid #ddd}td:nth-child(3){white-space:nowrap}
      .fos-wallergy{display:inline-block;width:16px;height:16px;margin-right:4px;border:1.5px solid #d70015;border-radius:50%;color:#d70015;font-size:10px;line-height:13px;text-align:center}
      section{break-inside:avoid-page}</style></head><body>${inner}</body></html>`);
    win.document.close(); win.focus(); win.print();
  };
}

// 食材の詳しいところ(時期ごとの目安・与え方)と、食べた日・好み・反応・メモの入力
function weanFoodDialog(f, reload) {
  const parent = state.isParent;
  const cur = babyState.weaning?.stage?.index;
  const dlg = document.createElement('dialog');
  dlg.className = 'fos-modal';
  const seg = (name, opts, v) => `<div class="fos-seg fos-seg--sm" data-name="${name}">${opts.map(([k, l]) => `<button type="button" class="${(v ?? '') === k ? 'is-active' : ''}" data-v="${k}">${l}</button>`).join('')}</div>`;
  dlg.innerHTML = `<form method="dialog" class="fos-form fos-form--modal">
    <h2 class="fos-h2 fos-field--full">${allergyTag(f)}${esc(f.food)}</h2>
    ${f.marks ? `<div class="fos-wstagetbl fos-field--full">${WEAN_STAGE_COLS.map(([l, r], i) => `<div class="is-s${i} ${i === cur ? 'is-now' : ''}"><span>${l}</span><small>${r}</small>${weanMark(f.marks[i])}</div>`).join('')}</div>` : `<p class="fos-muted fos-field--full">見本の一覧にない食材です${f.category_label ? `(${esc(f.category_label)})` : ''}</p>`}
    ${f.allergens.length ? `<p class="fos-notice fos-field--full">アレルギー表示の対象(${esc(f.allergens.join('・'))})です。はじめは単体で少量を、受診できる時間に。</p>` : ''}
    ${f.tip ? `<p class="fos-field--full fos-wtip">${esc(f.tip)}</p>` : ''}
    ${parent ? `
      ${!f.in_catalog && f.eaten ? `<label class="fos-field fos-field--full"><span>名前</span><input name="rename" maxlength="60" value="${esc(f.food)}"></label>` : ''}
      <label class="fos-field"><span>はじめて食べた日</span><input name="first_on" type="date" value="${esc(f.first_on ?? '')}" max="${today()}"></label>
      <div class="fos-field fos-wtoday"><span>&nbsp;</span><button type="button" class="fos-btn fos-btn--ghost fos-btn--sm" id="wf-today">今日</button></div>
      <div class="fos-field fos-field--full"><span>好み</span>${seg('liking', [['', 'なし'], ['like', 'すき'], ['normal', 'ふつう'], ['dislike', 'にがて']], f.liking)}</div>
      <div class="fos-field fos-field--full"><span>反応</span>${seg('reaction', [['ok', '問題なし'], ['caution', '様子見'], ['allergy', 'アレルギーの疑い']], f.reaction ?? 'ok')}</div>
      <label class="fos-field fos-field--full"><span>メモ・こどもの様子</span><textarea name="note" rows="3" maxlength="500" placeholder="アレルギーのような様子があれば、くわしく。好きな調理法なども">${esc(f.note ?? '')}</textarea></label>
      <div class="fos-form__actions fos-field--full">${f.eaten ? '<button class="fos-btn fos-btn--ghost" value="delete" formnovalidate>リストから消す</button>' : ''}<button class="fos-btn fos-btn--ghost" value="cancel" formnovalidate>やめる</button><button class="fos-btn fos-btn--primary" value="save">${f.eaten ? '保存する' : 'たべたよ'}</button></div>`
    : `<p class="fos-field--full">${f.eaten ? `${f.first_on.replace(/-/g, '/')} にはじめて食べました ${likingTag(f.liking)} ${reactTag(f.reaction)}` : 'まだ食べていません'}</p>${f.note ? `<p class="fos-muted fos-field--full">${esc(f.note)}</p>` : ''}
      <div class="fos-form__actions fos-field--full"><button class="fos-btn fos-btn--primary" value="cancel">閉じる</button></div>`}
  </form>`;
  document.body.appendChild(dlg);
  const vals = { liking: f.liking ?? '', reaction: f.reaction ?? 'ok' };
  dlg.querySelectorAll('[data-name]').forEach((sg) => sg.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    vals[sg.dataset.name] = b.dataset.v;
    sg.querySelectorAll('button').forEach((x) => x.classList.toggle('is-active', x === b));
  }));
  const td = $('#wf-today', dlg); if (td) td.onclick = () => { dlg.querySelector('[name=first_on]').value = today(); };
  dlg.addEventListener('close', async () => {
    const form = dlg.querySelector('form');
    const v = Object.fromEntries(new FormData(form));
    dlg.remove();
    try {
      if (dlg.returnValue === 'delete') {
        if (!await askConfirm(`「${f.food}」を食べた食材のリストから消しますか？`, '消す')) return;
        await api('update_baby_food', { id: f.id, delete: true }); toast('消しました');
      } else if (dlg.returnValue === 'save') {
        if (f.eaten) {
          const args = { id: f.id, liking: vals.liking, reaction: vals.reaction, note: v.note ?? '' };
          if (v.first_on && v.first_on !== f.first_on) args.first_on = v.first_on;
          if (v.rename && v.rename.trim() && v.rename.trim() !== f.food) args.rename = v.rename.trim();
          await api('update_baby_food', args); toast('保存しました');
        } else {
          await api('add_baby_food', { member: babyState.member, food: f.food, first_on: v.first_on || today(), liking: vals.liking ? LIKING_L[vals.liking] : undefined, reaction: REACT_L[vals.reaction], note: v.note || undefined });
          toast(`${f.food}を食べた食材に入れました`);
        }
      } else return;
      babyState.foodNames = null;
      await reload();
    } catch (err) { toast(err.message, true); }
  });
  dlg.showModal();
}

function weanAddDialog(reload) {
  const dlg = document.createElement('dialog');
  dlg.className = 'fos-modal';
  dlg.innerHTML = `<form method="dialog" class="fos-form fos-form--modal">
    <h2 class="fos-h2 fos-field--full">食材を足す</h2>
    <label class="fos-field fos-field--full"><span>名前</span><input name="food" maxlength="60" required placeholder="例: 枝豆ポタージュ"></label>
    <label class="fos-field"><span>分類</span><select name="category">${WEAN_CATS.map(([k, l]) => `<option value="${l}">${l}</option>`).join('')}</select></label>
    <label class="fos-field"><span>はじめて食べた日</span><input name="first_on" type="date" value="${today()}" max="${today()}" required></label>
    <div class="fos-form__actions fos-field--full"><button class="fos-btn fos-btn--ghost" value="cancel" formnovalidate>やめる</button><button class="fos-btn fos-btn--primary" value="save">足す</button></div>
  </form>`;
  document.body.appendChild(dlg);
  dlg.addEventListener('close', async () => {
    const v = Object.fromEntries(new FormData(dlg.querySelector('form')));
    dlg.remove();
    if (dlg.returnValue !== 'save') return;
    try { const r = await api('add_baby_food', { member: babyState.member, ...v }); toast(r.in_catalog ? `${r.food}(見本の一覧の名前)で入れました` : `${r.food}を足しました`); babyState.foodNames = null; await reload(); } catch (err) { toast(err.message, true); }
  });
  dlg.showModal();
}

// 食べたもの記録(離乳食・おやつ・ごはん)の入力。食材ごとの量・ごきげん・メモ。保存で値、消すで 'delete'、やめるで null
async function mealDialog(kind, ev, prefill) {
  const names = await weanFoodNames().catch(() => []);
  const label = BABY_KIND[kind]?.label ?? '食べたもの';
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'fos-modal';
    const at = ev?.at ?? prefill?.at ?? (babyState.day && babyState.day !== today() ? `${babyState.day}T12:00` : nowLocal());
    const startItems = ev?.items?.length ? ev.items : prefill?.items?.length ? prefill.items : ev?.text ? [{ food: ev.text, amount: '' }] : [{ food: '', amount: '' }];
    let mood = ev?.mood ?? prefill?.mood ?? '';
    const row = (it) => `<div class="fos-wirow"><input name="food" list="w-foods" maxlength="60" placeholder="食材(例: にんじん)" value="${esc(it.food ?? '')}"><input name="amount" list="w-amounts" maxlength="30" placeholder="量" value="${esc(it.amount ?? '')}"><button type="button" class="fos-iconbtn" data-del aria-label="この行を消す">${svg('M6 6l12 12M18 6 6 18')}</button></div>`;
    const stageLabel = () => { const i = weanStageOn(babyState.member, dlg.querySelector('[name=at]')?.value?.slice(0, 10) ?? at.slice(0, 10)); return i == null ? '' : `${WEAN_STAGE_COLS[i][0]}(${WEAN_STAGE_COLS[i][1]}ごろ)`; };
    dlg.innerHTML = `<form method="dialog" class="fos-form fos-form--modal">
      <h2 class="fos-h2 fos-field--full">${esc(label)}${ev ? 'を直す' : 'の記録'}</h2>
      <label class="fos-field"><span>日時</span><input name="at" type="datetime-local" value="${esc(at)}" required></label>
      <div class="fos-field"><span>時期</span><output class="fos-wstageout"></output></div>
      <div class="fos-field fos-field--full"><span>食べたもの・量</span><div class="fos-wirows">${startItems.map(row).join('')}</div>
        <div class="fos-btnrow"><button type="button" class="fos-btn fos-btn--ghost fos-btn--sm" id="wm-add">${svg('M12 5v14M5 12h14')}食材を足す</button>${ev ? '' : `<button type="button" class="fos-btn fos-btn--ghost fos-btn--sm" id="wm-last">${svg('M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4')}前回と同じ</button>`}</div></div>
      <div class="fos-field fos-field--full"><span>ごきげん</span><div class="fos-seg" id="wm-mood">${Object.entries(MOOD_L).map(([k, l]) => `<button type="button" class="${mood === k ? 'is-active' : ''}" data-v="${k}">${l}</button>`).join('')}</div></div>
      <label class="fos-field fos-field--full"><span>メモ・こどもの様子</span><input name="note" maxlength="500" value="${esc(ev?.note ?? '')}" placeholder="食欲や量、好きな調理法、食事中のようす"></label>
      <datalist id="w-foods">${names.map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
      <datalist id="w-amounts">${AMOUNTS.map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
      <div class="fos-form__actions fos-field--full">${ev ? '<button class="fos-btn fos-btn--ghost" value="delete" formnovalidate>消す</button>' : ''}<button class="fos-btn fos-btn--ghost" value="cancel" formnovalidate>やめる</button><button class="fos-btn fos-btn--primary" value="save">保存する</button></div>
    </form>`;
    document.body.appendChild(dlg);
    const out = $('.fos-wstageout', dlg), rows = $('.fos-wirows', dlg);
    const paintStage = () => { out.textContent = stageLabel() || '—'; };
    paintStage();
    dlg.querySelector('[name=at]').onchange = paintStage;
    $('#wm-add', dlg).onclick = () => { rows.insertAdjacentHTML('beforeend', row({})); rows.lastElementChild.querySelector('input').focus(); };
    rows.onclick = (e) => { const b = e.target.closest('[data-del]'); if (b) { b.parentElement.remove(); if (!rows.children.length) rows.insertAdjacentHTML('beforeend', row({})); } };
    $('#wm-mood', dlg).onclick = (e) => { const b = e.target.closest('button'); if (!b) return; mood = mood === b.dataset.v ? '' : b.dataset.v; $('#wm-mood', dlg).querySelectorAll('button').forEach((x) => x.classList.toggle('is-active', x.dataset.v === mood)); };
    const last = $('#wm-last', dlg);
    if (last) last.onclick = async () => {
      const w = babyState.weaning?.member === babyState.member ? babyState.weaning : await api('get_weaning', { member: babyState.member });
      const m = w.recent_meals.find((x) => x.kind === kind) ?? w.recent_meals[0];
      if (!m) { toast('前の記録がありません', true); return; }
      rows.innerHTML = (m.items.length ? m.items : [{ food: m.text ?? '' }]).map(row).join('');
    };
    dlg.showModal();
    rows.querySelector('input')?.focus();
    dlg.addEventListener('close', () => {
      const f = dlg.querySelector('form');
      const items = [...rows.querySelectorAll('.fos-wirow')].map((r) => ({ food: r.querySelector('[name=food]').value.trim(), amount: r.querySelector('[name=amount]').value.trim() || undefined })).filter((x) => x.food);
      const v = { at: f.at.value, items, mood, note: f.note.value.trim() };
      dlg.remove();
      if (dlg.returnValue === 'delete') return askConfirm('この記録を消しますか？', '消す').then((ok) => resolve(ok ? 'delete' : null));
      if (dlg.returnValue !== 'save') return resolve(null);
      resolve(v);
    });
  });
}

// 食べたもの記録を残す・直す。食材リストにない言葉は、食材かどうか確かめてから足す
async function weanLogMeal(kind, ev, prefill, reload) {
  const v = await mealDialog(kind, ev, prefill); if (!v) return;
  try {
    let r;
    if (v === 'delete') { await api('update_baby_log', { id: ev.id, delete: true }); toast('消しました'); }
    else if (ev) { r = await api('update_baby_log', { id: ev.id, at: v.at, items: v.items, mood: v.mood, note: v.note }); toast('直しました'); }
    else {
      if (!v.items.length) { toast('食べたものを入れてください', true); return; }
      r = await api('log_baby', { member: babyState.member, kind, at: v.at, items: v.items, mood: v.mood || undefined, note: v.note || undefined });
      toast(r.new_foods ? `記録しました(はじめての食材: ${r.new_foods.join('・')})` : `${BABY_KIND[kind]?.label ?? ''}を記録しました`);
    }
    if (r?.unknown_foods?.length) await weanConfirmUnknown(r.unknown_foods, v.at.slice(0, 10));
    babyState.foodNames = null;
    await reload();
  } catch (err) { toast(err.message, true); }
}

function weanConfirmUnknown(words, day) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'fos-modal';
    dlg.innerHTML = `<form method="dialog" class="fos-form fos-form--modal">
      <h2 class="fos-h2 fos-field--full">食材リストに足しますか？</h2>
      <p class="fos-muted fos-field--full">見本の一覧にない言葉です。食材なら分類を選んで足してください(料理名や「完食」などは外してください)。記録そのものは残っています。</p>
      ${words.map((w, i) => `<div class="fos-wunk fos-field--full"><label class="fos-field--check"><input type="checkbox" name="on${i}" checked><span>${esc(w)}</span></label>
        <select name="cat${i}">${WEAN_CATS.map(([, l]) => `<option>${l}</option>`).join('')}</select></div>`).join('')}
      <div class="fos-form__actions fos-field--full"><button class="fos-btn fos-btn--ghost" value="cancel" formnovalidate>足さない</button><button class="fos-btn fos-btn--primary" value="save">足す</button></div>
    </form>`;
    document.body.appendChild(dlg);
    dlg.addEventListener('close', async () => {
      const v = Object.fromEntries(new FormData(dlg.querySelector('form')));
      dlg.remove();
      if (dlg.returnValue === 'save') {
        const add = words.map((w, i) => (v[`on${i}`] ? { food: w, category: v[`cat${i}`] } : null)).filter(Boolean);
        try { for (const a of add) await api('add_baby_food', { member: babyState.member, food: a.food, category: a.category, first_on: day }); if (add.length) toast(`${add.map((a) => a.food).join('・')}を食材リストに足しました`); } catch (err) { toast(err.message, true); }
      }
      resolve();
    });
    dlg.showModal();
  });
}

// ───────── 家計(第3段階) ─────────
const FIN_TABS = [['pl', '収支'], ['costs', 'コスト'], ['tx', '取引'], ['recurring', 'サブスク・定期'], ['kids', '子どもの貯金']];
const FIN_CATS = {
  収入: ['給与', '賞与', '事業収入', '手当', '投資収益', 'その他収入'], '税・社会保険': ['税金', '社会保険'],
  固定費: ['住居', '水道光熱', '通信', '保険', '教育・保育', 'サブスク', 'ローン', '車'],
  変動費: ['食費', '日用品', '交通', '医療', '衣服・美容', '娯楽・旅行', '交際・贈答', '子ども', '生活費', 'その他'], 振替: ['振替・貯蓄'],
};
const FIN_COLORS = { actual: '#1e2a4a', confirmed: '#3d5a99', forecast: '#aab8d6' };
const man = (n) => `${Math.round(n / 10000).toLocaleString()}万`;
const yenS = (n) => `${n < 0 ? '−' : ''}${Math.abs(Math.round(n)).toLocaleString()}`;
const catOptions = (sel) => Object.entries(FIN_CATS).map(([g, cs]) => `<optgroup label="${g}">${cs.map((c) => `<option ${c === sel ? 'selected' : ''}>${c}</option>`).join('')}</optgroup>`).join('');
const finState = { year: null, costMonth: null, wfMonth: null };

async function viewFinance(main, tab = 'pl') {
  if (!state.isParent) { main.innerHTML = `<div class="fos-notice">家計は親だけが見られます</div>`; return; }
  // 分類の内訳: #/finance/cat/<YYYY-MM>/<分類>
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  const label = tab === 'cat' ? '分類の内訳' : Object.fromEntries(FIN_TABS)[tab] ?? '収支';
  main.innerHTML = `${pageHead(label, '', '家計')}<div class="fos-tabs fos-tabs--page">${FIN_TABS.map(([k, l]) => `<a class="fos-tab ${k === tab ? 'is-active' : ''}" href="#/finance/${k}">${l}</a>`).join('')}</div><div id="fin"></div>`;
  const box = $('#fin');
  if (tab === 'cat') return finCategory(box, parts[2], decodeURIComponent(parts[3] ?? ''));
  await ({ pl: finPL, costs: finCosts, tx: finTx, recurring: finRecurring, kids: finKids }[tab] ?? finPL)(box);
}

// 月の収支のウォーターフォール。収入(給与・手当 など)を積み上げ、そのまま使ったお金を分類ごとに引いていって、残りを出す(収入の小計は挟まない)。
// 実績だけを使う(これからの定期の収支や変動費の見込みは入れない)。今月は今日までの分
function finWaterfall(el, d) {
  const months = d.months.filter((m) => m.kind !== 'future');
  if (!months.length) { el.innerHTML = ''; return; }
  if (!months.some((m) => m.month === finState.wfMonth)) finState.wfMonth = months[months.length - 1].month;
  const idx = months.findIndex((m) => m.month === finState.wfMonth), m = months[idx];
  const cats = m.cats?.actual ?? {};
  const OUT = [...FIN_CATS['税・社会保険'], ...FIN_CATS['固定費'], ...FIN_CATS['変動費']];
  const inc = FIN_CATS['収入'].filter((c) => cats[c]).map((c) => ({ label: c, v: cats[c] }));
  // 使ったお金は大きい順。分類が多いときは7つ目から「ほか」にまとめる
  let out = OUT.filter((c) => cats[c]).map((c) => ({ label: c, v: -cats[c] })).sort((a, b) => a.v - b.v);
  if (out.length > 7) { const rest = out.slice(6); out = [...out.slice(0, 6), { label: `ほか${rest.length}つ`, v: rest.reduce((t, x) => t + x.v, 0), parts: rest }]; }
  const income = inc.reduce((t, x) => t + x.v, 0), spent = -out.reduce((t, x) => t + x.v, 0), left = income - spent;
  const rows = []; let run = 0;
  for (const x of inc) rows.push({ ...x, kind: 'step', from: run, to: (run += x.v) });
  for (const x of out) rows.push({ ...x, kind: 'step', from: run, to: (run += x.v) });
  rows.push({ label: '残り', kind: 'total', from: 0, to: left, v: left });
  const color = (r) => (r.kind === 'total' ? FIN_COLORS.actual : r.v >= 0 ? 'var(--pos)' : 'var(--neg)');
  // 棒の上の数字は万円(単位は見出し)。10万未満だけ小数1桁
  const num = (n) => (Math.abs(n) / 10000).toLocaleString(undefined, { maximumFractionDigits: Math.abs(n) < 100000 ? 1 : 0 });
  const valText = (r) => (r.kind === 'total' ? `${r.v < 0 ? '−' : ''}${num(r.v)}` : `${r.v >= 0 ? '+' : '−'}${num(r.v)}`);
  const tip = (r) => tipAttr(`${ymLabel(m.month)} ${r.label}`,
    r.parts ? r.parts.map((x) => ['var(--neg)', x.label, `${yenS(x.v)}円`]) : [[color(r), r.label, `${yenS(r.v)}円`]],
    r.kind === 'step' ? `${yenS(r.from)}円 → ${yenS(r.to)}円` : '');
  const lo = Math.min(0, ...rows.flatMap((r) => [r.from, r.to])), hi = Math.max(1, ...rows.flatMap((r) => [r.from, r.to]));
  // 縦向き: 左から 収入 → 使ったお金(大きい順)→ 残り。分類の名前は棒の下に縦書き
  const chart = fitChart((W) => {
    const lab = Math.max(...rows.map((r) => [...r.label].length));
    const P = { l: 34, r: 4, t: 18, b: 12 * lab + 12 }, plotH = W < 600 ? 200 : 240, H = P.t + plotH + P.b;
    const cw = (W - P.l - P.r) / rows.length, bw = Math.min(40, cw * 0.62);
    const Y = (v) => P.t + ((hi - v) / (hi - lo)) * plotH;
    const tStep = niceStep((hi - lo) / 10000, 4) * 10000;
    const ticks = []; for (let t = Math.ceil(lo / tStep) * tStep; t <= hi + 1; t += tStep) ticks.push(t);
    const fs = cw < 40 ? 10 : 12;
    return `<svg class="fos-chart fos-wf" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${ymLabel(m.month)}の収支">
      ${ticks.map((t) => `<line x1="${P.l}" x2="${W - P.r}" y1="${Y(t)}" y2="${Y(t)}" class="fos-chart__grid${t === 0 ? ' fos-wf__zero' : ''}"/><text x="${P.l - 6}" y="${Y(t) + 4}" text-anchor="end" class="fos-chart__axis">${Math.round(t / 10000)}</text>`).join('')}
      ${rows.map((r, i) => {
        const cx = P.l + cw * i + cw / 2, y0 = Math.min(Y(r.from), Y(r.to)), h = Math.max(1.5, Math.abs(Y(r.to) - Y(r.from)));
        const next = rows[i + 1];
        const target = r.label === '残り' ? '' : r.parts ? '_other' : r.label;
        return `<g class="fos-hpt ${target ? 'is-link' : ''}" ${target ? `data-wf-cat="${esc(target)}"` : ''}><rect class="fos-hz" x="${P.l + cw * i}" y="0" width="${cw}" height="${H}" ${tip(r)}/>
          <rect x="${cx - bw / 2}" y="${y0}" width="${bw}" height="${h}" rx="3" fill="${color(r)}" class="fos-nohit"/>
          <text x="${cx}" y="${y0 - 5}" text-anchor="middle" font-size="${fs}" class="fos-wf__val${r.kind === 'total' ? ' is-total' : ''}${r.v < 0 ? ' is-neg' : ''}">${valText(r)}</text>
          <text x="${cx}" y="${P.t + plotH + 8}" class="fos-wf__label fos-wf__label--v${r.kind === 'total' ? ' is-total' : ''}">${esc(r.label)}</text>
          ${next ? `<line x1="${cx + bw / 2}" x2="${cx + cw - bw / 2}" y1="${Y(r.to)}" y2="${Y(r.to)}" class="fos-wf__link fos-nohit"/>` : ''}</g>`;
      }).join('')}
    </svg>`;
  });
  const nav = (dir, label, path) => `<button class="fos-iconbtn" data-wf="${dir}" aria-label="${label}" ${months[idx + dir] ? '' : 'disabled'}>${svg(path)}</button>`;
  el.innerHTML = `<div class="fos-sechead"><h2 class="fos-h2">月の収支<span class="fos-muted fos-unit">万円</span></h2>
      <div class="fos-wf__nav">${nav(-1, '前の月', 'm14 7-5 5 5 5')}<strong>${ymLabel(m.month)}</strong>${nav(1, '次の月', 'm10 7 5 5-5 5')}</div></div>
    <section class="fos-card fos-card--pad">
      <p class="fos-wf__sum">収入 <strong>${yenS(income)}円</strong> − 使った <strong>${yenS(spent)}円</strong> = 残り <strong class="${left < 0 ? 'is-neg' : ''}">${yenS(left)}円</strong></p>
      ${rows.length > 2 || income ? chart : '<div class="fos-chart fos-chart--empty">この月の取引はまだありません</div>'}
      <div class="fos-legend fos-legend--note"><span>${m.kind === 'current' ? '今月は今日までの実績です。' : ''}棒を押すと、その分類の中身が見られます。振替(自分の口座の間の移動・投資)は入れていません</span></div>
    </section>`;
  el.querySelectorAll('[data-wf]').forEach((b) => (b.onclick = () => { finState.wfMonth = months[idx + +b.dataset.wf].month; finWaterfall(el, d); }));
  // 棒を押すと、その分類の内訳へ(サブスクは一覧、「ほか」はコストの画面へ)
  el.onclick = (e) => {
    const g = e.target.closest('[data-wf-cat]'); if (!g) return;
    hideTip?.();
    location.hash = finCatHref(m.month, g.dataset.wfCat);
  };
}

async function finPL(box, opts = {}) {
  const [d, recurringRows] = await Promise.all([api('finance_overview', finState.year ? { year: finState.year } : {}), api('manage_recurring', {}).catch(() => [])]);
  box.classList.add('fos-finpl'); // 置き場所の幅で4つの数字の並びを変える(CSS の container)
  finState.year = d.fy.start_year;
  const KPI = [['income', '収入', '売上'], ['disposable', '可処分所得', '粗利'], ['cost', '日々のコスト', '販管費'], ['savings', '貯蓄', '営業利益']];
  const tile = ([k, l, alias]) => {
    const a = d.totals.actual[k], c = d.totals.confirmed[k], f = d.totals.forecast[k], total = a + c + f, plan = d.totals.plan[k];
    const parts = [a, c, f].map((v) => Math.max(0, k === 'savings' ? 0 : v)); const sum = parts.reduce((s, v) => s + v, 0) || 1;
    const diff = plan != null ? (k === 'cost' ? plan - total : total - plan) : null;
    return `<div class="fos-kpi"><div class="fos-kpi__label">${l}<span class="fos-muted">(${alias})</span></div>
      <div class="fos-kpi__value ${total < 0 ? 'is-neg' : ''}">${yenS(total)}<small>円</small></div>
      ${k !== 'savings' ? `<div class="fos-kpi__bar" ${tipAttr(l, [[FIN_COLORS.actual, '実績', `${yenS(a)}円`], [FIN_COLORS.confirmed, '確定', `${yenS(c)}円`], [FIN_COLORS.forecast, '見込み', `${yenS(f)}円`]], `計 ${yenS(total)}円`)}>${['actual', 'confirmed', 'forecast'].map((p, i) => parts[i] ? `<span style="flex:${parts[i] / sum};background:${FIN_COLORS[p]}"></span>` : '').join('')}</div>` : ''}
      <div class="fos-kpi__note fos-kpi__parts"><span>実績 ${man(a)}</span><span>確定 ${man(c)}</span><span>見込み ${man(f)}</span></div>
      ${diff != null ? `<div class="fos-kpi__note ${diff < 0 ? 'is-neg' : ''}">${k === 'cost' ? '予算' : '計画'}との差 ${diff >= 0 ? '+' : ''}${yenS(diff)}円</div>` : ''}</div>`;
  };
  const ROWS = [
    ['収入', (g) => g.income, 'b'], ['税・社会保険', (g) => -g.tax], ['可処分所得', (g) => g.income - g.tax, 'b'],
    ['固定費', (g) => -g.fixed], ['変動費', (g) => -g.variable], ['日々のコスト', (g) => -(g.fixed + g.variable), 'b'],
    ['貯蓄', (g) => g.income - g.tax - g.fixed - g.variable, 'b'], ['貯蓄率', (g) => (g.income ? `${(((g.income - g.tax - g.fixed - g.variable) / g.income) * 100).toFixed(1)}%` : '—'), 'pct'],
  ];
  const groupOf = (m) => { const s = { income: 0, tax: 0, fixed: 0, variable: 0 }; for (const p of m.kind === 'past' ? ['actual'] : ['actual', 'confirmed', 'forecast']) for (const k in s) s[k] += m.groups[p][k]; return s; };
  const firstFuture = d.months.findIndex((m) => m.kind !== 'past');
  // 家計のほかのページへの入口(月の収支で見た月のコスト・取引・サブスク・子どもの貯金)
  const subsMonthly = recurringRows.filter((r) => r.status === 'active' && r.category === 'サブスク').reduce((t, r) => t + Math.abs(r.amount) / ({ monthly: 1, bimonthly: 2, quarterly: 3, yearly: 12 }[r.cadence] ?? 1), 0);
  const subsN = recurringRows.filter((r) => r.status === 'active' && r.category === 'サブスク').length;
  const navCard = (href, icon, title, sub, attr = '') => `<a class="fos-finnav__card" href="${href}" ${attr}>${svg(icon)}<span><strong>${title}</strong><small>${sub}</small></span>${svg('m10 7 5 5-5 5')}</a>`;
  box.innerHTML = `
    <div data-fin-wf></div>
    <nav class="fos-finnav" aria-label="家計のページ">
      ${navCard('#/finance/costs', 'M4 19V9M10 19V5M16 19v-7M22 19H2', 'コスト', '月の収支で見ている月の、分類ごとの支出とよく使ったお店', 'data-fin-costs')}
      ${navCard('#/finance/recurring', 'M4 7h16M4 12h16M4 17h10', 'サブスク・定期', subsN ? `サブスク${subsN}件 · 月${yenK(subsMonthly)}` : '定期の収支と計画')}
      ${navCard('#/finance/tx', 'M5 6h14M5 12h14M5 18h9', '取引', '明細の一覧・CSV や明細の取り込み・振込先のルール')}
      ${opts.compact ? '' : navCard('#/finance/kids', 'M12 21s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 5.5-7 10-7 10z', '子どもの貯金', '家の収支とは別に、子どもごとの貯金')}
    </nav>
    <div class="fos-daynav fos-daynav--fy"><button class="fos-iconbtn" data-y="-1" aria-label="前の年度">${svg('m14 7-5 5 5 5')}</button>
      <div class="fos-daynav__label"><strong>${d.fy.start_year}年度 着地見込み</strong><span>${d.fy.months[0].replace('-', '/')}〜${d.fy.months[11].replace('-', '/')}</span></div>
      <button class="fos-iconbtn" data-y="1" aria-label="次の年度">${svg('m10 7 5 5-5 5')}</button></div>
    <div class="fos-kpis">${KPI.map(tile).join('')}</div>
    <div data-fin-table><div class="fos-sechead"><h2 class="fos-h2">月ごとの収支</h2><span class="fos-muted">変動費の見込みは直近3か月の平均(${man(d.avg_variable)}円)から</span></div>
    <section class="fos-card fos-fintable-wrap"><table class="fos-fintable">
      <thead><tr><th></th>${d.months.map((m, i) => `<th class="${i === firstFuture ? 'is-split' : ''} ${m.kind !== 'future' ? 'is-link' : ''}" ${m.kind !== 'future' ? `data-wf-month="${m.month}" title="${ymLabel(m.month)}の収支を上に出す"` : ''}>${i === 0 || i === firstFuture ? `<span class="fos-fintable__group">${m.kind === 'past' ? '実績' : '見込み'}</span>` : ''}${m.month.slice(5, 7) === '01' || i === 0 ? `<small>${m.month.slice(0, 4)}</small>` : ''}${+m.month.slice(5)}月</th>`).join('')}<th>年度計</th></tr></thead>
      <tbody>${ROWS.map(([l, f, cls]) => {
        const cells = d.months.map((m) => f(groupOf(m)));
        const tot = cls === 'pct' ? f(d.months.reduce((s, m) => { const g = groupOf(m); for (const k in s) s[k] += g[k]; return s; }, { income: 0, tax: 0, fixed: 0, variable: 0 })) : cells.reduce((s, v) => s + v, 0);
        const fmt = (v) => typeof v === 'string' ? v : `<span class="${v < 0 ? 'is-neg' : ''}">${yenS(v)}</span>`;
        return `<tr class="${cls === 'b' ? 'is-bold' : ''}"><th>${l}</th>${cells.map((v, i) => `<td class="${i === firstFuture ? 'is-split' : ''}">${fmt(v)}</td>`).join('')}<td>${fmt(tot)}</td></tr>`;
      }).join('')}</tbody></table></section></div>`;
  if (opts.compact) box.querySelector('[data-fin-table]')?.remove();
  const wfBox = box.querySelector('[data-fin-wf]');
  finWaterfall(wfBox, d);
  // コストへは、月の収支で見ている月のまま移る
  box.querySelector('[data-fin-costs]').onclick = () => { finState.costMonth = finState.wfMonth ?? finState.costMonth; };
  // 月ごとの表の月を押すと、その月の収支を上に出す
  box.querySelector('.fos-fintable')?.addEventListener('click', (e) => {
    const th = e.target.closest('[data-wf-month]'); if (!th) return;
    finState.wfMonth = th.dataset.wfMonth; finWaterfall(wfBox, d); wfBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  box.querySelectorAll('[data-y]').forEach((b) => (b.onclick = () => { finState.year += +b.dataset.y; finPL(box, opts); }));
}

// 分類の内訳へのリンク。サブスクはサブスク・定期の画面、「ほか」はその月のコストの画面
function finCatHref(month, cat) {
  finState.costMonth = month;
  finState.costFocus = cat === '_other' ? null : cat;
  return '#/finance/costs';
}

// 分類の中身の行(分類の内訳のページと、コストの画面で分類を開いたときに使う)
const FIN_SRC = { payroll: '給与明細', bank: '銀行', amex: 'カード', csv: 'CSV', mail: 'メール', manual: '手入力', line: 'LINE' };
function catRowsHtml(d) {
  const income = d.group === 'income';
  const row = (r) => {
    const v = income ? r.amount : -r.amount;
    return `<li class="${r.source === 'payroll' ? 'is-payroll' : ''}"><span class="fos-muted fos-catrow__date">${md(r.date)}</span>
      <span class="fos-catrow__main"><strong>${esc(r.payee ?? '(内容なし)')}</strong>${r.memo ? `<small class="fos-muted">${esc(r.memo)}</small>` : ''}</span>
      <span class="fos-catrow__src">${r.account ? `<span class="fos-tag">${esc(r.account)}</span>` : ''}<span class="fos-tag">${FIN_SRC[r.source] ?? esc(r.source ?? '')}</span></span>
      <span class="fos-catrow__amt ${v < 0 ? 'is-pos' : ''}">${v < 0 ? '−' : ''}${Math.abs(v).toLocaleString()}円</span></li>`;
  };
  const slip = d.payslip?.length ? `<p class="fos-catdetail__sub">給与明細の内訳(引かれた分はそれぞれの分類に入っています)</p><ul class="fos-catrows">${d.payslip.map((p) => `<li><span class="fos-muted fos-catrow__date">${md(p.date)}</span><span class="fos-catrow__main"><strong>${esc(p.label)}</strong></span><span class="fos-catrow__src">${p.category === '給与' ? '' : `<button type="button" class="fos-tag fos-tag--btn" data-open-cat="${esc(p.category)}">${esc(p.category)}</button>`}</span><span class="fos-catrow__amt">${p.amount < 0 ? '−' : ''}${Math.abs(p.amount).toLocaleString()}円</span></li>`).join('')}</ul>` : '';
  const sub = d.category === 'サブスク' ? `<a class="fos-link" href="#/finance/recurring">登録してあるサブスクの一覧(サブスク・定期) ›</a>` : '';
  return `${d.rows.length ? `<ul class="fos-catrows">${d.rows.map(row).join('')}</ul>` : '<p class="fos-muted">この月の記録はありません</p>'}${slip}${sub}`;
}

async function finCategory(box, month, category) {
  if (!/^\d{4}-\d{2}$/.test(month ?? '') || !category) { location.hash = '#/finance/pl'; return; }
  const d = await api('finance_category', { month, category });
  const income = d.group === 'income';
  const shift = (n) => { const [y, m] = month.split('-').map(Number); location.hash = `#/finance/cat/${new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7)}/${encodeURIComponent(category)}`; };
  const GL = { income: '収入', tax: '税・社会保険', fixed: '固定費', variable: '変動費' };
  const SRC = { payroll: '給与明細', bank: '銀行', amex: 'カード', csv: 'CSV', mail: 'メール', manual: '手入力', line: 'LINE' };
  const row = (r) => {
    const v = income ? r.amount : -r.amount;
    return `<li class="${r.source === 'payroll' ? 'is-payroll' : ''}"><span class="fos-muted fos-catrow__date">${md(r.date)}</span>
      <span class="fos-catrow__main"><strong>${esc(r.payee ?? '(内容なし)')}</strong>${r.memo ? `<small class="fos-muted">${esc(r.memo)}</small>` : ''}</span>
      <span class="fos-catrow__src">${r.account ? `<span class="fos-tag">${esc(r.account)}</span>` : ''}<span class="fos-tag">${SRC[r.source] ?? esc(r.source ?? '')}</span></span>
      <span class="fos-catrow__amt ${v < 0 ? 'is-pos' : ''}">${v < 0 ? '−' : ''}${Math.abs(v).toLocaleString()}円</span></li>`;
  };
  box.innerHTML = `
    <div class="fos-daynav"><button class="fos-iconbtn" data-m="-1" aria-label="前の月">${svg('m14 7-5 5 5 5')}</button>
      <div class="fos-daynav__label"><strong>${ymLabel(month)} · ${esc(category)}</strong><span>${GL[d.group] ?? ''} · ${income ? '入った' : '使った'} ${yenS(d.total)}円(${d.rows.length}件)</span></div>
      <button class="fos-iconbtn" data-m="1" aria-label="次の月" ${month >= today().slice(0, 7) ? 'disabled' : ''}>${svg('m10 7 5 5-5 5')}</button></div>
    <p class="fos-finmore"><a class="fos-link" href="#/finance/pl">月の収支 ›</a><a class="fos-link" href="#/finance/costs" data-costs>${ymLabel(month)}のコスト ›</a>${d.recurring.length ? `<a class="fos-link" href="#/finance/recurring">定期の収支(${d.recurring.length}件) ›</a>` : ''}</p>
    <section class="fos-card fos-card--pad">${d.rows.length ? `<ul class="fos-catrows">${d.rows.map(row).join('')}</ul>` : emptyState('この月の記録はありません')}</section>
    ${d.payslip.length ? `<div class="fos-sechead"><h2 class="fos-h2">給与明細の内訳</h2><span class="fos-muted">額面から引かれた分は、それぞれの分類に入っています</span></div>
      <section class="fos-card fos-card--pad"><ul class="fos-catrows">${d.payslip.map((p) => `<li><span class="fos-muted fos-catrow__date">${md(p.date)}</span><span class="fos-catrow__main"><strong>${esc(p.label)}</strong></span><span class="fos-catrow__src">${p.category === '給与' ? '' : `<a class="fos-tag" href="${finCatHref(month, p.category)}">${esc(p.category)}</a>`}</span><span class="fos-catrow__amt">${p.amount < 0 ? '−' : ''}${Math.abs(p.amount).toLocaleString()}円</span></li>`).join('')}</ul></section>` : ''}`;
  box.querySelectorAll('[data-m]').forEach((b) => (b.onclick = () => shift(+b.dataset.m)));
  box.querySelector('[data-costs]').onclick = () => { finState.costMonth = month; };
}

async function finCosts(box) {
  finState.costMonth ??= today().slice(0, 7);
  const focus = finState.costFocus; finState.costFocus = null;
  const d = await api('finance_costs', { month: finState.costMonth });
  const max = Math.max(1, ...d.breakdown.map((c) => Math.max(c.spent, c.avg3)));
  const shift = (n) => { const [y, m] = finState.costMonth.split('-').map(Number); finState.costMonth = new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); finCosts(box); };
  // 分類の行: 押すとその場で開いて中身(取引・給与明細の行)を出す
  const catRow = (c, value, note, bar) => `<li><details class="fos-catdetail" data-cat="${esc(c)}"><summary class="fos-barlist__row">${note}${bar}${value}</summary><div class="fos-catdetail__body"><p class="fos-muted">読み込んでいます…</p></div></details></li>`;
  const incMax = Math.max(1, ...d.income.map((x) => x.amount));
  box.innerHTML = `
    <div class="fos-daynav"><button class="fos-iconbtn" data-m="-1" aria-label="前の月">${svg('m14 7-5 5 5 5')}</button>
      <div class="fos-daynav__label"><strong>${ymLabel(d.month)}の内訳</strong><span>入った ${yenS(d.income_total)}円 · 使った ${yenS(d.total)}円</span></div>
      <button class="fos-iconbtn" data-m="1" aria-label="次の月" ${d.month >= today().slice(0, 7) ? 'disabled' : ''}>${svg('m10 7 5 5-5 5')}</button></div>
    ${d.income.length ? `<div class="fos-sechead"><h2 class="fos-h2">入ったお金</h2><span class="fos-muted">押すと中身(給与は明細の内訳)</span></div>
    <section class="fos-card fos-card--pad"><ul class="fos-barlist">${d.income.map((x) => catRow(x.category,
      `<span class="fos-barlist__val is-pos">${yenS(x.amount)}円</span>`,
      `<span class="fos-barlist__name">${esc(x.category)}<small>収入</small></span>`,
      `<span class="fos-barlist__bar"><i style="width:${(x.amount / incMax) * 100}%;background:var(--pos)"></i></span>`)).join('')}</ul></section>` : ''}
    <div class="fos-sechead"><h2 class="fos-h2">使ったお金</h2><span class="fos-muted">押すと中身。薄い線は直近3か月の平均</span></div>
    <section class="fos-card fos-card--pad">${d.breakdown.length ? `<ul class="fos-barlist">${d.breakdown.map((c) => catRow(c.category,
      `<span class="fos-barlist__val">${yenS(c.spent)}円${c.avg3 ? `<small class="${c.diff > 0 ? 'is-neg' : ''}">${c.diff > 0 ? '+' : ''}${yenS(c.diff)}</small>` : ''}</span>`,
      `<span class="fos-barlist__name">${esc(c.category)}<small>${c.group === 'fixed' ? '固定費' : c.group === 'tax' ? '税・社保' : '変動費'}</small></span>`,
      `<span class="fos-barlist__bar" ${tipAttr(c.category, [['#3d5a99', 'この月', `${yenS(c.spent)}円`], ['', '使ったお金に占める割合', `${d.total ? ((c.spent / d.total) * 100).toFixed(1) : 0}%`], ...(c.avg3 ? [['var(--text2)', '直近3か月の平均', `${yenS(c.avg3)}円`], ['', '平均との差', `${c.diff > 0 ? '+' : ''}${yenS(c.diff)}円`]] : [])], ymLabel(d.month))}><i style="width:${(c.spent / max) * 100}%"></i>${c.avg3 ? `<b style="left:${(c.avg3 / max) * 100}%"></b>` : ''}</span>`)).join('')}</ul>` : emptyState('この月の支出の記録はありません')}</section>
    <div class="fos-two">
      <section class="fos-card fos-card--pad"><h2 class="fos-h3">よく使ったお店・内容</h2>${d.payees.length ? `<ul class="fos-plainlist">${d.payees.map((p) => `<li><span>${esc(p.payee)}<small class="fos-muted"> ${esc(p.category)} · ${p.n}回</small></span><strong>${yenS(p.spent)}円</strong></li>`).join('')}</ul>` : emptyState('まだありません')}</section>
      <section class="fos-card fos-card--pad"><h2 class="fos-h3">見直しの候補(定期の支出)</h2>${d.review_candidates.length ? `<ul class="fos-plainlist">${d.review_candidates.map((r) => `<li><span>${esc(r.name)}<small class="fos-muted"> ${esc(r.category)}</small></span><strong>月 ${yenS(r.monthly)}円</strong></li>`).join('')}</ul><p class="fos-muted">年間で ${yenS(d.review_candidates.reduce((s, r) => s + r.monthly * 12, 0))}円</p>` : emptyState('定期の支出を登録すると、ここに並びます')}</section>
    </div>`;
  box.querySelectorAll('[data-m]').forEach((b) => (b.onclick = () => shift(+b.dataset.m)));
  const load = async (det) => {
    if (det.dataset.loaded) return; det.dataset.loaded = '1';
    const body = det.querySelector('.fos-catdetail__body');
    try { body.innerHTML = catRowsHtml(await api('finance_category', { month: d.month, category: det.dataset.cat })); }
    catch (err) { body.innerHTML = `<p class="fos-notice fos-notice--error">${esc(err.message)}</p>`; det.dataset.loaded = ''; }
  };
  box.querySelectorAll('.fos-catdetail').forEach((det) => det.addEventListener('toggle', () => { if (det.open) load(det); }));
  // 給与明細の内訳の分類を押すと、その分類を開く
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-open-cat]'); if (!b) return;
    const det = box.querySelector(`.fos-catdetail[data-cat="${CSS.escape(b.dataset.openCat)}"]`);
    if (det) { det.open = true; det.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  });
  // 月の収支の棒から来たときは、その分類を開いて見せる
  if (focus) {
    const det = box.querySelector(`.fos-catdetail[data-cat="${CSS.escape(focus)}"]`);
    if (det) { det.open = true; setTimeout(() => det.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50); }
  }
}

// CSV(マネーフォワード ME など)を読む。Shift_JIS にも対応
function parseCSV(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}
// ひらがな・カタカナの名前をローマ字にする(カードの会員名「MISAKI YAMADA」と家族の名前「美咲」を結びつけるため)
const KANA_ROMA = Object.fromEntries('あa いi うu えe おo かka きki くku けke こko さsa しshi すsu せse そso たta ちchi つtsu てte とto なna にni ぬnu ねne のno はha ひhi ふfu へhe ほho まma みmi むmu めme もmo やya ゆyu よyo らra りri るru れre ろro わwa をo んn がga ぎgi ぐgu げge ごgo ざza じji ずzu ぜze ぞzo だda ぢji づzu でde どdo ばba びbi ぶbu べbe ぼbo ぱpa ぴpi ぷpu ぺpe ぽpo'.split(' ').map((s) => [s[0], s.slice(1)]));
function toRomaji(name) {
  let out = '';
  for (const ch0 of String(name)) {
    const ch = ch0 >= 'ァ' && ch0 <= 'ヶ' ? String.fromCharCode(ch0.charCodeAt(0) - 0x60) : ch0;
    if ('ゃゅょ'.includes(ch)) { out = out.replace(/i$/, '').replace(/(sh|ch|j)$/, '$1') + (/(sh|ch|j)$/.test(out.replace(/i$/, '')) ? '' : 'y') + { ゃ: 'a', ゅ: 'u', ょ: 'o' }[ch]; continue; }
    if (ch === 'っ') { out += '*'; continue; }
    if (ch === 'ー') continue;
    const r = KANA_ROMA[ch]; if (r == null) return ''; // 漢字などは結びつけない
    out = out.replace(/\*$/, r[0]) + r;
  }
  return out;
}

// アメリカン・エキスプレスの「ご利用明細」の CSV を、取り込みの行にする
//   金額はプラスが利用・マイナスが払い戻しやカード代金の支払い。分類は送らず、サーバーで内容・お店から当てる
//   external_id は「ご利用日|データ処理日|内容|会員名|金額|同じ行の何回目」(同じ CSV を何度入れても二重にならない)
function amexRows(rows, head, account) {
  const ix = (n) => head.indexOf(n);
  const iU = ix('ご利用日'), iP = ix('データ処理日'), iC = ix('ご利用内容'), iM = ix('カード会員様名'), iA = ix('金額'), iFx = ix('海外通貨利用金額'), iR = ix('換算レート');
  const body = rows.slice(1).map((r) => r.map((c) => c.trim()));
  // 会員名 → 家族の名前。名義人(口座の名義)以外なら「美咲(家族カード)」のように残す。
  // 家族の名前と結びつかないときは、会員が2人以上いれば「会員 〇〇」と残す
  const holders = new Set(body.map((r) => r[iM]));
  const who = (holder) => {
    const tokens = holder.toUpperCase().split(/\s+/);
    // パスポート式(長音を書かない: しょうた → SHOTA)にも合わせる
    return state.ctx.family.find((f) => {
      const ro = toRomaji(f.name).toUpperCase();
      return ro.length >= 2 && [ro, ro.replace(/OU/g, 'O').replace(/UU/g, 'U')].some((c) => tokens.some((t) => t.startsWith(c)));
    })?.name ?? null;
  };
  const NOTE = [['ふるなび', 'ふるさと納税'], ['年会費', 'カードの年会費'], ['消費税', 'カードの年会費の消費税'], ['遅延損害金', '支払いの遅れの損害金'], ['日本信用情報機構', '信用情報の開示']];
  const seen = {};
  return body.filter((r) => r[iU] && r[iA]).map((r) => {
    const used = r[iU], payee = r[iC].replace(/[\s　]+/g, ' ').trim(), holder = r[iM], amtRaw = r[iA];
    const k = [used, r[iP], payee, holder, amtRaw].join('|'); seen[k] = (seen[k] ?? 0) + 1;
    const amt = Number(amtRaw.replace(/,/g, ''));
    const transfer = /前回分口座振替|お支払いありがとう/.test(payee);
    const refund = amt < 0 && !transfer;
    const memo = [];
    if (refund) memo.push('払い戻し');
    const m = who(holder);
    if (m && m !== account.owner) memo.push(`${m}(家族カード)`);
    else if (!m && holders.size > 1) memo.push(`会員 ${holder}`);
    for (const [kw, note] of NOTE) if (payee.includes(kw)) memo.push(note);
    if (iFx >= 0 && r[iFx]) memo.push(`${r[iFx]} @${r[iR] ?? ''}`);
    return { date: used.replace(/\//g, '-'), amount: -amt, payee, account: account.name, memo: memo.join('・') || undefined, external_id: `${k}|${seen[k]}`, transfer, refund };
  });
}

// 銀行の入出金明細の CSV を、取り込みの行にする(分類は送らず、サーバーで振込先のルールから決める。当たらない行は数えない)
//   日付は 2026/11/26・2026年11月26日・R8.11.26(和暦) を読む。external_id は「日付|出金|入金|内容|残高」
function bankRows(rows, head, account) {
  const ix = (...ns) => head.findIndex((h) => ns.includes(h));
  const iD = ix('年月日', '日付', 'お取引日', '取引日', 'お取扱日'), iOut = ix('お引出し', 'お引き出し', '出金', '出金額', 'お支払金額'), iIn = ix('お預入れ', 'お預け入れ', '入金', '入金額', 'お預り金額');
  const iC = ix('お取り扱い内容', 'お取扱い内容', 'お取扱内容', 'お取引内容', '取引内容', '摘要', '内容'), iB = ix('残高', '差引残高');
  if (iD < 0 || iC < 0) throw new Error('入出金明細の「年月日」と「お取り扱い内容」の列が見つかりません');
  const toDate = (s) => {
    const t = String(s).normalize('NFKC').trim();
    let m = t.match(/^(\d{4})\D(\d{1,2})\D(\d{1,2})/);
    if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    m = t.match(/^(?:R|令和)\s*(\d{1,2})\D(\d{1,2})\D(\d{1,2})/); // 令和 → 西暦
    if (m) return `${2018 + +m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    return '';
  };
  const yen = (s) => Number(String(s ?? '').normalize('NFKC').replace(/[,円\s]/g, '')) || 0;
  return rows.slice(1).map((r) => r.map((c) => c.trim())).filter((r) => r[iD]).map((r) => {
    const out = iOut >= 0 ? yen(r[iOut]) : 0, inn = iIn >= 0 ? yen(r[iIn]) : 0;
    const payee = r[iC].normalize('NFKC').replace(/\s+/g, ' ').trim();
    const date = toDate(r[iD]), amount = inn - out;
    // 同じ行を見分ける印。日付・金額・残高で決める(残高の列がなければ内容)。日付の形やカンマに左右されないので、明細の画像から書き起こして入れた行とも同じ印になり、二重に入らない
    const key = iB >= 0 && r[iB] ? String(yen(r[iB])) : payee.toUpperCase().replace(/\s+/g, '');
    return { date, amount, payee, account, ...(iB >= 0 && r[iB] ? { balance: yen(r[iB]) } : {}), external_id: [date, amount, key].join('|') };
  });
}

// CSV を読んで { rows, source, label } を返す。銀行の入出金明細・アメックスの明細と、マネーフォワード ME などの形を見分ける
async function readCSVFile(file) {
  const buf = await file.arrayBuffer();
  let text = new TextDecoder('utf-8').decode(buf);
  if (text.includes('�')) text = new TextDecoder('shift_jis').decode(buf);
  const rows = parseCSV(text.replace(/^﻿/, ''));
  const head = rows[0].map((h) => h.trim());
  const has = (...ns) => ns.some((n) => head.includes(n));
  if (has('お引出し', 'お引き出し', '出金', '出金額', 'お支払金額') && has('お預入れ', 'お預け入れ', '入金', '入金額', 'お預り金額')) {
    // 銀行の入出金明細(三井住友銀行など)。どの口座か: 三井住友の銀行口座のうち親の名義(複数あれば「生活費」の名前のもの)
    const accs = await api('manage_accounts', {});
    const kids = new Set(state.ctx.family.filter((f) => f.role === '子').map((f) => f.name));
    const smbc = accs.filter((a) => a.status !== 'closed' && a.type === 'bank' && /三井住友|SMBC|OLIVE/i.test(`${a.institution ?? ''}${a.name}`) && !kids.has(a.owner));
    const account = smbc.find((a) => /生活費/.test(a.name)) ?? smbc[0] ?? { name: '銀行口座', owner: null };
    return { rows: bankRows(rows, head, account.name), source: 'bank', label: `銀行の入出金明細(${account.name})` };
  }
  if (head.includes('ご利用日') && head.includes('ご利用内容') && head.includes('金額')) {
    // どのカードの明細か: 登録したカードのうちアメックスのもの(1枚ならそれ)
    const accs = await api('manage_accounts', {});
    const amex = accs.filter((a) => a.status !== 'closed' && a.type === 'card' && /アメリカン|アメックス|AMEX|AMERICAN/i.test(`${a.institution ?? ''}${a.name}`));
    const account = amex.length === 1 ? amex[0] : amex[0] ?? { name: 'アメックス', owner: null };
    return { rows: amexRows(rows, head, account), source: 'amex', label: `アメックスの明細(${account.name})` };
  }
  return { rows: readGenericCSV(rows, head), source: 'csv', label: 'CSV' };
}
function readGenericCSV(rows, head) {
  const ix = (...names) => head.findIndex((h) => names.includes(h));
  const iDate = ix('日付', 'date'), iAmt = ix('金額（円）', '金額(円)', '金額', 'amount'), iPayee = ix('内容', '摘要', 'payee'), iAcc = ix('保有金融機関', '口座', 'account');
  const iMaj = ix('大項目'), iMin = ix('中項目'), iCat = ix('分類', 'category'), iMemo = ix('メモ', 'memo'), iTr = ix('振替'), iId = ix('ID'), iCalc = ix('計算対象');
  if (iDate < 0 || iAmt < 0) throw new Error('「日付」と「金額」の列が見つかりません');
  return rows.slice(1).filter((r) => iCalc < 0 || r[iCalc] !== '0').map((r) => ({
    date: r[iDate], amount: r[iAmt], payee: iPayee >= 0 ? r[iPayee] : undefined, account: iAcc >= 0 ? r[iAcc] || undefined : undefined,
    mf_major: iMaj >= 0 ? r[iMaj] : undefined, mf_minor: iMin >= 0 ? r[iMin] : undefined, category: iCat >= 0 ? r[iCat] : undefined,
    memo: iMemo >= 0 ? r[iMemo] || undefined : undefined, transfer: iTr >= 0 && r[iTr] === '1', external_id: iId >= 0 ? r[iId] : undefined,
  }));
}

// 振込先のルール(銀行の明細の「内容」に含まれる言葉 → 分類)。当たらない銀行の明細は「振替・貯蓄」(数えない)
async function paintPayeeRules(el, after) {
  const rules = await api('manage_payee_rules', {});
  const DIR = { any: '入出金', in: '入金だけ', out: '出金だけ' };
  el.innerHTML = `<details class="fos-disclosure"><summary>${svg('M5 7h14M5 12h14M5 17h9')}振込先のルール(${rules.length})</summary>
    <p class="fos-muted">銀行の明細を取り込むとき、内容にこの言葉を含む行をこの分類にします。どのルールにも当たらない行は「振替・貯蓄」になり、収支に数えません。全角・半角や空白の違いは気にしなくて大丈夫です。</p>
    ${rules.length ? `<ul class="fos-plainlist">${rules.map((r) => `<li><span><strong>${esc(r.pattern)}</strong><small class="fos-muted"> ${DIR[r.direction]}${r.note ? ` · ${esc(r.note)}` : ''}</small></span><span class="fos-btnrow"><span class="fos-badge">${esc(r.category)}</span><button class="fos-btn fos-btn--ghost fos-btn--sm" data-rule-del="${r.id}">消す</button></span></li>`).join('')}</ul>` : ''}
    <form class="fos-form" id="rule-add">
      <label class="fos-field fos-field--wide"><span>言葉</span><input name="add" required maxlength="60" placeholder="例: ヤマダミサキ、ビットバンク"></label>
      <label class="fos-field"><span>分類</span><select name="category">${catOptions('振替・貯蓄')}</select></label>
      <label class="fos-field"><span>向き</span><select name="direction">${Object.entries(DIR).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
      <label class="fos-field fos-field--wide"><span>メモ</span><input name="note" maxlength="100" placeholder="例: 投資用の口座への入金"></label>
      <div class="fos-form__actions"><button type="button" class="fos-btn fos-btn--ghost" data-rule-apply>取り込み済みの明細にも当てる</button><button class="fos-btn fos-btn--primary">ルールを足す</button></div>
    </form></details>`;
  const det = el.querySelector('details');
  onForm(el, '#rule-add', (v) => api('manage_payee_rules', v), async () => { await paintPayeeRules(el, after); el.querySelector('details').open = true; });
  el.onclick = async (e) => {
    const del = e.target.closest('[data-rule-del]'), ap = e.target.closest('[data-rule-apply]');
    try {
      if (del) { await api('manage_payee_rules', { delete_id: +del.dataset.ruleDel }); await paintPayeeRules(el, after); el.querySelector('details').open = true; }
      else if (ap) { const r = await api('manage_payee_rules', { apply: true }); toast(`${r.applied}件の分類を直しました`); await after(); }
    } catch (err) { toast(err.message, true); }
  };
  return det;
}

async function finTx(box) {
  const month = finState.txMonth ??= today().slice(0, 7);
  const [pending, rows] = await Promise.all([api('list_transactions', { unconfirmed: true, limit: 50 }), api('list_transactions', { month, limit: 300 })]);
  const row = (t, pend) => `<li class="fos-txrow"><span class="fos-muted">${md(t.date)}</span><span><strong>${esc(t.payee ?? '—')}</strong>${t.memo ? `<small class="fos-muted"> ${esc(t.memo)}</small>` : ''}${t.account ? `<small class="fos-muted"> · ${esc(t.account)}</small>` : ''}</span>
    <span>${pend ? `<select data-cat="${t.id}">${catOptions(t.category)}</select>` : `<span class="fos-badge">${esc(t.category)}</span>`}</span>
    <span class="fos-txrow__amt ${t.amount < 0 ? '' : 'is-pos'}">${t.amount > 0 ? '+' : ''}${yenS(t.amount)}</span>
    <span class="fos-btnrow">${pend ? `<button class="fos-btn fos-btn--primary fos-btn--sm" data-ok="${t.id}">確定</button>` : ''}<button class="fos-btn fos-btn--ghost fos-btn--sm" data-del="${t.id}">消す</button></span></li>`;
  const shift = (n) => { const [y, m] = month.split('-').map(Number); finState.txMonth = new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); finTx(box); };
  box.innerHTML = `
    ${pending.length ? `<div class="fos-sechead"><h2 class="fos-h2">確認待ち(${pending.length})</h2><span class="fos-muted">家族メールのカードの利用通知などから拾ったもの。分類を選んで確定してください</span></div>
      <section class="fos-card fos-card--pad"><ul class="fos-txlist">${pending.map((t) => row(t, true)).join('')}</ul></section>` : ''}
    <section class="fos-card fos-card--pad">
      <form class="fos-form" id="tx-add">
        <label class="fos-field"><span>日付</span><input name="date" type="date" value="${today()}" required></label>
        <label class="fos-field"><span>分類</span><select name="category">${catOptions('食費')}</select></label>
        <label class="fos-field"><span>金額(円)</span><input name="amount" type="number" min="1" required></label>
        <label class="fos-field"><span>内容・お店</span><input name="payee" maxlength="100"></label>
        <div class="fos-form__actions"><label class="fos-btn fos-btn--ghost">${svg('M12 4v11M7 9l5-5 5 5M5 19.5h14')}CSV を取り込む<input type="file" accept=".csv,text/csv" id="tx-csv" hidden></label><button class="fos-btn fos-btn--primary">記録する</button></div>
      </form>
      <p class="fos-muted">CSV は、銀行の入出金明細(三井住友銀行など)・アメックスのご利用明細・マネーフォワード ME の書き出しを読めます。同じ取引は二重に入りません。</p>
      <div id="tx-rules"></div>
    </section>
    <div class="fos-daynav"><button class="fos-iconbtn" data-m="-1" aria-label="前の月">${svg('m14 7-5 5 5 5')}</button>
      <div class="fos-daynav__label"><strong>${month.replace('-', '年')}月の取引</strong><span>${rows.length}件 · 収入 ${yenS(rows.filter((t) => t.amount > 0 && t.category !== '振替・貯蓄' && t.status === 'confirmed').reduce((s, t) => s + t.amount, 0))}円 · 支出 ${yenS(-rows.filter((t) => t.amount < 0 && t.category !== '振替・貯蓄' && t.status === 'confirmed').reduce((s, t) => s + t.amount, 0))}円</span></div>
      <button class="fos-iconbtn" data-m="1" aria-label="次の月">${svg('m10 7 5 5-5 5')}</button></div>
    <section class="fos-card fos-card--pad">${rows.length ? `<ul class="fos-txlist">${rows.filter((t) => t.status === 'confirmed').map((t) => row(t, false)).join('')}</ul>` : emptyState('この月の取引はありません')}</section>`;
  box.querySelectorAll('[data-m]').forEach((b) => (b.onclick = () => shift(+b.dataset.m)));
  onForm(box, '#tx-add', (v) => api('log_transaction', { ...v, amount: Number(v.amount) }), () => finTx(box));
  paintPayeeRules($('#tx-rules', box), () => finTx(box));
  $('#tx-csv', box).onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const { rows: rows2, source, label } = await readCSVFile(f);
      e.target.value = ''; // 同じファイルをもう一度選んでも読めるように
      if (!await askConfirm(`${label}の${rows2.length}件の取引を取り込みます。すでにあるものは二重に入りません。よろしいですか？`)) return;
      const r = await api('import_transactions', { rows: rows2, source });
      toast(`${r.inserted}件を取り込みました(重複 ${r.duplicates}件・読めない行 ${r.skipped}件)`); await finTx(box);
    } catch (err) { toast(err.message, true); }
  };
  box.onclick = async (e) => {
    const ok = e.target.closest('[data-ok]'), del = e.target.closest('[data-del]');
    try {
      if (ok) { const sel = box.querySelector(`[data-cat="${ok.dataset.ok}"]`); await api('update_transaction', { id: +ok.dataset.ok, status: 'confirmed', category: sel?.value }); toast('確定しました'); }
      else if (del) { if (!await askConfirm('この取引を消しますか？')) return; await api('update_transaction', { id: +del.dataset.del, delete: true }); toast('消しました'); }
      else return;
      await finTx(box);
    } catch (err) { toast(err.message, true); }
  };
}

async function finRecurring(box) {
  const rows = await api('manage_recurring', {});
  const CAD = { monthly: '毎月', bimonthly: '2か月ごと', quarterly: '3か月ごと', yearly: '毎年' };
  const PER = { monthly: 1, bimonthly: 2, quarterly: 3, yearly: 12 };
  // 月あたりの額(年1回なら12で割る)。続いているものだけを数える
  const perMonth = (r) => Math.abs(r.amount) / (PER[r.cadence] ?? 1);
  const active = (r) => r.status === 'active';
  const subs = rows.filter((r) => r.category === 'サブスク').sort((a, b) => active(b) - active(a) || perMonth(b) - perMonth(a));
  const others = rows.filter((r) => r.category !== 'サブスク');
  const subMonth = subs.filter(active).reduce((t, r) => t + perMonth(r), 0);
  const row = (r) => `<li class="fos-txrow ${active(r) ? '' : 'is-off'}"><span class="fos-muted">${CAD[r.cadence]}${r.month && r.cadence !== 'monthly' ? ` ${r.month}月〜` : ''} ${r.day}日</span><span><strong>${esc(r.name)}</strong>${r.cadence !== 'monthly' && r.category === 'サブスク' ? `<small class="fos-muted"> 月あたり ${yenS(perMonth(r))}円</small>` : ''}</span><span>${r.category === 'サブスク' ? '' : `<span class="fos-badge">${esc(r.category)}</span>`}</span>
      <span class="fos-txrow__amt ${r.amount > 0 ? 'is-pos' : ''}">${r.amount > 0 ? '+' : ''}${yenS(r.amount)}</span><span>${active(r) ? `<button class="fos-btn fos-btn--ghost fos-btn--sm" data-end="${r.id}">終える</button>` : '<span class="fos-muted">終了</span>'}</span></li>`;
  const fields = (cat) => `
        <label class="fos-field"><span>金額(円)</span><input name="amount" type="number" min="1" required></label>
        <label class="fos-field"><span>頻度</span><select name="cadence">${Object.entries(CAD).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
        <label class="fos-field"><span>日</span><input name="day" type="number" min="1" max="31" value="25"></label>
        <label class="fos-field"><span>基準の月(毎年など)</span><input name="month" type="number" min="1" max="12"></label>
        ${cat ? `<input type="hidden" name="category" value="${cat}">` : ''}
        <div class="fos-form__actions"><button class="fos-btn fos-btn--primary">足す</button></div>`;
  box.innerHTML = `
    <div class="fos-sechead"><h2 class="fos-h2">サブスク</h2><span class="fos-muted">${subs.some(active) ? `続いている${subs.filter(active).length}件で、月あたり ${yenS(subMonth)}円・年 ${yenS(subMonth * 12)}円` : '動画・音楽・アプリ・会員など、決まって払っているもの'}</span></div>
    <section class="fos-card fos-card--pad">${subs.length ? `<ul class="fos-txlist">${subs.map(row).join('')}</ul>` : emptyState('まだ登録されていません')}
      <details class="fos-disclosure"><summary>${svg('M12 5v14M5 12h14')}サブスクを足す</summary><form class="fos-form" id="sub-add">
        <label class="fos-field fos-field--wide"><span>名前</span><input name="add" required maxlength="100" placeholder="Spotify / Netflix / iCloud"></label>${fields('サブスク')}</form></details>
    </section>
    <div class="fos-sechead"><h2 class="fos-h2">そのほかの定期の収支</h2><span class="fos-muted">給与・家賃・保険・保育料など。これからの分が「確定」として収支に入ります</span></div>
    <section class="fos-card fos-card--pad">${others.length ? `<ul class="fos-txlist">${others.map(row).join('')}</ul>` : emptyState('まだ登録されていません')}
      <details class="fos-disclosure"><summary>${svg('M12 5v14M5 12h14')}定期の収支を足す</summary><form class="fos-form" id="rec-add">
        <label class="fos-field fos-field--wide"><span>名前</span><input name="add" required maxlength="100" placeholder="給与(健太) / 家賃 / 保育料"></label>
        <label class="fos-field"><span>分類</span><select name="category">${catOptions('住居')}</select></label>${fields('')}</form></details>
    </section>
    <div class="fos-sechead"><h2 class="fos-h2">計画</h2><span class="fos-muted">月ごとの目標。年度の着地見込みに計画との差が出ます</span></div>
    <section class="fos-card fos-card--pad"><form class="fos-form" id="plan-set">
      <label class="fos-field"><span>数字</span><select name="metric"><option value="income">収入</option><option value="disposable">可処分所得</option><option value="cost">日々のコスト</option><option value="savings">貯蓄</option></select></label>
      <label class="fos-field"><span>月の額(円)</span><input name="amount" type="number" required></label>
      <div class="fos-form__actions"><button class="fos-btn fos-btn--primary">今の年度の12か月に入れる</button></div></form></section>`;
  const add = (v) => api('manage_recurring', { ...v, amount: Number(v.amount), day: v.day ? Number(v.day) : undefined, month: v.month ? Number(v.month) : undefined });
  onForm(box, '#sub-add', add, () => finRecurring(box));
  onForm(box, '#rec-add', add, () => finRecurring(box));
  onForm(box, '#plan-set', (v) => api('set_finance_plan', { metric: v.metric, amount: Number(v.amount) }), () => finRecurring(box));
  box.onclick = async (e) => {
    const b = e.target.closest('[data-end]'); if (!b || !await askConfirm('この定期の収支を終えますか？')) return;
    try { await api('manage_recurring', { id: +b.dataset.end, status: 'ended' }); await finRecurring(box); } catch (err) { toast(err.message, true); }
  };
}

// ───────── 子どもの貯金(家の収支とは別) ─────────
const KID_COLOR = '#1f7a5c';
const kidState = { member: null };
async function finKids(box) {
  const kidsList = state.ctx.family.filter((f) => f.role === '子');
  if (!kidsList.length) { box.innerHTML = `<section class="fos-card">${emptyState('子どもが登録されていません')}</section>`; return; }
  kidState.member ??= (kidsList.find((k) => k.birth_date && k.birth_date <= today()) ?? kidsList[0]).name;
  const d = await api('kid_savings', { member: kidState.member });
  const active = d.pots.filter((p) => p.status === 'active');
  const yen = (n) => `${yenS(n)}<small>円</small>`;

  // 月末の残高の推移と、毎月の積立のペースでの見込み(目標の日まで)
  const chart = () => {
    if (!d.series.length) return `<div class="fos-chart fos-chart--empty">入れたお金を記録すると、ここに残高の推移が出ます</div>`;
    const pts = d.series.map((x) => ({ m: x.month, v: x.balance }));
    const goalMonth = d.goal?.date?.slice(0, 7);
    const proj = [];
    if (goalMonth && goalMonth > pts.at(-1).m) {
      let [y, mm] = pts.at(-1).m.split('-').map(Number), v = pts.at(-1).v;
      while (`${y}-${String(mm).padStart(2, '0')}` < goalMonth) { mm++; if (mm > 12) { mm = 1; y++; } v += d.monthly_plan; proj.push({ m: `${y}-${String(mm).padStart(2, '0')}`, v }); }
    }
    const all = [...pts, ...proj];
    const rawMax = Math.max(1, ...all.map((p) => p.v), d.goal?.amount ?? 0) * 1.1, min = Math.min(0, ...all.map((p) => p.v));
    // 目盛りは切りのいい万円の間隔(少ない額なら 0.5万 などの小数)
    const tStep = niceStep((rawMax - min) / 10000, 4) * 10000, max = Math.ceil(rawMax / tStep) * tStep;
    const ticks = []; for (let t = Math.ceil(min / tStep) * tStep; t <= max + 1; t += tStep) ticks.push(t);
    const dec = (String(+(tStep / 10000).toFixed(10)).split('.')[1] ?? '').length;
    return fitChart((W) => {
    const H = W < 600 ? 200 : 260, P = { l: 40, r: 10, t: 18, b: 26 };
    const X = (i) => P.l + ((W - P.l - P.r) * i) / Math.max(1, all.length - 1), Y = (v) => H - P.b - ((H - P.t - P.b) * (v - min)) / (max - min);
    const line = (arr, off) => arr.map((p, i) => `${X(i + off).toFixed(1)},${Y(p.v).toFixed(1)}`).join(' ');
    const step = Math.max(1, Math.ceil(all.length / Math.max(2, Math.floor((W - P.l - P.r) / 56))));
    return `<svg class="fos-chart" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(d.member)}の貯金の推移">
      ${ticks.map((t) => `<line x1="${P.l}" x2="${W - P.r}" y1="${Y(t)}" y2="${Y(t)}" class="fos-chart__grid"/><text x="${P.l - 6}" y="${Y(t) + 4}" text-anchor="end" class="fos-chart__axis">${(t / 10000).toLocaleString(undefined, { minimumFractionDigits: dec, maximumFractionDigits: dec })}</text>`).join('')}
      ${all.map((p, i) => (i % step === 0 && all.length - 1 - i >= step * 0.75) || i === all.length - 1 ? `<text x="${X(i)}" y="${H - 8}" text-anchor="${all.length > 1 && i === 0 ? 'start' : all.length > 1 && i === all.length - 1 ? 'end' : 'middle'}" class="fos-chart__axis">${p.m.slice(2, 4)}/${+p.m.slice(5)}</text>` : '').join('')}
      ${d.goal ? `<line x1="${P.l}" x2="${W - P.r}" y1="${Y(d.goal.amount)}" y2="${Y(d.goal.amount)}" stroke="${KID_COLOR}" stroke-dasharray="2 4" stroke-width="1.2"/><text x="${W - P.r}" y="${Y(d.goal.amount) - 6}" text-anchor="end" class="fos-chart__axis">目標 ${man(d.goal.amount)}円</text>` : ''}
      <polygon points="${X(0)},${Y(Math.max(min, 0))} ${line(pts, 0)} ${X(pts.length - 1)},${Y(Math.max(min, 0))}" fill="${KID_COLOR}" fill-opacity="0.12"/>
      <polyline points="${line(pts, 0)}" fill="none" stroke="${KID_COLOR}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      ${proj.length ? `<polyline points="${X(pts.length - 1)},${Y(pts.at(-1).v)} ${line(proj, pts.length)}" fill="none" stroke="${KID_COLOR}" stroke-width="1.6" stroke-dasharray="5 4"/>` : ''}
      ${all.map((p, i) => {
        const cx = X(i), l = i ? (X(i - 1) + cx) / 2 : P.l, r = i < all.length - 1 ? (cx + X(i + 1)) / 2 : W - P.r, isProj = i >= pts.length;
        const rows = [[isProj ? 'hatch' : KID_COLOR, isProj ? '見込み(毎月の積立のペース)' : '残高', `${yenS(p.v)}円`]];
        if (d.goal) rows.push(['', '目標', `${yenS(d.goal.amount)}円`]);
        return `<g class="fos-hpt" ${tipAttr(ymLabel(p.m), rows)}><rect class="fos-hz" x="${l.toFixed(1)}" y="${P.t}" width="${Math.max(1, r - l).toFixed(1)}" height="${H - P.t - P.b}"/>${isProj ? '' : `<circle cx="${cx}" cy="${Y(p.v)}" r="3.5" fill="${KID_COLOR}" stroke="var(--layer)" stroke-width="1.5"/>`}</g>`;
      }).join('')}
    </svg>`;
    });
  };

  const potCard = (p) => {
    const g = p.goal;
    return `<article class="fos-pot ${p.status !== 'active' ? 'is-off' : ''}">
      <div class="fos-pot__head"><span class="fos-badge">${esc(p.type_label)}</span><strong>${esc(p.name)}</strong>${p.institution ? `<span class="fos-muted">${esc(p.institution)}</span>` : ''}</div>
      <div class="fos-pot__bal">${yen(p.balance)}</div>
      ${g ? `<div class="fos-kpi__bar"><span style="flex:${g.progress};background:${KID_COLOR}"></span><span style="flex:${1 - g.progress}"></span></div>
        <div class="fos-kpi__note">${esc(g.label || '目標')} ${man(g.amount)}円${g.date ? `(${g.date.replace(/-/g, '/')}まで)` : ''} · ${Math.round(g.progress * 100)}%</div>
        ${g.months_left != null ? `<div class="fos-kpi__note ${g.on_track === false ? 'is-neg' : ''}">${g.on_track ? `今のペース(毎月${yenS(p.monthly_plan ?? 0)}円)で届きます` : `届くには毎月 ${yenS(g.monthly_needed)}円 必要${p.monthly_plan ? `(今は${yenS(p.monthly_plan)}円)` : ''}`}</div>` : ''}`
        : `<div class="fos-kpi__note">${p.monthly_plan ? `毎月 ${yenS(p.monthly_plan)}円 積立` : '目標はまだ決めていません'}</div>`}
      <button class="fos-linkbtn" data-pot-edit="${p.id}">直す</button>
    </article>`;
  };

  const potForm = (p = {}) => `<form class="fos-form" data-pot-form="${p.id ?? ''}">
    <label class="fos-field fos-field--wide"><span>名前</span><input name="name" required maxlength="60" value="${esc(p.name ?? '')}" placeholder="陽菜 ゆうちょ / 学資保険 / お年玉"></label>
    <label class="fos-field"><span>種類</span><select name="type">${Object.entries(d.pot_types).map(([k, l]) => `<option value="${k}" ${p.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="fos-field"><span>金融機関</span><input name="institution" maxlength="60" value="${esc(p.institution ?? '')}"></label>
    <label class="fos-field"><span>毎月の積立(円)</span><input name="monthly_plan" type="number" min="0" value="${p.monthly_plan ?? ''}"></label>
    <label class="fos-field"><span>目標の額(円)</span><input name="goal_amount" type="number" min="0" value="${p.goal?.amount ?? ''}"></label>
    <label class="fos-field"><span>いつまでに</span><input name="goal_date" type="date" value="${p.goal?.date ?? ''}"></label>
    <label class="fos-field"><span>目標の名前</span><input name="goal_label" maxlength="60" value="${esc(p.goal?.label ?? '')}" placeholder="大学入学"></label>
    <div class="fos-form__actions"><button class="fos-btn fos-btn--primary">${p.id ? '保存' : '入れ物を足す'}</button>${p.id ? `<button type="button" class="fos-btn fos-btn--ghost" data-pot-close="${p.id}">${p.status === 'active' ? '使わなくする' : '使うに戻す'}</button>` : ''}</div></form>`;

  box.innerHTML = `
    ${kidsList.length > 1 ? `<div class="fos-seg" id="kid-who">${kidsList.map((k) => `<button class="${k.name === d.member ? 'is-active' : ''}" data-v="${esc(k.name)}">${esc(k.name)}</button>`).join('')}</div>` : ''}
    <div class="fos-kpis">
      <div class="fos-kpi"><div class="fos-kpi__label">${esc(d.member)}の貯金</div><div class="fos-kpi__value">${yen(d.total)}</div><div class="fos-kpi__note">${active.length}つの入れ物の合計</div></div>
      <div class="fos-kpi"><div class="fos-kpi__label">${d.today.slice(0, 4)}年に入ったお金</div><div class="fos-kpi__value">${yen(d.this_year.in)}</div><div class="fos-kpi__note">${d.this_year.by_kind.filter((k) => k.amount > 0).map((k) => `${k.label} ${man(k.amount)}`).join('、') || 'まだありません'}</div></div>
      <div class="fos-kpi"><div class="fos-kpi__label">毎月の積立</div><div class="fos-kpi__value">${yen(d.monthly_plan)}</div><div class="fos-kpi__note">入れ物ごとの予定の合計</div></div>
      <div class="fos-kpi"><div class="fos-kpi__label">目標</div><div class="fos-kpi__value">${d.goal ? yen(d.goal.amount) : '—'}</div><div class="fos-kpi__note">${d.goal ? `${d.goal.label ? `${esc(d.goal.label)} · ` : ''}${d.goal.date ? `${d.goal.date.replace(/-/g, '/')}まで · ` : ''}${Math.round(Math.min(1, d.total / d.goal.amount) * 100)}%` : '入れ物に目標を入れると出ます'}</div>
        ${d.goal?.date ? (() => { const months = Math.max(0, (+d.goal.date.slice(0, 4) - +d.today.slice(0, 4)) * 12 + (+d.goal.date.slice(5, 7) - +d.today.slice(5, 7))); const at = d.total + d.monthly_plan * months; return `<div class="fos-kpi__note ${at < d.goal.amount ? 'is-neg' : ''}">今のペース(毎月${yenS(d.monthly_plan)}円)だと、そのとき合計 約${man(at)}円</div>`; })() : ''}</div>
    </div>
    <div class="fos-sechead"><h2 class="fos-h2">残高の推移<span class="fos-muted fos-unit">万円</span></h2><span class="fos-muted">点線は、毎月の積立のペースでの見込み</span></div>
    <section class="fos-card fos-card--pad">${chart()}</section>
    <div class="fos-sechead"><h2 class="fos-h2">入れ物</h2><span class="fos-muted">口座・学資保険・投資・お年玉の現金 など。家の収支とは別に数えます</span></div>
    <div class="fos-pots" id="kid-pots">${d.pots.map(potCard).join('') || `<section class="fos-card">${emptyState('まだありません。下の「入れたお金」を記録すると「' + esc(d.member) + 'の貯金」ができます')}</section>`}</div>
    <section class="fos-card fos-card--pad" id="kid-pot-edit" hidden></section>
    <details class="fos-disclosure"><summary>${svg('M12 5v14M5 12h14')}入れ物を足す</summary>${potForm()}</details>
    <div class="fos-sechead"><h2 class="fos-h2">入れたお金・出したお金</h2><span class="fos-muted">LINE で「陽菜の口座におばあちゃんから1万円」と頼んでも入ります</span></div>
    <section class="fos-card fos-card--pad">
      <form class="fos-form" id="kid-add">
        <label class="fos-field"><span>日付</span><input name="date" type="date" value="${today()}"></label>
        <label class="fos-field"><span>種類</span><select name="kind">${Object.entries(d.kinds).map(([k, l]) => `<option value="${k}" ${k === 'gift' ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="fos-field"><span>金額(円)</span><input name="amount" type="number" min="1" required></label>
        ${active.length > 1 ? `<label class="fos-field"><span>入れ物</span><select name="pot">${active.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label>` : ''}
        <label class="fos-field"><span>誰から</span><input name="from_who" maxlength="40" placeholder="おばあちゃん"></label>
        <label class="fos-field fos-field--wide"><span>メモ</span><input name="memo" maxlength="200"></label>
        <div class="fos-form__actions"><button class="fos-btn fos-btn--primary">記録する</button></div>
      </form>
      ${d.entries.length ? `<ul class="fos-txlist">${d.entries.map((e) => `<li class="fos-txrow"><span class="fos-muted">${e.date.replace(/-/g, '/')}</span>
        <span><strong>${esc(e.kind_label)}</strong>${e.from_who ? `<span class="fos-muted"> ${esc(e.from_who)}から</span>` : ''}${e.memo ? `<span class="fos-muted"> · ${esc(e.memo)}</span>` : ''}</span>
        <span>${active.length > 1 ? `<span class="fos-badge">${esc(e.pot)}</span>` : ''}</span>
        <span class="fos-txrow__amt ${e.amount > 0 ? 'is-pos' : ''}">${e.amount > 0 ? '+' : ''}${yenS(e.amount)}</span>
        <span><button class="fos-iconbtn fos-iconbtn--sm" data-kid-del="${e.id}" aria-label="消す">${svg('M7 7l10 10M17 7 7 17')}</button></span></li>`).join('')}</ul>` : emptyState('まだ記録はありません')}
    </section>`;

  const reload = () => finKids(box);
  $('#kid-who', box)?.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { kidState.member = b.dataset.v; reload(); } });
  onForm(box, '#kid-add', (v) => api('log_kid_saving', { member: d.member, ...v, amount: Number(v.amount), pot: v.pot }), reload);
  const potArgs = (v) => ({ ...v, monthly_plan: v.monthly_plan ? Number(v.monthly_plan) : null, goal_amount: v.goal_amount ? Number(v.goal_amount) : null, goal_date: v.goal_date || null });
  box.querySelector('details [data-pot-form]').onsubmit = async (e) => {
    e.preventDefault();
    const v = Object.fromEntries([...new FormData(e.target)].map(([k, x]) => [k, String(x).trim()]).filter(([, x]) => x !== ''));
    try { await api('manage_kid_pots', { member: d.member, add: v.name, ...potArgs(v) }); toast('足しました'); await reload(); } catch (err) { toast(err.message, true); }
  };
  box.onclick = async (e) => {
    const ed = e.target.closest('[data-pot-edit]'), del = e.target.closest('[data-kid-del]'), close = e.target.closest('[data-pot-close]');
    if (ed) {
      const p = d.pots.find((x) => x.id === +ed.dataset.potEdit), panel = $('#kid-pot-edit', box);
      panel.hidden = false; panel.innerHTML = `<h2 class="fos-h3">${esc(p.name)}を直す</h2>${potForm(p)}`;
      panel.querySelector('form').onsubmit = async (ev) => {
        ev.preventDefault();
        const v = Object.fromEntries([...new FormData(ev.target)].map(([k, x]) => [k, String(x).trim()]));
        try { await api('manage_kid_pots', { id: p.id, ...potArgs(v), institution: v.institution || null, goal_label: v.goal_label || null }); toast('保存しました'); await reload(); } catch (err) { toast(err.message, true); }
      };
      panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else if (close) {
      const p = d.pots.find((x) => x.id === +close.dataset.potClose);
      try { await api('manage_kid_pots', { id: p.id, status: p.status === 'active' ? 'closed' : 'active' }); await reload(); } catch (err) { toast(err.message, true); }
    } else if (del) {
      if (!await askConfirm('この記録を消しますか？')) return;
      try { await api('update_kid_saving', { id: +del.dataset.kidDel, delete: true }); await reload(); } catch (err) { toast(err.message, true); }
    }
  };
}

// ───────── ルーティン ─────────
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
// 曜日・日を決めないとき、前回からどれだけあけるか
const ROUTINE_GAP = { daily: '1日', weekly: '1週間', biweekly: '2週間', monthly: '1か月', quarterly: '3か月' };
const isWeekly = (c) => c === 'weekly' || c === 'biweekly';
const isMonthly = (c) => c === 'monthly' || c === 'quarterly';
// 「毎週 水曜 7時」のような、いつ回すかの説明。曜日・日を決めていなければ「回した日から数える」と書く
function routineWhenLabel(r) {
  const parts = [CADENCE_LABEL[r.cadence]];
  if (isWeekly(r.cadence) && r.run_weekday != null) parts.push(`${WEEKDAYS[r.run_weekday]}曜`);
  if (isMonthly(r.cadence) && r.run_day != null) parts.push(r.run_day >= 31 ? '月末' : `${r.run_day}日`);
  parts.push(`${r.run_hour ?? 7}時`);
  const free = (isWeekly(r.cadence) && r.run_weekday == null) || (isMonthly(r.cadence) && r.run_day == null);
  return parts.join(' ') + (free ? '・回した日から数える' : '');
}
// 次に回す日(src/time.ts の nextRoutineRun と同じ決め方)
function routineAddMonths(ymd, n) {
  const d = new Date(ymd + 'T00:00:00Z'), y = d.getUTCFullYear(), m = d.getUTCMonth(), day = d.getUTCDate();
  const last = (yy, mm) => new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
  const t = new Date(Date.UTC(y, m + n, 1)), tl = last(t.getUTCFullYear(), t.getUTCMonth());
  t.setUTCDate(day === last(y, m) ? tl : Math.min(day, tl));
  return t.toISOString().slice(0, 10);
}
function routineNextDue(from, c) {
  return c === 'daily' ? addDays(from, 1) : c === 'weekly' ? addDays(from, 7) : c === 'biweekly' ? addDays(from, 14) : routineAddMonths(from, c === 'quarterly' ? 3 : 1);
}
function routineNextRun(from, c, weekday, day, inclusive) {
  const start = inclusive ? from : addDays(from, 1);
  const dow = (d) => new Date(d + 'T00:00:00Z').getUTCDay();
  if (c === 'daily') return start;
  if (isWeekly(c)) {
    if (weekday == null) return inclusive ? from : routineNextDue(from, c);
    let d = c === 'biweekly' && !inclusive ? addDays(from, 8) : start;
    while (dow(d) !== weekday) d = addDays(d, 1);
    return d;
  }
  if (day == null) return inclusive ? from : routineNextDue(from, c);
  const step = c === 'quarterly' ? 3 : 1, f = new Date(from + 'T00:00:00Z');
  const dayIn = (y, m) => { const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); return new Date(Date.UTC(y, m, Math.min(day, last))).toISOString().slice(0, 10); };
  for (let k = inclusive ? 0 : step; k <= step + 12; k += inclusive ? 1 : step) { const cand = dayIn(f.getUTCFullYear(), f.getUTCMonth() + k); if (cand >= start) return cand; }
  return routineNextDue(from, c);
}
const dayWord = (d) => (d === today() ? '今日' : d === addDays(today(), 1) ? '明日' : `${md(d)}(${weekday(d)})`);

// ルーティンを足す・直す画面(大きなダイアログ)。r がなければ足す。保存したら true を返す
function routineDialog(r, deptName) {
  return new Promise((resolve) => {
    const v = r ?? { cadence: 'weekly', audience: 'all', run_hour: 7 };
    const sel = (name, opts, cur) => `<select name="${name}">${opts.map(([k, l]) => `<option value="${k}" ${String(cur ?? '') === String(k) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
    const dlg = document.createElement('dialog');
    dlg.className = 'fos-modal fos-modal--wide';
    dlg.innerHTML = `<form method="dialog" class="fos-form fos-form--modal fos-rform">
      <h2 class="fos-h3 fos-field--full">${r ? 'ルーティンを直す' : 'ルーティンを足す'}</h2>
      <label class="fos-field fos-field--full"><span>名前</span><input name="title" required maxlength="100" value="${esc(v.title ?? '')}" placeholder="例: 近所の公園イベント"></label>
      ${r ? '' : deptName ? `<input type="hidden" name="department" value="${esc(deptName)}">` : `<label class="fos-field"><span>部門</span><select name="department">${deptOptions('学び')}</select></label>`}
      <fieldset class="fos-rform__when fos-field--full"><legend>いつ回すか</legend>
        <label class="fos-field"><span>頻度</span>${sel('cadence', Object.entries(CADENCE_LABEL), v.cadence)}</label>
        <label class="fos-field" data-for="week"><span>曜日</span>${sel('run_weekday', [['', '指定なし'], ...WEEKDAYS.map((w, k) => [k, `${w}曜`])], v.run_weekday)}</label>
        <label class="fos-field" data-for="month"><span>日</span>${sel('run_day', [['', '指定なし'], ...Array.from({ length: 30 }, (_, k) => [k + 1, `${k + 1}日`]), [31, '月末']], v.run_day)}</label>
        <label class="fos-field"><span>時刻</span>${sel('run_hour', Array.from({ length: 17 }, (_, k) => [k + 5, `${k + 5}時`]), v.run_hour ?? 7)}</label>
        <label class="fos-field"><span>見せる人</span>${sel('audience', [['all', '家族みんな'], ['parents', '親だけ']], v.audience)}</label>
        <label class="fos-field"><span>LINE</span>${sel('send_line', [['0', '送らない'], ['1', '家族のグループにも送る']], v.send_line ? '1' : '0')}</label>
      </fieldset>
      <p class="fos-rform__next fos-field--full" id="r-next" aria-live="polite"></p>
      <label class="fos-field fos-field--full"><span>実行の条件<small class="fos-muted">(任意。満たさないときは調べずに見送ります)</small></span><textarea name="condition" rows="3" maxlength="1000" placeholder="例: よく行くスーパーのチラシが前回から新しくなっていなければ回さない / 雨の予報の週末は屋内の案だけにする">${esc(v.condition ?? '')}</textarea></label>
      <label class="fos-field fos-field--full"><span>何を調べて、何を伝えるか</span><textarea name="instructions" required rows="14" maxlength="4000" placeholder="家族のコンテキスト(住まい・子どもの年齢・好み)を踏まえて…">${esc(v.instructions ?? '')}</textarea></label>
      <div class="fos-form__actions fos-field--full">${r ? `<button class="fos-btn fos-btn--ghost fos-rform__del" value="delete" formnovalidate>消す</button>` : ''}<button class="fos-btn fos-btn--ghost" value="cancel" formnovalidate>やめる</button><button class="fos-btn fos-btn--primary" value="ok">${r ? '保存' : '足す'}</button></div>
    </form>`;
    document.body.appendChild(dlg);
    const f = dlg.querySelector('form');
    const sync = () => {
      const c = f.cadence.value;
      dlg.querySelector('[data-for="week"]').hidden = !isWeekly(c);
      dlg.querySelector('[data-for="month"]').hidden = !isMonthly(c);
      // 「指定なし」は、前回回した日からあける長さで回す
      f.run_weekday.options[0].textContent = `指定なし(回した日から${ROUTINE_GAP[c] ?? ''}後)`;
      f.run_day.options[0].textContent = `指定なし(回した日から${ROUTINE_GAP[c] ?? ''}後)`;
      // 次に回す日。保存したときのサーバーの決め方と同じ(頻度・曜日・日・時刻を変えなければ今のまま)
      const wd = isWeekly(c) && f.run_weekday.value !== '' ? Number(f.run_weekday.value) : null;
      const dy = isMonthly(c) && f.run_day.value !== '' ? Number(f.run_day.value) : null;
      const hour = Number(f.run_hour.value);
      const same = r && r.next_run_on && c === r.cadence && wd === (isWeekly(c) ? r.run_weekday ?? null : null) && dy === (isMonthly(c) ? r.run_day ?? null : null) && hour === (r.run_hour ?? 7);
      const next = same ? (r.next_run_on < today() ? today() : r.next_run_on) : routineNextRun(today(), c, wd, dy, r ? jstNow().getUTCHours() < hour : true);
      const after = c === 'daily' ? '毎日' : wd != null ? `${c === 'biweekly' ? '2週ごとの' : '毎週'}${WEEKDAYS[wd]}曜` : dy != null ? `${c === 'quarterly' ? '3か月ごとの' : '毎月'}${dy >= 31 ? '月末' : `${dy}日`}` : `回した日から${ROUTINE_GAP[c]}ごと`;
      // 回す日が今日で、もう時刻を過ぎていれば、10分ごとの見回りで次に頼む
      const when = next <= today() && jstNow().getUTCHours() >= hour ? 'このあと10分以内' : `${dayWord(next)} ${hour}時ごろ`;
      $('#r-next', dlg).innerHTML = `次は <strong>${when}</strong>。そのあとは${after}に回します`;
    };
    f.cadence.onchange = sync; f.run_weekday.onchange = sync; f.run_day.onchange = sync; f.run_hour.onchange = sync; sync();
    dlg.showModal();
    f.addEventListener('submit', async (e) => {
      const btn = e.submitter?.value;
      if (btn === 'cancel') return;
      e.preventDefault();
      try {
        if (btn === 'delete') {
          if (!await askConfirm(`「${r.title}」を消しますか？これまでの提案は残ります`)) return;
          await api('update_routine', { id: r.id, delete: true }); toast('消しました');
        } else {
          const d = Object.fromEntries(new FormData(f));
          const c = d.cadence, week = c === 'weekly' || c === 'biweekly', month = c === 'monthly' || c === 'quarterly';
          const body = {
            title: d.title.trim(), instructions: d.instructions.trim(), cadence: c, audience: d.audience, condition: d.condition.trim() || null, send_line: d.send_line === '1',
            run_hour: Number(d.run_hour), run_weekday: week && d.run_weekday !== '' ? Number(d.run_weekday) : null, run_day: month && d.run_day !== '' ? Number(d.run_day) : null,
          };
          if (r) { const res = await api('update_routine', { id: r.id, ...body }); toast(`保存しました(次は ${md(res.next_run_on)})`); }
          else { const res = await api('add_routine', { ...body, department: d.department }); toast(`ルーティンを足しました(最初は ${md(res.next_run_on)})`); }
        }
        dlg.close('ok');
      } catch (err) { toast(err.message, true); }
    });
    dlg.addEventListener('close', () => { dlg.remove(); resolve(dlg.returnValue === 'ok'); });
  });
}

async function paintRoutines(box, deptName) {
  const rows = await api('list_routines', deptName ? { department: deptName } : {});
  const admin = state.isAdmin;
  box.innerHTML = `${rows.length ? `<ul class="fos-routines">${rows.map((r) => `
    <li class="${r.enabled ? '' : 'is-off'}">
      <div class="fos-plainlist__meta">${deptName ? '' : deptChip(r.department)}<span class="fos-badge">${esc(routineWhenLabel(r))}</span>${r.audience === 'parents' ? '<span class="fos-badge">親だけ</span>' : ''}${r.send_line ? '<span class="fos-badge">LINE にも</span>' : ''}${r.enabled ? '' : '<span class="fos-badge">止めている</span>'}${r.run_now ? '<span class="fos-badge fos-badge--info">今すぐ回す</span>' : ''}</div>
      <h3 class="fos-routines__title">${esc(r.title)}</h3>
      <p class="fos-muted fos-routines__ins">${esc(r.instructions)}</p>
      ${r.condition ? `<p class="fos-routines__cond"><span class="fos-muted">条件</span> ${esc(r.condition)}</p>` : ''}
      <div class="fos-routines__foot">
        <p class="fos-routines__when">次は ${when(r.next_run_on)} ${r.run_hour ?? 7}時ごろ${r.last_run_at ? ` · 前回 ${md(new Date(new Date(r.last_run_at).getTime() + 9 * 3600e3).toISOString().slice(0, 10))}` : ' · まだ回っていません'}</p>
        <div class="fos-routines__runs">${runDots(r.recent_runs) || '<span class="fos-muted">実行の記録はまだありません</span>'}<button class="fos-linkbtn" data-r-log="${r.id}" data-title="${esc(r.title)}">実行ログ</button></div>
      </div>
      ${admin ? `<div class="fos-btnrow">
        <button class="fos-btn fos-btn--ghost fos-btn--sm" data-r-now="${r.id}">今すぐ回す</button>
        <button class="fos-btn fos-btn--ghost fos-btn--sm" data-r-edit="${r.id}">直す</button>
        <button class="fos-btn fos-btn--ghost fos-btn--sm" data-r-toggle="${r.id}" data-on="${r.enabled}">${r.enabled ? '止める' : '再開する'}</button>
      </div>` : ''}
    </li>`).join('')}</ul>` : emptyState('ルーティンはありません')}
    ${admin ? `<button class="fos-btn fos-btn--ghost fos-btn--sm fos-routines__add" data-r-add>${svg('M12 5v14M5 12h14')}ルーティンを足す</button>` : ''}`;
  if (box.dataset.wired) return;
  box.dataset.wired = '1';
  box.addEventListener('click', async (e) => {
    const now = e.target.closest('[data-r-now]'), tog = e.target.closest('[data-r-toggle]'), ed = e.target.closest('[data-r-edit]'), add = e.target.closest('[data-r-add]');
    const log = e.target.closest('[data-r-log]');
    try {
      if (log) { runLogDialog(+log.dataset.rLog, log.dataset.title); return; }
      if (now) { await api('update_routine', { id: +now.dataset.rNow, run_now: true }); toast('10分以内に Grok に頼みます'); }
      else if (tog) { await api('update_routine', { id: +tog.dataset.rToggle, enabled: tog.dataset.on !== '1' }); toast(tog.dataset.on === '1' ? '止めました' : '再開しました'); }
      else if (ed) {
        const r = (await api('list_routines', {})).find((x) => x.id === +ed.dataset.rEdit);
        if (!await routineDialog(r, deptName)) return;
      } else if (add) {
        if (!await routineDialog(null, deptName)) return;
      } else return;
      await paintRoutines(box, deptName);
    } catch (err) { toast(err.message, true); }
  });
}

// ───────── ルーティンの実行ログ ─────────
const RUN_STATUS = { requested: '返事待ち', posted: '投稿', skipped: '見送り', failed: '頼めなかった', missed: '返事なし' };
const RUN_BADGE = { requested: 'fos-badge--info', posted: 'fos-badge--done', skipped: '', failed: 'fos-badge--late', missed: 'fos-badge--pending' };
const RUN_ORDER = ['posted', 'skipped', 'missed', 'failed', 'requested']; // 積み上げの下から
// ISO(UTC)を日本時間の「11/27 7:03」に
const jstMDHM = (iso) => { if (!iso) return ''; const d = new Date(new Date(iso).getTime() + 9 * 3600e3).toISOString(); return `${md(d)} ${+d.slice(11, 13)}:${d.slice(14, 16)}`; };
const minLabel = (m) => m == null ? '' : m < 60 ? `${m}分` : m < 1440 ? `${Math.floor(m / 60)}時間${m % 60 ? `${m % 60}分` : ''}` : `${Math.round(m / 144) / 10}日`;
const runBadge = (st) => `<span class="fos-badge ${RUN_BADGE[st] ?? ''}"><i class="fos-run fos-run--${st}" aria-hidden="true"></i>${RUN_STATUS[st] ?? st}</span>`;

// 直近の実行を点で並べる(左が古い)。色だけに頼らないよう、点ごとに日付と結果の説明を付ける
function runDots(runs) {
  if (!runs?.length) return '';
  const list = [...runs].reverse();
  return `<span class="fos-rundots" role="img" aria-label="直近${list.length}回: ${list.map((x) => `${md(x.run_on)} ${RUN_STATUS[x.status]}`).join('、')}">${list.map((x) => `<i class="fos-run fos-run--${x.status}" title="${md(x.run_on)} ${RUN_STATUS[x.status]}"></i>`).join('')}</span>`;
}

// 実行ログの一覧。compact はルーティンの中に開くとき(ルーティン名を出さない)
function runLogList(rows, { compact = false } = {}) {
  if (!rows.length) return emptyState('まだ実行の記録はありません');
  const react = { saved: '残した', acted: 'タスク・会議に', dismissed: 'いらない' };
  return `<ul class="fos-runlog">${rows.map((x) => `<li>
    <div class="fos-runlog__head">${runBadge(x.status)}<span class="fos-runlog__date">${md(x.run_on)}(${weekday(x.run_on)})</span>
      ${compact ? '' : `${deptChip(x.department)}<strong>${esc(x.routine)}</strong>`}
      <span class="fos-muted">${x.trigger_label}${x.requested_at && x.trigger !== 'direct' ? ` · ${jstMDHM(x.requested_at)}に頼んだ` : ''}${x.minutes != null ? ` · ${minLabel(x.minutes)}で返事` : ''}${x.attempts > 1 ? ` · ${x.attempts}回目で頼めた` : ''}</span></div>
    ${x.insight_id ? `<p class="fos-runlog__body"><a href="#/insights/${x.insight_id}">${esc(x.insight_title ?? '提案')}</a>${x.reaction ? ` <span class="fos-muted">· ${react[x.reaction]}</span>` : ''}</p>` : ''}
    ${x.reason ? `<p class="fos-runlog__body fos-muted">${esc(x.reason)}</p>` : ''}
    ${x.status === 'missed' ? '<p class="fos-runlog__body fos-muted">頼んだあと、書き戻されませんでした(回す日のままなので、次の実行でまた頼みます)</p>' : ''}
  </li>`).join('')}</ul>`;
}

// 日ごとの実行の数(積み上げの縦棒)。棒の上にのせると日付と内訳が出る
function runDailyChart(daily) {
  const W = 720, H = 180, padL = 28, padB = 22, padT = 8, n = daily.length;
  const max = Math.max(1, ...daily.map((d) => d.runs));
  const step = (W - padL) / n, bw = Math.max(2, Math.min(18, step - 2));
  const y = (v) => padT + (H - padT - padB) * (1 - v / max);
  const ticks = max <= 4 ? Array.from({ length: max + 1 }, (_, i) => i) : [0, Math.round(max / 2), max];
  const every = Math.ceil(n / 8);
  const bars = daily.map((d, i) => {
    const x = padL + i * step + (step - bw) / 2;
    let acc = 0;
    const segs = RUN_ORDER.filter((k) => d[k === 'requested' ? 'pending' : k] > 0).map((k, j, arr) => {
      const v = d[k === 'requested' ? 'pending' : k];
      const y0 = y(acc), y1 = y(acc + v); acc += v;
      const top = j === arr.length - 1;
      const h = Math.max(1, y0 - y1 - (top ? 0 : 2)); // 区切りに2pxのすき間
      return top
        ? `<path class="fos-run-fill--${k}" d="M${x},${y0} V${y1 + Math.min(4, h / 2)} a${Math.min(4, bw / 2)},${Math.min(4, h / 2)} 0 0 1 ${Math.min(4, bw / 2)},${-Math.min(4, h / 2)} H${x + bw - Math.min(4, bw / 2)} a${Math.min(4, bw / 2)},${Math.min(4, h / 2)} 0 0 1 ${Math.min(4, bw / 2)},${Math.min(4, h / 2)} V${y0} Z"/>`
        : `<rect class="fos-run-fill--${k}" x="${x}" y="${y0 - h}" width="${bw}" height="${h}"/>`;
    }).join('');
    const tip = `${md(d.date)}(${weekday(d.date)}) ${d.runs ? RUN_ORDER.map((k) => [k, d[k === 'requested' ? 'pending' : k]]).filter(([, v]) => v).map(([k, v]) => `${RUN_STATUS[k]} ${v}`).join('・') : '実行なし'}`;
    const label = (i % every === 0 && n - 1 - i >= Math.ceil(every / 2)) || i === n - 1 ? `<text class="fos-runchart__x" x="${padL + i * step + step / 2}" y="${H - 6}" text-anchor="middle">${md(d.date)}</text>` : '';
    return `<g class="fos-runchart__day"><rect class="fos-runchart__hit" x="${padL + i * step}" y="${padT}" width="${step}" height="${H - padT - padB}"><title>${tip}</title></rect>${segs}${label}</g>`;
  }).join('');
  const grid = ticks.map((t) => `<line class="fos-runchart__grid" x1="${padL}" x2="${W}" y1="${y(t)}" y2="${y(t)}"/><text class="fos-runchart__y" x="${padL - 6}" y="${y(t) + 4}" text-anchor="end">${t}</text>`).join('');
  const legend = RUN_ORDER.map((k) => `<span><i class="fos-run fos-run--${k}"></i>${RUN_STATUS[k]}</span>`).join('');
  return `<div class="fos-runchart__legend">${legend}</div><svg class="fos-runchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="日ごとの実行の数">${grid}${bars}</svg>`;
}

const reportState = { days: 30 };
async function paintRoutineReport(box) {
  const d = await api('routine_report', { days: reportState.days });
  const t = d.totals, pctTxt = (v) => v == null ? '—' : `${v}<small>%</small>`;
  const bar = RUN_ORDER.map((k) => { const v = t[k === 'requested' ? 'pending' : k]; return v ? `<span class="fos-run-bg--${k}" style="flex:${v}" title="${RUN_STATUS[k]} ${v}"></span>` : ''; }).join('');
  const alertList = d.alerts.length ? `<section class="fos-card fos-card--pad fos-runalerts"><ul>${d.alerts.map((a) => `<li class="is-${a.level}">${svg(a.level === 'error' ? 'M12 8v5M12 16.5v.01M10.3 4.3 2.8 17.5A2 2 0 0 0 4.5 20.5h15a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0z' : 'M12 8v5M12 16.5v.01M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17z')}<span><strong>${esc(a.title)}</strong> ${esc(a.message)}</span></li>`).join('')}</ul></section>` : '';
  const num = (v, cls = '') => v ? `<span class="${cls}">${v}</span>` : '<span class="fos-muted">0</span>';
  const rows = d.routines.map((r) => `<tr class="${r.enabled || r.deleted ? '' : 'is-off'}">
    <th scope="row"><div class="fos-runtable__name">${deptChip(r.department)}${r.routine_id ? `<button class="fos-linkbtn" data-run-log="${r.routine_id}">${esc(r.title)}</button>` : esc(r.title)}</div>
      <small class="fos-muted">${r.deleted ? '消したルーティン' : `${r.cadence_label}${r.enabled ? '' : ' · 止めている'}`}</small></th>
    <td>${r.runs}${r.expected ? `<small class="fos-muted"> / 目安${r.expected}</small>` : ''}</td>
    <td>${num(r.posted)}</td><td>${num(r.skipped)}</td><td>${num(r.failed + r.missed, 'is-neg')}</td>
    <td>${r.posted ? `${r.saved ? `残す${r.saved}` : ''}${r.saved && r.dismissed ? ' · ' : ''}${r.dismissed ? `いらない${r.dismissed}` : ''}${!r.saved && !r.dismissed ? '<span class="fos-muted">—</span>' : ''}` : '<span class="fos-muted">—</span>'}</td>
    <td>${r.avg_minutes != null ? minLabel(r.avg_minutes) : '<span class="fos-muted">—</span>'}</td>
    <td>${r.last_run ? `${runBadge(r.last_run.status)}<small class="fos-muted"> ${md(r.last_run.run_on)}</small>` : '<span class="fos-muted">まだ</span>'}</td>
    <td>${r.next_run_on ? `<span class="${r.overdue ? 'is-neg' : ''}">${md(r.next_run_on)}</span>` : '<span class="fos-muted">—</span>'}</td>
  </tr>`).join('');
  box.innerHTML = `
    <div class="fos-seg" id="rr-days">${[[7, '7日'], [30, '30日'], [90, '90日']].map(([v, l]) => `<button class="${v === d.period.days ? 'is-active' : ''}" data-v="${v}">${l}</button>`).join('')}</div>
    <span class="fos-muted fos-runperiod">${d.period.from.replace(/-/g, '/')}〜${d.period.to.replace(/-/g, '/')}</span>
    <div class="fos-kpis">
      <div class="fos-kpi"><div class="fos-kpi__label">実行</div><div class="fos-kpi__value">${t.runs}<small>回</small></div>${t.runs ? `<div class="fos-kpi__bar">${bar}</div>` : ''}<div class="fos-kpi__note">投稿 ${t.posted} · 見送り ${t.skipped} · 頼めない ${t.failed} · 返事なし ${t.missed}${t.pending ? ` · 返事待ち ${t.pending}` : ''}</div></div>
      <div class="fos-kpi"><div class="fos-kpi__label">書き戻しの割合</div><div class="fos-kpi__value">${pctTxt(t.completion_rate)}</div><div class="fos-kpi__note">頼んだうち、投稿か見送りで返ってきた割合(返事待ちは除く)</div></div>
      <div class="fos-kpi"><div class="fos-kpi__label">返事までの時間</div><div class="fos-kpi__value">${d.response_minutes.median != null ? minLabel(d.response_minutes.median) : '—'}</div><div class="fos-kpi__note">まん中の値${d.response_minutes.avg != null ? ` · 平均 ${minLabel(d.response_minutes.avg)}` : ''}</div></div>
      <div class="fos-kpi"><div class="fos-kpi__label">提案への反応</div><div class="fos-kpi__value">${d.reactions.posted ? `${d.reactions.saved}<small>/ ${d.reactions.posted}件 残す</small>` : '—'}</div><div class="fos-kpi__note">${d.reactions.posted ? `タスク・会議に ${d.reactions.acted} · いらない ${d.reactions.dismissed}` : '期間の投稿はまだありません'}</div></div>
    </div>
    ${alertList}
    <div class="fos-sechead"><h2 class="fos-h2">日ごとの実行</h2><span class="fos-muted">頼んだ日で数えます</span></div>
    <section class="fos-card fos-card--pad">${runDailyChart(d.daily)}</section>
    <div class="fos-sechead"><h2 class="fos-h2">ルーティンごと</h2><span class="fos-muted">目安は、頻度と期間から見た回る回数。名前を押すと実行ログ</span></div>
    <section class="fos-card fos-runtable-wrap"><table class="fos-runtable">
      <thead><tr><th>ルーティン</th><th>実行</th><th>投稿</th><th>見送り</th><th>失敗・返事なし</th><th>反応</th><th>返事まで</th><th>前回</th><th>次回</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="9">${emptyState('ルーティンはありません')}</td></tr>`}</tbody></table></section>
    <div class="fos-sechead"><h2 class="fos-h2">見送り・失敗の記録</h2><span class="fos-muted">期間の新しいもの12件</span></div>
    <section class="fos-card fos-card--pad">${d.issues.length ? runLogList(d.issues) : emptyState('期間に見送り・失敗はありません')}</section>`;
  box.querySelector('#rr-days').onclick = async (e) => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    reportState.days = +b.dataset.v; await paintRoutineReport(box);
  };
  box.querySelectorAll('[data-run-log]').forEach((b) => b.onclick = () => runLogDialog(+b.dataset.runLog, b.textContent));
}

// ルーティン1つの実行ログを大きなダイアログで見る(稼働レポートから)
async function runLogDialog(id, title) {
  const dlg = document.createElement('dialog');
  dlg.className = 'fos-modal fos-modal--wide';
  dlg.innerHTML = `<div class="fos-form--modal"><h2 class="fos-h3">「${esc(title)}」の実行ログ</h2><div data-body>${skel('rows', 3)}</div>
    <div class="fos-form__actions"><button class="fos-btn fos-btn--ghost" data-close>閉じる</button></div></div>`;
  document.body.appendChild(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.querySelector('[data-close]').onclick = () => dlg.close();
  dlg.showModal();
  try { dlg.querySelector('[data-body]').innerHTML = runLogList(await api('list_routine_runs', { routine: id, limit: 100, days: 365 }), { compact: true }); }
  catch (e) { dlg.querySelector('[data-body]').innerHTML = `<div class="fos-notice fos-notice--error">${esc(e.message)}</div>`; }
}

async function viewRoutines(main, tab) {
  const t = tab === 'report' ? 'report' : tab === 'agent' && state.isAdmin ? 'agent' : 'list';
  const tabLink = (k, href, label) => `<a class="fos-tab ${t === k ? 'is-active' : ''}" href="${href}">${label}</a>`;
  main.innerHTML = `${pageHead('ルーティン', '部門ごとに、家庭秘書が定期的に調べて「提案」に投稿すること', '管理')}
    <div class="fos-tabs fos-tabs--page">${tabLink('list', '#/routines', '一覧')}${tabLink('report', '#/routines/report', '稼働レポート')}${state.isAdmin ? tabLink('agent', '#/routines/agent', '頼み先') : ''}</div>
    <div id="routine-body"></div>`;
  const body = $('#routine-body');
  if (t === 'report') await paintRoutineReport(body);
  else if (t === 'agent') await paintAgent(body);
  else await paintRoutines(body, null);
}

// 頼み先: ルーティンを頼む Webhook と、頼むときの手順、家庭秘書のルール(src/agent-target.ts)。管理者だけ。
// 頼み先を替えたときに同じ設定をすぐ作り直せるよう、家族OSの側に持つ
async function paintAgent(box) {
  const a = await apiJSON('GET', '/api/agent');
  const t = a.target;
  const reload = () => paintAgent(box);
  const sentLabel = (r) => (r.sent_at ? `${md(jstDay(r.sent_at))} に送りました` : 'まだ送っていません');
  box.innerHTML = `
    <section class="fos-card fos-card--pad">
      <h2 class="fos-h3">頼み先</h2>
      <p class="fos-muted">ルーティンと、家庭秘書のルールの変更を送る先(Webhook)です。${t ? (t.source === 'secret' ? '今は Worker のシークレットの値を使っています。ここで保存すると、こちらが優先されます。' : '') : 'まだ決まっていないので、ルーティンは頼まれません。'}</p>
      <form class="fos-form" id="ag-target">
        <label class="fos-field"><span>名前</span><input name="name" maxlength="60" value="${esc(t?.name ?? '')}" placeholder="例: Grok"></label>
        <label class="fos-field fos-field--full"><span>Webhook の URL</span><input name="url" type="url" required value="${esc(t?.url ?? '')}" placeholder="https://"></label>
        <label class="fos-field fos-field--full"><span>鍵<small class="fos-muted">(Authorization: Bearer で付けます)</small></span><input name="key" type="password" autocomplete="off" placeholder="${t ? `設定済み(末尾 ${esc(t.key_tail)})。変えるときだけ入れる` : '頼み先の画面でコピーした鍵'}"></label>
        <div class="fos-form__actions">${t?.source === 'settings' ? '<button class="fos-btn fos-btn--ghost" type="button" id="ag-clear">画面の設定をやめる</button>' : ''}<button class="fos-btn fos-btn--primary">保存</button></div>
      </form>
    </section>
    <section class="fos-card fos-card--pad">
      <h2 class="fos-h3">頼むときの手順</h2>
      <p class="fos-muted">ルーティンを頼むたびに、本文に入れる手順です。何を調べるかは、各ルーティンの「何を調べて、何を伝えるか」で決まります。{acting_as} は管理者の名前(${esc(a.acting_as ?? '管理者')})に置き換わります。</p>
      <form class="fos-form" id="ag-steps">
        <label class="fos-field fos-field--full"><span class="fos-sr">手順</span><textarea name="steps" rows="10" maxlength="8000">${esc(a.steps)}</textarea></label>
        <div class="fos-form__actions">${a.steps_default ? '<span class="fos-muted">既定の手順です</span>' : '<button class="fos-btn fos-btn--ghost" type="button" id="ag-steps-reset">既定に戻す</button>'}<button class="fos-btn fos-btn--primary">保存</button></div>
      </form>
    </section>
    <section class="fos-card fos-card--pad">
      <h2 class="fos-h3">家庭秘書のルール</h2>
      <p class="fos-muted">家庭秘書にずっと従ってほしいことを、項目ごとに残します。「保存して送る」で頼み先のルールに入ります。MCP でつないだ AI にも、つないだときに渡します。</p>
      ${a.rules.map((r) => `<form class="fos-form fos-agentrule" data-section="${esc(r.section)}">
        <div class="fos-agentrule__head"><strong>【${esc(r.section)}】</strong><span class="fos-muted">${sentLabel(r)}</span></div>
        <label class="fos-field fos-field--full"><span class="fos-sr">${esc(r.section)}のルール</span><textarea name="rules" rows="6" maxlength="8000">${esc(r.rules)}</textarea></label>
        <div class="fos-form__actions"><button class="fos-btn fos-btn--ghost" type="button" data-del>消す</button><button class="fos-btn fos-btn--ghost" value="save">保存</button><button class="fos-btn fos-btn--primary" value="send">保存して送る</button></div>
      </form>`).join('')}
      <details class="fos-agentrule__add"><summary>項目を足す</summary>
        <form class="fos-form" id="ag-rule-add">
          <label class="fos-field"><span>項目の名前</span><input name="section" required maxlength="40" placeholder="例: 記録"></label>
          <label class="fos-field fos-field--full"><span>ルール</span><textarea name="rules" rows="5" required maxlength="8000" placeholder="- 家族のタスク・予定は、すべて MCP の family-os に記録する"></textarea></label>
          <div class="fos-form__actions"><button class="fos-btn fos-btn--primary">足す</button></div>
        </form>
      </details>
      ${a.rules.length ? '<div class="fos-btnrow"><button class="fos-btn fos-btn--ghost" type="button" id="ag-resend">すべてを今の頼み先に送り直す</button></div>' : ''}
    </section>
    <section class="fos-card fos-card--pad">
      <h2 class="fos-h3">新しい頼み先に貼る設定</h2>
      <p class="fos-muted">頼み先を替えるときは、これを新しい AI の設定(指示)に貼ります。つなぎ方・届く本文・手順・ルールが入っています。鍵とトークンは入っていません。</p>
      <pre class="fos-agentsetup" id="ag-setup">${esc(a.setup)}</pre>
      <div class="fos-btnrow"><button class="fos-btn fos-btn--primary" type="button" id="ag-copy">コピー</button></div>
    </section>`;
  const post = (path, body) => apiJSON('POST', path, body);
  $('#ag-target', box).onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try { await post('/api/agent/target', { name: f.name.value, url: f.url.value, key: f.key.value }); toast('頼み先を保存しました'); await reload(); } catch (err) { toast(err.message, true); }
  };
  const clear = $('#ag-clear', box);
  if (clear) clear.onclick = async () => {
    if (!await askConfirm('画面で入れた頼み先をやめて、Worker のシークレットの値に戻します。シークレットがなければ、ルーティンは頼まれなくなります。')) return;
    try { await post('/api/agent/target', { clear: true }); toast('シークレットの値に戻しました'); await reload(); } catch (err) { toast(err.message, true); }
  };
  $('#ag-steps', box).onsubmit = async (e) => {
    e.preventDefault();
    try { await post('/api/agent/steps', { steps: e.target.steps.value }); toast('手順を保存しました'); await reload(); } catch (err) { toast(err.message, true); }
  };
  const reset = $('#ag-steps-reset', box);
  if (reset) reset.onclick = async () => { try { await post('/api/agent/steps', { reset: true }); toast('既定の手順に戻しました'); await reload(); } catch (err) { toast(err.message, true); } };
  box.querySelectorAll('.fos-agentrule').forEach((f) => {
    const section = f.dataset.section;
    f.onsubmit = async (e) => {
      e.preventDefault();
      const send = e.submitter?.value === 'send';
      try { await post('/api/agent/rules', { section, rules: f.rules.value, send }); toast(send ? `【${section}】を頼み先に送りました` : '保存しました'); await reload(); } catch (err) { toast(err.message, true); await reload(); }
    };
    f.querySelector('[data-del]').onclick = async () => {
      if (!await askConfirm(`【${section}】をここから消します。頼み先(Grok など)の側のルールからは消えないので、消したいときは頼み先に伝えてください。`)) return;
      try { await post('/api/agent/rules', { section, delete: true }); toast('消しました'); await reload(); } catch (err) { toast(err.message, true); }
    };
  });
  $('#ag-rule-add', box).onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try { await post('/api/agent/rules', { section: f.section.value, rules: f.rules.value }); toast('足しました(送るときは「保存して送る」)'); await reload(); } catch (err) { toast(err.message, true); }
  };
  const resend = $('#ag-resend', box);
  if (resend) resend.onclick = async () => {
    if (!await askConfirm(`家庭秘書のルール(${a.rules.length}項目)を、今の頼み先にすべて送り直します。`)) return;
    try { const r = await post('/api/agent/resend', {}); toast(`${r.sent}項目を送りました`); await reload(); } catch (err) { toast(err.message, true); await reload(); }
  };
  $('#ag-copy', box).onclick = async () => {
    try { await navigator.clipboard.writeText(a.setup); toast('コピーしました'); }
    catch { const r = document.createRange(); r.selectNodeContents($('#ag-setup', box)); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); toast('選んだので、コピーしてください'); }
  };
}

// ───────── 家族の登録 ─────────
const LEVEL_LABEL = { admin: '管理者', parent: '親', child: '子' };
async function viewFamily(main) {
  const admin = state.isAdmin;
  main.innerHTML = `${pageHead('家族', admin ? '名前・続柄・生年月日・役割。役割で見られる範囲が変わります' : '登録の変更は管理者が行います', '管理')}
    <section class="fos-card" id="members"></section>
    <section class="fos-card fos-card--pad fos-levels">
      <h2 class="fos-h3">役割と権限</h2>
      <dl><dt>管理者</dt><dd>すべて。家族の登録・ルーティン・メールのルールなど、道具の変更もできる</dd>
      <dt>親</dt><dd>道具の変更以外はすべて</dd>
      <dt>子</dt><dd>家計・書類・メール・家族のコンテキストは見られない。申請の承認やルールの編集はできない</dd></dl>
    </section>
    ${admin ? `<section class="fos-card fos-card--pad"><h2 class="fos-h3">家族を足す</h2>
      <p class="fos-muted">LINE を持たない家族(小さな子・生まれる予定の子)もここで登録します。LINE で話しかけてきた人は「承認待ち」に出ます。</p>
      <form class="fos-form" id="add-member">
        <label class="fos-field"><span>名前</span><input name="name" required maxlength="40"></label>
        <label class="fos-field"><span>続柄</span><input name="relation" maxlength="20" placeholder="長男 など"></label>
        <label class="fos-field"><span>生年月日(予定日)</span><input name="birth_date" type="date"></label>
        <label class="fos-field"><span>役割</span><select name="role"><option value="child">子</option><option value="parent">親</option></select></label>
        <div class="fos-form__actions"><button class="fos-btn fos-btn--primary">登録する</button></div>
      </form></section>` : ''}`;
  const load = async () => {
    const rows = await api('list_members', {});
    $('#members').innerHTML = `<div class="fos-table fos-table--members" role="table">
      <div class="fos-table__head" role="row"><span>名前</span><span>続柄</span><span>生年月日</span><span>年齢</span><span>役割</span><span>つながり</span>${admin ? '<span></span>' : ''}</div>
      ${rows.map((m) => `<div class="fos-table__row" role="row">
        <span class="fos-table__title fos-member">${m.status === 'active' && (admin || m.name === state.ctx.me.name)
          ? `<button class="fos-avbtn" type="button" data-avatar="${m.id}" aria-label="${esc(m.name)}さんのアイコンを変える" title="アイコンを変える">${personAv(m.name, 'fos-pav--lg')}<i class="fos-avbtn__cam">${svg(CAM_ICON)}</i></button>`
          : personAv(m.name, 'fos-pav--lg')}<span>${esc(m.name)}</span>${m.status === 'pending' ? '<span class="fos-badge fos-badge--pending">承認待ち</span>' : ''}</span>
        <span>${esc(m.relation ?? '—')}</span><span>${m.birth_date ?? '—'}</span><span>${esc(m.age ?? '—')}</span>
        <span><span class="fos-badge ${m.level === 'admin' ? 'fos-badge--done' : ''}">${LEVEL_LABEL[m.level]}</span></span>
        <span class="fos-muted">${[m.has_line ? 'LINE' : '', m.has_mcp ? 'MCP' : ''].filter(Boolean).join('・') || '—'}</span>
        ${admin ? `<span>${m.status === 'pending'
          ? `<button class="fos-btn fos-btn--ghost fos-btn--sm" data-approve="${m.id}">承認する</button>`
          : `<button class="fos-btn fos-btn--ghost fos-btn--sm" data-edit="${esc(m.name)}">直す</button>`}</span>` : ''}
      </div>`).join('')}</div>`;
    $('#members').dataset.rows = JSON.stringify(rows);
  };
  $('#members').addEventListener('click', async (e) => {
    const av = e.target.closest('[data-avatar]');
    if (!av) return;
    try { if (await changeAvatar(+av.dataset.avatar)) await load(); } catch (err) { toast(err.message, true); }
  });
  if (admin) {
    $('#members').addEventListener('click', async (e) => {
      const ap = e.target.closest('[data-approve]'), ed = e.target.closest('[data-edit]');
      try {
        if (ap) {
          const role = await askChoice('どちらとして承認しますか？', [{ value: 'child', label: '子として承認' }, { value: 'parent', label: '親として承認', primary: true }]);
          if (!role) return;
          await api('approve_member', { pending_id: +ap.dataset.approve, role }); toast('承認しました');
        } else if (ed) { await editMember(JSON.parse($('#members').dataset.rows).find((m) => m.name === ed.dataset.edit)); }
        else return;
        await load();
      } catch (err) { toast(err.message, true); }
    });
    $('#add-member').onsubmit = async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(e.target));
      try { await api('update_member', { add: true, name: v.name.trim(), relation: v.relation.trim() || undefined, birth_date: v.birth_date || undefined, role: v.role }); e.target.reset(); toast('登録しました'); await load(); }
      catch (err) { toast(err.message, true); }
    };
  }
  await load();
}

// ───────── アプリの名前とアイコン(src/brand.ts。既定は「家族OS」) ─────────
// 画面の文言でアプリの名前を出すときは appName() を使う(固定で書かない)
const appName = () => state.brand?.name || '家族OS';
// 名前はタブ・左上・ホーム画面に足したときの名前に、アイコンはファビコン・ホーム画面・左上のロゴに使う
function applyBrand(b) {
  if (!b) return;
  state.brand = b;
  document.title = b.name;
  document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', b.name);
  $('#brand-name').textContent = b.name;
  $('#brand-icon').src = b.icon;
  document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]').forEach((l) => { l.href = b.icon; });
  document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', b.name);
}
async function viewBrand(main) {
  if (!state.isAdmin) { main.innerHTML = emptyState('名前とアイコンを変えられるのは管理者だけです'); return; }
  const paint = (b) => {
    main.innerHTML = `${pageHead('名前とアイコン', 'ブラウザのタブ・左上・ホーム画面に足したときに出る名前とアイコンです。アイコンはログインした家族にだけ見え、ログインの画面などには元のロゴが出ます', '管理')}
      <section class="fos-card fos-card--pad fos-brandset">
        <div class="fos-brandset__icon"><img src="${esc(b.icon)}" alt=""></div>
        <div class="fos-btnrow"><button class="fos-btn fos-btn--primary" data-b="pick">画像を選ぶ</button>${b.custom_icon ? '<button class="fos-btn fos-btn--ghost" data-b="reset">元のロゴに戻す</button>' : ''}</div>
        <form class="fos-form fos-form--inline" id="brand-name-form"><input name="name" maxlength="20" required value="${esc(b.name)}" aria-label="名前"><button class="fos-btn fos-btn--primary">名前を変える</button></form>
        <p class="fos-muted fos-brandset__note">ホーム画面にもう足してあるときは、いったん消して足し直すと新しい名前とアイコンになります。</p>
      </section>`;
    main.querySelector('#brand-name-form').onsubmit = async (e) => {
      e.preventDefault();
      try { applyBrand(await apiJSON('POST', '/api/brand', { name: e.target.name.value.trim() })); toast('名前を変えました'); paint(state.brand); } catch (err) { toast(err.message, true); }
    };
    main.querySelector('.fos-brandset').onclick = async (e) => {
      const a = e.target.closest('[data-b]')?.dataset.b; if (!a) return;
      try {
        if (a === 'reset') { if (!await askConfirm('アイコンを元のロゴに戻します。よろしいですか？', '戻す')) return; applyBrand(await apiJSON('DELETE', '/api/brand/icon')); }
        else {
          const file = await pickImage(); if (!file) return;
          const blob = await cropImage(file, { title: 'アイコン', out: 512, square: true, type: 'image/png' }); if (!blob) return;
          const res = await fetch('/api/brand/icon', { method: 'PUT', body: blob, headers: { 'content-type': 'image/png' } });
          const d = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(d.error || `エラー(${res.status})`);
          applyBrand(d); toast('アイコンを変えました');
        }
        paint(state.brand);
      } catch (err) { toast(err.message, true); }
    };
  };
  paint(state.brand ?? await getJSON('/api/brand'));
}

// ───────── 家族のアイコン ─────────
const CAM_ICON = 'M4 8.5A1.5 1.5 0 0 1 5.5 7h2.2l1.4-2h5.8l1.4 2h2.2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5zM12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6z';
// 写真を選んでもらい、真ん中を正方形に切って 256px の JPEG にして送る。変えたら true
async function changeAvatar(id) {
  const f = state.ctx.family.find((x) => x.id === id);
  if (!f) throw new Error('家族が見つかりません');
  if (f.avatar) {
    const c = await askChoice(`${f.name}さんのアイコン`, [{ value: 'del', label: '消す' }, { value: 'pick', label: '写真を選ぶ', primary: true }]);
    if (!c) return false;
    if (c === 'del') { await avatarReq(id, 'DELETE'); f.avatar = null; refreshAccountAvatar(); toast('アイコンを消しました'); return true; }
  }
  const file = await pickImage();
  if (!file) return false;
  const blob = await cropAvatar(file, f.name);
  if (!blob) return false;
  const r = await avatarReq(id, 'PUT', blob);
  f.avatar = r.avatar; refreshAccountAvatar(); toast('アイコンを変えました');
  return true;
}
function pickImage() {
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = () => resolve(inp.files?.[0] ?? null);
    inp.addEventListener('cancel', () => resolve(null));
    inp.click();
  });
}
// 切り抜き: 丸(アイコン)か角丸の四角(家族OSのアイコン)の中に入る部分を、ドラッグで動かし、つまむ・ホイール・スライダーで大きくして決める。
// 決めたら out px 四方の画像(既定は 256px の JPEG)
const cropAvatar = (file, name) => cropImage(file, { title: `${name}さんのアイコン` });
async function cropImage(file, { title, out: OUT = 256, square = false, type = 'image/jpeg' } = {}) {
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error('この画像は読めませんでした(JPEG・PNG で試してください)'); }
  const V = 280, dpr = Math.min(window.devicePixelRatio || 1, 3);
  const base = V / Math.min(bmp.width, bmp.height);
  let z = 1, ox = 0, oy = 0;   // 大きさ(1 = 丸いっぱい)と、真ん中からのずれ(画面の px)
  const dlg = document.createElement('dialog');
  dlg.className = 'fos-modal fos-cropdlg';
  dlg.innerHTML = `<form method="dialog" class="fos-crop">
    <h2 class="fos-h2">${esc(title)}</h2>
    <div class="fos-crop__view${square ? ' is-square' : ''}"><canvas width="${V * dpr}" height="${V * dpr}"></canvas><i class="fos-crop__mask"></i></div>
    <p class="fos-muted fos-crop__hint">ドラッグで動かす・つまんで拡大</p>
    <label class="fos-crop__zoom">${svg('M5 12h14')}<input type="range" min="1" max="5" step="0.01" value="1" aria-label="大きさ">${svg('M5 12h14M12 5v14')}</label>
    <div class="fos-form__actions"><button class="fos-btn fos-btn--ghost" value="">やめる</button><button class="fos-btn fos-btn--primary" value="ok">決める</button></div>
  </form>`;
  document.body.appendChild(dlg);
  const cv = dlg.querySelector('canvas'), g = cv.getContext('2d'), range = dlg.querySelector('input[type=range]');
  g.imageSmoothingQuality = 'high';
  const clamp = () => {
    const s = base * z, mx = Math.max(0, (bmp.width * s - V) / 2), my = Math.max(0, (bmp.height * s - V) / 2);
    ox = Math.min(mx, Math.max(-mx, ox)); oy = Math.min(my, Math.max(-my, oy));
  };
  // ctx に、size px 四方の丸の中を描く
  const paint = (ctx, size) => {
    const k = size / V, s = base * z * k, w = bmp.width * s, h = bmp.height * s;
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(bmp, size / 2 - w / 2 + ox * k, size / 2 - h / 2 + oy * k, w, h);
  };
  const draw = () => { clamp(); paint(g, V * dpr); };
  // 大きさを変えるときは、指(またはマウス)の下の点が動かないように
  const zoomTo = (nz, px = V / 2, py = V / 2) => {
    nz = Math.min(5, Math.max(1, nz));
    const r = nz / z;
    ox = (ox - (px - V / 2)) * r + (px - V / 2); oy = (oy - (py - V / 2)) * r + (py - V / 2);
    z = nz; range.value = String(z); draw();
  };
  const at = (e) => { const b = cv.getBoundingClientRect(); return [(e.clientX - b.left) * (V / b.width), (e.clientY - b.top) * (V / b.height)]; };
  const pts = new Map();
  let pinch = null;
  cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, at(e)); if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), z }; } });
  cv.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    const prev = pts.get(e.pointerId), cur = at(e);
    pts.set(e.pointerId, cur);
    if (pts.size === 2 && pinch) {
      const [a, b] = [...pts.values()];
      zoomTo(pinch.z * Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    } else if (pts.size === 1) { ox += cur[0] - prev[0]; oy += cur[1] - prev[1]; draw(); }
  });
  const up = (e) => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', (e) => { e.preventDefault(); const [px, py] = at(e); zoomTo(z * Math.exp(-e.deltaY / 400), px, py); }, { passive: false });
  range.addEventListener('input', () => zoomTo(Number(range.value)));
  draw();
  dlg.showModal();
  const ok = await new Promise((res) => dlg.addEventListener('close', () => res(dlg.returnValue === 'ok'), { once: true }));
  dlg.remove();
  if (!ok) { bmp.close?.(); return null; }
  const out = document.createElement('canvas');
  out.width = out.height = OUT;
  const og = out.getContext('2d');
  og.imageSmoothingQuality = 'high';
  og.fillStyle = '#fff'; og.fillRect(0, 0, OUT, OUT);   // 透明な PNG は白地に
  paint(og, OUT);
  bmp.close?.();
  return new Promise((res, rej) => out.toBlob((b) => (b ? res(b) : rej(new Error('画像を作れませんでした'))), type, 0.88));
}
async function avatarReq(id, method, body) {
  const res = await fetch(`/api/members/${id}/avatar`, { method, body, headers: body ? { 'content-type': 'image/jpeg' } : {} });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `エラー(${res.status})`);
  return data;
}
// 右上のアカウントのボタンに、自分のアイコンを出す
const ACCOUNT_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c1.2-3.5 3.8-5 7-5s5.8 1.5 7 5"/></svg>';
function refreshAccountAvatar() {
  const btn = $('#account-btn');
  if (!btn || !state.ctx) return;
  const url = memberAvatar(state.ctx.me.name);
  btn.classList.toggle('has-img', !!url);
  btn.innerHTML = url ? `<img src="${esc(url)}" alt="">` : ACCOUNT_SVG;
}

function editMember(m) {
  return new Promise((resolve, reject) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'fos-modal';
    dlg.innerHTML = `<form method="dialog" class="fos-form fos-form--modal">
      <h2 class="fos-h2 fos-field--full">${esc(m.name)}さん</h2>
      <label class="fos-field"><span>名前</span><input name="new_name" value="${esc(m.name)}" maxlength="40" required></label>
      <label class="fos-field"><span>続柄</span><input name="relation" value="${esc(m.relation ?? '')}" maxlength="20"></label>
      <label class="fos-field"><span>生年月日(予定日)</span><input name="birth_date" type="date" value="${m.birth_date ?? ''}"></label>
      <label class="fos-field"><span>役割</span><select name="level">${['admin', 'parent', 'child'].map((l) => `<option value="${l}" ${m.level === l ? 'selected' : ''}>${LEVEL_LABEL[l]}</option>`).join('')}</select></label>
      <div class="fos-form__actions fos-field--full"><button class="fos-btn fos-btn--ghost" value="cancel" formnovalidate>やめる</button><button class="fos-btn fos-btn--primary" value="save">保存する</button></div>
    </form>`;
    document.body.appendChild(dlg);
    dlg.showModal();
    dlg.addEventListener('close', async () => {
      const f = dlg.querySelector('form');
      const v = Object.fromEntries(new FormData(f));
      dlg.remove();
      if (dlg.returnValue !== 'save') return resolve();
      try {
        await api('update_member', {
          name: m.name, new_name: v.new_name.trim() !== m.name ? v.new_name.trim() : undefined,
          relation: v.relation.trim(), birth_date: v.birth_date || '',
          role: v.level === 'child' ? 'child' : 'parent', is_admin: v.level === 'admin',
        });
        toast('保存しました'); resolve();
      } catch (err) { reject(err); }
    });
  });
}

// ───────── 家族のコンテキスト ─────────
async function viewContext(main) {
  main.innerHTML = `${pageHead('家族のコンテキスト', '住まい・好み・健康・学校・習慣など。家庭秘書が調べ物や提案をするときに読みます。LINE の会話から気づいたことも、家庭秘書がここに足します', '管理', addBtn('メモ', 'note-box'))}
    <section class="fos-card fos-card--pad" id="note-box" data-sheet hidden>
      <form class="fos-form" id="add-note">
        <label class="fos-field fos-field--full"><span>メモ</span><input name="content" required maxlength="500" placeholder="例: 〇〇市に住んでいる / 陽菜は電車が好き"></label>
        <label class="fos-field"><span>分類</span><select name="category">${['住まい', '好み', '健康', '学校', '習慣', '仕事', 'その他'].map((c) => `<option>${c}</option>`).join('')}</select></label>
        <label class="fos-field"><span>誰について</span><select name="member"><option value="">家族全体</option>${state.ctx.family.map((f) => `<option>${esc(f.name)}</option>`).join('')}</select></label>
        <label class="fos-field"><span>部門</span><select name="department"><option value="">指定なし</option>${deptOptions('')}</select></label>
        <label class="fos-field fos-field--check"><input type="checkbox" name="pinned" value="1"><span>基本情報(いつも読む)</span></label>
        <div class="fos-form__actions"><button class="fos-btn fos-btn--primary">足す</button></div>
      </form>
    </section>
    <div id="notes"></div>`;
  const load = async () => {
    const data = await api('get_family_context', {});
    const groups = {};
    for (const n of data.notes) (groups[n.pinned ? '基本情報' : n.category] ??= []).push(n);
    const order = ['基本情報', ...Object.keys(groups).filter((k) => k !== '基本情報').sort()];
    $('#notes').innerHTML = data.notes.length ? order.filter((k) => groups[k]).map((k) => `
      <div class="fos-sechead"><h2 class="fos-h3">${esc(k)}</h2></div>
      <section class="fos-card fos-card--pad"><ul class="fos-plainlist">${groups[k].map((n) => `<li><div><div class="fos-plainlist__meta">${n.about ? `<span class="fos-badge">${esc(n.about)}</span>` : ''}${n.department ? deptChip(n.department) : ''}</div><p>${esc(n.content)}</p></div>
        <div class="fos-btnrow"><button class="fos-btn fos-btn--ghost fos-btn--sm" data-pin="${n.id}" data-on="${n.pinned}">${n.pinned ? '基本から外す' : '基本にする'}</button><button class="fos-btn fos-btn--ghost fos-btn--sm" data-archive="${n.id}">しまう</button></div></li>`).join('')}</ul></section>`).join('') : `<section class="fos-card">${emptyState('まだメモはありません')}</section>`;
  };
  $('#notes').addEventListener('click', async (e) => {
    const pin = e.target.closest('[data-pin]'), ar = e.target.closest('[data-archive]');
    try {
      if (pin) await api('update_context_note', { id: +pin.dataset.pin, pinned: pin.dataset.on !== '1' });
      else if (ar) await api('update_context_note', { id: +ar.dataset.archive, status: 'archived' });
      else return;
      await load();
    } catch (err) { toast(err.message, true); }
  });
  $('#add-note').onsubmit = async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.target));
    try {
      const r = await api('add_context_note', { content: v.content.trim(), category: v.category, member: v.member || undefined, department: v.department || undefined, pinned: !!v.pinned });
      toast(r.duplicate ? '同じメモがすでにあります' : '足しました'); e.target.reset(); await load();
    } catch (err) { toast(err.message, true); }
  };
  await load();
}

// ───────── 家族会議・書類・申請・ルール ─────────
async function viewMeetings(main) {
  main.innerHTML = `${pageHead('家族会議', '次に話すことと、決めたこと', '共通の機能', addBtn('議題', 'topic-box'))}
    <section class="fos-card fos-card--pad" id="topic-box" data-sheet hidden>
      <form class="fos-form fos-form--inline" id="add-topic"><input name="content" required maxlength="300" placeholder="次の家族会議で話したいこと"><button class="fos-btn fos-btn--primary">議題に足す</button></form>
    </section>
    <section class="fos-card fos-card--pad"><h2 class="fos-h3">次に話すこと</h2><div id="topics"></div></section>
    <section class="fos-card fos-card--pad"><h2 class="fos-h3">決めたこと</h2><div id="decisions"></div></section>`;
  const load = async () => {
    const [topics, decisions] = await Promise.all([api('list_meeting_items', { kind: 'topic' }), api('list_meeting_items', { kind: 'decision', status: 'all' })]);
    $('#topics').innerHTML = topicList(topics);
    $('#decisions').innerHTML = decisions.length ? `<ul class="fos-plainlist">${decisions.map((x) => `<li><div>${deptChip(x.department)}<p>${esc(x.content)}</p></div><span class="fos-muted">${x.held_on ? md(x.held_on) : ''}</span></li>`).join('')}</ul>` : emptyState('まだありません');
  };
  $('#topics').addEventListener('click', async (e) => { const b = e.target.closest('[data-close]'); if (!b) return; try { await api('update_meeting_item', { id: +b.dataset.close, status: 'closed' }); await load(); } catch (err) { toast(err.message, true); } });
  $('#add-topic').onsubmit = async (e) => { e.preventDefault(); const f = e.target; try { await api('add_meeting_item', { kind: 'topic', content: f.content.value.trim() }); f.reset(); toast('議題に足しました'); await load(); } catch (err) { toast(err.message, true); } };
  await load();
}

// 書類のページ(DAM OS の書類の画面と同じ作り)。左に部門の木、右に書類の表。行を押すと、その書類のページ(#/documents/<id>)で中身を見る。
// 1つの書類に PDF・写真などのファイルをいくつか付けられる(本体は R2。src/doc-files.ts)。書類ごとの URL は家庭秘書が LINE に返す
const fileSize = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const extOf = (name) => (/\.([A-Za-z0-9]{1,8})$/.exec(name ?? '')?.[1] ?? '').toLowerCase();
// 拡張子の札(文字と色)。ファイルの無い書類は「控え」
const EXT_ICON = {
  pdf: ['PDF', '#d93025'], doc: ['W', '#2b579a'], docx: ['W', '#2b579a'], xls: ['X', '#217346'], xlsx: ['X', '#217346'],
  ppt: ['P', '#d24726'], pptx: ['P', '#d24726'], txt: ['TXT', '#5b6b82'],
  png: ['IMG', '#8e5cc4'], jpg: ['IMG', '#8e5cc4'], jpeg: ['IMG', '#8e5cc4'], gif: ['IMG', '#8e5cc4'], webp: ['IMG', '#8e5cc4'], heic: ['IMG', '#8e5cc4'], heif: ['IMG', '#8e5cc4'],
};
const extIcon = (name) => { const e = extOf(name); const [l, c] = EXT_ICON[e] ?? [(e || 'FILE').toUpperCase().slice(0, 4), '#5b6b82']; return `<span class="fos-ext" style="--c:${c}" aria-hidden="true">${l}</span>`; };
const docIcon = (d) => (d.files.length ? extIcon(d.files[0].name) : '<span class="fos-ext fos-ext--none" aria-hidden="true">控え</span>');
const FOLDER_ICON = '<svg class="fos-drive__folder" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.6l2 2.2h8.4A1.5 1.5 0 0 1 21 8.7v8.8A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z"/></svg>';
// 有効期限(30日以内・過ぎたものは目立たせる)
const expCell = (d) => (d ? `<span class="${d <= addDays(today(), 30) ? 'is-late' : 'fos-muted'}">${d < today() ? '期限切れ ' : ''}${d.replace(/-/g, '/')}</span>` : '<span class="fos-muted">—</span>');
// fileId を付けると、そのファイル(版)を開いたリンクになる。shared はそのファイルの共有リンク(/d/…。貼るとファイルの名前とサムネが出る)
const docLink = (id, fileId = null) => `${location.origin}/#/documents/${id}${fileId ? `/${fileId}` : ''}`;
async function copyDocLink(id, fileId = null, shared = null) {
  const url = shared || docLink(id, fileId);
  try { await navigator.clipboard.writeText(url); toast('リンクをコピーしました'); }
  catch { await askConfirm(`コピーできなかったので、ここから写してください: ${url}`, '閉じる'); }
}
async function uploadDocFiles(docId, files) {
  for (const f of files) {
    const res = await fetch(`/api/documents/${docId}/files`, { method: 'POST', headers: { 'content-type': f.type || 'application/octet-stream', 'x-file-name': encodeURIComponent(f.name) }, body: f });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${f.name}: ${data.error || `エラー(${res.status})`}`);
    if (data.id) putDocThumb(data.id, f, f.type).catch(() => {});   // 共有リンクのプレビューに出すサムネ(作れなくても上げたファイルはそのまま)
  }
}
// 共有リンクを貼ったときに出すサムネ: PDF は1ページ目、写真はそのものを、幅 600px の JPEG にして上げる
const THUMB_W = 600;
async function makeDocThumb(blob, type) {
  let canvas;
  if (type === 'application/pdf') {
    const lib = await loadPdfjs();
    const doc = await lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), cMapUrl: `${PDFJS}/cmaps/`, cMapPacked: true, standardFontDataUrl: `${PDFJS}/standard_fonts/`, isEvalSupported: false }).promise;
    const page = await doc.getPage(1);
    const vp = page.getViewport({ scale: THUMB_W / page.getViewport({ scale: 1 }).width });
    canvas = document.createElement('canvas'); canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
    const g = canvas.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: g, viewport: vp }).promise;
    doc.destroy();
  } else if (/^image\/(jpeg|png|webp|gif)$/.test(type)) {
    const bmp = await createImageBitmap(blob);
    const r = Math.min(1, THUMB_W / bmp.width);
    canvas = document.createElement('canvas'); canvas.width = Math.round(bmp.width * r); canvas.height = Math.round(bmp.height * r);
    const g = canvas.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(bmp, 0, 0, canvas.width, canvas.height); bmp.close();
  } else return null;
  return new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', 0.8));
}
async function putDocThumb(fileId, blob, type) {
  const thumb = await makeDocThumb(blob, type);
  if (!thumb) return;
  const res = await fetch(`/api/document-files/${fileId}/thumb`, { method: 'PUT', headers: { 'content-type': 'image/jpeg' }, body: thumb });
  if (!res.ok) throw new Error(`サムネ(${res.status})`);
}
const DOC_ACCEPT = 'application/pdf,image/*,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt';
// 絞り込みは、書類のページを出たり入ったりしても覚えておく
const docState = { dept: '', q: '', owner: '', only: '', byExp: false };

async function viewDocuments(main) {
  main.innerHTML = `${pageHead('書類', '保険証券・契約・身分証・学校のプリントなど。部門ごとに分けて、PDF や写真を付けておけます。ファイルは、ここにドラッグしても置けます', '共通の機能')}
    <section class="fos-card fos-drive" id="drive">
      <div class="fos-drive__bar">
        <div class="fos-drive__where">
          <button class="fos-iconbtn fos-drive__treebtn" type="button" id="dr-treebtn" aria-controls="dr-tree" aria-expanded="true" aria-label="部門の一覧を開閉する" title="部門の一覧を開閉する">${svg('M3.5 5h17v14h-17zM9 5v14')}</button>
          <nav class="fos-drive__crumbs" id="dr-crumbs" aria-label="いまの場所"></nav>
        </div>
        <div class="fos-drive__tools">
          <input class="fos-search" id="dr-q" type="search" placeholder="名前・メモで探す" aria-label="名前・メモで探す">
          <select id="dr-owner" class="fos-select--sm" aria-label="誰の書類かで絞る"></select>
          <select id="dr-only" class="fos-select--sm" aria-label="有効期限・ファイルの有無で絞る"></select>
          <details class="fos-drive__up"><summary class="fos-btn fos-btn--primary fos-btn--sm">${svg('M12 16V5M7 10l5-5 5 5M5 19h14')}上げる</summary>
            <div class="fos-drive__menu">
              <label>ファイルを選ぶ<small>1つのファイルを1つの書類にします</small><input type="file" multiple hidden id="dr-files" accept="${DOC_ACCEPT}"></label>
              <button type="button" id="dr-newdoc">書類を足す<small>名前・期限・保管場所を入れて、ファイルは付けても付けなくても</small></button>
            </div></details>
        </div>
      </div>
      <p class="fos-drive__status" id="dr-status" hidden></p>
      <div class="fos-drive__body">
        <nav class="fos-drive__tree" id="dr-tree" aria-label="部門"></nav>
        <div class="fos-drive__list" id="dr-list">${skel('rows', 5)}</div>
      </div>
    </section>`;
  const $d = (s) => main.querySelector(s);
  const setTree = (open) => { $d('#drive').classList.toggle('is-notree', !open); $d('#dr-treebtn').setAttribute('aria-expanded', String(open)); $d('#dr-tree').hidden = !open; };
  try { setTree(localStorage.getItem('fos-drive-tree') !== 'closed'); } catch { setTree(true); }
  $d('#dr-treebtn').onclick = () => {
    const open = $d('#drive').classList.contains('is-notree');
    setTree(open);
    try { localStorage.setItem('fos-drive-tree', open ? 'open' : 'closed'); } catch { /* 覚えられなくてもよい */ }
  };
  $d('#dr-q').value = docState.q;
  let docs = [], busy = false;
  const t = today();
  const depts = (state.ctx?.departments ?? []).map((d) => d.name);
  const paint = () => {
    const s = docState;
    $d('#dr-crumbs').innerHTML = `<a href="#/documents" data-dept="">すべての書類</a>${s.dept ? `<span aria-hidden="true">›</span><strong>${esc(s.dept)}</strong>` : ''}`;
    const owners = [...new Set(docs.map((d) => d.owner).filter(Boolean))];
    $d('#dr-owner').innerHTML = `<option value="">誰の: すべて</option>${owners.map((o) => `<option ${o === s.owner ? 'selected' : ''}>${esc(o)}</option>`).join('')}`;
    const soon = docs.filter((d) => d.expires_on && d.expires_on <= addDays(t, 30)).length;
    $d('#dr-only').innerHTML = [['', '期限: すべて'], ['30', `30日以内に切れる${soon ? `(${soon})` : ''}`], ['90', '90日以内に切れる'], ['exp', '期限のあるもの'], ['nofile', 'ファイルの無い控え']]
      .map(([v, l]) => `<option value="${v}" ${v === s.only ? 'selected' : ''}>${l}</option>`).join('');
    // 木: 部門をフォルダとして並べる(書類のある部門と、いま選んでいる部門)
    const count = (dep) => docs.filter((d) => d.department === dep).length;
    const node = (name, label, n) => `<div class="fos-drive__node ${name === s.dept ? 'is-active' : ''}" data-drop-dept="${esc(name)}"><a href="#/documents" data-dept="${esc(name)}">${FOLDER_ICON}<span>${esc(label)}</span><small>${n}</small></a></div>`;
    $d('#dr-tree').innerHTML = node('', 'すべての書類', docs.length) + `<ul>${depts.filter((n) => count(n) || n === s.dept).map((n) => `<li>${node(n, n, count(n))}</li>`).join('')}</ul>`;
    // 表
    const q = s.q.normalize('NFKC').toLowerCase();
    let rows = docs.filter((d) => (!s.dept || d.department === s.dept) && (!s.owner || d.owner === s.owner)
      && (!q || [d.title, d.notes, d.location, ...d.files.map((f) => f.name)].some((x) => (x ?? '').normalize('NFKC').toLowerCase().includes(q)))
      && (s.only === '30' ? d.expires_on && d.expires_on <= addDays(t, 30) : s.only === '90' ? d.expires_on && d.expires_on <= addDays(t, 90) : s.only === 'exp' ? !!d.expires_on : s.only === 'nofile' ? !d.files.length : true));
    const exp = s.byExp || ['30', '90', 'exp'].includes(s.only);
    rows = exp ? rows.sort((a, b) => (a.expires_on ?? '9').localeCompare(b.expires_on ?? '9') || a.title.localeCompare(b.title, 'ja')) : rows.sort((a, b) => b.id - a.id);
    const deep = !!(s.q || s.owner || s.only);
    const more = `<button type="button" class="fos-iconbtn" aria-label="ほかの操作">${svg('M6 12h.01M12 12h.01M18 12h.01')}</button>`;
    $d('#dr-list').innerHTML = rows.length ? `<div class="fos-table fos-table--drive" role="table">
        <div class="fos-table__head" role="row"><span role="columnheader">名前</span><span role="columnheader">部門</span><span role="columnheader"><button type="button" class="fos-drive__sort ${exp ? 'is-on' : ''}" id="dr-byexp" aria-pressed="${exp}" title="有効期限の近い順に並べる">有効期限${exp ? ' ↑' : ''}</button></span><span role="columnheader">ファイル</span><span role="columnheader"></span></div>
        ${rows.map((d) => `<div class="fos-table__row" role="row" data-doc="${d.id}" data-drop-doc="${d.id}">
          <span role="cell" class="fos-drive__name">${docIcon(d)}<span><b>${esc(d.title)}</b>${[d.owner, d.location ? `保管: ${d.location}` : ''].filter(Boolean).length ? `<small class="fos-muted">${esc([d.owner, d.location ? `保管: ${d.location}` : ''].filter(Boolean).join(' · '))}</small>` : ''}<small class="fos-drive__mexp">${d.expires_on ? expCell(d.expires_on) : ''}</small></span></span>
          <span role="cell">${deptChip(d.department)}</span><span role="cell">${expCell(d.expires_on)}</span>
          <span role="cell" class="fos-muted">${d.files.length ? `${d.files.length > 1 ? `${d.files.length}件 · ` : ''}${fileSize(d.files.reduce((n, f) => n + f.size, 0))}` : 'ファイルなし'}</span>
          <span role="cell" data-more="${d.id}">${more}</span></div>`).join('')}
      </div>` : emptyState(deep ? '条件に合う書類はありません' : docs.length ? 'この部門には書類がありません。ファイルをここにドラッグするか、「上げる」から足してください' : '書類はまだありません。ファイルをここにドラッグするか、「上げる」から足してください');
  };
  const load = async () => { docs = await api('list_documents', {}); paint(); };
  const status = (text) => { const el = $d('#dr-status'); if (!el) return; el.hidden = !text; el.textContent = text ?? ''; };
  // ファイルを書類にする(1つのファイル = 1つの書類。名前はファイル名から拡張子を除いたもの)。into があれば、その書類に付け足す
  const upload = async (files, into = null) => {
    if (!files.length) return;
    if (busy) { toast('いま上げているものが終わってから、もう一度お願いします', true); return; }
    busy = true;
    const errs = [];
    try {
      for (const [i, f] of files.entries()) {
        status(`${i + 1} / ${files.length} 件を上げています…`);
        try {
          const id = into ?? (await api('add_document', { title: f.name.replace(/\.[^.]+$/, '') || f.name, department: docState.dept || '暮らし' })).id;
          try { await uploadDocFiles(id, [f]); }
          catch (err) { if (!into) await api('update_document', { id, delete: true }).catch(() => {}); throw err; }   // 付けられなかったら、作った書類も消す
        } catch (err) { errs.push(err.message); }
      }
      if (errs.length) { toast(`${files.length - errs.length} 件を置きました。${errs.length} 件は置けませんでした`, true); await askConfirm(errs.join(' / '), '閉じる'); }
      else toast(into ? 'ファイルを付けました' : `${files.length} 件を書類にしました`);
    } finally { busy = false; status(''); await load().catch(() => {}); }
  };
  const docMenu = async (id) => {
    const d = docs.find((x) => x.id === id); if (!d) return;
    const v = await askChoice(`「${d.title}」`, [{ value: 'open', label: '開く', primary: true }, { value: 'link', label: 'リンクをコピー' }, { value: 'del', label: '消す', danger: true }]);
    if (v === 'open') location.hash = `#/documents/${id}`;
    else if (v === 'link') { const f = d.files.at(-1); await copyDocLink(id, f?.id, f?.url); }
    else if (v === 'del') {
      if (!await askConfirm(`「${d.title}」を消しますか？付いているファイル${d.files.length ? `(${d.files.length}件)` : ''}も消え、元に戻せません`)) return;
      await api('update_document', { id, delete: true }); toast('消しました'); await load();
    }
  };
  main.onclick = async (e) => {
    const dep = e.target.closest('[data-dept]');
    if (dep) { e.preventDefault(); docState.dept = dep.dataset.dept; paint(); return; }
    try {
      if (e.target.closest('#dr-byexp')) { docState.byExp = !docState.byExp; paint(); return; }
      if (e.target.closest('#dr-newdoc')) { $d('.fos-drive__up').open = false; if (await documentDialog(docState.dept)) await load(); return; }
      const m = e.target.closest('[data-more]');
      if (m) { await docMenu(+m.dataset.more); return; }
      const row = e.target.closest('[data-doc]');
      if (row) location.hash = `#/documents/${row.dataset.doc}`;
    } catch (err) { toast(err.message, true); }
  };
  let qTimer = null;
  $d('#dr-q').oninput = (e) => { clearTimeout(qTimer); qTimer = setTimeout(() => { docState.q = e.target.value.trim(); paint(); }, 200); };
  $d('#dr-owner').onchange = (e) => { docState.owner = e.target.value; paint(); };
  $d('#dr-only').onchange = (e) => { docState.only = e.target.value; paint(); };
  $d('#dr-files').onchange = (e) => { const fs = [...e.target.files]; e.target.value = ''; $d('.fos-drive__up').open = false; upload(fs); };
  // ドラッグ: 書類の行に落とすとその書類に付け足す。ほかに落とすと、ファイルごとに書類にする(部門の木に落とせば、その部門に)
  const box = $d('#drive');
  const clearOver = () => box.querySelectorAll('.is-over').forEach((x) => x.classList.remove('is-over'));
  box.addEventListener('dragover', (e) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault(); clearOver();
    (e.target.closest('[data-drop-doc], [data-drop-dept]') ?? $d('#dr-list')).classList.add('is-over');
  });
  box.addEventListener('dragleave', (e) => { if (!box.contains(e.relatedTarget)) clearOver(); });
  box.addEventListener('drop', async (e) => {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault(); clearOver();
    const files = [...e.dataTransfer.files];
    const doc = e.target.closest('[data-drop-doc]'), dep = e.target.closest('[data-drop-dept]');
    if (dep) { docState.dept = dep.dataset.dropDept; paint(); }
    await upload(files, doc ? +doc.dataset.dropDoc : null);
  });
  await load();
}

// 書類1つのページ(#/documents/<id>)。左にファイルの中身(PDF・写真はそのまま見られる)、右に書類の情報とファイルの一覧。
// 家庭秘書が LINE に返すのはこのページの URL
// PDF: パソコンはブラウザの PDF の画面でそのまま見せる。スマホ(Android の Chrome は埋め込めず、iPhone は1ページ目しか出ない)は、
// pdf.js(public/vendor。家族OS の中から読む)でページを絵にして縦に並べる
const PDFJS = '/vendor/pdfjs-4.10.38';
const nativePdf = () => navigator.pdfViewerEnabled !== false && !matchMedia('(pointer: coarse)').matches;
let pdfjsLib = null;
async function loadPdfjs() {
  if (!pdfjsLib) { const lib = await import(`${PDFJS}/pdf.min.mjs`); lib.GlobalWorkerOptions.workerSrc = `${PDFJS}/pdf.worker.min.mjs`; pdfjsLib = lib; }
  return pdfjsLib;
}
async function renderPdf(box, url, maxPages = 50) {
  const doc = await (await loadPdfjs()).getDocument({ url, cMapUrl: `${PDFJS}/cmaps/`, cMapPacked: true, standardFontDataUrl: `${PDFJS}/standard_fonts/`, isEvalSupported: false }).promise;
  box.innerHTML = '<div class="fos-preview__pages"></div>';
  const wrap = box.firstChild;
  const width = Math.max(wrap.clientWidth - 16, 200);
  const n = Math.min(doc.numPages, maxPages);
  for (let i = 1; i <= n; i++) {
    if (!wrap.isConnected) return;   // ほかの画面に移った
    const page = await doc.getPage(i);
    const scale = (width / page.getViewport({ scale: 1 }).width) * Math.min(window.devicePixelRatio || 1, 2);
    const vp = page.getViewport({ scale });
    const c = document.createElement('canvas');
    c.className = 'fos-preview__page'; c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
    c.setAttribute('role', 'img'); c.setAttribute('aria-label', `${i}ページ目`);
    wrap.append(c);
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
  }
  if (doc.numPages > n) wrap.insertAdjacentHTML('beforeend', `<p class="fos-muted fos-preview__more">ここまで ${n} ページ(全部で ${doc.numPages} ページ)。続きは「ダウンロード」から開いてください</p>`);
}
async function viewDocument(main, id, fileId = null) {
  const d = (await api('list_documents', {})).find((x) => x.id === id);
  if (!d) { main.innerHTML = `${pageHead('書類', '', '共通の機能')}<section class="fos-card">${emptyState('この書類は見つかりませんでした。消されたかもしれません')}<p class="fos-drive__back"><a class="fos-btn fos-btn--ghost fos-btn--sm" href="#/documents">書類の一覧へ</a></p></section>`; return; }
  // ファイルを指さずに開いたときは、いちばん新しく付けたファイル(最新の版)を見せる
  const cur = d.files.find((f) => f.id === fileId) ?? d.files.at(-1) ?? null;
  document.title = `${cur?.name ?? d.title} - ${appName()}`;
  const url = cur ? `/api/document-files/${cur.id}` : '';
  const ext = cur ? extOf(cur.name) : '';
  const box = document.createElement('div');
  box.className = `fos-preview fos-preview--page ${cur ? '' : 'is-nofile'}`;
  box.innerHTML = `<div class="fos-preview__head"><a class="fos-iconbtn" href="#/documents" data-pv-back aria-label="書類の一覧へ戻る">${svg('M15 6l-6 6 6 6')}</a>${cur ? extIcon(cur.name) : docIcon(d)}
      <div class="fos-preview__name"><strong>${esc(d.title)}</strong><small class="fos-muted">${esc([d.department, d.owner, cur ? `${cur.name} · ${fileSize(cur.size)}` : 'ファイルなし(控えだけ)'].filter(Boolean).join(' · '))}</small></div>
      <button type="button" class="fos-btn fos-btn--ghost fos-btn--sm" data-pv-link>リンクをコピー</button>
      ${cur ? `<a class="fos-btn fos-btn--ghost fos-btn--sm" href="${url}?download=1">ダウンロード</a>` : ''}</div>
    <div class="fos-preview__main">
      <div class="fos-preview__body">${cur ? `<div class="fos-skel-pad">${skel('lines', 6)}</div>` : `<div class="fos-preview__none"><p><b>この書類には、ファイルがありません</b></p><p class="fos-muted">${d.location ? `保管場所: ${esc(d.location)}` : '紙の原本だけのもの・これから届くものを、控えとして置いています'}</p>
        <label class="fos-btn fos-btn--primary">${svg('M12 16V5M7 10l5-5 5 5M5 19h14')}ファイルを付ける<input type="file" multiple hidden data-pv-attach accept="${DOC_ACCEPT}"></label></div>`}</div>
      <aside class="fos-preview__side">
        ${d.files.length ? `<div class="fos-preview__files"><h3 class="fos-panel__h">ファイル(${d.files.length})</h3><ul>${d.files.map((f) => `<li class="${f.id === cur?.id ? 'is-active' : ''}"><a href="#/documents/${d.id}/${f.id}">${extIcon(f.name)}<span>${esc(f.name)}</span><small>${fileSize(f.size)}</small></a><button type="button" class="fos-iconbtn fos-iconbtn--sm" data-file-del="${f.id}" data-name="${esc(f.name)}" aria-label="「${esc(f.name)}」を外す">${svg('M6 6l12 12M18 6 6 18')}</button></li>`).join('')}</ul>
          <label class="fos-btn fos-btn--ghost fos-btn--sm">${svg('M12 5v14M5 12h14')}ファイルを付け足す<input type="file" multiple hidden data-pv-attach accept="${DOC_ACCEPT}"></label></div>` : ''}
        <form class="fos-preview__meta fos-form" data-pv-meta>
          <h3 class="fos-panel__h fos-field--full">書類の情報</h3>
          <label class="fos-field fos-field--full"><span>名前</span><input name="title" required maxlength="200" value="${esc(d.title)}"></label>
          <label class="fos-field fos-field--full"><span>部門</span><select name="department">${deptOptions(d.department)}</select></label>
          <label class="fos-field fos-field--full"><span>誰の</span><select name="owner">${memberOptions(d.owner ?? '').replace('担当なし', '決めない')}</select></label>
          <label class="fos-field fos-field--full"><span>有効期限</span><input name="expires_on" type="date" value="${esc(d.expires_on ?? '')}"></label>
          <label class="fos-field fos-field--full"><span>保管場所</span><input name="location" maxlength="200" value="${esc(d.location ?? '')}" placeholder="例: 書斎の引き出し"></label>
          <label class="fos-field fos-field--full"><span>メモ</span><textarea name="notes" rows="3" maxlength="1000">${esc(d.notes ?? '')}</textarea></label>
          <div class="fos-field--full fos-preview__save"><button class="fos-btn fos-btn--primary fos-btn--sm" disabled>保存</button><button type="button" class="fos-btn fos-btn--ghost fos-btn--sm fos-btn--danger" data-pv-del>この書類を消す</button></div>
        </form>
      </aside>
    </div>`;
  main.replaceChildren(box);
  const reload = () => viewDocument(main, id, cur?.id ?? null);
  box.querySelector('[data-pv-link]').onclick = () => copyDocLink(d.id, cur?.id, cur?.url);
  // サムネがまだないファイル(LINE や家庭秘書が付けたもの)は、開いたときに作って上げる
  if (cur && !cur.has_thumb && /^(application\/pdf|image\/(jpeg|png|webp|gif))$/.test(cur.content_type)) {
    fetch(url).then((r) => (r.ok ? r.blob() : null)).then((b) => b && putDocThumb(cur.id, b, cur.content_type)).catch(() => {});
  }
  // 情報を直す(変えた項目だけ送る)
  const form = box.querySelector('[data-pv-meta]'), saveBtn = form.querySelector('button');
  form.addEventListener('input', () => { saveBtn.disabled = false; });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(form));
    const was = { title: d.title, department: d.department, owner: d.owner ?? '', expires_on: d.expires_on ?? '', location: d.location ?? '', notes: d.notes ?? '' };
    const args = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x).trim()]).filter(([k, x]) => x !== was[k]).map(([k, x]) => [k, x === '' && k !== 'title' ? null : x]));
    saveBtn.disabled = true;
    if (!Object.keys(args).length) { toast('変えたところはありません'); return; }
    if ('owner' in args && args.owner == null) args.owner = '';
    try { await api('update_document', { id: d.id, ...args }); toast('保存しました'); await reload(); }
    catch (err) { saveBtn.disabled = false; toast(err.message, true); }
  });
  box.addEventListener('change', async (e) => {
    const inp = e.target.closest('[data-pv-attach]'); if (!inp?.files.length) return;
    const fs = [...inp.files]; inp.value = '';
    toast('ファイルを上げています…');
    try { await uploadDocFiles(d.id, fs); toast('ファイルを付けました'); await reload(); } catch (err) { toast(err.message, true); }
  });
  box.addEventListener('click', async (e) => {
    const fdel = e.target.closest('[data-file-del]'), del = e.target.closest('[data-pv-del]');
    try {
      if (fdel) {
        if (!await askConfirm(`「${fdel.dataset.name}」を外しますか？ファイルは消え、元に戻せません`)) return;
        await apiJSON('DELETE', `/api/document-files/${fdel.dataset.fileDel}`); toast('外しました');
        if (+fdel.dataset.fileDel === cur?.id) location.hash = `#/documents/${d.id}`; else await reload();
      } else if (del) {
        if (!await askConfirm(`「${d.title}」を消しますか？付いているファイル${d.files.length ? `(${d.files.length}件)` : ''}も消え、元に戻せません`)) return;
        await api('update_document', { id: d.id, delete: true }); toast('消しました'); location.hash = '#/documents';
      }
    } catch (err) { toast(err.message, true); }
  });
  if (!cur) return;
  const body = box.querySelector('.fos-preview__body');
  (async () => {
    if (ext === 'pdf' && nativePdf()) body.innerHTML = `<iframe class="fos-preview__frame" src="${url}" title="${esc(cur.name)}"></iframe>`;
    else if (ext === 'pdf') await renderPdf(body, url);
    else if (['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext)) body.innerHTML = `<img class="fos-preview__img" src="${url}" alt="${esc(cur.name)}">`;
    else if (ext === 'txt') { const r = await fetch(url); if (!r.ok) throw new Error(`読めませんでした(${r.status})`); const pre = document.createElement('pre'); pre.className = 'fos-preview__pre'; pre.textContent = (await r.text()).slice(0, 400000); body.replaceChildren(pre); }
    else body.innerHTML = `<div class="fos-preview__none"><p class="fos-muted">この種類のファイルは、ここでは表示できません。「ダウンロード」から開いてください</p></div>`;
  })().catch((err) => { body.innerHTML = `<div class="fos-notice fos-notice--error">${esc(err.message)}</div>`; });
}

// 書類を足す画面。ファイルもいっしょに付けられる
function documentDialog(dept = '') {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'fos-modal fos-modal--wide';
    dlg.innerHTML = `<form method="dialog" class="fos-form fos-form--modal">
      <h2 class="fos-h3 fos-field--full">書類を足す</h2>
      <label class="fos-field fos-field--full"><span>書類の名前</span><input name="title" required maxlength="200" placeholder="例: 生命保険の保険証券 / 賃貸の契約書 / 陽菜のパスポート"></label>
      <label class="fos-field"><span>部門</span><select name="department">${deptOptions(dept || '暮らし')}</select></label>
      <label class="fos-field"><span>誰の</span><select name="owner">${memberOptions('')}</select></label>
      <label class="fos-field"><span>有効期限</span><input name="expires_on" type="date"></label>
      <label class="fos-field"><span>保管場所</span><input name="location" maxlength="200" placeholder="例: 書斎の引き出し"></label>
      <label class="fos-field fos-field--full"><span>メモ</span><textarea name="notes" rows="2" maxlength="1000"></textarea></label>
      <label class="fos-field fos-field--full"><span>ファイル(PDF・写真など。あとからでも付けられます)</span><input name="files" type="file" multiple accept="application/pdf,image/*,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt"></label>
      <div class="fos-form__actions fos-field--full"><button class="fos-btn fos-btn--ghost" value="cancel" formnovalidate>やめる</button><button class="fos-btn fos-btn--primary" value="ok">足す</button></div>
    </form>`;
    document.body.appendChild(dlg);
    const f = dlg.querySelector('form');
    dlg.showModal();
    f.addEventListener('submit', async (e) => {
      if (e.submitter?.value === 'cancel') return;
      e.preventDefault();
      const d = Object.fromEntries([...new FormData(f)].filter(([k, v]) => k !== 'files' && v !== ''));
      try {
        const r = await api('add_document', { ...d, title: d.title.trim() });
        if (f.files.files.length) { toast('ファイルを上げています…'); await uploadDocFiles(r.id, [...f.files.files]); }
        toast('書類を足しました'); dlg.close('ok');
      } catch (err) { toast(err.message, true); }
    });
    dlg.addEventListener('close', () => { dlg.remove(); resolve(dlg.returnValue === 'ok'); });
  });
}

async function viewRequests(main) {
  main.innerHTML = `${pageHead('申請', 'お小遣い・買い物・外泊などの相談', '共通の機能', addBtn('申請する', 'req-box'))}
    <section class="fos-card fos-card--pad" id="req-box" data-sheet hidden>
      <form class="fos-form" id="add-req">
        <label class="fos-field fos-field--wide"><span>申請すること</span><input name="title" required maxlength="200" placeholder="例: ゲームソフトを買いたい"></label>
        <label class="fos-field"><span>部門</span><select name="department">${(state.ctx.departments ?? []).map((d) => `<option ${d.name === '家計' ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></label>
        <label class="fos-field"><span>金額(円)</span><input name="amount" type="number" min="0" step="1"></label>
        <label class="fos-field fos-field--wide"><span>理由</span><input name="note" maxlength="300"></label>
        <div class="fos-form__actions"><button class="fos-btn fos-btn--primary">申請する</button></div>
      </form>
    </section>
    <section class="fos-card fos-card--pad"><div class="fos-seg" id="req-status"><button class="is-active" data-v="pending">承認待ち</button><button data-v="all">すべて</button></div><div id="reqs"></div></section>`;
  let status = 'pending';
  const label = { pending: '承認待ち', approved: '承認', rejected: '却下', withdrawn: '取り下げ' };
  const load = async () => {
    const rows = await api('list_requests', { status });
    $('#reqs').innerHTML = rows.length ? `<ul class="fos-plainlist">${rows.map((r) => `<li><div><div class="fos-plainlist__meta">${deptChip(r.department)}<span class="fos-badge fos-badge--${r.status}">${label[r.status]}</span><span class="fos-muted">${esc(r.requester)}さん</span></div><p>${esc(r.title)}${r.amount != null ? `(${yen(r.amount)})` : ''}</p>${r.note ? `<p class="fos-muted">${esc(r.note)}</p>` : ''}</div>
      ${r.status === 'pending' ? (state.isParent && r.requester !== state.ctx.me.name
        ? `<div class="fos-btnrow"><button class="fos-btn fos-btn--primary fos-btn--sm" data-decide="approved" data-id="${r.id}">承認</button><button class="fos-btn fos-btn--ghost fos-btn--sm" data-decide="rejected" data-id="${r.id}">却下</button></div>`
        : r.requester === state.ctx.me.name ? `<button class="fos-btn fos-btn--ghost fos-btn--sm" data-decide="withdrawn" data-id="${r.id}">取り下げ</button>` : '') : ''}</li>`).join('')}</ul>` : emptyState('申請はありません');
  };
  $('#req-status').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; $('#req-status').querySelectorAll('button').forEach((x) => x.classList.toggle('is-active', x === b)); status = b.dataset.v; load(); });
  $('#reqs').addEventListener('click', async (e) => { const b = e.target.closest('[data-decide]'); if (!b) return; b.disabled = true; try { await api('decide_request', { id: +b.dataset.id, decision: b.dataset.decide }); toast('記録しました'); await load(); } catch (err) { b.disabled = false; toast(err.message, true); } });
  $('#add-req').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target; const v = Object.fromEntries(new FormData(f));
    const args = { title: v.title.trim(), department: v.department };
    if (v.amount) args.amount = Number(v.amount);
    if (v.note) args.note = v.note.trim();
    try { await api('add_request', args); f.reset(); toast('申請しました'); await load(); } catch (err) { toast(err.message, true); }
  };
  await load();
}

// open: 開いてすぐ出すメール(通知から #/mail/<id> で来たとき)
async function viewMail(main, open = null) {
  main.innerHTML = `${pageHead('メール', '家族メールに届いたメール。支払い・期限・更新などは「要対応」になります', '共通の機能', '<button class="fos-btn fos-btn--ghost fos-btn--sm" type="button" id="mail-send">送る</button><button class="fos-btn fos-btn--ghost fos-btn--sm" type="button" id="mail-poppins">ポピンズ</button>')}
    <div id="mail-poppins-notice"></div>
    <section class="fos-card fos-card--pad"><div class="fos-seg" id="mail-filter">
      <button class="is-active" data-v="new">未処理</button><button data-v="action">要対応</button><button data-v="all">すべて</button></div></section>
    <section class="fos-card" id="mails"></section>`;
  let filter = 'new', openId = null;
  const load = async () => {
    const args = filter === 'action' ? { needs_action: true } : { status: filter };
    const rows = await api('list_mails', { ...args, limit: 100 });
    $('#mails').innerHTML = rows.length ? rows.map((m) => `
      <button class="fos-mailrow${m.id === openId ? ' is-open' : ''}" type="button" data-open="${m.id}">
        ${avatar(m.department)}
        <span class="fos-mailrow__main">
          <span class="fos-mailrow__top"><strong>${esc(m.service || m.from_name || m.from_address)}</strong>${m.needs_action && m.status === 'new' ? '<span class="fos-badge fos-badge--pending">要対応</span>' : ''}${m.task_id ? '<span class="fos-badge fos-badge--done">タスクにした</span>' : m.status === 'done' ? '<span class="fos-badge fos-badge--done">処理済み</span>' : ''}<span class="fos-mailrow__when">${ago(mailTime(m.received_at))}</span></span>
          <span class="fos-mailrow__subj">${esc(m.subject || '(件名なし)')}</span>
          <span class="fos-mailrow__snip">${esc(m.snippet || '')}</span>
        </span>
      </button>`).join('') : emptyState('メールはありません');
  };
  $('#mail-filter').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; $('#mail-filter').querySelectorAll('button').forEach((x) => x.classList.toggle('is-active', x === b)); filter = b.dataset.v; load(); });
  const mark = () => $('#mails')?.querySelectorAll('[data-open]').forEach((r) => r.classList.toggle('is-open', +r.dataset.open === openId));
  const show = (id) => {
    openId = id; mark();
    openMailSheet(id, { onChange: load, onClose: () => { openId = null; mark(); if (location.hash === `#/mail/${id}`) history.replaceState(null, '', '#/mail'); } });
  };
  $('#mails').addEventListener('click', (e) => { const b = e.target.closest('[data-open]'); if (b) show(+b.dataset.open); });
  // ポピンズにログインできなくなっていたら、上に出す
  const notice = async () => {
    const p = await apiJSON('GET', '/api/poppins').catch(() => null);
    const box = $('#mail-poppins-notice'); if (!box) return;
    box.innerHTML = p?.account?.login_error ? `<div class="fos-notice fos-notice--error">ポピンズにログインできませんでした(${esc(p.account.login_error)})。<a href="#/mail/poppins">ID とパスワードを入れ直す</a></div>` : '';
  };
  $('#mail-poppins').addEventListener('click', () => openPoppinsSheet(notice));
  $('#mail-send').addEventListener('click', () => openSendMailSheet());
  if (open) show(open);
  await Promise.all([load(), notice()]);
}

// ───────── 家族のアドレスからメールを送る(親だけ。src/mail-send.ts)。空メールで登録する配信サービスなどに ─────────
async function openSendMailSheet() {
  const dlg = document.createElement('dialog');
  dlg.className = 'fos-modal fos-sheet';
  dlg.setAttribute('aria-label', 'メールを送る');
  document.body.appendChild(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.closest('[data-close]')) dlg.close(); });
  const sentList = async () => {
    const rows = await api('list_sent_mails', { limit: 5 }).catch(() => []);
    const box = $('#sm-sent', dlg); if (!box) return;
    box.innerHTML = rows.length ? `<h3 class="fos-panel__h">送ったメール</h3><ul class="fos-insight__links">${rows.map((x) => `<li>${md(jstDay(x.created_at))} ${esc(x.to)}${x.subject ? ` · ${esc(x.subject)}` : ' · (件名なし)'} ${x.status === 'sent' ? '' : `<span class="fos-badge fos-badge--pending">送れませんでした</span> <span class="fos-muted">${esc(x.error ?? '')}</span>`}</li>`).join('')}</ul>` : '';
  };
  dlg.innerHTML = `
    <div class="fos-cardhead"><h2 class="fos-h3">メールを送る</h2><button class="fos-iconbtn" type="button" data-close aria-label="閉じる">${svg('M6 6l12 12M18 6 6 18')}</button></div>
    <p class="fos-muted">家族のアドレスから送ります。空メールで登録するサービスは、件名と本文を空のまま送れます。返信はこのメールの一覧に届きます。</p>
    <form class="fos-form" id="sm-form">
      <label class="fos-field fos-field--full"><span>宛先</span><input name="to" type="email" required maxlength="254" autocomplete="off" placeholder="例: touroku@example.jp"></label>
      <label class="fos-field fos-field--full"><span>件名</span><input name="subject" maxlength="200" placeholder="空でもよい"></label>
      <label class="fos-field fos-field--full"><span>本文</span><textarea name="body" rows="4" maxlength="5000" placeholder="空でもよい"></textarea></label>
      <div class="fos-notice fos-notice--error" id="sm-err" hidden></div>
      <div class="fos-form__actions"><button class="fos-btn fos-btn--primary">送る</button></div>
    </form>
    <div id="sm-sent"></div>`;
  dlg.showModal();
  sentList();
  $('#sm-form', dlg).onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target, btn = f.querySelector('.fos-btn--primary'), err = $('#sm-err', dlg);
    const to = f.to.value.trim(), subject = f.subject.value.trim(), body = f.body.value;
    if (!await askConfirm(`${to} に${subject || body.trim() ? '' : '空メールを'}送ります。送ったメールは取り消せません。よろしいですか？`, '送る')) return;
    btn.disabled = true; err.hidden = true;
    try {
      await api('send_mail', { to, subject, body, confirmed: true });
      toast('送りました。返信はメールの一覧に届きます');
      f.reset(); await sentList();
    } catch (x) { err.textContent = x.message; err.hidden = false; }   // シートの裏に隠れないよう、シートの中に出す
    btn.disabled = false;
  };
}

// ───────── 保育園(ポピンズ)のログイン。メモリーのメールが届いたら、家族OSが読みに行く(親だけ。src/poppins.ts) ─────────
const NURSERY_STATUS = { pending: ['まだ読んでいません', 'pending'], saved: ['読みました', 'done'], failed: ['読めませんでした', 'pending'] };
async function openPoppinsSheet(after) {
  const dlg = document.createElement('dialog');
  dlg.className = 'fos-modal fos-sheet';
  dlg.setAttribute('aria-label', 'ポピンズ');
  dlg.innerHTML = `<div class="fos-skel-pad">${skel('lines', 5)}</div>`;
  document.body.appendChild(dlg);
  dlg.addEventListener('close', () => { dlg.remove(); if (location.hash === '#/mail/poppins') history.replaceState(null, '', '#/mail'); after?.(); });
  dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.closest('[data-close]')) dlg.close(); });
  dlg.showModal();
  const paint = async () => {
    let p;
    try { p = await apiJSON('GET', '/api/poppins'); } catch (err) { dlg.innerHTML = `<div class="fos-notice fos-notice--error">${esc(err.message)}</div>`; return; }
    if (!dlg.open) return;
    const a = p.account;
    const state = !p.key_ready ? '<div class="fos-notice fos-notice--error">暗号の鍵(CREDENTIALS_KEY)がまだないので、入れられません。管理者が Cloudflare に入れると使えます</div>'
      : a?.login_error ? `<div class="fos-notice fos-notice--error">ログインできませんでした(${esc(a.login_error)})。パスワードを変えたときは、入れ直してください。入れ直すと、届いていたメモリーを読み直します</div>`
      : a ? `<p class="fos-muted">${esc(a.updated_by ?? '')}さんが ${md(jstDay(a.updated_at))} に入れました${a.last_ok_at ? `。最後にログインできたのは ${md(jstDay(a.last_ok_at))}` : ''}</p>` : '';
    const rows = p.memories.map((x) => { const [label, tone] = NURSERY_STATUS[x.status] ?? [x.status, 'pending']; return `<li>${x.day ? md(x.day) : '日付不明'}${x.child ? ` ${esc(x.child)}` : ''} <span class="fos-badge fos-badge--${tone}">${label}</span>${x.error && x.status !== 'saved' ? ` <span class="fos-muted">${esc(x.error)}</span>` : ''}</li>`; }).join('');
    dlg.innerHTML = `
      <div class="fos-cardhead"><h2 class="fos-h3">ポピンズ</h2><button class="fos-iconbtn" type="button" data-close aria-label="閉じる">${svg('M6 6l12 12M18 6 6 18')}</button></div>
      <p class="fos-muted">「ポピンズメモリー」のメールが届いたら、家族OSがこの ID とパスワードでマイページにログインして、その日の様子を読みます。パスワードは暗号にしてしまい、画面には出しません。</p>
      ${state}
      <form class="fos-form" id="pp-form">
        <label class="fos-field fos-field--full"><span>ID</span><input name="user_id" maxlength="20" autocomplete="off" required value="${esc(a?.user_id ?? '')}"></label>
        <label class="fos-field fos-field--full"><span>パスワード</span><input name="password" type="password" autocomplete="new-password" maxlength="128" placeholder="${a ? '設定済み。変えるときだけ入れる' : ''}" ${a ? '' : 'required'}></label>
        <div class="fos-notice fos-notice--error" id="pp-err" hidden></div>
        <div class="fos-form__actions">${a ? '<button class="fos-btn fos-btn--ghost" type="button" id="pp-clear">消す</button>' : ''}<button class="fos-btn fos-btn--primary" ${p.key_ready ? '' : 'disabled'}>ログインを試して保存</button></div>
      </form>
      ${rows ? `<h3 class="fos-panel__h">届いたメモリー</h3><ul class="fos-insight__links">${rows}</ul>${p.memories.some((x) => x.status === 'failed') ? '<div class="fos-btnrow"><button class="fos-btn fos-btn--ghost fos-btn--sm" type="button" id="pp-retry">読めなかったものを読み直す</button></div>' : ''}` : ''}`;
    $('#pp-form', dlg).onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target, btn = f.querySelector('.fos-btn--primary');
      btn.disabled = true; btn.textContent = 'ログインしています…';
      try {
        const r = await apiJSON('POST', '/api/poppins', { user_id: f.user_id.value.trim(), password: f.password.value });
        toast(r.saved ? `ログインできました。メモリーを${r.saved}件読みました` : 'ログインできました。保存しました');
        await paint();
      } catch (err) { const box = $('#pp-err', dlg); box.textContent = err.message; box.hidden = false; btn.disabled = false; btn.textContent = 'ログインを試して保存'; }   // シートの裏に隠れないよう、シートの中に出す
    };
    $('#pp-clear', dlg)?.addEventListener('click', async () => {
      if (!(await askConfirm('ポピンズの ID とパスワードを消しますか？消すと、メモリーのメールが届いても読みに行きません'))) return;
      try { await apiJSON('POST', '/api/poppins', { clear: true }); toast('消しました'); await paint(); } catch (err) { toast(err.message, true); }
    });
    $('#pp-retry', dlg)?.addEventListener('click', async () => {
      try { const r = await apiJSON('POST', '/api/poppins/retry', {}); toast(r.saved ? `${r.saved}件読みました` : `読めませんでした${r.skipped ? `(${r.skipped})` : ''}`, !r.saved); await paint(); } catch (err) { toast(err.message, true); }
    });
  };
  await paint();
}
// 受け取った時刻を Date で読める形に(isoUtc と同じ)
const mailTime = (s) => (s.includes('T') ? s : `${s.replace(' ', 'T')}Z`);
// メールの本文: 改行はそのまま、URL は押せるように。空行が続くところは1つにまとめる
// URL は短くせず全部出す(どこへ行くリンクか、押す前に確かめられるように)
const mailBody = (t) => esc(String(t ?? '').replace(/\r\n?/g, '\n').replace(/[ \t　]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim())
  .replace(/https:\/\/[!#-&*-;=?-~]+/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
// ───────── メールを開く(育児記録の「記録する」と同じシート。スマホでは下から出る) ─────────
async function openMailSheet(id, { onChange, onClose } = {}) {
  const dlg = document.createElement('dialog');
  dlg.className = 'fos-modal fos-modal--wide fos-sheet fos-mailview';
  dlg.setAttribute('aria-label', 'メール');
  dlg.innerHTML = `<div class="fos-skel-pad">${skel('lines', 6)}</div>`;
  document.body.appendChild(dlg);
  dlg.addEventListener('close', () => { dlg.remove(); onClose?.(); });
  dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.closest('[data-close]')) dlg.close(); });
  dlg.showModal();
  let m;
  try { m = await api('get_mail', { id }); } catch (err) { dlg.innerHTML = `<div class="fos-notice fos-notice--error">${esc(err.message)}</div>`; return; }
  if (!dlg.open) return;
  const at = new Date(mailTime(m.received_at)).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' });
  dlg.innerHTML = `
    <div class="fos-cardhead"><span class="fos-muted">${deptChip(m.department)}</span><button class="fos-iconbtn" type="button" data-close aria-label="閉じる">${svg('M6 6l12 12M18 6 6 18')}</button></div>
    <h2 class="fos-h3 fos-mailview__subj">${esc(m.subject || '(件名なし)')}</h2>
    <div class="fos-mailview__from">
      ${avatar(m.department)}
      <div class="fos-mailview__who"><div><strong>${esc(m.from_name || m.service || m.from_address)}</strong> <span class="fos-muted">&lt;${esc(m.from_address)}&gt;</span></div>
        <div class="fos-muted">${m.to_address ? `宛先 ${esc(m.to_address)} · ` : ''}${esc(at)}</div></div>
    </div>
    ${m.due_hint ? `<div class="fos-post__quote">期限らしい日付 ${when(m.due_hint)}</div>` : ''}
    <div class="fos-mailview__acts">${mailActions(m.id, m.task_id ? 'task' : m.status)}</div>
    <div class="fos-mailview__body">${mailBody(m.body_text) || '<span class="fos-muted">本文はありません</span>'}</div>
    <h3 class="fos-panel__h">メモ <span class="fos-muted">@家庭秘書 で呼ぶと返信します</span></h3>
    <div class="fos-post__thread fos-thread--flat fos-mailview__notes"></div>`;
  wireMailActions(dlg, onChange);
  // メモ: タイムラインのメールの投稿のコメント欄と同じ。書くと家庭秘書が返信する(src/mail-notes.ts)
  mountThread($('.fos-mailview__notes', dlg), `feed:mail_received:${m.id}`, { placeholder: 'メモを残す', submit: '残す', focus: false });
}

// ───────── LINE(家族のグループの会話。親だけ。src/line-archive.ts) ─────────
const lineState = { q: '', who: '' };
const LINE_KIND = { image: '写真', video: '動画', audio: '音声', file: 'ファイル' };
// 会話の文: Markdown にはせず、改行とリンクだけ。長いものは「さらに表示」
function chatText(t) {
  const html = `<div class="fos-md fos-md--comment"><p>${linkify(esc(t)).replace(/\n/g, '<br>')}</p></div>`;
  const long = t.length > 140 || t.split('\n').length > 5;
  return long ? `<div class="fos-clamp">${html}</div><button class="fos-more" type="button" data-more>さらに表示</button>` : html;
}
function lineMedia(m) {
  const src = `/api/line/media/${m.id}`;
  if (!m.has_media) return `<div class="fos-post__quote fos-muted">${m.media_status === 'pending' ? `${LINE_KIND[m.type]}を LINE から取り出しています` : `${LINE_KIND[m.type]}は保存できませんでした`}${m.file_name ? `(${esc(m.file_name)})` : ''}</div>`;
  if (m.type === 'image') return `<a class="fos-tile fos-linemsg__media" href="${src}" target="_blank" rel="noopener"><img src="${src}" alt="" loading="lazy"></a>`;
  if (m.type === 'video') return `<video class="fos-linemsg__media" src="${src}" controls preload="metadata" playsinline></video>`;
  if (m.type === 'audio') return `<audio src="${src}" controls preload="none"></audio>`;
  return `<a class="fos-btn fos-btn--ghost fos-btn--sm" href="${src}?download=1">${svg('M12 4v11M7 10l5 5 5-5M5 20h14')}${esc(m.file_name || 'ファイル')}${m.size ? `(${fmtBytes(m.size)})` : ''}</a>`;
}
// トークの1行。自分の発言は右、ほかの人は左。前の発言と同じ人で5分以内なら、名前とアイコンを省く(LINE と同じ)
function lineRow(m, prev) {
  const mine = m.who === state.ctx?.me?.name;
  const cont = prev && prev.who === m.who && prev.sent_at.slice(0, 10) === m.sent_at.slice(0, 10) && Date.parse(m.sent_at) - Date.parse(prev.sent_at) < 5 * 60e3;
  const bubble = m.text || m.quoted ? `<div class="fos-talk__bubble">${m.quoted ? `<div class="fos-talk__quote">${esc(m.quoted.slice(0, 120))}</div>` : ''}${m.text ? chatText(m.text) : ''}</div>` : '';
  return `<div class="fos-talk__row${mine ? ' is-mine' : ''}${cont ? ' is-cont' : ''}" data-id="${m.id}">
    ${mine ? '' : cont ? '<span class="fos-talk__av"></span>' : personAv(m.who, 'fos-talk__av')}
    <div class="fos-talk__col">
      ${mine || cont ? '' : `<div class="fos-talk__name">${esc(m.who)}</div>`}
      <div class="fos-talk__line">
        <div class="fos-talk__msg">${bubble}${LINE_KIND[m.type] ? lineMedia(m) : ''}${m.photo_id ? '<span class="fos-badge fos-badge--done">アルバムに入れた</span>' : ''}</div>
        <div class="fos-talk__side">
          <button class="fos-talk__act" type="button" data-line-act="${m.id}" aria-label="この発言から">${svg('M6 12h.01M12 12h.01M18 12h.01')}</button>
          <time>${m.sent_at.slice(11, 16)}</time>
        </div>
      </div>
    </div>
  </div>`;
}

async function viewLine(main) {
  main.innerHTML = `${pageHead('LINE', '家族のグループの会話。探したり、タスク・予定・買い物・アルバムにできます', '共通の機能')}
    <div class="fos-dock">
      <div class="fos-albumsearch fos-dock__q"><span class="fos-albumsearch__icon">${svg('M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5 20 20')}</span><input type="search" id="line-q" placeholder="会話を検索(言葉・ファイルの名前)" autocomplete="off" enterkeyhint="search" value="${esc(lineState.q)}"></div>
      ${dockToggle(ICON_PERSON, 'line-who-sum', '話した人で絞る')}
      <div class="fos-albumtools fos-dock__panel" id="line-tools"></div>
    </div>
    <div class="fos-talk" id="line-log"></div>`;
  let msgs = [], next = null, seq = 0, people = [], stick = true;
  const log = $('#line-log');
  // パソコンではトークの枠の中で、スマホでは画面ごと動く
  const sc = () => (getComputedStyle(log).overflowY === 'auto' ? log : document.scrollingElement);
  const toBottom = () => { const s = sc(); s.scrollTop = s.scrollHeight; };
  const onScroll = () => {
    if (!log.isConnected) { window.removeEventListener('scroll', onScroll); return; }
    const s = sc(); stick = s.scrollHeight - s.scrollTop - s.clientHeight < 120;
  };
  log.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('scroll', onScroll, { passive: true });
  // 写真が読み込まれて高さが変わっても、一番下を見ていたら一番下のまま
  const onLoaded = () => { if (stick) toBottom(); };
  log.addEventListener('load', onLoaded, true);
  log.addEventListener('loadedmetadata', onLoaded, true);
  const paintTools = () => {
    $('#line-tools').innerHTML = `<div class="fos-seg fos-seg--sm" id="line-who"><button class="${!lineState.who ? 'is-active' : ''}" data-v="">すべての人</button>${people.map((p) => `<button class="${lineState.who === p.who ? 'is-active' : ''}" data-v="${esc(p.who)}">${esc(p.who)}(${p.n})</button>`).join('')}</div>`;
    $('#line-who-sum').textContent = lineState.who || 'すべての人';
    $('#line-who').onclick = (e) => { const b = e.target.closest('button'); if (b) { lineState.who = b.dataset.v; paintTools(); load(false); } };
  };
  // 古い順に並べ、新しい発言を下に(トークと同じ)
  const paint = (keep) => {
    const s = sc(), fromBottom = s.scrollHeight - s.scrollTop;
    let html = '', prev = null;
    for (const m of msgs.slice().reverse()) {
      const d = m.sent_at.slice(0, 10);
      if (!prev || prev.sent_at.slice(0, 10) !== d) html += `<div class="fos-talk__day"><span>${md(d)}(${weekday(d)})</span></div>`;
      html += lineRow(m, prev);
      prev = m;
    }
    log.innerHTML = msgs.length
      ? `${next ? '<div class="fos-feed__more"><button class="fos-btn fos-btn--ghost" id="line-more">前の会話を見る</button></div>' : ''}${html}`
      : emptyState(lineState.q || lineState.who ? '当てはまる会話はありません' : 'まだ会話はありません。LINE の Webhook を家族OSに向けると、ここに残ります');
    if (keep) { const t = sc(); t.scrollTop = t.scrollHeight - fromBottom; }   // 前の会話を足したときは、見ていた発言のまま
    else { stick = true; setTimeout(toBottom); }   // 画面を開いた直後に上へ戻されるので、そのあとで一番下へ
  };
  const load = async (append) => {
    const my = ++seq;
    const qs = new URLSearchParams({ q: lineState.q, who: lineState.who });
    if (append && next) qs.set('before', next);
    const r = await apiJSON('GET', `/api/line?${qs}`);
    if (my !== seq) return;
    msgs = append ? msgs.concat(r.messages) : r.messages;
    next = r.next;
    paint(append);
  };
  let qTimer;
  $('#line-q').addEventListener('input', (e) => { lineState.q = e.target.value; clearTimeout(qTimer); qTimer = setTimeout(() => load(false).catch((err) => toast(err.message, true)), 300); });
  log.addEventListener('click', async (e) => {
    if (e.target.closest('#line-more')) { load(true).catch((err) => toast(err.message, true)); return; }
    const b = e.target.closest('[data-line-act]'); if (!b) return;
    const m = msgs.find((x) => x.id === +b.dataset.lineAct); if (!m) return;
    try { if (await lineAction(m)) paint(true); } catch (err) { toast(err.message, true); }
  });
  people = await apiJSON('GET', '/api/line/people').catch(() => []);
  paintTools();
  await load(false);
}

// 発言から、タスク・予定・買い物・アルバムへ。変えたら true
async function lineAction(m) {
  const day = m.sent_at.slice(0, 10);
  const text = (m.text ?? '').trim();
  const from = `LINE ${m.who}(${md(day)} ${m.sent_at.slice(11, 16)}): ${text || LINE_KIND[m.type] || ''}`.slice(0, 2000);
  const media = m.has_media && (m.type === 'image' || m.type === 'video');
  const toAlbum = media && !m.photo_id;   // 写真・動画なら、アルバムに入れるのをいちばん上に
  const choices = [
    ...(toAlbum ? [{ value: 'album', label: 'アルバムに入れる', primary: true }] : []),
    { value: 'task', label: 'タスクにする', primary: !toAlbum },
    { value: 'event', label: '予定にする' },
    ...(text ? [{ value: 'shop', label: '買い物に足す' }] : []),
  ];
  const pick = await askChoice(text ? `「${text.slice(0, 60)}${text.length > 60 ? '…' : ''}」から` : `${m.who}の${LINE_KIND[m.type] ?? '発言'}から`, choices);
  if (pick === 'task') {
    const title = await askText('やること', text.split('\n')[0].slice(0, 100)); if (!title) return false;
    await api('add_task', { title, department: '暮らし', assignee: state.ctx.me.name, notes: from });
    toast('タスクにしました');
  } else if (pick === 'event') {
    const title = await askText('予定の名前', text.split('\n')[0].slice(0, 100)); if (!title) return false;
    const date = await askText('日付', day, { type: 'date' }); if (!date) return false;
    await api('add_event', { title, department: '暮らし', starts_at: date, notes: from });
    toast('予定にしました');
  } else if (pick === 'shop') {
    const v = await askText('買うもの(「、」で分けると別々に)', text.replace(/\n+/g, '、').slice(0, 200)); if (!v) return false;
    const items = v.split(/[、,，]/).map((x) => x.trim()).filter(Boolean).slice(0, 20).map((name) => ({ name }));
    if (!items.length) return false;
    await api('add_shopping', { items });
    toast(`買い物に${items.length}つ足しました`);
  } else if (pick === 'album') {
    return lineToAlbum(m);
  }
  return false;
}

async function lineToAlbum(m) {
  const day = m.sent_at.slice(0, 10);
  const albums = await apiJSON('GET', '/api/albums');
  const near = [...albums.filter((a) => a.event_date === day), ...albums.filter((a) => a.event_date !== day)].slice(0, 3);
  const pick = await askChoice('どのアルバムに入れますか', [
    ...near.map((a, i) => ({ value: String(a.id), label: `${a.title}${a.event_date ? `(${md(a.event_date)})` : ''}`, primary: i === 0 })),
    { value: 'new', label: '新しいアルバムを作る', primary: !near.length },
  ]);
  if (!pick) return false;
  let albumId = +pick;
  if (pick === 'new') {
    const title = await askText('アルバムの名前', `${md(day)}のLINE`); if (!title) return false;
    albumId = (await apiJSON('POST', '/api/albums', { title, event_date: day })).id;
  }
  toast('LINE から写真を移しています…');
  const res = await fetch(`/api/line/media/${m.id}`);
  if (!res.ok) throw new Error(`写真を読めませんでした(${res.status})`);
  const blob = await res.blob();
  const type = blob.type || (m.type === 'video' ? 'video/mp4' : 'image/jpeg');
  const name = m.file_name || `line-${m.id}.${EXT[type] ?? (m.type === 'video' ? 'mp4' : 'jpg')}`;
  // 撮った日時が分からないので、LINE で送られた日時にする(uploadOne が lastModified を日本時間にする)
  const file = new File([blob], name, { type, lastModified: Date.parse(`${m.sent_at}+09:00`) });
  const photoId = await uploadOne(albumId, file);
  await apiJSON('POST', `/api/line/${m.id}/photo`, { photo_id: photoId });
  m.photo_id = photoId;
  toast('アルバムに入れました');
  return true;
}

// ───────── アルバム ─────────
// はい・いいえを聞くダイアログ。window.confirm の代わり(アプリの中のブラウザでは confirm が出ずに「いいえ」になるため)
// choices を渡すと、その中から選ばせる([{ value, label, primary }])。やめると null
function askChoice(message, choices) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'fos-modal';
    dlg.innerHTML = `<form method="dialog" class="fos-form fos-form--modal">
      <p class="fos-field--full fos-askmsg">${esc(message)}</p>
      <div class="fos-form__actions fos-field--full${choices.length >= 3 ? ' fos-form__actions--stack' : ''}"><button class="fos-btn fos-btn--ghost" value="">やめる</button>${choices.map((c) => `<button class="fos-btn ${c.primary ? 'fos-btn--primary' : 'fos-btn--ghost'}${c.danger ? ' fos-btn--danger' : ''}" value="${esc(c.value)}">${esc(c.label)}</button>`).join('')}</div>
    </form>`;
    document.body.appendChild(dlg);
    dlg.showModal();
    dlg.querySelector('.fos-btn--primary')?.focus();
    dlg.addEventListener('close', () => { const v = dlg.returnValue; dlg.remove(); resolve(v || null); });
  });
}
const askConfirm = async (message, ok = 'はい') => (await askChoice(message, [{ value: 'ok', label: ok, primary: true }])) === 'ok';
// 文字を1つ聞くダイアログ。window.prompt の代わり(アプリの中のブラウザなどでは prompt が出ずに null が返るため)
// 決定で入れた文字、やめるで null を返す。type: 'date' で日付の入力にする
function askText(label, value = '', { type = 'text' } = {}) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'fos-modal';
    dlg.innerHTML = `<form method="dialog" class="fos-form fos-form--modal">
      <label class="fos-field fos-field--full"><span>${esc(label)}</span><input name="v" type="${type}" value="${esc(value ?? '')}" ${type === 'text' ? 'maxlength="2000"' : ''}></label>
      <div class="fos-form__actions fos-field--full"><button class="fos-btn fos-btn--ghost" value="cancel" formnovalidate>やめる</button><button class="fos-btn fos-btn--primary" value="ok">決定</button></div>
    </form>`;
    document.body.appendChild(dlg);
    dlg.showModal();
    const input = dlg.querySelector('input'); input.focus(); if (type === 'text') input.select();
    dlg.addEventListener('close', () => { const v = input.value; dlg.remove(); resolve(dlg.returnValue === 'ok' ? v : null); });
  });
}
async function apiJSON(method, path, body) {
  const res = await fetch(path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  if (res.status === 401) { showSignedOut(); throw new Error('ログインしていません'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `エラー(${res.status})`);
  return data;
}
const photoSrc = (id, thumb) => `/api/photos/${id}/file${thumb ? '?v=thumb' : ''}`;
// 拡大表示で見る用の軽い版(src/media-view.ts)。動画は、できているときだけ使う(途中で替わると再生が壊れる)
const viewSrc = (p) => (p.kind === 'video' && !p.has_view ? photoSrc(p.id) : `${photoSrc(p.id)}?v=view`);
const PLAY = 'M8 5.5v13l11-6.5z';

// ───────── まとめてダウンロード(zip をブラウザの中で作る。圧縮はしない。大きいときは分ける) ─────────
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function dosTime(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):?(\d{2})?/);
  if (!m) return { time: 0, date: (1 << 5) | 1 };
  const [y, mo, d, h, mi, se] = m.slice(1).map((x) => +x || 0);
  return { time: (h << 11) | (mi << 5) | (se >> 1), date: ((Math.max(1980, y) - 1980) << 9) | (mo << 5) | d };
}
const safeName = (s) => String(s || '').normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || 'file';
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/heic': 'heic', 'video/mp4': 'mp4', 'video/quicktime': 'mov' };
function zipPart(entries) {   // entries: [{name, blob, crc, size, when}]
  const enc = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  for (const e of entries) {
    const name = enc.encode(e.name), { time, date } = dosTime(e.when);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, time, true); h.setUint16(12, date, true); h.setUint32(14, e.crc, true); h.setUint32(18, e.size, true); h.setUint32(22, e.size, true);
    h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
    parts.push(h.buffer, name, e.blob);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, time, true); c.setUint16(14, date, true); c.setUint32(16, e.crc, true); c.setUint32(20, e.size, true); c.setUint32(24, e.size, true);
    c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
    central.push(c.buffer, name);
    offset += 30 + name.length + e.size;
  }
  const cdSize = central.reduce((n, x) => n + (x.byteLength ?? x.length), 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}
function saveBlob(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 120000);
}
const fmtBytes = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)}GB` : `${Math.max(1, Math.round(n / 1e6))}MB`);
// ───────── 写真アプリに保存する(スマホ) ─────────
// スマホのブラウザのダウンロードは「ダウンロード」フォルダに入る(Android)。写真アプリに入れるには「共有」で写真アプリに
// 渡すしかないので、スマホでは共有の画面を開く。共有はボタンを押したその場でしか開けないので、確認の「保存する」で開く
const isPhoneLike = () => /Android|iPhone|iPad|iPod|Mobi/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
const canShareFiles = () => isPhoneLike() && typeof navigator.canShare === 'function';
const SAVE_HINT = '開いた画面で「画像を保存」「ビデオを保存」(iPhone)や「フォト」(Android)を選んでください。';
function shareDialog(message, files, okLabel = '保存する') {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'fos-modal';
    dlg.innerHTML = `<div class="fos-form fos-form--modal"><p class="fos-field--full fos-askmsg">${esc(message)}</p>
      <div class="fos-form__actions fos-field--full"><button class="fos-btn fos-btn--ghost" type="button" data-v="cancel">やめる</button><button class="fos-btn fos-btn--primary" type="button" data-v="ok">${esc(okLabel)}</button></div></div>`;
    document.body.appendChild(dlg);
    dlg.showModal();
    let settled = false;
    const done = (v) => { if (settled) return; settled = true; if (dlg.open) dlg.close(); dlg.remove(); resolve(v); };
    dlg.querySelector('[data-v="cancel"]').onclick = () => done('cancel');
    dlg.addEventListener('cancel', () => done('cancel'));
    // このクリックの中で共有を開く(あとで開くとブラウザに止められる)
    dlg.querySelector('[data-v="ok"]').onclick = (e) => {
      e.currentTarget.disabled = true;
      navigator.share({ files }).then(() => done('ok'), (err) => done(err?.name === 'AbortError' ? 'cancel' : 'error'));
    };
  });
}
const photoFile = async (id, name) => {
  const res = await fetch(`/api/photos/${id}/file`, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`${name}: ${res.status}`);
  const blob = await res.blob();
  // 共有は種類(MIME)で受け付けるかを決めるので、分からないときは拡張子から決める
  const ext = name.split('.').pop()?.toLowerCase();
  const type = blob.type && blob.type !== 'application/octet-stream' ? blob.type : Object.keys(EXT).find((k) => EXT[k] === ext) || (ext === 'jpeg' ? 'image/jpeg' : blob.type);
  return { blob, file: new File([blob], name.split('/').pop(), { type, lastModified: Date.now() }) };
};
// 写真アプリに渡せる形のファイルにする(渡せなければ null)。
// Android の Chrome は .mov(QuickTime)を共有で渡せないが、中身の作りは .mp4 とほぼ同じなので、.mp4 という名前で渡してみる
function shareableFile(got) {
  if (navigator.canShare({ files: [got.file] })) return got.file;
  if (got.file.type === 'video/quicktime' || /\.mov$/i.test(got.file.name)) {
    const mp4 = new File([got.blob], got.file.name.replace(/\.mov$/i, '') + '.mp4', { type: 'video/mp4', lastModified: got.file.lastModified });
    if (navigator.canShare({ files: [mp4] })) return mp4;
  }
  return null;
}
// 拡大表示の ⬇: 1枚を保存する。スマホは写真アプリへ、パソコンはダウンロード。どちらも先に確認する
async function savePhoto(p) {
  const what = p.kind === 'video' ? '動画' : '写真';
  const name = photoPath(p);
  if (canShareFiles()) {
    toast(`${what}を準備しています…`);
    const got = await photoFile(p.id, name);
    const { blob, file } = got;
    const share = shareableFile(got);
    if (share) {
      const r = await shareDialog(`この${what}を写真アプリに保存します。${SAVE_HINT}`, [share]);
      if (r === 'ok') toast(`${what}を渡しました`);
      if (r !== 'error') return;
    }
    // 共有できない形式(HEIC など)は、ダウンロードにする
    if (!await askConfirm(`この${what}は写真アプリに直接渡せないので、「ダウンロード」フォルダに保存します。`, 'ダウンロード')) return;
    saveBlob(blob, file.name); return;
  }
  if (!await askConfirm(`この${what}をダウンロードします。`, 'ダウンロード')) return;
  const a = document.createElement('a'); a.href = `${photoSrc(p.id)}?download=1`; a.download = ''; document.body.appendChild(a); a.click(); a.remove();
}
// まとめて保存: スマホは写真アプリへ(20件・150MB ずつ共有)、パソコンは zip
// confirmed: 呼ぶ側で確認を済ませたとき(確認は1回だけにする)
async function downloadPhotos(items, zipName, { confirmed = false } = {}) {
  if (!items.length) { toast('ダウンロードするものがありません', true); return; }
  return canShareFiles() ? sharePhotos(items, zipName, confirmed) : zipPhotos(items, zipName, !confirmed);
}
async function sharePhotos(items, zipName, confirmed = false) {
  const total = items.reduce((n, x) => n + (x.size || 0), 0);
  const BATCH_N = 20, BATCH_B = 150e6;
  const rounds = Math.max(Math.ceil(items.length / BATCH_N), Math.ceil(total / BATCH_B), 1);
  if (!confirmed && !await askConfirm(`${items.length}件(${fmtBytes(total)})を写真アプリに保存します。${rounds > 1 ? `${rounds}回ほどに分けて、` : ''}${SAVE_HINT}`, '始める')) return;
  const rest = [];   // 写真アプリに渡せない形式。最後に zip でダウンロードする
  let batch = [], bytes = 0, round = 1, saved = 0, i = 0;
  const share = async (last) => {
    if (!batch.length) return true;
    const r = await shareDialog(`${rounds > 1 ? `${round}回目: ` : ''}${batch.length}件を写真アプリに保存します。${round === 1 ? SAVE_HINT : ''}`, batch.map((x) => x.file), last ? '保存する' : '保存して次へ');
    if (r !== 'ok') { toast(r === 'error' ? '保存の画面を開けませんでした' : 'やめました', r === 'error'); return false; }
    saved += batch.length; batch = []; bytes = 0; round++;
    return true;
  };
  try {
    for (; i < items.length; i++) {
      const it = items[i];
      toast(`準備しています… ${i + 1} / ${items.length}`);
      let got;
      try { got = await photoFile(it.id, it.path); } catch { rest.push(it); continue; }
      const share = shareableFile(got);
      if (!share) { rest.push(it); continue; }
      got.file = share;
      if (batch.length && (batch.length >= BATCH_N || bytes + got.blob.size > BATCH_B)) { if (!await share(false)) return; }
      batch.push(got); bytes += got.blob.size;
    }
    if (!await share(true)) return;
  } finally {
    if (saved) toast(`${saved}件を写真アプリに渡しました`);
  }
  if (rest.length && await askConfirm(`${rest.length}件は写真アプリに直接渡せない形式です。zip にまとめて「ダウンロード」フォルダに保存しますか？`, 'ダウンロード')) await zipPhotos(rest, zipName, false);
}
// items: [{id, path, size, when, type}]。スマホは 400MB、パソコンは 1.5GB ごとに zip を分ける
async function zipPhotos(items, zipName, confirm = true) {
  const total = items.reduce((n, x) => n + (x.size || 0), 0);
  const limit = matchMedia('(max-width: 700px)').matches || /Mobi|Android|iPhone/.test(navigator.userAgent) ? 400e6 : 1.5e9;
  const nParts = Math.max(1, Math.ceil(total / limit));
  if (confirm && !await askConfirm(`${items.length}件(${fmtBytes(total)})をダウンロードします。${nParts > 1 ? `大きいので ${nParts}個ほどの zip に分けます。` : ''}そのまま待っていてください。`)) return;
  const panel = document.createElement('div');
  panel.className = 'fos-dlpanel';
  panel.innerHTML = `<div><strong>ダウンロードの準備中</strong><span class="fos-muted" data-p>0 / ${items.length}</span></div><div class="fos-kpi__bar"><span data-bar style="flex:0;background:var(--accent, #2f6fe4)"></span><span style="flex:1"></span></div><button class="fos-btn fos-btn--ghost fos-btn--sm" type="button">やめる</button>`;
  document.body.appendChild(panel);
  let stop = false;
  panel.querySelector('button').onclick = () => { stop = true; };
  const used = new Set();
  const uniq = (path) => { let p = path, i = 2; while (used.has(p)) p = path.replace(/(\.[^./]+)?$/, (m) => ` (${i++})${m}`); used.add(p); return p; };
  let part = [], partBytes = 0, partNo = 1, done = 0, bytes = 0;
  const flush = (last) => {
    if (!part.length) return;
    const name = last && partNo === 1 ? `${zipName}.zip` : `${zipName}_${partNo}.zip`;
    saveBlob(zipPart(part), name);
    part = []; partBytes = 0; partNo++;
  };
  // 4つずつ並べて取り寄せ、zip には元の順番で入れる
  const fetchOne = async (it) => {
    const res = await fetch(`/api/photos/${it.id}/file`, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(`${it.path}: ${res.status}`);
    const blob = await res.blob();
    const crc = crc32(new Uint8Array(await blob.arrayBuffer()));
    return { name: uniq(it.path), blob, crc, size: blob.size, when: it.when };
  };
  const failed = [];
  try {
    const queue = items.map((it) => () => fetchOne(it).catch((e) => { failed.push(e.message); return null; }));
    const running = [];
    let next = 0;
    while (next < queue.length && running.length < 4) running.push(queue[next++]());
    while (running.length) {
      const e = await running.shift();
      if (next < queue.length) running.push(queue[next++]());
      if (stop) break;
      done++;
      if (e) {
        if (part.length && partBytes + e.size > limit) flush(false);
        part.push(e); partBytes += e.size; bytes += e.size;
      }
      panel.querySelector('[data-p]').textContent = `${done} / ${items.length} · ${fmtBytes(bytes)}`;
      panel.querySelector('[data-bar]').style.flex = String(done / items.length);
      panel.querySelector('[data-bar]').nextElementSibling.style.flex = String(1 - done / items.length);
    }
    if (stop) { toast('やめました'); return; }
    flush(true);
    toast(failed.length ? `${done - failed.length}件をダウンロードしました(${failed.length}件は取れませんでした)` : `${done}件をダウンロードしました`, !!failed.length);
  } finally { panel.remove(); }
}
const photoPath = (p, folder = '') => `${folder ? `${safeName(folder)}/` : ''}${safeName(p.file_name || `${p.id}.${EXT[p.content_type] ?? 'bin'}`)}`;

const albumState = { uploader: null, photoUploader: null };
async function viewAlbums(main) {
  main.innerHTML = `${pageHead('アルバム', '家族の写真と動画', '余暇', addBtn('アルバム', 'album-box'))}
    <section class="fos-card fos-card--pad" id="album-box" data-sheet hidden>
      <form class="fos-form fos-form--inline" id="new-album"><input name="title" required maxlength="100" placeholder="新しいアルバムの名前(例: 2026 軽井沢)"><button class="fos-btn fos-btn--primary">アルバムを作る</button></form>
    </section>
    <div class="fos-dock">
    <div class="fos-albumsearch fos-dock__q"><span class="fos-albumsearch__icon">${svg('M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5 20 20')}</span><input type="search" id="album-q" placeholder="アルバムを検索(名前・日付・上げた人・コメント)" autocomplete="off" enterkeyhint="search" value="${esc(albumState.q ?? '')}"></div>
    ${dockToggle(ICON_PERSON, 'album-who-sum', '上げた人で絞る')}
    <button class="fos-dock__ic fos-dock__m" type="button" id="dl-all-m" aria-label="まとめてダウンロード">${svg('M12 4v11M7 10l5 5 5-5M5 20h14')}</button>
    ${dockAdd('アルバムを作る', 'data-open="album-box"')}
    <div class="fos-albumtools fos-dock__panel" id="album-tools"></div>
    </div>
    <div id="album-hits"></div>
    <div class="fos-albums" id="albums"></div>`;
  let albums = [];
  // 検索: 言葉ごとに(すべて含むものだけ)アルバムの名前・日付・上げた人で絞る。写真へのコメントはサーバーで探す
  const norm = (t) => String(t ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');
  const words = () => norm(albumState.q).split(' ').filter(Boolean);
  const hay = (a) => {
    if (!a._hay) {
      const d = a.event_date || '';
      const [y, m, dd] = d.split('-').map(Number);
      const dates = d ? [d, d.replace(/-/g, '/'), `${y}/${m}/${dd}`, `${m}/${dd}`, `${y}年`, `${m}月`, `${y}年${m}月`, `${m}月${dd}日`, `${y}年${m}月${dd}日`] : [];
      a._hay = norm([a.title, a.description, ...dates, a.created_by, ...a.uploaders.map((u) => u.name)].join(' ')).replace(/\s+/g, '');
    }
    return a._hay;
  };
  const matches = (a) => words().every((w) => hay(a).includes(w));
  const who = () => albumState.uploader;
  const countOf = (a) => (who() ? (a.uploaders.find((u) => u.name === who())?.count ?? 0) : a.photo_count);
  const bytesOf = (a) => (who() ? (a.uploaders.find((u) => u.name === who())?.bytes ?? 0) : a.uploaders.reduce((n, u) => n + u.bytes, 0));
  const paintTools = () => {
    const names = [...new Set(albums.flatMap((a) => a.uploaders.map((u) => u.name)))];
    const shown = albums.filter((a) => countOf(a) > 0 && matches(a));
    const n = shown.reduce((x, a) => x + countOf(a), 0), b = shown.reduce((x, a) => x + bytesOf(a), 0);
    $('#album-tools').innerHTML = `<div class="fos-seg fos-seg--sm" id="up-filter"><button class="${!who() ? 'is-active' : ''}" data-v="">すべての人</button>${names.map((nm) => `<button class="${who() === nm ? 'is-active' : ''}" data-v="${esc(nm)}">${esc(nm)}が上げた</button>`).join('')}</div>
      <span class="fos-muted">${shown.length}個のアルバム · ${n.toLocaleString()}件 · ${fmtBytes(b)}</span>
      <button class="fos-btn fos-btn--ghost fos-btn--sm" id="dl-all" type="button">${svg('M12 4v11M7 10l5 5 5-5M5 20h14')}まとめてダウンロード</button>`;
    $('#album-who-sum').textContent = who() || 'すべての人';
    $('#up-filter').onclick = (e) => { const bt = e.target.closest('button'); if (bt) { albumState.uploader = bt.dataset.v || null; paintTools(); paintCards(); } };
    $('#dl-all').onclick = async () => {
      // 押したらすぐ、何をどれだけ保存するかを見せて確かめる(写真の一覧を集めるのはそのあと)
      const phone = canShareFiles();
      const scope = who() ? `${who()}が上げた写真` : 'すべてのアルバムの写真';
      if (!await askConfirm(`${scope}(${shown.length}個のアルバム・${n.toLocaleString()}件・${fmtBytes(b)})を${phone ? '写真アプリに保存' : 'ダウンロード'}します。${phone ? SAVE_HINT : n > 0 && b > 400e6 ? '大きいので、いくつかの zip に分けます。' : ''}`, phone ? '始める' : 'ダウンロード')) return;
      toast('写真の一覧を集めています…');
      const list = [];
      try {
        for (const a of shown) {
          const al = await apiJSON('GET', `/api/albums/${a.id}`);
          for (const p of al.photos) if (!who() || p.uploaded_by_name === who()) list.push({ id: p.id, path: photoPath(p, a.title), size: p.size, when: p.taken_at || p.created_at });
        }
      } catch (err) { toast(err.message, true); return; }
      await downloadPhotos(list, `${safeName(appName())}アルバム${who() ? `_${safeName(who())}` : ''}`, { confirmed: true });
    };
  };
  const paintCards = () => {
    const shown = albums.filter((a) => countOf(a) > 0 && matches(a));
    $('#albums').innerHTML = shown.length ? shown.map((a) => `
      <a class="fos-albumcard" href="#/albums/${a.id}">
        <div class="fos-albumcard__grid is-n${Math.min(4, (a.preview_ids ?? []).length)}">${(a.preview_ids ?? []).length
          ? a.preview_ids.slice(0, 4).map((pid) => `<img src="${photoSrc(pid, true)}" alt="" loading="lazy">`).join('')
          : `<span class="fos-albumcard__empty">${svg('M4 6.5h16v11H4zM4 15l4.5-4 3.5 3 3-2.5L20 15')}</span>`}</div>
        <div class="fos-albumcard__meta"><strong>${a.is_new ? '<span class="fos-albumcard__new">新着</span>' : ''}${esc(a.title)}</strong><span>${who() ? `${esc(who())}が${countOf(a)}枚` : `${a.photo_count}枚`}${a.event_date ? ` · ${a.event_date.replace(/-/g, '/')}` : ''}</span></div>
      </a>`).join('') : `<div class="fos-albums__empty">${emptyState(words().length ? '当てはまるアルバムはありません' : albums.length ? 'この人が上げた写真はありません' : 'まだアルバムはありません')}</div>`;
  };
  let searchSeq = 0;
  const paintHits = async () => {
    const box = $('#album-hits'); if (!box) return;
    const q = (albumState.q ?? '').trim();
    if (!q) { box.innerHTML = ''; return; }
    const seq = ++searchSeq;
    let r; try { r = await apiJSON('GET', `/api/albums/search?q=${encodeURIComponent(q)}`); } catch { return; }
    if (seq !== searchSeq) return;
    box.innerHTML = r.photos.length ? `<section class="fos-card fos-card--pad fos-albumhits"><h2 class="fos-h4">コメントで見つかった写真(${r.photos.length})</h2>
      <div class="fos-albumhits__list">${r.photos.map((p) => `<a class="fos-albumhit" href="#/albums/${p.album_id}/${p.id}">
        <span class="fos-albumhit__img">${p.has_thumb ? `<img src="${photoSrc(p.id, true)}" alt="" loading="lazy">` : svg(p.kind === 'video' ? PLAY : 'M4 6.5h16v11H4zM4 15l4.5-4 3.5 3 3-2.5L20 15')}</span>
        <span class="fos-albumhit__text"><strong>${esc(p.album_title)}</strong><span>${esc(p.by ?? '')}: ${esc(p.body)}</span></span></a>`).join('')}</div></section>` : '';
  };
  let qTimer;
  $('#dl-all-m').onclick = () => $('#dl-all')?.click();
  $('#album-q').addEventListener('input', (e) => {
    albumState.q = e.target.value;
    paintTools(); paintCards();
    clearTimeout(qTimer); qTimer = setTimeout(paintHits, 300);
  });
  const load = async () => { albums = await apiJSON('GET', '/api/albums'); paintTools(); paintCards(); paintHits(); };
  $('#new-album').onsubmit = async (e) => {
    e.preventDefault();
    try { const r = await apiJSON('POST', '/api/albums', { title: e.target.title.value.trim() }); location.hash = `#/albums/${r.id}`; }
    catch (err) { toast(err.message, true); }
  };
  await load();
}

// 撮ったときの子どもの年齢(「陽菜 1歳3か月」)。その日に生まれていない子は出さない
function ageOn(birth, day) {
  const [by, bm, bd] = birth.split('-').map(Number), [ty, tm, td] = day.split('-').map(Number);
  const months = (ty - by) * 12 + (tm - bm) - (td < bd ? 1 : 0);
  if (months < 1) return `生後${Math.round((Date.parse(day) - Date.parse(birth)) / 86400000)}日`;
  const y = Math.floor(months / 12), m = months % 12;
  return y >= 6 ? `${y}歳` : y === 0 ? `${m}か月` : `${y}歳${m ? `${m}か月` : ''}`;
}
function kidsAgesOn(day) {
  if (!day) return '';
  return (state.ctx?.family ?? []).filter((f) => f.role === '子' && f.birth_date && f.birth_date <= day).map((k) => `${k.name} ${ageOn(k.birth_date, day)}`).join(' · ');
}

async function viewAlbum(main, id, openPhoto = null) {
  let album;
  const load = async () => { album = await apiJSON('GET', `/api/albums/${id}`); paint(); };
  const paint = () => {
    // 上げた人で絞る
    const ups = Object.entries(album.photos.reduce((m, p) => { const k = p.uploaded_by_name ?? '不明'; m[k] = (m[k] ?? 0) + 1; return m; }, {}));
    const pick = ups.some(([nm]) => nm === albumState.photoUploader) ? albumState.photoUploader : null;
    const shownPhotos = pick ? album.photos.filter((p) => (p.uploaded_by_name ?? '不明') === pick) : album.photos;
    const groups = [];
    for (const p of shownPhotos) {
      const d = p.taken_at ? p.taken_at.slice(0, 10) : '';   // 撮影日が分からない写真は「日付なし」
      if (!groups.length || groups[groups.length - 1].d !== d) groups.push({ d, items: [] });
      groups[groups.length - 1].items.push(p);
    }
    // スマホでは、絞り込み・名前や日付の変更・ダウンロード・追加を下のバーに寄せる(パソコンでは今までどおり見出しの下)
    const dockWasOpen = !!document.querySelector('#album-head .fos-dock.is-open');
    // 日付と年齢は、日ごとの見出しに出す。撮影日の分かる写真がないアルバムだけ、アルバムの日付と年齢を見出しの下に出す(同じことを2回出さない)
    const headDate = album.event_date && !groups.some((g) => g.d);
    $('#album-head').innerHTML = `
      <p class="fos-eyebrow"><a href="#/albums">アルバム</a> ›</p>
      <div class="fos-albumhead"><div><h1 class="fos-h1">${esc(album.title)}</h1>
        <p class="fos-sub">${album.photos.length}枚${headDate ? ` · ${md(album.event_date)}${kidsAgesOn(album.event_date) ? ` · ${esc(kidsAgesOn(album.event_date))}` : ''}` : ''} · ${esc(album.created_by_name ?? '')}さんが作成</p>
</div>
        <div class="fos-btnrow fos-albumhead__acts">
          <label class="fos-btn fos-btn--primary">${svg('M12 5v14M5 12h14')}写真・動画を追加<input type="file" id="pick" accept="image/*,video/*" multiple hidden></label>
        </div></div>
      <div class="fos-dock fos-dock--noq${dockWasOpen ? ' is-open' : ''}">
        ${ups.length ? dockToggle(ICON_PERSON, 'album-photo-sum', '上げた人で絞る') : '<span class="fos-dock__m fos-dock__spacer"></span>'}
        ${album.can_edit ? `<button class="fos-dock__ic fos-dock__m" type="button" id="album-more-m" aria-label="アルバムの編集">${svg('M6 12h.01M12 12h.01M18 12h.01')}</button>` : ''}
        <button class="fos-dock__ic fos-dock__m" type="button" id="dl-album-m" aria-label="まとめてダウンロード">${svg('M12 4v11M7 10l5 5 5-5M5 20h14')}</button>
        ${dockAdd('写真・動画を追加', 'id="pick-m"')}
        <div class="fos-albumtools fos-albumtools--detail fos-dock__panel">
          ${ups.length ? `<div class="fos-seg fos-seg--sm" id="ph-filter"><button class="${!pick ? 'is-active' : ''}" data-v="">すべて(${album.photos.length})</button>${ups.map(([nm, n]) => `<button class="${pick === nm ? 'is-active' : ''}" data-v="${esc(nm)}">${esc(nm)}(${n})</button>`).join('')}</div>`
            : `<span class="fos-muted">${ups.map(([nm, n]) => `${esc(nm)}が${n}枚上げました`).join('')}</span>`}
          <button class="fos-btn fos-btn--ghost fos-btn--sm" id="dl-album" type="button">${svg('M12 4v11M7 10l5 5 5-5M5 20h14')}${pick ? `${esc(pick)}の分を` : ''}まとめてダウンロード(${fmtBytes(shownPhotos.reduce((n, p) => n + (p.size || 0), 0))})</button>
          ${album.can_edit ? `<span class="fos-albumtools__edit"><button class="fos-btn fos-btn--ghost fos-btn--sm" id="rename" type="button">${svg('M4 20h4L18.5 9.5a2.1 2.1 0 0 0-4-4L4 16v4z')}名前を変える</button><button class="fos-btn fos-btn--ghost fos-btn--sm" id="redate" type="button">${svg('M5 6.5h14v13H5zM5 10.5h14M9 4v4M15 4v4')}日付を変える</button><button class="fos-btn fos-btn--ghost fos-btn--sm fos-albumtools__del" id="del-album" type="button">${svg('M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12')}アルバムを消す</button></span>` : ''}
        </div>
      </div>`;
    if (ups.length) $('#album-photo-sum').textContent = pick || 'すべての人';
    // スマホの ⋯: 名前・日付の変更と消すを、確認と同じダイアログで選ぶ(パソコンは見出しの下のボタン)
    const more = $('#album-more-m');
    if (more) more.onclick = async () => {
      const v = await askChoice(`「${album.title}」`, [{ value: 'rename', label: '名前を変える' }, { value: 'redate', label: '日付を変える' }, { value: 'del', label: 'アルバムを消す', danger: true }]);
      if (v) $(`#${{ rename: 'rename', redate: 'redate', del: 'del-album' }[v]}`)?.click();
    };
    $('#dl-album-m').onclick = () => $('#dl-album').click();
    $('#pick-m').onclick = () => $('#pick').click();
    $('#ph-filter')?.addEventListener('click', (e) => { const bt = e.target.closest('button'); if (bt) { albumState.photoUploader = bt.dataset.v || null; paint(); } });
    $('#dl-album').onclick = () => downloadPhotos(shownPhotos.map((p) => ({ id: p.id, path: photoPath(p), size: p.size, when: p.taken_at || p.created_at })), `${safeName(album.title)}${pick ? `_${safeName(pick)}` : ''}`);
    $('#grid').innerHTML = groups.length ? groups.map((g) => `
      <h2 class="fos-griddate">${g.d ? `${g.d.replace(/-/g, '/')}(${weekday(g.d)})${kidsAgesOn(g.d) ? `<span class="fos-griddate__ages">${esc(kidsAgesOn(g.d))}</span>` : ''}` : '日付なし(アルバムの「日付を変える」で入れられます)'}</h2>
      <div class="fos-grid">${g.items.map((p) => `
        <button class="fos-tile" data-open="${p.id}" aria-label="${p.kind === 'video' ? '動画' : '写真'}を開く">
          ${p.has_thumb ? `<img src="${photoSrc(p.id, true)}" alt="" loading="lazy">` : `<span class="fos-tile__ph">${svg(p.kind === 'video' ? PLAY : 'M4 6.5h16v11H4zM4 15l4.5-4 3.5 3 3-2.5L20 15')}</span>`}
          ${p.kind === 'video' ? `<span class="fos-tile__video">${svg(PLAY)}</span>` : ''}
          ${p.likes ? `<span class="fos-tile__likes">${svg(HEART, 'fos-heart')}${p.likes}</span>` : ''}
        </button>`).join('')}</div>`).join('') : `<section class="fos-card">${emptyState('「写真・動画を追加」から上げてください')}</section>`;
    fillVideoThumbs(shownPhotos);
    $('#pick').onchange = (e) => { upload([...e.target.files]); e.target.value = ''; };
    if (album.can_edit) {
      $('#rename').onclick = async () => { const t = await askText('アルバムの名前', album.title); if (!t) return; try { await apiJSON('PATCH', `/api/albums/${id}`, { title: t }); await load(); } catch (err) { toast(err.message, true); } };
      $('#redate').onclick = async () => {
        const v = await askText('いつの思い出ですか？(空にすると日付なし)', album.event_date ?? '', { type: 'date' });
        if (v === null) return;
        const d = v.trim().replace(/[\/.]/g, '-').replace(/-(\d)(?=-|$)/g, '-0$1');
        if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) { toast('日付は 2025-07-26 のように入れてください', true); return; }
        try { await apiJSON('PATCH', `/api/albums/${id}`, { event_date: d || null }); await load(); } catch (err) { toast(err.message, true); }
      };
      $('#del-album').onclick = async () => {
        if (!await askConfirm(`「${album.title}」と中の写真${album.photos.length}枚を消します。元に戻せません。よろしいですか？`)) return;
        try { await apiJSON('DELETE', `/api/albums/${id}`); toast('アルバムを消しました'); location.hash = '#/albums'; } catch (err) { toast(err.message, true); }
      };
    }
  };

  main.innerHTML = `<header class="fos-pagehead" id="album-head"></header><div id="uploads"></div><div id="grid"></div>`;
  // ドラッグ&ドロップでも上げられる
  main.ondragover = (e) => { e.preventDefault(); main.classList.add('is-drop'); };
  main.ondragleave = () => main.classList.remove('is-drop');
  main.ondrop = (e) => { e.preventDefault(); main.classList.remove('is-drop'); upload([...e.dataTransfer.files].filter((f) => /^(image|video)\//.test(f.type))); };
  $('#grid').addEventListener('click', (e) => {
    const b = e.target.closest('[data-open]'); if (!b) return;
    const pick = albumState.photoUploader;
    const view = pick && album.photos.some((p) => p.uploaded_by_name === pick) ? { ...album, photos: album.photos.filter((p) => p.uploaded_by_name === pick) } : album;
    openViewer(view, +b.dataset.open, load);
  });

  async function upload(files) {
    if (!files.length) return;
    const box = $('#uploads');
    box.innerHTML = `<section class="fos-card fos-card--pad fos-upload"><div class="fos-upload__head"><strong id="up-label"></strong><span class="fos-muted" id="up-sub"></span></div><div class="fos-progress"><span id="up-bar"></span></div></section>`;
    let done = 0, failed = 0, bytes = 0;
    const reasons = [];
    const total = files.reduce((s, f) => s + f.size, 0);
    const progress = new Map();
    const paintUp = () => {
      const sent = bytes + [...progress.values()].reduce((s, v) => s + v, 0);
      $('#up-label').textContent = `${done + failed} / ${files.length} 件`;
      $('#up-sub').textContent = failed ? `${failed}件うまく上がりませんでした` : '上げています…';
      $('#up-bar').style.width = `${total ? Math.min(100, (sent / total) * 100) : 0}%`;
    };
    paintUp();
    const queue = files.slice();
    const worker = async () => {
      while (queue.length) {
        const f = queue.shift();
        try {
          await uploadOne(id, f, (n) => { progress.set(f, n); paintUp(); });
          done++;
        } catch (e) { failed++; reasons.push(`${f.name}: ${e.message}`); console.error(e); }
        progress.delete(f); bytes += f.size; paintUp();
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    $('#up-sub').textContent = failed ? `${failed}件うまく上がりませんでした — ${reasons.slice(0, 3).join(' / ')}${reasons.length > 3 ? ' ほか' : ''}` : 'すべて上がりました';
    toast(`${done}件を追加しました`);
    await load();
    if (!failed) setTimeout(() => { if ($('#uploads')) $('#uploads').innerHTML = ''; }, 2500);
  }

  await load();
  // タイムラインの「いいね」「コメント」から来たときは、その写真を開く
  if (openPhoto && album?.photos?.some((p) => p.id === openPhoto)) openViewer(album, openPhoto, load);
}

// iPhone の Safari などは file.type を空で渡すことがあるので、そのときは拡張子から決める(サーバーの mediaType と同じ表)
const MEDIA_EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', heif: 'image/heif', avif: 'image/avif', mp4: 'video/mp4', mov: 'video/quicktime', qt: 'video/quicktime', m4v: 'video/x-m4v', webm: 'video/webm', '3gp': 'video/3gpp' };
const mediaTypeOf = (file) => {
  const t = (file.type || '').split(';')[0].trim().toLowerCase();
  if (t && t !== 'application/octet-stream') return t;
  return MEDIA_EXT[(file.name.match(/\.([A-Za-z0-9]{1,5})$/)?.[1] ?? '').toLowerCase()] || t || 'application/octet-stream';
};
async function uploadOne(albumId, file, onProgress) {
  const type = mediaTypeOf(file);
  const isVideo = type.startsWith('video/');
  const meta = isVideo ? await videoMeta(file) : await imageMeta(file);
  const taken = (!isVideo && await exifDate(file)) || new Date(file.lastModified + 9 * 3600e3).toISOString().slice(0, 19);
  const { id } = await apiJSON('POST', `/api/albums/${albumId}/photos`, {
    file_name: file.name, content_type: type, size: file.size,
    width: meta.width, height: meta.height, taken_at: taken,
  });
  if (meta.thumb) await putBlob(`/api/photos/${id}/thumb`, meta.thumb, 'image/jpeg');
  try {
    if (file.size <= SINGLE_MAX) await putBlob(`/api/photos/${id}/original`, file, type, onProgress);
    else await putMultipart(id, file, onProgress);
  } catch (e) {
    // 途中で止まったものは消す(アルバムに「上げ中」のまま残さない)
    apiJSON('DELETE', `/api/photos/${id}`).catch(() => {});
    throw e;
  }
  return id;
}

// 1回で送れる大きさ(サーバーの MAX_ORIGINAL より少し小さく)。超えるもの(長い動画)は分けて送る
const SINGLE_MAX = 90 * 1024 * 1024;
async function putMultipart(id, file, onProgress) {
  const { part_size } = await apiJSON('POST', `/api/photos/${id}/multipart`);
  const parts = [];
  for (let n = 1, offset = 0; offset < file.size; n++, offset += part_size) {
    const blob = file.slice(offset, Math.min(offset + part_size, file.size));
    let last;
    for (let tries = 0; tries < 3; tries++) {   // 通信が切れたら、その部分だけ送り直す
      try {
        const r = await putBlob(`/api/photos/${id}/parts/${n}`, blob, 'application/octet-stream', onProgress && ((loaded) => onProgress(offset + loaded)));
        parts.push({ part_number: r.part_number, etag: r.etag });
        last = null;
        break;
      } catch (e) { last = e; }
    }
    if (last) throw last;
  }
  await apiJSON('POST', `/api/photos/${id}/complete`, { parts });
}

function putBlob(url, blob, type, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('PUT', url);
    x.setRequestHeader('content-type', type);
    if (onProgress) x.upload.onprogress = (e) => onProgress(e.loaded);
    x.onload = () => {
      if (x.status < 300) { let r = {}; try { r = JSON.parse(x.responseText); } catch { /* 本文がないとき */ } return resolve(r); }
      let msg = ''; try { msg = JSON.parse(x.responseText).error; } catch { /* 本文が JSON でないとき */ }
      reject(new Error(msg || (x.status === 413 ? 'ファイルが大きすぎます' : `アップロードに失敗(${x.status})`)));
    };
    x.onerror = () => reject(new Error('通信に失敗しました'));
    x.send(blob);
  });
}

const THUMB = 480;
function canvasThumb(source, w, h) {
  const s = Math.min(1, THUMB / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * s); c.height = Math.round(h * s);
  c.getContext('2d').drawImage(source, 0, 0, c.width, c.height);
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.82));
}
async function imageMeta(file) {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const thumb = await canvasThumb(bmp, bmp.width, bmp.height);
    const out = { width: bmp.width, height: bmp.height, thumb };
    bmp.close();
    return out;
  } catch { return {}; } // HEIC など、このブラウザで読めない形式はサムネイルなし
}
// 動画の1コマをサムネイルにする。iPhone は同時にいくつも読むと止まるので、1本ずつ順に読む
let videoQueue = Promise.resolve();
function videoMeta(src) {
  const run = videoQueue.then(() => readVideoFrame(src));
  videoQueue = run.catch(() => {});
  return run;
}
function readVideoFrame(src) {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    const url = typeof src === 'string' ? src : URL.createObjectURL(src);
    let done = false, timer;
    const finish = (out) => {
      if (done) return; done = true; clearTimeout(timer);
      if (typeof src !== 'string') URL.revokeObjectURL(url);
      v.removeAttribute('src'); v.load();
      resolve(out);
    };
    let retried = false;
    const grab = async () => {
      if (done || !v.videoWidth) return;
      // 絵が出る前に取ると真っ黒になるので、そのときは少し待って取り直す
      if (!retried && flatFrame(v)) { retried = true; setTimeout(grab, 700); return; }
      try { finish({ width: v.videoWidth, height: v.videoHeight, thumb: await canvasThumb(v, v.videoWidth, v.videoHeight) }); }
      catch { finish({ width: v.videoWidth, height: v.videoHeight }); }
    };
    v.muted = true; v.playsInline = true;
    v.preload = typeof src === 'string' ? 'metadata' : 'auto';   // サーバーの動画は、1コマに要る分だけ読む
    v.onloadedmetadata = () => { v.currentTime = Math.min(0.5, (v.duration || 1) / 2); };
    v.onseeked = grab;
    // シークが返ってこないときは、読めた最初のコマを使う
    v.onloadeddata = () => setTimeout(grab, 1500);
    v.onerror = () => finish({});
    timer = setTimeout(() => (v.videoWidth ? grab() : finish({})), 20000);
    v.src = url; v.load();
  });
}
function flatFrame(v) {
  try {
    const c = document.createElement('canvas'); c.width = c.height = 8;
    const ctx = c.getContext('2d'); ctx.drawImage(v, 0, 0, 8, 8);
    const d = ctx.getImageData(0, 0, 8, 8).data;
    let lo = 255, hi = 0;
    for (let i = 0; i < d.length; i += 4) { const y = (d[i] + d[i + 1] + d[i + 2]) / 3; lo = Math.min(lo, y); hi = Math.max(hi, y); }
    return hi - lo < 6;
  } catch { return false; }
}
// 上げたときにサムネイルを作れなかった動画は、アルバムを開いたときにこの画面で作って足す
const thumbTried = new Set();
async function fillVideoThumbs(photos) {
  for (const p of photos) {
    if (p.kind !== 'video' || p.has_thumb || thumbTried.has(p.id)) continue;
    thumbTried.add(p.id);
    const meta = await videoMeta(photoSrc(p.id));
    if (!meta.thumb) continue;
    try { await putBlob(`/api/photos/${p.id}/thumb`, meta.thumb, 'image/jpeg'); } catch { continue; }
    p.has_thumb = 1;
    const ph = document.querySelector(`.fos-tile[data-open="${p.id}"] .fos-tile__ph`);
    if (ph) ph.outerHTML = `<img src="${photoSrc(p.id, true)}&t=${Date.now()}" alt="">`;
  }
}
// JPEG の EXIF から撮影日時(DateTimeOriginal)を読む
async function exifDate(file) {
  if (!/jpe?g$/i.test(file.type)) return null;
  try {
    const buf = new DataView(await file.slice(0, 256 * 1024).arrayBuffer());
    if (buf.getUint16(0) !== 0xffd8) return null;
    let off = 2;
    while (off < buf.byteLength - 4) {
      const marker = buf.getUint16(off), len = buf.getUint16(off + 2);
      if (marker === 0xffe1 && buf.getUint32(off + 4) === 0x45786966) {
        const t = off + 10, le = buf.getUint16(t) === 0x4949;
        const u16 = (o) => buf.getUint16(t + o, le), u32 = (o) => buf.getUint32(t + o, le);
        const findTag = (ifd, tag) => { const n = u16(ifd); for (let i = 0; i < n; i++) { const e = ifd + 2 + i * 12; if (u16(e) === tag) return e; } return null; };
        const ifd0 = u32(4);
        const exifPtr = findTag(ifd0, 0x8769); if (exifPtr == null) return null;
        const exif = u32(exifPtr + 8);
        const dt = findTag(exif, 0x9003) ?? findTag(exif, 0x9004); if (dt == null) return null;
        const p = u32(dt + 8); let s = '';
        for (let i = 0; i < 19; i++) s += String.fromCharCode(buf.getUint8(t + p + i));
        const m = s.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
        return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}` : null;
      }
      off += 2 + len;
    }
  } catch { /* 読めなければ使わない */ }
  return null;
}

// 拡大表示(前後・スワイプ・いいね・コメント・ダウンロード・表紙・削除)
function openViewer(album, startId, reload) {
  const list = album.photos;
  let i = Math.max(0, list.findIndex((p) => p.id === startId));
  const el = document.createElement('div');
  el.className = 'fos-viewer';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', album.title);
  document.body.appendChild(el);
  document.body.style.overflow = 'hidden';
  let changed = false;
  // 見終わった動画の読み込みを止める(外しただけでは裏で読み続ける)
  const stopVideo = () => el.querySelectorAll('video').forEach((v) => { v.pause(); v.removeAttribute('src'); v.load(); });
  const close = () => { stopVideo(); el.remove(); document.body.style.overflow = ''; document.removeEventListener('keydown', onKey); if (changed) reload(); };
  // 前後へ: 並べた3枚(前・今・次)を横にすべらせてから描き直す
  let moving = false;
  const go = (d) => {
    const n = i + d;
    if (moving || n < 0 || n >= list.length) return;
    const track = el.querySelector('.fos-viewer__track');
    if (!track || matchMedia('(prefers-reduced-motion: reduce)').matches) { i = n; paint(); return; }
    moving = true;
    track.style.transition = 'transform .26s cubic-bezier(.2, .8, .2, 1)';
    track.style.transform = `translateX(${d > 0 ? '-66.6667%' : '0%'})`;
    const done = () => { if (!moving) return; moving = false; i = n; paint(); };
    track.addEventListener('transitionend', done, { once: true });
    setTimeout(done, 400);
  };
  const snapBack = (track) => { track.style.transition = 'transform .22s cubic-bezier(.2, .8, .2, 1)'; track.style.transform = ''; };
  const onKey = (e) => { if (e.target.closest?.('textarea,input')) return; if (e.key === 'Escape') close(); if (e.key === 'ArrowLeft') go(-1); if (e.key === 'ArrowRight') go(1); };
  document.addEventListener('keydown', onKey);
  // スワイプ: 指に合わせて写真が動き、離したときに 1/4 より多く動かしたか、さっと払ったら前後へ。端では重くする
  let drag = null, dragged = false;
  el.addEventListener('pointerdown', (e) => {
    if (moving || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (!e.target.closest('.fos-viewer__stage') || e.target.closest('button')) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, lock: null, vx: 0, lx: e.clientX, lt: e.timeStamp };
  });
  el.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.lock) {
      if (Math.hypot(dx, dy) < 8) return;
      drag.lock = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (drag.lock === 'x') { try { el.setPointerCapture(e.pointerId); } catch { /* なくても動く */ } }
    }
    if (drag.lock !== 'x') return;
    const dt = e.timeStamp - drag.lt;
    if (dt > 0) { drag.vx = (e.clientX - drag.lx) / dt; drag.lx = e.clientX; drag.lt = e.timeStamp; }
    const edge = (dx > 0 && i === 0) || (dx < 0 && i === list.length - 1);
    drag.dx = edge ? dx * 0.3 : dx;
    const track = el.querySelector('.fos-viewer__track');
    if (track) { track.style.transition = 'none'; track.style.transform = `translateX(calc(-33.3333% + ${drag.dx}px))`; }
  });
  const endDrag = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    if (d.lock !== 'x') return;
    dragged = true; setTimeout(() => { dragged = false; }, 0);
    const track = el.querySelector('.fos-viewer__track');
    const w = el.querySelector('.fos-viewer__stage')?.clientWidth || innerWidth;
    const fast = Math.abs(d.vx) > 0.45 && Math.sign(d.vx) === Math.sign(d.dx);
    const dir = d.dx < 0 && (d.dx < -w / 4 || fast) && i < list.length - 1 ? 1 : d.dx > 0 && (d.dx > w / 4 || fast) && i > 0 ? -1 : 0;
    if (dir) go(dir); else if (track) snapBack(track);
  };
  el.addEventListener('pointerup', endDrag);
  el.addEventListener('pointercancel', endDrag);

  // 前後の写真(すべらせたときに見える小さな絵)
  const peek = (q) => (q?.has_thumb ? `<img src="${photoSrc(q.id, true)}" alt="" draggable="false">` : '');
  const paint = async () => {
    const p = list[i];
    const when2 = p.taken_at ? p.taken_at.replace('T', ' ').slice(0, p.taken_at.slice(11, 19) === '12:00:00' ? 10 : 16).replace(/-/g, '/') : '日付なし';
    stopVideo();
    el.innerHTML = `
      <div class="fos-viewer__top">
        <span>${i + 1} / ${list.length}</span>
        <div class="fos-viewer__tools">
          <button class="fos-iconbtn" data-act="download" aria-label="保存する" title="保存する">${svg('M12 4v11M7 10l5 5 5-5M5 19.5h14')}</button>
          ${album.can_edit ? `<button class="fos-iconbtn" data-act="cover" aria-label="表紙にする" title="表紙にする">${svg('M5 4.5h14v15l-7-4-7 4z')}</button>` : ''}
          ${p.can_delete ? `<button class="fos-iconbtn" data-act="delete" aria-label="消す" title="消す">${svg('M5 7h14M10 7V4.5h4V7M7 7l1 12.5h8L17 7')}</button>` : ''}
          <button class="fos-iconbtn" data-act="close" aria-label="閉じる" title="閉じる">${svg('M6 6l12 12M18 6 6 18')}</button>
        </div>
      </div>
      <div class="fos-viewer__stage">
        <button class="fos-viewer__nav fos-viewer__nav--prev" data-act="prev" aria-label="前へ" ${i === 0 ? 'hidden' : ''}>${svg('m14 7-5 5 5 5')}</button>
        <div class="fos-viewer__track">
          <div class="fos-viewer__slide" aria-hidden="true">${peek(list[i - 1])}</div>
          <div class="fos-viewer__slide">${p.kind === 'video'
            ? `<video src="${viewSrc(p)}" controls playsinline preload="auto" ${p.has_thumb ? `poster="${photoSrc(p.id, true)}"` : ''}></video>`
            : `${peek(p)}<img class="fos-viewer__photo" src="${viewSrc(p)}" alt="${esc(p.caption || '')}" draggable="false">`}</div>
          <div class="fos-viewer__slide" aria-hidden="true">${peek(list[i + 1])}</div>
        </div>
        <button class="fos-viewer__nav fos-viewer__nav--next" data-act="next" aria-label="次へ" ${i === list.length - 1 ? 'hidden' : ''}>${svg('m10 7 5 5-5 5')}</button>
      </div>
      <div class="fos-viewer__bar">
        <div class="fos-viewer__info"><strong>${esc(p.uploaded_by_name ?? '')}</strong><span>${when2}</span>${p.taken_at && kidsAgesOn(p.taken_at.slice(0, 10)) ? `<span class="fos-viewer__ages">${esc(kidsAgesOn(p.taken_at.slice(0, 10)))}</span>` : ''}${p.caption ? `<p>${esc(p.caption)}</p>` : ''}</div>
        <div class="fos-viewer__acts">
          <button class="fos-viewer__like ${p.liked ? 'is-on' : ''}" data-act="like" aria-pressed="${!!p.liked}">${svg(HEART, 'fos-heart')} <span>${p.likes || ''}</span></button>
          <button class="fos-viewer__like" data-act="comments">コメント ${p.comments || ''}</button>
        </div>
      </div>
      <div class="fos-viewer__comments" hidden></div>`;
    // 動画は開いたら(すべらせて来たときも)すぐ再生する。音つきで流せないブラウザでは、音を消して流す(コントロールで音を出せる)
    const v = el.querySelector('.fos-viewer__slide:not([aria-hidden]) video');
    // 写真は、いまの1枚を読み終えてから前後の写真を読んでおく(先に読むと通信を取り合う)
    const photo = el.querySelector('.fos-viewer__photo');
    const ahead = () => { if (list[i] === p) for (const q of [list[i + 1], list[i - 1]]) if (q?.kind === 'image') new Image().src = viewSrc(q); };
    if (photo) { if (photo.complete) ahead(); else photo.onload = ahead; }
    v?.play().catch(() => { v.muted = true; v.play().catch(() => {}); });
  };
  el.addEventListener('click', async (e) => {
    if (dragged) return;   // すべらせたあとのクリックでは閉じない
    const b = e.target.closest('[data-act]'); if (!b) { if (e.target === el || e.target.matches('.fos-viewer__stage, .fos-viewer__track, .fos-viewer__slide')) close(); return; }
    const p = list[i];
    try {
      switch (b.dataset.act) {
        case 'close': return close();
        case 'prev': return go(-1);
        case 'next': return go(1);
        case 'like': {
          const ph = p;
          ph.liked = true; ph.likes = (ph.likes || 0) + 1; changed = true;
          tapLike(`photo:${ph.id}`, b, (n) => apiJSON('POST', `/api/photos/${ph.id}/like`, { n }), (likes, failed) => {
            ph.likes = likes ?? Math.max((ph.likes || 0) - failed, 0);
            if (list[i] === ph) b.querySelector('span').textContent = ph.likes || '';   // ほかの写真へ移っていたら、その写真の数は触らない
          });
          return;
        }
        case 'download': return savePhoto(p);
        case 'cover': await apiJSON('PATCH', `/api/albums/${album.id}`, { cover_photo_id: p.id }); changed = true; return toast('表紙にしました');
        case 'delete':
          if (!await askConfirm('この写真を消します。元に戻せません。よろしいですか？')) return;
          await apiJSON('DELETE', `/api/photos/${p.id}`); changed = true; list.splice(i, 1); toast('消しました');
          if (!list.length) return close();
          i = Math.min(i, list.length - 1); return paint();
        case 'comments': {
          const box = el.querySelector('.fos-viewer__comments');
          if (!box.hidden) { box.hidden = true; return; }
          const cs = await apiJSON('GET', `/api/photos/${p.id}/comments`);
          box.innerHTML = `<ul>${cs.map((c) => `<li><strong>${esc(c.by)}</strong> ${mentionHL(esc(c.body))}</li>`).join('') || '<li class="fos-muted">まだコメントはありません</li>'}</ul>
            <form class="fos-form fos-form--inline" data-comment><input name="body" maxlength="500" placeholder="コメントを書く" required><button class="fos-btn fos-btn--primary fos-btn--sm">送る</button></form>`;
          box.hidden = false;
          wireMention(box.querySelector('[data-comment]').body);
          box.querySelector('[data-comment]').onsubmit = async (ev) => {
            ev.preventDefault();
            try { await apiJSON('POST', `/api/photos/${p.id}/comments`, { body: ev.target.body.value.trim() }); p.comments = (p.comments || 0) + 1; changed = true; box.hidden = true; b.click(); }
            catch (err) { toast(err.message, true); }
          };
          return;
        }
      }
    } catch (err) { toast(err.message, true); }
  });
  paint();
}

// 読み込めなかった画像を消す(インラインの onerror は CSP で使えないので、ここでまとめて受ける)
document.addEventListener('error', (e) => {
  const t = e.target;
  if (t instanceof HTMLImageElement && t.dataset.gone) (t.dataset.gone === 'parent' ? t.parentElement : t)?.remove();
}, true);

// 文の中の https://… を押せるリンクにする(esc したあとの文に使う。すでにリンクの中のものはそのまま)。URL は ASCII の文字だけ
const linkify = (html) => html.replace(/(?<!href="|">)https:\/\/[!#-&*-;=?-~]+/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${esc(linkLabel(u))}</a>`);
// 長い URL は、読みやすいように「ドメイン/…」で出す(押せば元の URL に行く)
function linkLabel(escapedUrl) {
  const u = escapedUrl.replace(/&amp;/g, '&');
  if (u.length <= 40) return u.replace(/^https:\/\//, '');
  try { const x = new URL(u); return `${x.hostname.replace(/^www\./, '')}${x.pathname.length > 1 || x.search ? '/…' : ''}`; } catch { return `${u.slice(0, 37)}…`; }
}
// コメントの文を読みやすく: 改行・箇条書き・番号・太字・リンク(mdLite)。①②… で続けて書かれた手順は、番号の箇条書きにする。
// clamp: 長いとき(およそ5行より長い)は先だけ見せて「さらに表示」で開く(タイムラインの返信)
// ───────── メンション(「@名前」。src/mentions.ts) ─────────
// 呼べる相手: 家庭秘書と家族(自分は除く)
const mentionNames = () => [SECRETARY, ...(state.ctx?.family ?? []).map((f) => f.name).filter((n) => n && n !== state.ctx?.me?.name)];
// 描いた HTML の中の「@名前」を目立たせる(タグの中は触らない)
function mentionHL(html) {
  const names = [SECRETARY, ...(state.ctx?.family ?? []).map((f) => f.name)].filter(Boolean).sort((a, b) => b.length - a.length);
  if (!/[@＠]/.test(html) || !names.length) return html;
  const re = new RegExp(`[@＠](${names.map((n) => esc(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'g');
  return html.split(/(<[^>]+>)/).map((part) => (part.startsWith('<') ? part : part.replace(re, '<span class="fos-mention">@$1</span>'))).join('');
}
// 書く欄で「@」を打つと、呼べる相手を欄の上に出す。押すと「@名前 」を入れる
// 書いている欄の「@名前」も青くする: 欄の文字を透明にし、同じ位置に同じ文を重ねて描く(欄の形・余白・文字はそのまま写す)
function mentionBackdrop(field) {
  if (field.tagName !== 'TEXTAREA') return;
  const wrap = document.createElement('span');
  wrap.className = 'fos-mentionfield';
  field.before(wrap);
  wrap.append(field);
  const hl = document.createElement('div');
  hl.className = 'fos-mentionfield__hl';
  hl.setAttribute('aria-hidden', 'true');
  wrap.append(hl);
  const cs = getComputedStyle(field);
  for (const k of ['boxSizing', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'textAlign']) hl.style[k] = cs[k];
  const sync = () => { hl.innerHTML = `${mentionHL(esc(field.value))}\n`; hl.scrollTop = field.scrollTop; };
  field.addEventListener('input', sync);
  field.addEventListener('scroll', () => { hl.scrollTop = field.scrollTop; });
  field.addEventListener('compositionstart', () => wrap.classList.add('is-composing'));
  field.addEventListener('compositionend', () => { wrap.classList.remove('is-composing'); sync(); });
  field.addEventListener('blur', () => wrap.classList.remove('is-composing'));
  sync();
}
function wireMention(field) {
  if (!field || field.dataset.mention) return;
  field.dataset.mention = '1';
  mentionBackdrop(field);
  const form = field.closest('form') ?? field;
  let pick = null;
  const hide = () => { pick?.remove(); pick = null; };
  const query = () => field.value.slice(0, field.selectionStart ?? field.value.length).match(/[@＠]([^\s@＠]{0,20})$/);
  const insert = (name) => {
    const m = query(); if (!m) return;
    const end = field.selectionStart ?? field.value.length, start = end - m[0].length;
    field.value = `${field.value.slice(0, start)}@${name} ${field.value.slice(end)}`;
    const at = start + name.length + 2;
    field.setSelectionRange(at, at);
    field.dispatchEvent(new Event('input'));
    hide(); field.focus();
  };
  // 候補は、欄の上に顔写真と名前の縦の一覧で出す(右上のアカウントのメニューと同じ部品)。上下の矢印で選び、Enter・Tab で入れる
  let active = 0;
  const mark = () => pick?.querySelectorAll('[data-name]').forEach((b, i) => b.classList.toggle('is-active', i === active));
  const show = () => {
    const m = query();
    const names = m ? mentionNames().filter((n) => n.startsWith(m[1])) : [];
    if (!names.length) return hide();
    pick ??= Object.assign(document.createElement('div'), { className: 'fos-account__menu fos-mentionpick' });
    pick.innerHTML = names.map((n) => `<button class="fos-account__item" type="button" data-name="${esc(n)}">${personAv(n)}<span>${esc(n)}</span></button>`).join('');
    active = 0; mark();
    if (!pick.isConnected) { form.classList.add('fos-mentionhost'); form.append(pick); }
    pick.onpointerdown = (e) => e.preventDefault();   // 押しても欄からフォーカスを外さない
    pick.onclick = (e) => { const b = e.target.closest('[data-name]'); if (b) insert(b.dataset.name); };
  };
  field.addEventListener('input', show);
  field.addEventListener('click', show);
  field.addEventListener('keydown', (e) => {
    if (!pick || e.isComposing) return;
    const items = pick.querySelectorAll('[data-name]');
    if (e.key === 'Escape') { e.preventDefault(); hide(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); active = (active + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length; mark(); }
    else if ((e.key === 'Enter' || e.key === 'Tab') && !e.metaKey && !e.ctrlKey) { e.preventDefault(); insert(items[active].dataset.name); }
  });
  field.addEventListener('blur', () => setTimeout(hide, 150));
}
function richText(src, clamp = false) {
  let t = String(src ?? '').replace(/\r\n/g, '\n');
  const circled = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳';
  if ((t.match(/[①-⑳]/g) ?? []).length >= 2) {
    t = t.replace(/\s*([①-⑳])\s*/g, (_, c) => `\n${circled.indexOf(c) + 1}. `).replace(/^\n/, '');
    // 最後の手順のあとに続く「出典は…」「よければ…」は、箇条書きから出す
    t = t.replace(/(\n\d+\. [^\n]*?。)\s*((?:出典|参考|よければ|なお|ほかに)[^\n]*)$/, '$1\n\n$2');
  }
  // 「こども家庭庁の児童手当(https://…)」のように、名前のあとに括弧で URL が続くものは、名前をリンクにする
  t = t.replace(/([^\n、。：:「」『』\s()（）\[\]]{1,60})[(（](https:\/\/[^\s)）]+)[)）]/g, (_, pre, url) => {
    // 「出典は〇〇」「〇〇と△△」の「は」「と」「や」より後ろだけを名前にする(短くなりすぎるときは全部)
    const cut = Math.max(pre.lastIndexOf('は'), pre.lastIndexOf('と'), pre.lastIndexOf('や'));
    const label = cut >= 0 && pre.length - cut - 1 >= 3 ? pre.slice(cut + 1) : pre;
    return `${pre.slice(0, pre.length - label.length)}[${label}](${url})`;
  });
  const html = `<div class="fos-md fos-md--comment">${mentionHL(mdLite(t))}</div>`;
  const long = t.length > 140 || t.split('\n').filter((l) => l.trim()).length > 4;
  return clamp && long ? `<div class="fos-clamp">${html}</div><button class="fos-more" type="button" data-more>さらに表示</button>` : html;
}
// 「さらに表示」: 押すと、その返信を全部見せる(画面のどこでも同じ)
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-more]');
  if (!b) return;
  e.preventDefault(); e.stopPropagation();
  b.previousElementSibling?.classList.add('is-open');
  b.remove();
}, true);
// ルールの本文を読みやすく: 見出し(## ###)・箇条書き(- と 1.)・チェック(- [ ])・表(| |)・太字・コード・リンク。先に esc するので安全
function mdLite(src) {
  // 印に使う文字が本文にもともとあると、印を戻すときにリンクの属性の中へ入り込むので、先に取り除く
  src = String(src ?? '').replace(/\u{F8FF}/gu, '');
  // Markdown のリンクは先に印に置き換え、linkify を通したあとで戻す(linkify がリンクの属性の中に入り込まないように)
  const inline = (t) => {
    const links = [];
    const marked = t.replace(/\[([^\]]+)\]\((https:\/\/[^\s)"<>]+)\)/g, (_, label, url) => { links.push(`<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`); return `\u{F8FF}${links.length - 1}\u{F8FF}`; });
    return linkify(marked
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>'))
      .replace(/\u{F8FF}(\d+)\u{F8FF}/gu, (_, i) => links[+i] ?? '');
  };
  const lines = esc(src).split('\n');
  const out = [];
  let para = [], list = null;
  const endPara = () => { if (para.length) { out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; } };
  const endList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    let m;
    if (!l.trim()) { endPara(); endList(); continue; }
    if ((m = l.match(/^(#{2,4})\s+(.*)$/))) { endPara(); endList(); const h = Math.min(6, m[1].length + 1); out.push(`<h${h}>${inline(m[2])}</h${h}>`); continue; }
    if (/^\|.*\|\s*$/.test(l)) {
      endPara(); endList();
      const rows = [];
      while (i < lines.length && /^\|.*\|\s*$/.test(lines[i])) rows.push(lines[i++]);
      i--;
      const cells = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const body = rows.filter((r) => !/^\|\s*:?-{2,}/.test(r));
      out.push(`<div class="fos-md__table"><table><thead><tr>${cells(body[0]).map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${body.slice(1).map((r) => `<tr>${cells(r).map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    if ((m = l.match(/^\s*- \[( |x)\]\s+(.*)$/i))) { endPara(); if (list !== 'ul class="fos-md__check"') { endList(); out.push('<ul class="fos-md__check">'); list = 'ul class="fos-md__check"'; } out.push(`<li><input type="checkbox" disabled ${m[1].toLowerCase() === 'x' ? 'checked' : ''}> ${inline(m[2])}</li>`); continue; }
    if ((m = l.match(/^\s*[-*]\s+(.*)$/))) { endPara(); if (list !== 'ul') { endList(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${inline(m[1])}</li>`); continue; }
    if ((m = l.match(/^\s*\d+\.\s+(.*)$/))) { endPara(); if (list !== 'ol') { endList(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${inline(m[1])}</li>`); continue; }
    endList(); para.push(l);
  }
  endPara(); endList();
  return out.join('').replace(/<\/ul class="fos-md__check">/g, '</ul>');
}
// ルールのカード: ふだんはタイトルと1行目だけ。タップで全文。del を付けると、全文の下に「消す」(ルールブックの画面で親だけ)
function ruleCard(r, { del = false } = {}) {
  const first = String(r.body).split('\n').map((x) => x.replace(/[#*`|>-]/g, '').trim()).find(Boolean) ?? '';
  return `<details class="fos-rule"><summary><div class="fos-rule__head"><span class="fos-badge">${r.kind === 'procedure' ? '手順' : 'ルール'}</span>${deptChip(r.department)}</div><h3 class="fos-rule__title">${esc(r.title)}</h3><p class="fos-rule__lead">${esc(first.length > 90 ? `${first.slice(0, 88)}…` : first)}</p><span class="fos-rule__more">タップで全文</span></summary><div class="fos-rule__body fos-md">${mdLite(r.body)}</div>${del ? `<div class="fos-btnrow fos-rule__acts"><button class="fos-btn fos-btn--ghost fos-btn--sm" data-rb-del="${r.id}" type="button">消す</button></div>` : ''}</details>`;
}
async function viewRules(main) {
  const rules = await api('list_rules', {});
  main.innerHTML = `${pageHead('ルールブック', '家のルールと、緊急時やライフイベントの手順', '共通の機能')}
    <section class="fos-card fos-card--pad"><input class="fos-search" id="rq" type="search" placeholder="ルールを探す"></section>
    <div class="fos-rules" id="rules"></div>`;
  const paint = (q) => { const rows = rules.filter((r) => !q || r.title.includes(q) || r.body.includes(q)); $('#rules').innerHTML = rows.length ? rows.map((r) => ruleCard(r, { del: state.isParent })).join('') : emptyState('まだありません'); };
  $('#rq').oninput = (e) => paint(e.target.value.trim());
  $('#rules').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-rb-del]'); if (!b) return;
    const r = rules.find((x) => x.id === +b.dataset.rbDel); if (!r) return;
    if (!await askConfirm(`「${r.title}」をルールブックから消します。元に戻せません。よろしいですか？`, '消す')) return;
    b.disabled = true;
    try {
      await api('update_rule', { id: r.id, delete: true });
      rules.splice(rules.indexOf(r), 1);
      paint($('#rq').value.trim());
      toast('ルールブックから消しました');
    } catch (err) { toast(err.message, true); b.disabled = false; }
  });
  paint('');
}

// ───────── デモモード(管理者だけ) ─────────
// オンにすると、この端末だけダミーデータの家族で動く。本物のデータには触れない(src/demo.ts)
async function wireDemo() {
  let d;
  try { d = await (await fetch('/api/demo')).json(); } catch (e) { return; }
  if (!d || !d.available) return;
  document.documentElement.dataset.demo = d.on ? 'on' : 'off';
  const LV = { admin: '管理者', parent: '親', child: '子' };
  const cur = d.on ? (d.family ?? []).find((m) => m.id === d.as) ?? (d.family ?? []).find((m) => m.level === 'admin') : null;
  $('#demo-badge').hidden = !d.on;
  if (cur) $('#demo-badge').textContent = `デモ: ${cur.name.split(' ').at(-1)}(${LV[cur.level]})`;
  const box = $('#demo-menu');
  box.innerHTML = d.on
    ? `<p class="fos-account__note">誰として見るか(権限ごとの見え方を確かめる)</p>
       ${(d.family ?? []).map((m) => `<button class="fos-account__item ${cur && m.id === cur.id ? 'is-current' : ''}" type="button" data-demo="as" data-as="${m.id}">${cur && m.id === cur.id ? '✓ ' : ''}${esc(m.name)}(${LV[m.level]})</button>`).join('')}
       <hr class="fos-account__rule">
       <button class="fos-account__item" type="button" data-demo="reset">デモのデータを作り直す</button>
       <button class="fos-account__item" type="button" data-demo="off">デモモードを終える</button>`
    : `<button class="fos-account__item" type="button" data-demo="on">デモモードを始める</button>
       <p class="fos-account__note">ダミーの家族のデータで画面を見せられます。この端末だけに効きます</p>`;
  box.hidden = false;
  box.onclick = async (e) => {
    const b = e.target.closest('[data-demo]');
    if (!b) return;
    const what = b.dataset.demo;
    if (what === 'reset' && !await askConfirm('デモのデータを最初の状態に戻します。デモで足した・変えたものは消えます(本物のデータはそのままです)')) return;
    b.disabled = true;
    b.textContent = what === 'off' ? '終えています…' : what === 'as' ? '切り替えています…' : 'デモのデータを用意しています…';
    try {
      const res = await fetch(what === 'reset' ? '/api/demo/reset' : '/api/demo', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on: what !== 'off', as: what === 'as' ? Number(b.dataset.as) : undefined }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `エラー(${res.status})`);
      location.hash = '#/';
      location.reload();
    } catch (err) { toast(err.message, true); b.disabled = false; }
  };
}

// ───────── 通知(上の帯のベル)と Web Push ─────────
// 通知は家族OSがつくる(朝のまとめ・リマインド・任されたタスク・タスクへのコメント・申請・届いたメールなど)。
// 種類ごとに、本人が「端末にも届ける・ベルだけ・出さない」を選べる(#/notify)。
// 許可した端末には Web Push でも届く(LINE の通数は使わない)。
const bell = { items: [], unread: 0, key: null, timer: null };
const BELL_ICON = {
  digest: 'M4.5 5.5h15v14h-15zM4.5 10h15M9 3.5v4M15 3.5v4M8 14h4',
  reminder: 'M12 7.5V12l3 2M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16z',
  task_assigned: 'M4.5 4.5h15v15h-15zM8.5 12l2.5 2.5 4.5-5',
  request: 'M4.5 12h11M11.5 7.5 16 12l-4.5 4.5M19.5 5v14',
  request_decided: 'M5 12.5 10 17.5 19 7',
  mail: 'M4 6.5h16v11H4zM4 7l8 6 8-6',
  task_comment: 'M5 5.5h14v10H10l-4 3.5v-3.5H5z',
  nursery: 'M4 10.5 12 5l8 5.5M6 9.5V19h12V9.5M10 19v-4.5h4V19',
  task_done: 'M5 12.5 10 17.5 19 7',
  task_update: 'M4.5 4.5h15v15h-15zM8 12h8M13 9l3 3-3 3',
  task_overdue: 'M12 7.5V12l3 2M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16z',
  comment: 'M5 5.5h14v10H10l-4 3.5v-3.5H5z',
  like: 'M12 20s-7-4.3-7-9.5a4 4 0 0 1 7-2.6 4 4 0 0 1 7 2.6C19 15.7 12 20 12 20z',
  event_assigned: 'M4.5 5.5h15v14h-15zM4.5 10h15M9 3.5v4M15 3.5v4',
  insight: 'M12 3.5a5.5 5.5 0 0 0-3 10.1V16h6v-2.4a5.5 5.5 0 0 0-3-10.1zM9.5 19h5',
  login_link: 'M10 7V5.5h9v13h-9V17M4 12h10M11 9l3 3-3 3',
};
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

async function bellLoad() {
  try {
    const d = await getJSON('/api/notifications');
    bell.items = d.items; bell.unread = d.unread; bell.key = d.push?.key ?? null;
  } catch (e) { return; }
  const c = $('#bell-count');
  c.hidden = !bell.unread;
  c.textContent = bell.unread > 99 ? '99+' : String(bell.unread);
  $('#bell-btn').setAttribute('aria-label', bell.unread ? `通知(未読 ${bell.unread}件)` : '通知');
  if (navigator.setAppBadge) (bell.unread ? navigator.setAppBadge(bell.unread) : navigator.clearAppBadge()).catch(() => {});
  // 開いている一覧は、中身が変わったときだけ描き直す(押している最中に描き直すと、押したことが消えるため)
  if (!$('#bell-panel').hidden && bellSig() !== bell.painted) bellPaint();
}
const bellSig = () => (bell.items ?? []).map((n) => `${n.id}:${n.read_at ? 1 : 0}`).join(',');

async function bellRead(body) {
  await apiJSON('POST', '/api/notifications/read', body).catch(() => {});
  await bellLoad();
}

function bellPaint() {
  bell.painted = bellSig();
  const panel = $('#bell-panel');
  const list = bell.items.length
    ? `<ul class="fos-bell__list">${bell.items.map((n) => `
        <li><a class="fos-bell__item${n.read_at ? '' : ' is-unread'}" href="${esc(n.url || '#/')}" data-id="${n.id}">
          <span class="fos-bell__icon">${svg(BELL_ICON[n.kind] || 'M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 2h-14z')}</span>
          <span class="fos-bell__text"><strong>${esc(n.title)}</strong>${n.body ? `<span class="fos-bell__body">${esc(n.body)}</span>` : ''}<span class="fos-bell__time">${ago(n.created_at)}</span></span>
        </a></li>`).join('')}</ul>`
    : `<div class="fos-bell__empty">通知はまだありません</div>`;
  panel.innerHTML = `
    <div class="fos-bell__head"><strong>通知</strong><span>${bell.unread ? '<button class="fos-bell__link" type="button" id="bell-all">すべて既読にする</button>' : ''}<a class="fos-bell__link" href="#/notify" id="bell-prefs">設定</a></span></div>
    ${list}
    <div class="fos-bell__foot" id="bell-push"></div>`;
  $('#bell-all')?.addEventListener('click', () => bellRead({ all: true }));
  $('#bell-prefs')?.addEventListener('click', () => bellClose());
  // 押したら、その画面を開く(いま開いている画面と同じでも開き直す)
  panel.querySelectorAll('.fos-bell__item').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    bellClose();
    if (a.classList.contains('is-unread')) bellRead({ ids: [Number(a.dataset.id)] });
    const to = a.getAttribute('href') || '#/';
    if (location.hash === to || (to === '#/' && !location.hash)) route(); else location.hash = to;
  }));
  pushPaint();
}

// この端末に Web Push で届けるかどうか
async function pushPaint() {
  const box = $('#bell-push');
  if (!box) return;
  if (document.documentElement.dataset.demo === 'on') { box.innerHTML = '<span>デモ中は端末の通知の設定はできません</span>'; return; }
  if (!bell.key) { box.innerHTML = '<span>端末への通知は準備中です(管理者が鍵を設定すると使えます)</span>'; return; }
  if (!pushSupported()) {
    box.innerHTML = isIOS() && !isStandalone()
      ? '<span>iPhone では、Safari の共有ボタンから「ホーム画面に追加」して開くと、通知を受け取れます(iOS 16.4 以降)</span>'
      : inLineApp() ? `<span>${LINE_NOTE}。開いた先で通知を受け取れます</span>` : '<span>このブラウザは端末への通知に対応していません</span>';
    return;
  }
  if (Notification.permission === 'denied') { box.innerHTML = '<span>この端末では通知が止められています。端末の設定で、このアプリの通知を許可してください</span>'; return; }
  const reg = await navigator.serviceWorker.getRegistration('/');
  const sub = await reg?.pushManager.getSubscription();
  box.innerHTML = sub
    ? `<span>この端末に届きます</span><button class="fos-bell__link" type="button" id="push-test">テスト</button><button class="fos-bell__link" type="button" id="push-off">止める</button>`
    : `<span>この端末にも通知を届けますか？</span><button class="fos-btn fos-btn--primary fos-btn--sm" type="button" id="push-on">届ける</button>`;
  $('#push-on')?.addEventListener('click', () => pushEnable().catch((e) => toast(e.message, true)));
  $('#push-off')?.addEventListener('click', () => pushDisable().catch((e) => toast(e.message, true)));
  $('#push-test')?.addEventListener('click', async () => {
    try { await apiJSON('POST', '/api/push/test', {}); toast('テストの通知を送りました'); } catch (e) { toast(e.message, true); }
  });
}

function keyBytes(b64) {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

async function pushEnable() {
  // 許可を聞くのは、ボタンを押したときだけ
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') { toast('通知が許可されませんでした', true); return pushPaint(); }
  const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(bell.key) });
  await apiJSON('POST', '/api/push/subscribe', { ...sub.toJSON(), device: deviceName() });
  toast('この端末に通知を届けます');
  pushPaint();
}

async function pushDisable() {
  const reg = await navigator.serviceWorker.getRegistration('/');
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await apiJSON('POST', '/api/push/unsubscribe', { endpoint: sub.endpoint });
    await sub.unsubscribe();
  }
  toast('この端末への通知を止めました');
  pushPaint();
}

function bellClose() {
  $('#bell-panel').hidden = true;
  $('#bell-btn').setAttribute('aria-expanded', 'false');
}

function wireBell() {
  const panel = $('#bell-panel');
  $('#bell-btn').onclick = (e) => {
    e.stopPropagation();
    if (!panel.hidden) return bellClose();
    panel.hidden = false;
    $('#bell-btn').setAttribute('aria-expanded', 'true');
    bellPaint();
    bellLoad();
  };
  document.addEventListener('click', (e) => { if (!e.target.closest('.fos-bell')) bellClose(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) { bellClose(); $('#bell-btn').focus(); } });

  // 通知を押して開いたとき(?read=<id>)は、その通知を既読にして URL を戻す
  const u = new URL(location.href);
  const readId = Number(u.searchParams.get('read'));
  if (readId) {
    u.searchParams.delete('read');
    history.replaceState(null, '', u.pathname + u.search + u.hash);
    bellRead({ ids: [readId] });
  } else bellLoad();

  if ('serviceWorker' in navigator) {
    // 許可済みの端末では、Service Worker を新しいものにしておく
    if (window.Notification?.permission === 'granted') navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data?.type === 'fos-notification') bellLoad();
      if (e.data?.type === 'fos-open') {
        if (e.data.id) bellRead({ ids: [e.data.id] });
        if (e.data.url) location.hash = e.data.url;
      }
    });
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') bellLoad(); });
  bell.timer = setInterval(() => { if (document.visibilityState === 'visible') bellLoad(); }, 120_000);
}

// ───────── はじめ ─────────
// 開いてすぐメニューと右上のアイコンを描けるよう、前回の自分(親か・管理者か・アイコン)を端末に覚えておく。
// get_context を待ってからメニューを足すと、読み込み中に押したところと別の項目に跳んでしまう
const ME_KEY = 'fos-me';
function cachedMe() { try { return JSON.parse(localStorage.getItem(ME_KEY) || 'null'); } catch (e) { return null; } }

(async function boot() {
  wireShell();
  state.demoReady = wireDemo(); // デモの中で読み込みに失敗しても、デモを終えられるように先に出す
  const before = cachedMe();
  if (before) {
    state.isParent = !!before.parent; state.isAdmin = !!before.admin;
    renderNav();
    if (before.avatar) { const b = $('#account-btn'); b.classList.add('has-img'); b.innerHTML = `<img src="${esc(before.avatar)}" alt="">`; }
  }
  try {
    state.ctx = await api('get_context', {});
  } catch (e) {
    if (!document.body.classList.contains('is-signed-out')) $('#main').innerHTML = `<div class="fos-notice fos-notice--error">${esc(e.message)}</div>`;
    return;
  }
  state.isParent = state.ctx.me.role === 'parent';
  state.isAdmin = state.ctx.me.level === 'admin';
  // 覚えていた権限より広いとき(メニューの項目を先に消してしまった)は、描き直す
  if (before && ((state.isParent && !before.parent) || (state.isAdmin && !before.admin))) {
    try { localStorage.removeItem(ME_KEY); } catch (e) {}
    location.reload(); return;
  }
  refreshAccountAvatar();
  try { localStorage.setItem(ME_KEY, JSON.stringify({ parent: state.isParent, admin: state.isAdmin, avatar: memberAvatar(state.ctx.me.name) || null })); } catch (e) {}
  $('#brand-item').hidden = !state.isAdmin;
  getJSON('/api/brand').then(applyBrand).catch(() => {});
  $('#account-name').textContent = `${state.ctx.me.name}さん(${{ admin: '管理者', parent: '親', child: '子' }[state.ctx.me.level]})`;
  renderNav();
  wireBell();
  window.addEventListener('hashchange', route);
  route();
})();
