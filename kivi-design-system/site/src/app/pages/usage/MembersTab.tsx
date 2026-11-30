import { useEffect, useMemo, useRef } from 'react';
import { Avatar, Button, Dropdown, IconButton, Input, Menu, MenuItem, Tag, toast } from '@kivi';
import { useBalance } from '../../data/db';
import { confirm } from '../../flows/dialogs';
import { attempt } from '../../flows/errors';
import { canManageUnit, deleteMember, DIM_LABEL, logExport, ME, MEMBER_ROLE_LABEL, money, pct, placeIn, placeLabel, roleOfMember, scopeLabel, shareOf, statsOf, useKiwi, type KwAccess, type KwMember, type KwScope, type KwStats } from '../../data/kiwi';
import { FilterSelect } from '../../parts/kiwi/FilterSelect';
import { downloadCsv, fmtTime, KwTable, Pager, pageOf, useFitRows, type Column, type LoadStatus } from '../../parts/kiwi/ui';
import type { QuotaMode } from './QuotaDialog';

/*
  成员与额度：搜索、分页（看哪个部门 / 项目 / 组在左栏选）；勾选后出批量操作栏（只对勾了的人生效，筛选不会隐式选中别人）。
  点一行进成员详情，返回时筛选、页码、勾选都还在（状态在 UsagePage 里）。
  「⋯」：调整周上限、增加临时额度；部门维度还有调整子分组（能管整个部门时）、调整权限、删除用户。没有「移出部门」：人一定有部门；删除用户 = 他失去 KIVI 权限（11-30 用户定）。
  11-30 用户定：只要是管理员都能调额度；项目成员由 KIVI 自动同步，项目维度只看和调额度，消耗、花费按分摊算。
  调整权限组负责人也能做：在本组里设别人为组负责人、取消别的组负责人（11-27 定）。自己不能改自己的权限、不能移除自己。
*/

/** 排序（11-30 用户定）：按消耗（本周已用，默认）、按采纳率，都是从高到低 */
export type MemberSort = 'used' | 'adoption';
const SORT_OPTIONS: { value: MemberSort; label: string }[] = [
  { value: 'used', label: '按消耗排序' },
  { value: 'adoption', label: '按采纳率排序' },
];

export interface ListState {
  q: string;
  sort: MemberSort;
  page: number;
  selected: string[];
}

type Row = KwMember & { s: KwStats; w: number; unitId: string };

export function MembersTab({
  scope,
  members,
  access,
  list,
  setList,
  status,
  onRetry,
  onOpen,
  onQuota,
  onAdd,
  onMove,
  onRole,
}: {
  scope: KwScope;
  /** 范围里的全部成员 */
  members: KwMember[];
  access: KwAccess;
  list: ListState;
  setList: (patch: Partial<ListState>) => void;
  status: LoadStatus;
  onRetry: () => void;
  onOpen: (id: string) => void;
  onQuota: (mode: QuotaMode, ids: string[]) => void;
  onAdd: () => void;
  /** 调整分组：一个人或勾选的几个人（同一个部门 / 项目里） */
  onMove: (ids: string[]) => void;
  /** 调整权限：在这个部门 / 项目里 */
  onRole: (memberId: string, unitId: string) => void;
}) {
  const balance = useBalance();
  const state = useKiwi((s) => s);
  const dim = scope.dim;
  // 一页几行按窗口高度算，表格铺到分页条
  const tableRef = useRef<HTMLDivElement>(null);
  const PAGE = useFitRows(tableRef);
  const rows = useMemo<Row[]>(() => {
    const q = list.q.trim();
    return members
      .filter((m) => !q || m.name.includes(q))
      .map((m) => ({ ...m, s: statsOf(m, balance), w: shareOf(m, dim), unitId: placeIn(m, dim, scope.unitId)?.unitId ?? '' }))
      // 采纳率没有数据（新加的人）排最后
      .sort((a, b) => (list.sort === 'adoption' ? (Number.isNaN(b.adoption) ? -1 : Number.isNaN(a.adoption) ? 1 : b.adoption - a.adoption) : b.s.weekUsed - a.s.weekUsed));
  }, [members, list.q, list.sort, balance, dim, scope.unitId]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  useEffect(() => {
    if (list.page > pages) setList({ page: pages });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages]);
  const selected = list.selected.filter((id) => members.some((m) => m.id === id));
  // 这个部门 / 项目分了组、我能管整块：才能调分组
  const unitHasGroups = (unitId: string) => state.groups.some((g) => g.unitId === unitId);
  const canMove = (unitId: string) => unitHasGroups(unitId) && canManageUnit(access, unitId);
  const projectsText = (m: KwMember) => m.projects.map((p) => placeLabel(p, state)).join('、');

  // 删除用户：失去 KIVI 权限，只在部门维度（项目成员由 KIVI 自动同步）
  const remove = (m: Row) =>
    confirm({
      title: `删除用户「${m.name}」？`,
      description: `删除后 ${m.name} 将失去 KIVI 权限；历史消耗和操作日志都保留。`,
      confirmText: '删除',
      onConfirm: async () => {
        const ok = await attempt(() => deleteMember(m.id).then(() => true));
        if (!ok) throw new Error('delete failed');
        setList({ selected: list.selected.filter((x) => x !== m.id) });
        toast.success(`已删除 ${m.name}`);
      },
    });

  const exportRows = (target: Row[], what: string) => {
    const now = Date.now();
    downloadCsv(
      `猕猴桃用量-${DIM_LABEL[dim]}-${scopeLabel(scope)}-${fmtTime(now, false)}`,
      ['姓名', '部门', '项目', ...(dim === 'project' ? ['分摊'] : []), '周上限', '本周已用', '本周剩余', '临时额度剩余', dim === 'project' ? '本周分摊花费(美元)' : '本周预估花费(美元)', '采纳率', '下载率'],
      target.map((m) => [m.name, placeLabel(m.org), projectsText(m), ...(dim === 'project' ? [pct(m.w)] : []), m.weeklyLimit, m.s.weekUsed, m.s.weekLeft, m.s.tempLeft, (m.s.cost * m.w).toFixed(2), pct(m.adoption), pct(m.download)]),
      [`范围：${DIM_LABEL[dim]} - ${scopeLabel(scope)}`, `统计周期：本周`, `数据更新时间：${fmtTime(now)}`, `折算汇率：1 猕猴桃 = 0.035 美元`, ...(dim === 'project' ? ['分摊：在 1 个项目算 100%，在 2 个项目各算 50%'] : [])],
    );
    logExport(`${scopeLabel(scope)} 成员列表`, `${what} · ${target.length} 人`, scope);
    toast.success(`已导出 ${target.length} 人`);
  };

  const columns: Column<Row>[] = [
    {
      key: 'name',
      title: '姓名',
      width: 180,
      render: (m) => {
        const r = m.unitId ? roleOfMember(m, m.unitId, state) : 'member';
        return (
          <span className="app-kw-name">
            <Avatar name={m.name} size={24} type="text" />
            <span>{m.name}</span>
            {r !== 'member' && <Tag>{MEMBER_ROLE_LABEL[dim][r]}</Tag>}
          </span>
        );
      },
    },
    // 部门：全部时看部门，部门里看组；项目一列看他在哪几个项目
    ...(dim === 'org'
      ? [
          // 部门和组合成一列「部门」：设计部 - UI 设计组（11-30 用户定）；选中某个子分组时不显示
          ...(scope.groupId ? [] : [{ key: 'org', title: '部门', width: 176, render: (m: Row) => placeLabel(m.org, state) }]),
          { key: 'projects', title: '项目', width: 160, render: (m: Row) => projectsText(m) || <span className="app-kw-muted">—</span> },
        ]
      : [
          ...(scope.unitId ? [] : [{ key: 'projects', title: '项目', width: 160, render: (m: Row) => projectsText(m) }]),
          { key: 'org', title: '部门', width: 176, render: (m: Row) => placeLabel(m.org, state) },
          { key: 'share', title: '分摊', width: 72, align: 'right' as const, render: (m: Row) => `${Math.round(m.w * 100)}%` },
        ]),
    { key: 'limit', title: '周上限', width: 96, align: 'right', render: (m) => m.weeklyLimit.toLocaleString() },
    { key: 'used', title: '本周已用', width: 96, align: 'right', render: (m) => m.s.weekUsed.toLocaleString() },
    { key: 'left', title: '本周剩余', width: 96, align: 'right', render: (m) => <span className={m.s.weekLeft === 0 ? 'app-kw-danger' : undefined}>{m.s.weekLeft.toLocaleString()}</span> },
    { key: 'temp', title: '临时额度剩余', width: 120, align: 'right', render: (m) => (m.s.tempLeft ? m.s.tempLeft.toLocaleString() : <span className="app-kw-muted">0</span>) },
    { key: 'cost', title: dim === 'project' ? '本周分摊花费' : '本周预估花费', width: 120, align: 'right', render: (m) => money(m.s.cost * m.w) },
    { key: 'adoption', title: '采纳率', width: 88, align: 'right', render: (m) => pct(m.adoption) },
    { key: 'download', title: '下载率', width: 88, align: 'right', render: (m) => pct(m.download) },
    {
      key: 'more',
      title: '',
      width: 64,
      fixed: true,
      align: 'right',
      render: (m) => (
        <span onClick={(e) => e.stopPropagation()}>
          <Dropdown placement="bottom-end" trigger={<IconButton icon="More" label="更多操作" variant="ghost-muted" size={28} />}>
            <Menu>
              <MenuItem onClick={() => onQuota('limit', [m.id])}>调整周上限</MenuItem>
              <MenuItem onClick={() => onQuota('temp', [m.id])}>增加临时额度</MenuItem>
              {/* 项目维度只看和调额度：成员自动同步、没有子分组、项目负责人在后台指定 */}
              {dim === 'org' && canMove(m.unitId) && <MenuItem onClick={() => onMove([m.id])}>调整子分组</MenuItem>}
              {/* 自己不能改自己的权限、不能删除自己（不然自己就管不了了） */}
              {dim === 'org' && m.id !== ME && <MenuItem onClick={() => onRole(m.id, m.unitId)}>调整权限</MenuItem>}
              {dim === 'org' && m.id !== ME && (
                <MenuItem variant="danger" onClick={() => void remove(m)}>
                  删除用户
                </MenuItem>
              )}
            </Menu>
          </Dropdown>
        </span>
      ),
    },
  ];

  return (
    <>
      {selected.length ? (
        <div className="app-kw-batch">
          <span>已选 {selected.length} 人</span>
          <Button size={28} variant="secondary" onClick={() => onQuota('limit', selected)}>
            批量调整周上限
          </Button>
          <Button size={28} variant="secondary" onClick={() => onQuota('add', selected)}>
            批量增加额度
          </Button>
          {dim === 'org' && scope.unitId && canMove(scope.unitId) && (
            <Button size={28} variant="secondary" onClick={() => onMove(selected)}>
              移到子分组
            </Button>
          )}
          <Button size={28} variant="secondary" onClick={() => exportRows(rows.filter((r) => selected.includes(r.id)), '勾选的成员')}>
            导出所选
          </Button>
          <Button size={28} variant="ghost-muted" onClick={() => setList({ selected: [] })}>
            取消选择
          </Button>
        </div>
      ) : (
        <div className="app-kw-toolbar">
          <Input value={list.q} onChange={(e) => setList({ q: e.target.value, page: 1 })} leftIcon="Search" placeholder="搜索姓名" clearable onClear={() => setList({ q: '', page: 1 })} />
          <FilterSelect label="排序" value={list.sort} options={SORT_OPTIONS} onChange={(sort) => setList({ sort, page: 1 })} />
          <div className="app-kw-toolbar__end">
            <Button size={32} variant="secondary" leftIcon="Download" disabled={status !== 'ready' || !rows.length} onClick={() => exportRows(rows, '当前筛选')}>
              导出
            </Button>
            {dim === 'org' && (
              <Button size={32} variant="primary" leftIcon="AddSmall" onClick={onAdd}>
                添加成员
              </Button>
            )}
          </div>
        </div>
      )}
      <div ref={tableRef}>
      <KwTable
        columns={columns}
        rows={pageOf(rows, list.page, PAGE)}
        rowKey={(m) => m.id}
        selected={selected}
        onSelectedChange={(ids) => setList({ selected: ids })}
        onRowClick={(m) => onOpen(m.id)}
        status={status}
        onRetry={onRetry}
        empty={list.q ? '没有符合条件的成员' : '这个范围里还没有成员'}
        skeletonRows={PAGE}
      />
      </div>
      {status === 'ready' && <Pager total={rows.length} page={list.page} pageSize={PAGE} onChange={(page) => setList({ page })} />}
    </>
  );
}
