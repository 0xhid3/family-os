// 住まいの天気: 今・これからの時間ごと・7日間。家族みんなが使える
//   場所は「今の住まい」(residences)の住所から決める。外に渡すのは市区町村の名前と、そのおよその緯度経度だけで、番地や建物は渡さない。
//   緯度経度は国土地理院の住所検索、予報は Open-Meteo(鍵はいらない。家庭など非商用の利用に限る。画面に出どころのリンクを出す)。
//   取ってきた予報は settings の weather に置き、30分は使い回す。取り直せないときは、12時間以内のものを stale の印を付けて返す
import type { Env, ToolSpec } from './types';
import { addDays, atOf, nowAt, todayJST, weekdayOf } from './time';
import { readLimited } from './http';
import { ToolError, type Handler, S } from './toolkit';

const FRESH_MS = 30 * 60_000;
const STALE_MS = 12 * 3600_000;
const SOURCE = { name: 'Open-Meteo', url: 'https://open-meteo.com/' };

interface Forecast {
  current: { temperature_2m: number; apparent_temperature: number; weather_code: number };
  hourly: { time: string[]; temperature_2m: number[]; precipitation_probability: (number | null)[]; weather_code: number[] };
  daily: { time: string[]; weather_code: number[]; temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_probability_max: (number | null)[] };
}
interface Saved { area: string; lat: number; lon: number; fetched_at?: string; data?: Forecast }

// WMO の天気の番号 → 言葉と、画面の絵の種類
export function weatherOf(code: number): { label: string; icon: string } {
  if (code === 0) return { label: '快晴', icon: 'sun' };
  if (code === 1) return { label: '晴れ', icon: 'sun' };
  if (code === 2) return { label: '晴れ間あり', icon: 'partly' };
  if (code === 3) return { label: 'くもり', icon: 'cloud' };
  if (code === 45 || code === 48) return { label: '霧', icon: 'fog' };
  if (code >= 51 && code <= 57) return { label: '霧雨', icon: 'rain' };
  if (code === 65) return { label: '強い雨', icon: 'rain' };
  if (code >= 61 && code <= 67) return { label: '雨', icon: 'rain' };
  if (code >= 71 && code <= 77) return { label: '雪', icon: 'snow' };
  if (code >= 80 && code <= 82) return { label: 'にわか雨', icon: 'rain' };
  if (code === 85 || code === 86) return { label: 'にわか雪', icon: 'snow' };
  if (code >= 95) return { label: '雷雨', icon: 'thunder' };
  return { label: '不明', icon: 'cloud' };
}

// 住所から市区町村までを取り出す(番地を外に渡さないため)。都道府県から始まらない住所は null
export function areaOf(address: string): string | null {
  const a = address.normalize('NFKC').replace(/\s+/g, '');
  const pref = a.match(/^(東京都|北海道|京都府|大阪府|.{2,3}県)/)?.[1];
  if (!pref) return null;
  const rest = a.slice(pref.length);
  const city = rest.match(/^[^市区\d]+?郡[^市区\d]+?[町村]/)     // ○○郡○○町
    ?? rest.match(/^[^市\d]+市[^市\d]{1,4}?区/)                 // 政令指定都市の区
    ?? rest.match(/^[^\d]+?(?:市市|[市区])/)
    ?? rest.match(/^[^\d]+?[町村]/);
  return city ? pref + city[0] : null;
}

async function getJson(url: string): Promise<any> {
  const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(6000) });
  if (!res.ok) { await res.body?.cancel(); throw new Error(`${new URL(url).host} ${res.status}`); }
  const body = await readLimited(res, 1_000_000);
  if (!body) throw new Error('応答が大きすぎます');
  return JSON.parse(new TextDecoder().decode(body));
}

async function locate(area: string): Promise<{ lat: number; lon: number }> {
  const list = await getJson(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(area)}`);
  const hits = (Array.isArray(list) ? list : []).filter((x: any) => String(x?.properties?.title ?? '').startsWith(area));
  const hit = hits.find((x: any) => x.properties.title === area) ?? hits[0];
  const [lon, lat] = (hit?.geometry?.coordinates ?? []).map(Number);
  if (!(lat > 20 && lat < 46 && lon > 122 && lon < 154)) throw new Error('場所が見つかりません');
  return { lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100 };
}

async function fetchForecast(lat: number, lon: number): Promise<Forecast> {
  const q = new URLSearchParams({
    latitude: String(lat), longitude: String(lon), timezone: 'Asia/Tokyo', forecast_days: '8',
    current: 'temperature_2m,apparent_temperature,weather_code',
    hourly: 'temperature_2m,precipitation_probability,weather_code',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
  });
  const { current, hourly, daily } = await getJson(`https://api.open-meteo.com/v1/forecast?${q}`);
  if (typeof current?.temperature_2m !== 'number' || !Array.isArray(hourly?.time) || !Array.isArray(daily?.time)) throw new Error('予報の形が違います');
  return { current, hourly, daily };
}

async function load(env: Env): Promise<Saved | null> {
  const v = (await env.DB.prepare(`SELECT value FROM settings WHERE key = 'weather'`).first<{ value: string }>())?.value;
  try { return v ? JSON.parse(v) : null; } catch { return null; }
}
const save = (env: Env, s: Saved) => env.DB.prepare(
  `INSERT INTO settings (key, value) VALUES ('weather', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
).bind(JSON.stringify(s)).run();

// 保存した予報から、今より前の時間・日を落として、画面と家庭秘書に渡す形にする
export function shape(area: string, f: Forecast, fetchedAt: string, stale: boolean) {
  const r = Math.round, today = todayJST(), hour = nowAt().slice(0, 13);
  const hourly = f.hourly.time.map((time, i) => ({
    time, ...weatherOf(f.hourly.weather_code[i]), temp: r(f.hourly.temperature_2m[i]), rain: f.hourly.precipitation_probability[i] ?? null,
  })).filter((x) => x.time.slice(0, 13) >= hour).slice(0, 24);
  const days = f.daily.time.map((date, i) => ({
    date, weekday: weekdayOf(date), ...weatherOf(f.daily.weather_code[i]),
    max: r(f.daily.temperature_2m_max[i]), min: r(f.daily.temperature_2m_min[i]), rain: f.daily.precipitation_probability_max[i] ?? null,
  })).filter((x) => x.date >= today).slice(0, 7);
  // 古い予報のときは、取ったときの気温ではなく、今の時間の予報を「今」として出す
  const now = stale && hourly[0]
    ? { label: hourly[0].label, icon: hourly[0].icon, temp: hourly[0].temp, feels_like: null }
    : { ...weatherOf(f.current.weather_code), temp: r(f.current.temperature_2m), feels_like: r(f.current.apparent_temperature) };
  return { available: true, area, now, days, hourly, fetched_at: fetchedAt, stale, source: SOURCE };
}

// デモモードの天気。外には取りに行かず、今日を基準に作る
function demoForecast(): Forecast {
  const today = todayJST(), codes = [2, 61, 3, 0, 1, 80, 3, 1], rain = [10, 80, 30, 0, 10, 60, 20, 10];
  const time = Array.from({ length: 48 }, (_, h) => `${addDays(today, Math.floor(h / 24))}T${String(h % 24).padStart(2, '0')}:00`);
  return {
    current: { temperature_2m: 18, apparent_temperature: 17, weather_code: 2 },
    hourly: { time, temperature_2m: time.map((_, h) => 17 - 5 * Math.cos(((h % 24) - 2) / 24 * 2 * Math.PI)), precipitation_probability: time.map((_, h) => (h < 24 ? 10 : 80)), weather_code: time.map((_, h) => (h < 24 ? 2 : 61)) },
    daily: { time: codes.map((_, i) => addDays(today, i)), weather_code: codes, temperature_2m_max: codes.map((_, i) => 22 - (i % 3)), temperature_2m_min: codes.map((_, i) => 12 + (i % 2)), precipitation_probability_max: rain },
  };
}

export const weatherToolSpecs: ToolSpec[] = [{
  name: 'get_weather',
  description: '住まいの天気を見る(家族みんな)。now は今の天気と気温、hourly はこれから24時間、days は今日から7日間(max・min は気温℃、rain は降水確率%)。場所は住まいの住所の市区町村。「明日の天気は?」「傘いる?」「何を着せよう」に使う。stale が true なら、fetched_at の時点の古い予報だと伝える。available が false なら reason を伝える。',
  parameters: S({}),
}];

export const weatherHandlers: Record<string, Handler> = {
  async get_weather({ env }) {
    if (env.DEMO_DB && env.DB === env.DEMO_DB) return shape('東京都○○区', demoForecast(), nowAt(), false);
    const home = await env.DB.prepare(`SELECT address FROM residences WHERE status = 'current' ORDER BY id DESC LIMIT 1`).first<{ address: string | null }>();
    const area = areaOf(home?.address ?? '');
    if (!area) return { available: false, reason: '暮らしの「住まい」に、都道府県から始まる住所を入れると天気が出ます' };

    const saved = await load(env);
    const cur = saved?.area === area ? saved : null;
    const age = cur?.data && cur.fetched_at ? Date.now() - Date.parse(cur.fetched_at) : Infinity;
    if (cur?.data && age < FRESH_MS) return shape(area, cur.data, cur.fetched_at!, false);
    try {
      const at = cur ?? { area, ...(await locate(area)) };
      if (!cur) await save(env, at);   // 予報が取れなくても、場所は次から引き直さない
      const data = await fetchForecast(at.lat, at.lon);
      const fetched_at = atOf();
      await save(env, { area, lat: at.lat, lon: at.lon, fetched_at, data });
      return shape(area, data, fetched_at, false);
    } catch (e) {
      console.error('weather failed', String(e));
      if (cur?.data && age < STALE_MS) return shape(area, cur.data, cur.fetched_at!, true);
      throw new ToolError('天気を取ってこられませんでした。少し待ってからもう一度試してください');
    }
  },
};
