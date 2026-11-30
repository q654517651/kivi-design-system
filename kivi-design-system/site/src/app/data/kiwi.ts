import { ApiError, request } from './api';
import { db } from './db';
import { demo } from './demo';
import { KIWI_USD, ME, recordsOf, seedKiwi, weekStart } from './kiwi-seed';
import type { KwDim, KwGroup, KwLog, KwMember, KwPlace, KwRole, KwState, KwUnit } from './kiwi-types';
import { createStore, uid, useStore } from './store';

/*
  猕猴桃管理（11-27 原型）的假后端：部门、项目、组、成员、操作日志，存本机。
  11-30 用户定：两个维度，部门（部门 → 组）和项目（业务线 → 项目分组，可以不分），都只有两层；
  额度挂在人身上（一人一份），两个维度看到的是同一个数；人最多在 2 个项目，分摊 100% 或各 50%。
  只要是管理员都能调额度、加人移人、标项目。页面只读这里、调这里的动作；所有改动都写操作日志。
  「我」的余额就是右上角那个余额（db.balance）：先扣临时额度、再扣周额度（11-30 用户定），
  「我」的本周已用 = 周上限 + 临时额度 − 余额，给「我」加额度时余额跟着加。
*/

export * from './kiwi-seed';
export type * from './kiwi-types';

export const kiwi = createStore<KwState>({ key: 'kivi-app-kiwi', version: 5, init: seedKiwi });
export const useKiwi = <S,>(selector: (s: KwState) => S) => useStore(kiwi, selector);

/** 当前操作人（演示里就是「我」） */
const OPERATOR = 'KIVI';

export const DIM_LABEL: Record<KwDim, string> = { org: '部门', project: '项目' };

// ---------- 身份：我在哪几个节点当负责人 ----------

export const ROLE_LABEL: Record<KwRole, string> = {
  user: '用户',
  'group-admin': '组负责人',
  'unit-admin': '部门 / 项目负责人',
  'super-admin': '超级管理员',
};
/** 演示身份对应的节点：都演示兼任两个维度。组负责人 = UI 设计组 + 短剧 · 内容制作，部门 / 项目负责人 = 设计部 + 短剧 */
const ROLE_NODES: Record<KwRole, string[]> = {
  user: [],
  'group-admin': ['og-ui', 'pg-make'],
  'unit-admin': ['ou-design', 'pu-drama'],
  'super-admin': [],
};
export const isManager = (role: KwRole) => role !== 'user';

/** 节点的负责人：数据里的 + 演示身份里「我」当的 */
export function adminsOf(node: KwUnit | KwGroup, role: KwRole = demo.get().role): string[] {
  return ROLE_NODES[role].includes(node.id) ? [ME, ...node.adminIds.filter((x) => x !== ME)] : node.adminIds;
}

/** 我能管什么：哪些维度、每个维度能不能看全部、整块管的部门 / 项目、单独管的组 */
export interface KwAccess {
  dims: KwDim[];
  all: boolean;
  units: string[];
  groups: string[];
}

export function accessOf(role: KwRole, state = kiwi.get()): KwAccess {
  if (role === 'super-admin') return { dims: ['org', 'project'], all: true, units: state.units.map((u) => u.id), groups: [] };
  const nodes = ROLE_NODES[role];
  const units = state.units.filter((u) => nodes.includes(u.id)).map((u) => u.id);
  const groups = state.groups.filter((g) => nodes.includes(g.id) && !units.includes(g.unitId)).map((g) => g.id);
  const dims = (['org', 'project'] as KwDim[]).filter((d) => state.units.some((u) => u.dim === d && (units.includes(u.id) || state.groups.some((g) => g.unitId === u.id && groups.includes(g.id)))));
  return { dims, all: false, units, groups };
}

/** 能不能管这个部门 / 项目整块（建删组、设负责人） */
export const canManageUnit = (a: KwAccess, unitId: string) => a.all || a.units.includes(unitId);

// ---------- 范围 ----------

/** 管理面板的数据范围：dim 必有；unitId 不传 = 这个维度全部（只有超管）；groupId 传了就只看这一组 */
export interface KwScope {
  dim: KwDim;
  unitId?: string;
  groupId?: string;
}

/** 进来时默认看哪：超管看全部，部门 / 项目负责人看第一块，组负责人看第一个组 */
export function defaultScope(a: KwAccess, dim: KwDim = a.dims[0] ?? 'org', state = kiwi.get()): KwScope {
  if (a.all) return { dim };
  const unit = state.units.find((u) => u.dim === dim && a.units.includes(u.id));
  if (unit) return { dim, unitId: unit.id };
  const g = state.groups.find((x) => a.groups.includes(x.id) && state.units.find((u) => u.id === x.unitId)?.dim === dim);
  return g ? { dim, unitId: g.unitId, groupId: g.id } : { dim };
}

/** 人在这个维度里的位置（项目维度可能有两个，给了 unitId 就取那个） */
export function placeIn(m: KwMember, dim: KwDim, unitId?: string): KwPlace | undefined {
  if (dim === 'org') return m.org;
  return unitId ? m.projects.find((p) => p.unitId === unitId) : m.projects[0];
}

export function inScope(m: KwMember, s: KwScope) {
  if (s.dim === 'org') return (!s.unitId || m.org.unitId === s.unitId) && (!s.groupId || m.org.groupId === s.groupId);
  if (!s.unitId) return m.projects.length > 0;
  return m.projects.some((p) => p.unitId === s.unitId && (!s.groupId || p.groupId === s.groupId));
}

/** 分摊比例：部门维度算全额；项目维度 1 个项目 100%、2 个各 50%（11-30 用户定） */
export const shareOf = (m: KwMember, dim: KwDim) => (dim === 'org' ? 1 : m.projects.length ? 1 / m.projects.length : 0);

const unitOf = (id?: string, state = kiwi.get()) => state.units.find((u) => u.id === id);
const groupOfId = (id?: string, state = kiwi.get()) => state.groups.find((g) => g.id === id);

/** 「设计部 · UI 设计组」「短剧」 */
export function placeLabel(p?: KwPlace, state = kiwi.get()) {
  if (!p) return '';
  const u = unitOf(p.unitId, state)?.name ?? '';
  const g = groupOfId(p.groupId, state)?.name;
  return g ? `${u} · ${g}` : u;
}

export function scopeLabel(s: KwScope, state = kiwi.get()) {
  if (!s.unitId) return s.dim === 'org' ? '全部部门' : '全部项目';
  return placeLabel({ unitId: s.unitId, groupId: s.groupId }, state);
}

/** 日志里的范围：「部门 · 设计部 · UI 设计组」 */
const scopeText = (dim: KwDim, p?: KwPlace) => `${DIM_LABEL[dim]} · ${placeLabel(p)}`;

// ---------- 统计 ----------

export interface KwStats {
  weeklyLimit: number;
  /** 本周已用：从周额度和临时额度里扣的都算 */
  weekUsed: number;
  /** 本周剩余：只算周额度 */
  weekLeft: number;
  tempLeft: number;
  /** 本周预估花费（美元） */
  cost: number;
}

/**
 * 一个成员这周的额度和花费。先扣临时额度、再扣周额度（11-30 用户：一直都是先扣临时额度）。
 * tempLeft 存的是记账点那一刻的临时额度：之后的消耗先从它里面扣，扣完了才动周额度。
 * 「我」按右上角余额算：周剩余不会超过记账点时的周剩余，余额里多出来的就是临时额度。
 */
export function statsOf(m: KwMember, balance = db.get().balance, now = Date.now()): KwStats {
  const ws = weekStart(now);
  const mark = m.mark?.week === ws ? m.mark : { week: ws, used: 0, weekUsed: 0 };
  if (m.id === ME) {
    const weekLeft = Math.max(0, Math.min(m.weeklyLimit - mark.weekUsed, balance));
    const tempLeft = Math.max(0, balance - weekLeft);
    const weekUsed = m.weeklyLimit - weekLeft + Math.max(0, m.tempLeft - tempLeft);
    return { weeklyLimit: m.weeklyLimit, weekUsed, weekLeft, tempLeft, cost: weekUsed * KIWI_USD };
  }
  const weekUsed = recordsOf(m, ws, now + 1, now).reduce((sum, r) => sum - r.amount, 0);
  const since = Math.max(0, weekUsed - mark.used);
  const tempLeft = Math.max(0, m.tempLeft - since);
  const weekLeft = Math.max(0, m.weeklyLimit - mark.weekUsed - Math.max(0, since - m.tempLeft));
  return { weeklyLimit: m.weeklyLimit, weekUsed, weekLeft, tempLeft, cost: weekUsed * KIWI_USD };
}

/** 调额度前记一个账点：之后按「这一刻的临时额度剩余 + 已从周额度扣的」接着算 */
const markNow = (s: KwStats) => ({ tempLeft: s.tempLeft, mark: { week: weekStart(), used: s.weekUsed, weekUsed: s.weeklyLimit - s.weekLeft } });

export const usd = (kiwiAmount: number) => `$${(kiwiAmount * KIWI_USD).toFixed(2)}`;
export const money = (n: number) => `$${n.toFixed(2)}`;
export const pct = (n: number | undefined) => (n === undefined || Number.isNaN(n) ? '—' : `${(n * 100).toFixed(1)}%`);


// ---------- 动作 ----------

function log(entry: Omit<KwLog, 'id' | 'at' | 'operator'>) {
  kiwi.set((s) => ({ ...s, logs: [{ id: uid('log'), at: Date.now(), operator: OPERATOR, ...entry }, ...s.logs] }));
}

const memberOf = (id: string) => kiwi.get().members.find((m) => m.id === id);

function patchMember(id: string, patch: Partial<KwMember>) {
  kiwi.set((s) => ({ ...s, members: s.members.map((m) => (m.id === id ? { ...m, ...patch } : m)) }));
}

/** 改了「我」的周上限、临时额度，右上角余额跟着变 */
function bumpBalance(id: string, delta: number) {
  if (id === ME && delta) db.set((s) => ({ ...s, balance: Math.max(0, s.balance + delta) }));
}

/** 额度操作：设周上限 / 周上限加多少 / 临时额度加减多少 */
export type QuotaOp = { kind: 'set-limit'; value: number } | { kind: 'add-limit'; value: number } | { kind: 'temp'; value: number };

export const QUOTA_OP_LABEL = { 'set-limit': '调整周上限', 'add-limit': '增加周额度', temp: '调整临时额度' } as const;

/** 操作后的样子；不合法（周剩余或临时额度小于 0）返回 error */
export function previewQuota(m: KwMember, op: QuotaOp): { before: number; after: number; error?: string } {
  const s = statsOf(m);
  if (op.kind === 'temp') {
    const after = s.tempLeft + op.value;
    return { before: s.tempLeft, after, error: after < 0 ? '临时额度不能小于 0' : undefined };
  }
  const after = op.kind === 'set-limit' ? op.value : m.weeklyLimit + op.value;
  const usedFromWeekly = s.weeklyLimit - s.weekLeft;
  return { before: m.weeklyLimit, after, error: after < usedFromWeekly ? `不能低于本周已从周额度扣的 ${usedFromWeekly}` : after < 0 ? '周上限不能小于 0' : undefined };
}

export interface QuotaResult {
  id: string;
  ok: boolean;
  error?: string;
}

/**
 * 给一批成员做额度操作，逐人返回结果（批量也走这里）。额度挂在人身上，哪个维度调的都是同一份，日志记从哪调的。
 * 演示开关「批量部分失败」开着时，第一次提交每 3 人里失败 1 个；重试只发失败的那几个，成功的不会再做一遍。
 */
export async function applyQuota(ids: string[], op: QuotaOp, { retry = false, scope }: { retry?: boolean; scope?: KwScope } = {}): Promise<QuotaResult[]> {
  return request(() => {
    const partialFail = demo.get().kiwiPartialFail && !retry && ids.length > 1;
    return ids.map((id, i) => {
      const m = memberOf(id);
      if (!m) return { id, ok: false, error: '成员已不在当前范围' };
      if (partialFail && i % 3 === 1) return { id, ok: false, error: '额度服务超时' };
      const p = previewQuota(m, op);
      if (p.error) return { id, ok: false, error: p.error };
      const where = scope ? scopeText(scope.dim, placeIn(m, scope.dim, scope.unitId)) : scopeText('org', m.org);
      if (op.kind === 'temp') {
        const s0 = statsOf(m);
        patchMember(id, { ...markNow(s0), tempLeft: s0.tempLeft + op.value });
        bumpBalance(id, op.value);
        log({ action: op.value >= 0 ? '增加临时额度' : '减少临时额度', target: m.name, before: String(p.before), after: String(p.after), scope: where });
      } else {
        patchMember(id, { ...markNow(statsOf(m)), weeklyLimit: p.after });
        bumpBalance(id, p.after - p.before);
        log({ action: op.kind === 'set-limit' ? '调整周上限' : '增加周额度', target: m.name, before: String(p.before), after: String(p.after), scope: where });
      }
      return { id, ok: true };
    });
  });
}

/** 从负责人名单里去掉某人（移出部门、项目、组时） */
const dropAdmin = (s: KwState, memberId: string, nodeIds: (string | undefined)[]): KwState => ({
  ...s,
  units: s.units.map((u) => (nodeIds.includes(u.id) ? { ...u, adminIds: u.adminIds.filter((a) => a !== memberId) } : u)),
  groups: s.groups.map((g) => (nodeIds.includes(g.id) ? { ...g, adminIds: g.adminIds.filter((a) => a !== memberId) } : g)),
});

/** 部门维度添加成员（飞书通讯录里选的人）：已在 KIVI 管理里的不能重复加 */
export async function addMember(person: { id: string; name: string }, org: KwPlace, weeklyLimit: number) {
  return request(() => {
    const dup = kiwi.get().members.find((m) => m.id === person.id || m.name === person.name);
    if (dup) throw new ApiError('server', `${person.name} 已在「${placeLabel(dup.org)}」`);
    const m: KwMember = { id: person.id, name: person.name, org, projects: [], weeklyLimit, tempLeft: 0, activity: 0, adoption: NaN, download: NaN, joinedAt: Date.now() };
    kiwi.set((s) => ({ ...s, members: [...s.members, m] }));
    log({ action: '添加成员', target: person.name, after: `${placeLabel(org)} · 周上限 ${weeklyLimit}`, scope: scopeText('org', org) });
  });
}

/** 部门维度移出：不在这个部门了（也不在它的项目里），平台账号、历史消耗、日志都留着 */
export async function removeMember(id: string) {
  return request(() => {
    const m = memberOf(id);
    if (!m) return;
    kiwi.set((s) => ({ ...dropAdmin(s, id, [m.org.unitId, m.org.groupId, ...m.projects.flatMap((p) => [p.unitId, p.groupId])]), members: s.members.filter((x) => x.id !== id) }));
    log({ action: '移除成员', target: m.name, before: placeLabel(m.org), scope: scopeText('org', m.org) });
  });
}

/** 人最多在几个项目 */
export const MAX_PROJECTS = 2;

/** 调整项目（两个维度的管理员都能改）：0–2 个，每个项目里可以选一个分组；分摊跟着变 */
export async function setProjects(id: string, projects: KwPlace[]) {
  return request(() => {
    const m = memberOf(id);
    if (!m) return;
    if (projects.length > MAX_PROJECTS) throw new ApiError('server', `一个人最多在 ${MAX_PROJECTS} 个项目`);
    if (new Set(projects.map((p) => p.unitId)).size < projects.length) throw new ApiError('server', '同一个项目选了两次');
    const before = m.projects.map((p) => placeLabel(p)).join('、') || '无';
    const after = projects.map((p) => placeLabel(p)).join('、') || '无';
    if (before === after) return;
    const left = m.projects.filter((p) => !projects.some((x) => x.unitId === p.unitId && x.groupId === p.groupId));
    kiwi.set((s) => ({ ...dropAdmin(s, id, left.flatMap((p) => [p.groupId, ...(projects.some((x) => x.unitId === p.unitId) ? [] : [p.unitId])])), members: s.members.map((x) => (x.id === id ? { ...x, projects } : x)) }));
    log({ action: '调整项目', target: m.name, before, after, scope: scopeText('org', m.org) });
  });
}

/** 项目维度添加成员：从已在 KIVI 管理里的人里选，已经在 2 个项目的不能再加 */
export async function addToProject(id: string, place: KwPlace) {
  const m = memberOf(id);
  if (!m) return;
  if (m.projects.some((p) => p.unitId === place.unitId)) throw new ApiError('server', `${m.name} 已在这个项目`);
  if (m.projects.length >= MAX_PROJECTS) throw new ApiError('server', `${m.name} 已在 ${MAX_PROJECTS} 个项目`);
  return setProjects(id, [...m.projects, place]);
}

/** 项目维度移出：只是不在这个项目了，分摊回到另一个项目 100% */
export async function removeFromProject(id: string, unitId: string) {
  const m = memberOf(id);
  if (!m) return;
  return setProjects(
    id,
    m.projects.filter((p) => p.unitId !== unitId),
  );
}

/** 调整分组：同一个部门 / 项目里换组（groupId 空 = 不在组里）。之前的消耗按原来的组算，不回溯。可以一次调几个人 */
export async function moveMembers(ids: string[], dim: KwDim, unitId: string, groupId: string | undefined) {
  return request(() => {
    const target = groupOfId(groupId);
    if (groupId && target?.unitId !== unitId) throw new ApiError('server', '只能在同一个部门或项目里调分组');
    for (const id of ids) {
      const m = memberOf(id);
      const from = m && placeIn(m, dim, unitId);
      if (!m || !from || from.unitId !== unitId) continue;
      if (from.groupId === groupId) continue;
      const to: KwPlace = { unitId, groupId };
      kiwi.set((s) => ({ ...dropAdmin(s, id, [from.groupId]), members: s.members.map((x) => (x.id !== id ? x : dim === 'org' ? { ...x, org: to } : { ...x, projects: x.projects.map((p) => (p.unitId === unitId ? to : p)) })) }));
      log({ action: '调整分组', target: m.name, before: placeLabel(from), after: placeLabel(to), scope: scopeText(dim, to) });
    }
  });
}

export async function createGroup(unitId: string, name: string) {
  return request(() => {
    const u = unitOf(unitId)!;
    if (kiwi.get().groups.some((g) => g.unitId === unitId && g.name === name)) throw new ApiError('server', `「${u.name}」里已经有同名分组`);
    const g: KwGroup = { id: uid('g'), unitId, name, adminIds: [] };
    kiwi.set((s) => ({ ...s, groups: [...s.groups, g] }));
    log({ action: '新建分组', target: name, scope: scopeText(u.dim, { unitId }) });
    return g.id;
  });
}

export async function renameGroup(groupId: string, name: string) {
  return request(() => {
    const g = groupOfId(groupId);
    if (!g || g.name === name) return;
    if (kiwi.get().groups.some((x) => x.unitId === g.unitId && x.name === name)) throw new ApiError('server', '已经有同名分组');
    kiwi.set((s) => ({ ...s, groups: s.groups.map((x) => (x.id === groupId ? { ...x, name } : x)) }));
    log({ action: '重命名分组', target: name, before: g.name, after: name, scope: scopeText(unitOf(g.unitId)!.dim, { unitId: g.unitId, groupId }) });
  });
}

/** 删除分组：组里还有人就不能删，先把人调走 */
export async function deleteGroup(groupId: string) {
  return request(() => {
    const g = groupOfId(groupId);
    if (!g) return;
    if (kiwi.get().members.some((m) => m.org.groupId === groupId || m.projects.some((p) => p.groupId === groupId))) throw new ApiError('server', '组里还有成员，先把他们调到别的组');
    kiwi.set((s) => ({ ...s, groups: s.groups.filter((x) => x.id !== groupId) }));
    log({ action: '删除分组', target: g.name, before: g.name, scope: scopeText(unitOf(g.unitId)!.dim, { unitId: g.unitId }) });
  });
}

/**
 * 成员在某个部门 / 项目里的权限（11-27：在成员的「⋯ → 调整权限」里改，不在分组上任免；11-30：两个维度分别指定）。
 * 组负责人能在本组设、取消别的组负责人；部门 / 项目负责人还能设部门 / 项目负责人。
 */
export type KwMemberRole = 'member' | 'group-admin' | 'unit-admin';
export const MEMBER_ROLE_LABEL: Record<KwDim, Record<KwMemberRole, string>> = {
  org: { member: '成员', 'group-admin': '组负责人', 'unit-admin': '部门负责人' },
  project: { member: '成员', 'group-admin': '组负责人', 'unit-admin': '项目负责人' },
};

export function roleOfMember(m: KwMember, unitId: string, state = kiwi.get(), role: KwRole = demo.get().role): KwMemberRole {
  const u = unitOf(unitId, state);
  if (!u) return 'member';
  if (adminsOf(u, role).includes(m.id)) return 'unit-admin';
  const p = placeIn(m, u.dim, unitId);
  const g = groupOfId(p?.groupId, state);
  return g && adminsOf(g, role).includes(m.id) ? 'group-admin' : 'member';
}

export async function setMemberRole(memberId: string, unitId: string, role: KwMemberRole) {
  return request(() => {
    const m = memberOf(memberId);
    const u = unitOf(unitId);
    if (!m || !u) return;
    const before = roleOfMember(m, unitId);
    if (before === role) return;
    const p = placeIn(m, u.dim, unitId);
    if (role === 'group-admin' && !p?.groupId) throw new ApiError('server', `${m.name} 不在「${u.name}」的任何组里，先调分组`);
    kiwi.set((s) => {
      const t = dropAdmin(s, memberId, [unitId, p?.groupId]);
      return {
        ...t,
        units: t.units.map((x) => (x.id === unitId && role === 'unit-admin' ? { ...x, adminIds: [...x.adminIds, memberId] } : x)),
        groups: t.groups.map((x) => (x.id === p?.groupId && role === 'group-admin' ? { ...x, adminIds: [...x.adminIds, memberId] } : x)),
      };
    });
    log({ action: '调整权限', target: m.name, before: MEMBER_ROLE_LABEL[u.dim][before], after: MEMBER_ROLE_LABEL[u.dim][role], scope: scopeText(u.dim, p) });
  });
}

/** 导出留痕 */
export function logExport(target: string, after: string, scope?: KwScope) {
  log({ action: '导出', target, after, scope: scope ? `${DIM_LABEL[scope.dim]} · ${scopeLabel(scope)}` : undefined });
}
