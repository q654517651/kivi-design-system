import { MODELS } from '@kivi';
import type { KwGroup, KwLog, KwMember, KwPlace, KwRecord, KwState, KwUnit } from './kiwi-types';

/*
  猕猴桃管理（11-27 原型）的种子数据和逐笔消耗记录。
  消耗记录不存本机：按成员 id + 日期用固定随机数现算，刷新后一样；本周已用由它加出来。
*/

/** 1 猕猴桃 ≈ 0.035 美元（平台固定汇率，文档 2 节） */
export const KIWI_USD = 0.035;
/** 演示里的「我」：账号菜单顶上那个 KIVI */
export const ME = 'me';

const DAY = 86_400_000;

/** 本周一 00:00（周额度重置时间，暂定） */
export function weekStart(now = Date.now()): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  const back = (d.getDay() + 6) % 7;
  return d.getTime() - back * DAY;
}

export const dayStart = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** 固定随机数：同一个种子永远出同一串 */
function rng(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T,>(r: () => number, list: T[]) => list[Math.floor(r() * list.length)];

const IMAGE_MODELS = MODELS.image.map((m) => m.value);
const VIDEO_MODELS = MODELS.video.map((m) => m.value);
const AUDIO_MODELS = MODELS.audio.map((m) => m.value);

/** 模型 id → 显示名、Logo */
export function modelInfo(id: string) {
  for (const list of Object.values(MODELS)) {
    const m = list.find((x) => x.value === id);
    if (m) return { label: m.label, icon: m.icon };
  }
  return { label: id, icon: undefined };
}

/** 某个成员某一天的消耗（不含发放、过期），按时间新到旧 */
function dayRecords(member: KwMember, day: number, now: number): KwRecord[] {
  if (day > now) return [];
  const r = rng(`${member.id}:${day}`);
  // 每天花多少大约是周上限 × 活跃度 / 5（工作日多、周末少）
  const weekend = [0, 6].includes(new Date(day).getDay());
  const budget = (member.weeklyLimit * member.activity) / 5 / (weekend ? 4 : 1);
  // 每个人常用的模型就那几个：图片 3 个、视频 2 个、音频 1 个
  const pr = rng(`${member.id}:models`);
  const mine = (list: string[], n: number) => [...list].sort(() => pr() - 0.5).slice(0, n);
  const imageModels = mine(IMAGE_MODELS, 3);
  const videoModels = mine(VIDEO_MODELS, 2);
  const audioModels = mine(AUDIO_MODELS, 1);
  const out: KwRecord[] = [];
  let spent = 0;
  let i = 0;
  while (spent < budget * (0.6 + r() * 0.8) && i < 12) {
    const roll = r();
    const kind = roll < 0.62 ? 'image' : roll < 0.92 ? 'video' : 'audio';
    const model = kind === 'image' ? pick(r, imageModels) : kind === 'video' ? pick(r, videoModels) : pick(r, audioModels);
    const cost = kind === 'image' ? [4, 8, 12, 16, 40][Math.floor(r() * 5)] : kind === 'video' ? 60 + Math.floor(r() * 12) * 20 : 6 + Math.floor(r() * 4) * 2;
    const at = day + (9 + r() * 12) * 3_600_000;
    if (at > now) break;
    out.push({
      id: `${member.id}-${day}-${i}`,
      at,
      reason: kind === 'image' ? '图片生成' : kind === 'video' ? '视频生成' : '音频生成',
      model,
      amount: -cost,
    });
    spent += cost;
    i++;
  }
  return out.sort((a, b) => b.at - a.at);
}

const cache = new Map<string, KwRecord[]>();

/** 成员在 [from, to) 里的消耗记录，新到旧 */
export function recordsOf(member: KwMember, from: number, to: number, now = Date.now()): KwRecord[] {
  const out: KwRecord[] = [];
  for (let day = dayStart(to - 1); day >= dayStart(from); day -= DAY) {
    const key = `${member.id}:${member.weeklyLimit}:${member.activity}:${day}:${day === dayStart(now) ? Math.floor(now / 600_000) : ''}`;
    let list = cache.get(key);
    if (!list) {
      list = dayRecords(member, day, now);
      cache.set(key, list);
    }
    out.push(...list.filter((x) => x.at >= from && x.at < to));
  }
  return out;
}

// ---------- 种子 ----------

/** 部门：部门 → 组（飞书读入的样子）；项目：业务线 → 项目分组（短剧分了，别的没分） */
const UNITS: Omit<KwUnit, 'adminIds'>[] = [
  { id: 'ou-design', dim: 'org', name: '设计部' },
  { id: 'ou-product', dim: 'org', name: '产品部' },
  { id: 'ou-tech', dim: 'org', name: '技术部' },
  { id: 'ou-art', dim: 'org', name: '美术中心' },
  { id: 'pu-drama', dim: 'project', name: '短剧' },
  { id: 'pu-kivi', dim: 'project', name: 'KIVI 平台' },
  { id: 'pu-global', dim: 'project', name: '海外发行' },
  { id: 'pu-game', dim: 'project', name: '游戏美术' },
];

/** 每组几个人（项目分组不在这里，人是按项目分进去的） */
const GROUPS: (Omit<KwGroup, 'adminIds'> & { size?: number })[] = [
  { id: 'og-ui', unitId: 'ou-design', name: 'UI 设计组', size: 10 },
  { id: 'og-gift', unitId: 'ou-design', name: '礼物设计组', size: 7 },
  { id: 'og-brand', unitId: 'ou-design', name: '品牌设计组', size: 6 },
  { id: 'og-pm', unitId: 'ou-product', name: '产品组', size: 7 },
  { id: 'og-ops', unitId: 'ou-product', name: '运营组', size: 5 },
  { id: 'og-fe', unitId: 'ou-tech', name: '前端组', size: 8 },
  { id: 'og-be', unitId: 'ou-tech', name: '后端组', size: 6 },
  { id: 'og-concept', unitId: 'ou-art', name: '原画组', size: 9 },
  { id: 'og-3d', unitId: 'ou-art', name: '3D 组', size: 6 },
  { id: 'pg-make', unitId: 'pu-drama', name: '内容制作' },
  { id: 'pg-publish', unitId: 'pu-drama', name: '内容发行' },
];

/** 各部门常去的项目（随机分人用） */
const LIKELY: Record<string, string[]> = {
  'ou-design': ['pu-drama', 'pu-kivi', 'pu-global'],
  'ou-product': ['pu-kivi', 'pu-drama'],
  'ou-tech': ['pu-kivi'],
  'ou-art': ['pu-game', 'pu-drama'],
};

const SURNAMES = '王李张刘陈杨黄赵吴周徐孙马朱胡郭何林罗高郑梁谢宋唐许韩冯邓曹彭曾萧田董潘袁蔡蒋余于杜叶程魏苏吕丁任卢姚沈钟姜崔谭陆范汪廖石金韦贾夏付方邹熊白孟秦邱侯江尹薛闫段雷龙黎史陶贺毛郝顾龚邵万覃武钱戴严欧莫孔向常汤康易乔赖文';
const GIVEN = ['子涵', '欣怡', '梓轩', '雨桐', '浩然', '一诺', '思远', '若溪', '嘉豪', '语嫣', '俊杰', '诗琪', '宇航', '梦瑶', '晨阳', '可馨', '明哲', '佳怡', '泽宇', '雪婷', '天佑', '安然', '博文', '静怡', '昊天', '晓彤', '文轩', '沐晴', '子墨', '书瑶'];

export function seedKiwi(): KwState {
  const r = rng('kivi-kiwi-seed-v3');
  const used = new Set<string>(['KIVI']);
  const name = () => {
    for (;;) {
      const n = pick(r, [...SURNAMES]) + pick(r, GIVEN);
      if (!used.has(n)) {
        used.add(n);
        return n;
      }
    }
  };
  /** 项目里的位置：短剧要分到制作或发行 */
  const place = (unitId: string): KwPlace => (unitId === 'pu-drama' ? { unitId, groupId: r() < 0.6 ? 'pg-make' : 'pg-publish' } : { unitId });
  const members: KwMember[] = [];
  // 「我」：设计部 · UI 设计组；在短剧（内容制作）和 KIVI 平台两个项目，各分摊 50%
  members.push({
    id: ME,
    name: 'KIVI',
    org: { unitId: 'ou-design', groupId: 'og-ui' },
    projects: [{ unitId: 'pu-drama', groupId: 'pg-make' }, { unitId: 'pu-kivi' }],
    weeklyLimit: 3000,
    tempLeft: 500,
    // 先扣临时额度：这 500 是本周已经从周额度用掉 1500 之后才加的，所以还剩着
    mark: { week: weekStart(), used: 1500, weekUsed: 1500 },
    activity: 0.5,
    adoption: 0.42,
    download: 0.31,
    joinedAt: Date.now() - 90 * DAY,
  });
  for (const g of GROUPS) {
    if (!g.size) continue;
    for (let i = members.filter((m) => m.org.groupId === g.id).length; i < g.size; i++) {
      const roll = r();
      const likely = [...LIKELY[g.unitId]].sort(() => r() - 0.5);
      // 大约 15% 不在项目里、60% 一个、25% 两个
      const projects = roll < 0.15 ? [] : roll < 0.75 || likely.length < 2 ? [place(likely[0])] : [place(likely[0]), place(likely[1])];
      members.push({
        id: `m${members.length}`,
        name: name(),
        org: { unitId: g.unitId, groupId: g.id },
        projects,
        weeklyLimit: pick(r, [1000, 2000, 3000, 3000, 3000, 5000]),
        tempLeft: r() < 0.3 ? pick(r, [0, 800, 1500, 3000, 5000]) : 0,
        activity: r() < 0.12 ? 0 : 0.2 + r() * 0.95,
        adoption: 0.15 + r() * 0.6,
        download: 0.08 + r() * 0.5,
        joinedAt: Date.now() - (20 + r() * 200) * DAY,
      });
    }
  }
  // 负责人：每个部门、每个组、每个项目、每个项目分组各一个（「我」当哪个由演示开关的身份决定，不写在这里）
  const inUnit = (u: Omit<KwUnit, 'adminIds'>) => members.filter((m) => m.id !== ME && (u.dim === 'org' ? m.org.unitId === u.id : m.projects.some((p) => p.unitId === u.id)));
  const inGroup = (g: Omit<KwGroup, 'adminIds'>) => members.filter((m) => m.id !== ME && (m.org.groupId === g.id || m.projects.some((p) => p.groupId === g.id)));
  const units: KwUnit[] = UNITS.map((u) => ({ ...u, adminIds: inUnit(u).slice(-1).map((m) => m.id) }));
  const groups: KwGroup[] = GROUPS.map(({ size: _size, ...g }) => ({ ...g, adminIds: inGroup(g).slice(0, 1).map((m) => m.id) }));

  const now = Date.now();
  const byName = (i: number) => members[i];
  const logs: KwLog[] = [
    { action: '增加临时额度', target: byName(8).name, before: '0', after: '10000', hours: 50 },
    { action: '调整周上限', target: byName(4).name, before: '2000', after: '3000', hours: 72 },
    { action: '调整项目', target: byName(3).name, before: '短剧', after: '短剧、KIVI 平台', hours: 96 },
    { action: '添加成员', target: byName(9).name, before: '', after: 'UI 设计组 · 周上限 2000', hours: 120 },
    { action: '导出', target: 'UI 设计组成员列表', before: '', after: '本周 · 10 人', hours: 130 },
    { action: '移除成员', target: '吴子轩', before: 'UI 设计组', after: '', hours: 160 },
  ].map((l, i) => ({ id: `log-seed-${i}`, at: now - l.hours * 3_600_000, operator: 'KIVI', action: l.action, target: l.target, before: l.before, after: l.after, scope: '部门 · 设计部 · UI 设计组' }));

  return { units, groups, members, logs };
}

/** 飞书通讯录（添加用户时搜的人，演示用） */
export const DIRECTORY = (() => {
  const r = rng('kivi-directory');
  const depts = ['设计中心', '产品部', '技术部', '市场部', '本地化中心', '美术中心'];
  const names = ['林知夏', '顾北辰', '沈清欢', '陆星河', '江映月', '许南风', '苏念安', '温以凡', '周屿', '季白', '程意', '宋知意', '叶听澜', '秦朗', '白露'];
  return names.map((n, i) => ({ id: `fs${i}`, name: n, dept: pick(r, depts) }));
})();
