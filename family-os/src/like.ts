// 「〜を含む」の LIKE の型(%語%)を作る。
// D1 は LIKE の型が 50 バイトを超えると「LIKE or GLOB pattern too complex」で失敗する。
// 日本語は1文字3バイトなので、% を2つ足すと 16 文字までしか入らない。長い語は頭から入るぶんだけで探す
// (当たる行は少し広がるが、検索そのものは失敗しない)。
// escape: true のときは \ % _ を \ で逃がす(呼ぶ側の SQL に ESCAPE '\' が要る)
const LIKE_MAX_BYTES = 50;
const bytes = (s: string) => new TextEncoder().encode(s).length;

export function likeContains(word: string, escape = false): string {
  const chars = Array.from(word);
  const make = (n: number) => {
    const w = chars.slice(0, n).join('');
    return `%${escape ? w.replace(/[\\%_]/g, (c) => '\\' + c) : w}%`;
  };
  let n = chars.length;
  while (n > 0 && bytes(make(n)) > LIKE_MAX_BYTES) n--;
  return make(n);
}
