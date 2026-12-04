// タイムラインの表(feed_items)を、元の表のトリガーで保つための SQL を作る。
//   node scripts/schema/feed.mjs            → 表・索引・トリガー・今ある投稿の書き込み(migration にそのまま使える)
//   import { feedSchema } from './feed.mjs' → 作り直し(rebuild.mjs)のときに、表を作り直したあとトリガーを付け直す
//
// feed_items に置くのは「何が・いつ・誰に見せるか」だけ(type・item_id・grp・at・dept・audience・owner_id)。
// 画面に出す中身(題・人の名前・補足)は、タイムラインを読むときに元の表から id で引く(src/web.ts の TIMELINE_PARTS)。
// 投稿の決まり(どの行が投稿になるか・時刻・部門)を変えるときは、ここと TIMELINE_PARTS を一緒に直し、migration で作り直す。
//
// トリガーは、元の行が増えた・直った・消えたときに、その行から作る投稿を「消してから作り直す」。
//   - 先に消すので、外の文の衝突の決まり(INSERT OR IGNORE など)に左右されない
//   - 直したときは、投稿の中身に関わる列(UPDATE OF)が変わったときだけ動く
import { fileURLToPath } from 'node:url';

const COLS = 'type, item_id, grp, at, dept, audience, owner_id';

// 1行 → 1投稿の種類。key は元の行を指す条件(R は NEW か OLD)、id は投稿の id(元の表の列から作る)
//   at・dept・audience・owner・cond は元の表の列の式(1つの表だけを読むので、列名はそのまま書く)
const SIMPLE = [
  {
    table: 'tasks', watch: ['created_at', 'completed_at', 'status', 'department_id', 'recurrence_of'],
    items: [
      // 繰り返しのタスクの次の回は「追加」として出さない
      { type: 'task_added', grp: 'tasks', at: 'created_at', dept: 'department_id', cond: 'recurrence_of IS NULL' },
      { type: 'task_done', grp: 'tasks', at: 'completed_at', dept: 'department_id', cond: `status = 'done'` },
    ],
  },
  { table: 'events', watch: ['created_at', 'department_id'], items: [{ type: 'event_added', grp: 'events', at: 'created_at', dept: 'department_id' }] },
  // 家族会議の項目は、種類(決めたこと・話すこと)が投稿の種類になる
  { table: 'meeting_items', watch: ['kind', 'created_at', 'department_id'], items: [{ type: ['meeting_decision', 'meeting_topic'], typeExpr: `'meeting_' || kind`, grp: 'family', at: 'created_at', dept: 'department_id' }] },
  {
    table: 'requests', watch: ['created_at', 'decided_at', 'status', 'department_id', 'requester_id'],
    items: [
      { type: 'request_added', grp: 'family', at: 'created_at', dept: 'department_id', owner: 'requester_id' },
      { type: 'request_decided', grp: 'family', at: 'decided_at', dept: 'department_id', owner: 'requester_id', cond: `status IN ('approved', 'rejected')` },
    ],
  },
  { table: 'rules', watch: ['created_at', 'department_id'], items: [{ type: 'rule_added', grp: 'family', at: 'created_at', dept: 'department_id' }] },
  { table: 'medical_visits', watch: ['created_at'], items: [{ type: 'visit_logged', grp: 'records', at: 'created_at', dept: `'health'` }] },
  { table: 'growth_records', watch: ['created_at'], items: [{ type: 'growth_logged', grp: 'records', at: 'created_at', dept: `'health'` }] },
  // 贈り物は親にだけ見せる
  { table: 'gifts', watch: ['created_at'], items: [{ type: 'gift_logged', grp: 'records', at: 'created_at', dept: `'relations'`, audience: `'parents'` }] },
  // 育児記録は授乳・睡眠で行が多いので、「できたこと」の行のときだけ動かす(when)
  { table: 'baby_logs', watch: ['kind', 'created_at'], when: `kind = 'milestone'`, items: [{ type: 'baby_milestone', grp: 'records', at: 'created_at', dept: `'health'`, cond: `kind = 'milestone'` }] },
  {
    table: 'baby_diary', watch: ['body', 'photo_id', 'updated_at'],
    key: (R) => `member_id = ${R}.member_id AND day = ${R}.day`,
    id: (R) => `${R ? `${R}.` : ''}member_id * 100000 + cast(replace(${R ? `${R}.` : ''}day, '-', '') AS INTEGER) % 100000`,
    items: [{ type: 'baby_diary', grp: 'records', at: 'updated_at', dept: `'health'`, cond: 'body IS NOT NULL OR photo_id IS NOT NULL' }],
  },
  { table: 'minutes', watch: ['created_at'], items: [{ type: 'minutes_added', grp: 'records', at: 'created_at', dept: `'management'` }] },
  { table: 'goals', watch: ['created_at', 'department_id'], items: [{ type: 'goal_added', grp: 'records', at: 'created_at', dept: `coalesce(department_id, 'management')` }] },
  // 提案は、いちばん新しいコメントの時刻まで上げる(同じ提案は1つだけ出す。コメントのトリガーが作り直す)
  {
    table: 'insights', watch: ['status', 'created_at', 'department_id', 'audience'],
    items: [{ type: 'insight_posted', grp: 'insights', at: `max(created_at, coalesce((SELECT max(c.created_at) FROM insight_comments c WHERE c.insight_id = insights.id), created_at))`, dept: 'department_id', audience: 'audience', cond: `status = 'active'` }],
  },
  { table: 'mails', watch: ['received_at', 'department_id'], items: [{ type: 'mail_received', grp: 'mail', at: 'received_at', dept: 'department_id' }] },
  { table: 'documents', watch: ['created_at', 'department_id'], items: [{ type: 'document_added', grp: 'documents', at: 'created_at', dept: 'department_id' }] },
  { table: 'albums', watch: ['created_at', 'department_id'], items: [{ type: 'album_created', grp: 'album', at: 'created_at', dept: 'department_id' }] },
];

const typesOf = (s) => s.items.flatMap((i) => [i.type].flat());
const q = (s) => `'${s}'`;

// 元の行(where で絞る)から投稿の行を作る SELECT
function simpleSelect(s, item, where) {
  const id = s.id ? s.id(null) : 'id';
  const cond = [where, `${item.at} IS NOT NULL`, ...(item.cond ? [`(${item.cond})`] : [])].join(' AND ');
  return `SELECT ${item.typeExpr ?? q(item.type)}, ${id}, '${item.grp}', ${item.at}, ${item.dept}, ${item.audience ?? 'NULL'}, ${item.owner ?? 'NULL'} FROM ${s.table} WHERE ${cond}`;
}

function simpleTriggers(s) {
  const key = s.key ?? ((R) => `id = ${R}.id`);
  const del = (R) => `DELETE FROM feed_items WHERE type IN (${typesOf(s).map(q).join(', ')}) AND item_id = ${s.id ? s.id(R) : `${R}.id`};`;
  const ins = (R) => s.items.map((i) => `INSERT INTO feed_items (${COLS}) ${simpleSelect(s, i, key(R))};`);
  const when = (R) => (s.when ? ` WHEN ${s.when.replace(/\b(kind)\b/g, `${R}.$1`)}` : '');
  const t = s.table;
  return [
    `CREATE TRIGGER ${t}_feed_insert AFTER INSERT ON ${t} FOR EACH ROW${when('NEW')}\nBEGIN\n  ${[del('NEW'), ...ins('NEW')].join('\n  ')}\nEND;`,
    `CREATE TRIGGER ${t}_feed_update AFTER UPDATE OF ${s.watch.join(', ')} ON ${t} FOR EACH ROW${s.when ? `${when('OLD')} OR${when('NEW').slice(5)}` : ''}\nBEGIN\n  ${[del('OLD'), del('NEW'), ...ins('NEW')].join('\n  ')}\nEND;`,
    `CREATE TRIGGER ${t}_feed_delete AFTER DELETE ON ${t} FOR EACH ROW${when('OLD')}\nBEGIN\n  ${del('OLD')}\nEND;`,
  ];
}

// 提案へのコメント: もとの提案の投稿を作り直す(時刻がいちばん新しいコメントに上がる・消したら戻る)
const INSIGHTS = SIMPLE.find((s) => s.table === 'insights');
const refreshInsight = (idExpr) => [
  `DELETE FROM feed_items WHERE type = 'insight_posted' AND item_id = ${idExpr};`,
  `INSERT INTO feed_items (${COLS}) ${simpleSelect(INSIGHTS, INSIGHTS.items[0], `id = ${idExpr}`)};`,
];
const insightCommentTriggers = () => [
  `CREATE TRIGGER insight_comments_feed_insert AFTER INSERT ON insight_comments FOR EACH ROW\nBEGIN\n  ${refreshInsight('NEW.insight_id').join('\n  ')}\nEND;`,
  `CREATE TRIGGER insight_comments_feed_update AFTER UPDATE OF insight_id, created_at ON insight_comments FOR EACH ROW\nBEGIN\n  ${[...refreshInsight('OLD.insight_id'), ...refreshInsight('NEW.insight_id')].join('\n  ')}\nEND;`,
  `CREATE TRIGGER insight_comments_feed_delete AFTER DELETE ON insight_comments FOR EACH ROW\nBEGIN\n  ${refreshInsight('OLD.insight_id').join('\n  ')}\nEND;`,
];

// 写真の投稿: 同じアルバム・同じ人・同じ分(created_at の先頭16文字)に上げた写真を1つにまとめる。
// id はまとめた中でいちばん新しい写真の id、時刻はいちばん古い写真の時刻、部門はアルバムの部門
const minute = (R) => `substr(${R}.created_at, 1, 16)`;
const sameGroup = (R, p = '') => `${p}album_id = ${R}.album_id AND ${p}uploaded_by IS ${R}.uploaded_by AND ${p}created_at >= ${minute(R)} AND ${p}created_at < ${minute(R)} || ':60'`;
const photoGroupSelect = (where) =>
  `SELECT 'photos_added', max(p.id), 'album', min(p.created_at), a.department_id, NULL, NULL FROM photos p CROSS JOIN albums a ON a.id = p.album_id WHERE p.status = 'ready'${where ? ` AND ${where}` : ''} GROUP BY p.album_id, p.uploaded_by, substr(p.created_at, 1, 16)`;
const delGroup = (R) => `DELETE FROM feed_items WHERE type = 'photos_added' AND item_id IN (SELECT id FROM photos WHERE ${sameGroup(R)} UNION ALL SELECT ${R}.id);`;
const insGroup = (R, extra) => `INSERT INTO feed_items (${COLS}) ${photoGroupSelect(sameGroup(R, 'p.') + (extra ? ` AND ${extra}` : ''))};`;
// いいね・写真へのコメント(写真が見られるとき。部門はアルバムの部門)
const likeSelect = (where) =>
  `SELECT 'photo_liked', l.photo_id * 1000 + l.member_id, 'album', l.created_at, a.department_id, NULL, NULL FROM photo_likes l CROSS JOIN photos p ON p.id = l.photo_id CROSS JOIN albums a ON a.id = p.album_id WHERE p.status = 'ready'${where ? ` AND ${where}` : ''}`;
const photoCommentSelect = (where) =>
  `SELECT 'photo_commented', c.id, 'album', c.created_at, a.department_id, NULL, NULL FROM photo_comments c CROSS JOIN photos p ON p.id = c.photo_id CROSS JOIN albums a ON a.id = p.album_id WHERE p.status = 'ready'${where ? ` AND ${where}` : ''}`;
// いいねの id は 写真の id × 1000 + 人の id なので、1枚の写真のいいねは id の範囲で引ける
const likeRange = (photoId) => `item_id >= ${photoId} * 1000 AND item_id < ${photoId} * 1000 + 1000`;
const delPhotoReactions = (R) => [
  `DELETE FROM feed_items WHERE type = 'photo_liked' AND ${likeRange(`${R}.id`)};`,
  `DELETE FROM feed_items WHERE type = 'photo_commented' AND item_id IN (SELECT id FROM photo_comments WHERE photo_id = ${R}.id);`,
];
const insPhotoReactions = (R) => [
  `INSERT INTO feed_items (${COLS}) ${likeSelect(`l.photo_id = ${R}.id`)};`,
  `INSERT INTO feed_items (${COLS}) ${photoCommentSelect(`c.photo_id = ${R}.id`)};`,
];
const photoTriggers = () => [
  `CREATE TRIGGER photos_feed_insert AFTER INSERT ON photos FOR EACH ROW\nBEGIN\n  ${[delGroup('NEW'), insGroup('NEW')].join('\n  ')}\nEND;`,
  // まとめが変わる(前のまとめと今のまとめ)。同じまとめのままなら、作るのは1回だけ
  `CREATE TRIGGER photos_feed_update AFTER UPDATE OF album_id, uploaded_by, created_at, status ON photos FOR EACH ROW\nBEGIN\n  ${[
    delGroup('OLD'), delGroup('NEW'),
    insGroup('OLD', `NOT (OLD.album_id IS NEW.album_id AND OLD.uploaded_by IS NEW.uploaded_by AND ${minute('OLD')} IS ${minute('NEW')})`),
    insGroup('NEW'),
    ...delPhotoReactions('OLD'), ...insPhotoReactions('NEW'),
  ].join('\n  ')}\nEND;`,
  // 写真を消すと、いいね・コメントも消える(ON DELETE CASCADE。それぞれのトリガーも動くが、ここでも消しておく)
  `CREATE TRIGGER photos_feed_delete AFTER DELETE ON photos FOR EACH ROW\nBEGIN\n  ${[delGroup('OLD'), insGroup('OLD'), `DELETE FROM feed_items WHERE type = 'photo_liked' AND ${likeRange('OLD.id')};`].join('\n  ')}\nEND;`,
];
const likeId = (R) => `${R}.photo_id * 1000 + ${R}.member_id`;
const photoLikeTriggers = () => [
  `CREATE TRIGGER photo_likes_feed_insert AFTER INSERT ON photo_likes FOR EACH ROW\nBEGIN\n  DELETE FROM feed_items WHERE type = 'photo_liked' AND item_id = ${likeId('NEW')};\n  INSERT INTO feed_items (${COLS}) ${likeSelect(`l.photo_id = NEW.photo_id AND l.member_id = NEW.member_id`)};\nEND;`,
  `CREATE TRIGGER photo_likes_feed_update AFTER UPDATE OF photo_id, member_id, created_at ON photo_likes FOR EACH ROW\nBEGIN\n  DELETE FROM feed_items WHERE type = 'photo_liked' AND item_id IN (${likeId('OLD')}, ${likeId('NEW')});\n  INSERT INTO feed_items (${COLS}) ${likeSelect(`l.photo_id = NEW.photo_id AND l.member_id = NEW.member_id`)};\nEND;`,
  `CREATE TRIGGER photo_likes_feed_delete AFTER DELETE ON photo_likes FOR EACH ROW\nBEGIN\n  DELETE FROM feed_items WHERE type = 'photo_liked' AND item_id = ${likeId('OLD')};\nEND;`,
];
const photoCommentTriggers = () => [
  `CREATE TRIGGER photo_comments_feed_insert AFTER INSERT ON photo_comments FOR EACH ROW\nBEGIN\n  DELETE FROM feed_items WHERE type = 'photo_commented' AND item_id = NEW.id;\n  INSERT INTO feed_items (${COLS}) ${photoCommentSelect('c.id = NEW.id')};\nEND;`,
  `CREATE TRIGGER photo_comments_feed_update AFTER UPDATE OF photo_id, created_at ON photo_comments FOR EACH ROW\nBEGIN\n  DELETE FROM feed_items WHERE type = 'photo_commented' AND item_id IN (OLD.id, NEW.id);\n  INSERT INTO feed_items (${COLS}) ${photoCommentSelect('c.id = NEW.id')};\nEND;`,
  `CREATE TRIGGER photo_comments_feed_delete AFTER DELETE ON photo_comments FOR EACH ROW\nBEGIN\n  DELETE FROM feed_items WHERE type = 'photo_commented' AND item_id = OLD.id;\nEND;`,
];
// アルバムの部門を変えたら、そのアルバムの写真の投稿・いいね・コメントの部門も変える
const albumDeptTrigger = () =>
  `CREATE TRIGGER albums_feed_dept AFTER UPDATE OF department_id ON albums FOR EACH ROW\nBEGIN\n  ${[
    `UPDATE feed_items SET dept = NEW.department_id WHERE type = 'photos_added' AND item_id IN (SELECT id FROM photos WHERE album_id = NEW.id);`,
    `UPDATE feed_items SET dept = NEW.department_id WHERE type = 'photo_liked' AND item_id IN (SELECT l.photo_id * 1000 + l.member_id FROM photos p CROSS JOIN photo_likes l ON l.photo_id = p.id WHERE p.album_id = NEW.id);`,
    `UPDATE feed_items SET dept = NEW.department_id WHERE type = 'photo_commented' AND item_id IN (SELECT c.id FROM photos p CROSS JOIN photo_comments c ON c.photo_id = p.id WHERE p.album_id = NEW.id);`,
  ].join('\n  ')}\nEND;`;

export const FEED_TABLE = `CREATE TABLE feed_items (
  type     TEXT NOT NULL,
  item_id  INTEGER NOT NULL,
  grp      TEXT NOT NULL,
  at       TEXT NOT NULL,
  dept     TEXT,
  audience TEXT,
  owner_id INTEGER,
  PRIMARY KEY (type, item_id)
) STRICT, WITHOUT ROWID;`;
export const FEED_INDEXES = [
  `CREATE INDEX feed_items_at ON feed_items (at);`,
  `CREATE INDEX feed_items_grp ON feed_items (grp, at);`,
];

export function feedTriggers() {
  return [...SIMPLE.flatMap(simpleTriggers), ...insightCommentTriggers(), ...photoTriggers(), ...photoLikeTriggers(), ...photoCommentTriggers(), albumDeptTrigger()];
}

// 今ある行から、投稿を全部作る(最初の1回と、確かめるときの「作り直した答え」)
export function feedBackfill() {
  return [
    ...SIMPLE.flatMap((s) => s.items.map((i) => `INSERT INTO feed_items (${COLS}) ${simpleSelect(s, i, '1')};`)),
    `INSERT INTO feed_items (${COLS}) ${photoGroupSelect('')};`,
    `INSERT INTO feed_items (${COLS}) ${likeSelect('')};`,
    `INSERT INTO feed_items (${COLS}) ${photoCommentSelect('')};`,
  ];
}

export function feedSchema() {
  return [FEED_TABLE, ...FEED_INDEXES, ...feedTriggers(), ...feedBackfill()].join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(`-- タイムラインの表(feed_items)。scripts/schema/feed.mjs で作った(直すときはそちらを直して作り直す)
-- タイムラインを読むたびに19の表を新しい順に引いて並べていたのを、この表を新しい順に30件読んで、中身だけ元の表から引くようにする。
-- 元の表のトリガーが、行が増えた・直った・消えたときに投稿を作り直す。最後に今ある投稿を全部書き込む`);
  console.log(feedSchema());
  console.log('PRAGMA optimize;');
}
