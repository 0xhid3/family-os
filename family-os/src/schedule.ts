// 子どもの予防接種・乳幼児健診の時期(生年月日から計算する目安)
//
// 日本の定期接種の「標準的な接種時期」と、よく受ける任意接種・乳幼児健診をもとにした目安。
// 実際の時期・対象・ワクチンの種類は自治体の案内とかかりつけ医に合わせる(画面とお知らせにもそう書く)。
// 済んだものは immunizations に code で記録する。

import { addDays } from './time';

export interface ScheduleItem {
  code: string;
  name: string;
  group: '定期接種' | '任意接種' | '健診';
  from: string; // 目安の始まり(YYYY-MM-DD)
  to: string;   // 目安の終わり
  note?: string;
}

type Def = { code: string; name: string; group: ScheduleItem['group']; from: Age; to: Age; note?: string; girlsOnly?: boolean };
type Age = { m?: number; d?: number } | { school: 'nencho-start' | 'nencho-end' | 'sho6-start' | 'kou1-end' };

const DEFS: Def[] = [
  // 乳幼児健診(自治体で時期が少し違う)
  { code: 'checkup-1m', name: '1か月健診', group: '健診', from: { m: 1 }, to: { m: 2 } },
  { code: 'checkup-3m', name: '3〜4か月健診', group: '健診', from: { m: 3 }, to: { m: 5 } },
  { code: 'checkup-6m', name: '6〜7か月健診', group: '健診', from: { m: 6 }, to: { m: 8 } },
  { code: 'checkup-9m', name: '9〜10か月健診', group: '健診', from: { m: 9 }, to: { m: 11 } },
  { code: 'checkup-18m', name: '1歳6か月健診', group: '健診', from: { m: 18 }, to: { m: 24 } },
  { code: 'checkup-3y', name: '3歳児健診', group: '健診', from: { m: 36 }, to: { m: 48 } },
  // 定期接種
  { code: 'hepb-1', name: 'B型肝炎 1回目', group: '定期接種', from: { m: 2 }, to: { m: 3 } },
  { code: 'hepb-2', name: 'B型肝炎 2回目', group: '定期接種', from: { m: 3 }, to: { m: 4 } },
  { code: 'hepb-3', name: 'B型肝炎 3回目', group: '定期接種', from: { m: 7 }, to: { m: 9 } },
  { code: 'rota-1', name: 'ロタウイルス 1回目', group: '定期接種', from: { m: 2 }, to: { d: 104 }, note: '1回目は生後14週6日までに' },
  { code: 'rota-2', name: 'ロタウイルス 2回目', group: '定期接種', from: { m: 3 }, to: { d: 168 }, note: 'ワクチンの種類で2回か3回' },
  { code: 'pcv-1', name: '小児用肺炎球菌 1回目', group: '定期接種', from: { m: 2 }, to: { m: 3 } },
  { code: 'pcv-2', name: '小児用肺炎球菌 2回目', group: '定期接種', from: { m: 3 }, to: { m: 4 } },
  { code: 'pcv-3', name: '小児用肺炎球菌 3回目', group: '定期接種', from: { m: 4 }, to: { m: 6 } },
  { code: 'pcv-4', name: '小児用肺炎球菌 追加', group: '定期接種', from: { m: 12 }, to: { m: 15 } },
  { code: 'dtpipvhib-1', name: '5種混合 1回目', group: '定期接種', from: { m: 2 }, to: { m: 3 } },
  { code: 'dtpipvhib-2', name: '5種混合 2回目', group: '定期接種', from: { m: 3 }, to: { m: 4 } },
  { code: 'dtpipvhib-3', name: '5種混合 3回目', group: '定期接種', from: { m: 4 }, to: { m: 6 } },
  { code: 'dtpipvhib-4', name: '5種混合 追加', group: '定期接種', from: { m: 12 }, to: { m: 19 }, note: '3回目から6〜18か月あけて' },
  { code: 'bcg', name: 'BCG', group: '定期接種', from: { m: 5 }, to: { m: 8 }, note: '1歳になるまでに' },
  { code: 'mr-1', name: '麻しん風しん(MR) 1期', group: '定期接種', from: { m: 12 }, to: { m: 24 } },
  { code: 'varicella-1', name: '水痘 1回目', group: '定期接種', from: { m: 12 }, to: { m: 15 } },
  { code: 'varicella-2', name: '水痘 2回目', group: '定期接種', from: { m: 18 }, to: { m: 24 }, note: '1回目から6〜12か月あけて' },
  { code: 'je-1', name: '日本脳炎 1期 1回目', group: '定期接種', from: { m: 36 }, to: { m: 48 } },
  { code: 'je-2', name: '日本脳炎 1期 2回目', group: '定期接種', from: { m: 36 }, to: { m: 48 }, note: '1回目から6〜28日あけて' },
  { code: 'je-3', name: '日本脳炎 1期 追加', group: '定期接種', from: { m: 48 }, to: { m: 60 } },
  { code: 'mr-2', name: '麻しん風しん(MR) 2期', group: '定期接種', from: { school: 'nencho-start' }, to: { school: 'nencho-end' }, note: '小学校入学前の1年(年長)' },
  { code: 'je-4', name: '日本脳炎 2期', group: '定期接種', from: { m: 108 }, to: { m: 120 } },
  { code: 'dt-2', name: '二種混合(DT) 2期', group: '定期接種', from: { m: 132 }, to: { m: 144 } },
  { code: 'hpv', name: 'HPV(子宮頸がん予防)', group: '定期接種', from: { school: 'sho6-start' }, to: { school: 'kou1-end' }, note: '小6〜高1の女子。標準は中1', girlsOnly: true },
  // 任意接種(よく受けるもの)
  { code: 'mumps-1', name: 'おたふくかぜ 1回目', group: '任意接種', from: { m: 12 }, to: { m: 15 } },
  { code: 'mumps-2', name: 'おたふくかぜ 2回目', group: '任意接種', from: { school: 'nencho-start' }, to: { school: 'nencho-end' } },
];

export const SCHEDULE_CODES = new Set(DEFS.map((d) => d.code));

function addMonths(ymd: string, m: number): string {
  const [y, mo, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, mo - 1 + m, 1));
  const last = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  dt.setUTCDate(Math.min(d, last));
  return dt.toISOString().slice(0, 10);
}

// 小学校に入る年(4月2日〜翌4月1日生まれが同じ学年)
function schoolEntryYear(birth: string): number {
  const y = Number(birth.slice(0, 4));
  return birth.slice(5) >= '04-02' ? y + 7 : y + 6;
}

function at(birth: string, a: Age): string {
  if ('school' in a) {
    const e = schoolEntryYear(birth);
    return {
      'nencho-start': `${e - 1}-04-01`, 'nencho-end': `${e}-03-31`,
      'sho6-start': `${e + 5}-04-01`, 'kou1-end': `${e + 10}-03-31`,
    }[a.school];
  }
  let out = addMonths(birth, a.m ?? 0);
  if (a.d) out = addDays(out, a.d);
  return out;
}

export function scheduleFor(birth: string, isGirl: boolean): ScheduleItem[] {
  return DEFS.filter((d) => !d.girlsOnly || isGirl)
    .map((d) => ({ code: d.code, name: d.name, group: d.group, from: at(birth, d.from), to: at(birth, d.to), note: d.note }))
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
}

export function isGirlRelation(relation: string | null | undefined): boolean {
  return !!relation && /(女|娘)/.test(relation);
}
