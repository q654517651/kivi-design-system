import { useEffect, useMemo, useRef } from 'react';
import { Avatar, Button, Dropdown, IconButton, Input, Menu, MenuItem, Tag, toast } from '@kivi';
import { useBalance } from '../../data/db';
import { canManageUnit, DIM_LABEL, logExport, ME, MEMBER_ROLE_LABEL, money, pct, placeIn, placeLabel, removeFromProject, removeMember, roleOfMember, scopeLabel, shareOf, statsOf, useKiwi, type KwAccess, type KwMember, type KwScope, type KwStats } from '../../data/kiwi';
import { confirm } from '../../flows/dialogs';
import { attempt } from '../../flows/errors';
import { downloadCsv, fmtTime, KwTable, Pager, pageOf, useFitRows, type Column, type LoadStatus } from '../../parts/kiwi/ui';
import type { QuotaMode } from './QuotaDialog';

/*
  成员与额度：搜索、分页（看哪个部门 / 项目 / 组在左栏选）；勾选后出批量操作栏（只对勾了的人生效，筛选不会隐式选中别人）。
  点一行进成员详情，返回时筛选、页码、勾选都还在（状态在 UsagePage 里）。
  「⋯」：调整周上限、调整临时额度、调整分组（这个部门 / 项目分了组、我能管整块时）、调整项目、调整权限、移除。
  11-30 用户定：只要是管理员都能调额度、标项目（一人最多 2 个）；额度是人身上的，项目维度只把消耗、花费按分摊算。
  调整权限组负责人也能做：在本组里设别人为组负责人、取消别的组负责人（11-27 定）。自己不能改自己的权限、不能移除自己。
*/

export interface ListState {
  q: string;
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
  onProjects,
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
  /** 调整项目 */
  onProjects: (memberId: string) => void;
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
      .sort((a, b) => b.s.weekUsed - a.s.weekUsed);
  }, [members, list.q, balance, dim, scope.unitId]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  useEffect(() => {
    if (list.page > pages) setList({ page: pages });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages]);
  const selected = list.selected.filter((id) => members.some((m) => m.id === id));
  // 这个部门 / 项目分了组、我能管整块：才能调分组
  const unitHasGroups = (unitId: string) => state.groups.some((g) => g.unitId === unitId);
  const canMove = (unitId: string) => unitHasGroups(unitId) && canManageUnit(access, unitId);
  const unitName = (id: string) => state.units.find((u) => u.id === id)?.name ?? '';
  const projectsText = (m: KwMember) => m.projects.map((p) => placeLabel(p, state)).join('、');

  const remove = (m: Row) =>
    dim === 'org'
      ? confirm({
          title: `把 ${m.name} 移出「${unitName(m.org.unitId)}」？`,
          description: '只是不在这个部门了，不删除 KIVI 账号；他的历史消耗和操作日志都保留，所在的项目也一起移出。',
          confirmText: '移出',
          onConfirm: async () => {
            const ok = await attempt(() => removeMember(m.id).then(() => true));
            if (!ok) throw new Error('remove failed');
            setList({ selected: list.selected.filter((x) => x !== m.id) });
            toast.success(`已移出 ${m.name}`);
          },
        })
      : confirm({
          title: `把 ${m.name} 移出「${unitName(m.unitId)}」？`,
          description: m.projects.length > 1 ? '移出后他的消耗 100% 算到另一个项目。历史消耗和操作日志都保留。' : '移出后他不在任何项目里，消耗不再分摊到项目。历史消耗和操作日志都保留。',
          confirmText: '移出',
          onConfirm: async () => {
            const ok = await attempt(() => removeFromProject(m.id, m.unitId).then(() => true));
            if (!ok) throw new Error('remove failed');
            setList({ selected: list.selected.filter((x) => x !== m.id) });
            toast.success(`已把 ${m.name} 移出「${unitName(m.unitId)}」`);
          },
        });

  const exportRows = (target: Row[], what: string) => {
    const now = Date.now();
    downloadCsv(
      `猕猴桃用量-${DIM_LABEL[dim]}-${scopeLabel(scope)}-${fmtTime(now, false)}`,
      ['姓名', '部门 · 组', '项目', ...(dim === 'project' ? ['分摊'] : []), '周上限', '本周已用', '本周剩余', '临时额度剩余', dim === 'project' ? '本周分摊花费(美元)' : '本周预估花费(美元)', '采纳率', '下载率'],
      target.map((m) => [m.name, placeLabel(m.org), projectsText(m), ...(dim === 'project' ? [pct(m.w)] : []), m.weeklyLimit, m.s.weekUsed, m.s.weekLeft, m.s.tempLeft, (m.s.cost * m.w).toFixed(2), pct(m.adoption), pct(m.download)]),
      [`范围：${DIM_LABEL[dim]} · ${scopeLabel(scope)}`, `统计周期：本周`, `数据更新时间：${fmtTime(now)}`, `折算汇率：1 猕猴桃 = 0.035 美元`, ...(dim === 'project' ? ['分摊：在 1 个项目算 100%，在 2 个项目各算 50%'] : [])],
    );
    logExport(`${scopeLabel(scope)} 成员列表`, `${what} · ${target.length} 人`, scope);
    toast.success(`已导出 ${target.length} 人`);
  };

  const groupName = (id?: string) => state.groups.find((g) => g.id === id)?.name ?? '—';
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
    // 架构：全部时看部门，部门里看组；项目一列看他在哪几个项目
    ...(dim === 'org'
      ? [
          ...(scope.unitId ? [] : [{ key: 'unit', title: '部门', width: 112, render: (m: Row) => unitName(m.org.unitId) }]),
          ...(scope.groupId ? [] : [{ key: 'group', title: '组', width: 112, render: (m: Row) => groupName(m.org.groupId) }]),
          { key: 'projects', title: '项目', width: 160, render: (m: Row) => projectsText(m) || <span className="app-kw-muted">—</span> },
        ]
      : [
          ...(scope.unitId ? [] : [{ key: 'projects', title: '项目', width: 160, render: (m: Row) => projectsText(m) }]),
          ...(scope.unitId && !scope.groupId && unitHasGroups(scope.unitId) ? [{ key: 'group', title: '分组', width: 112, render: (m: Row) => groupName(placeIn(m, dim, scope.unitId)?.groupId) }] : []),
          { key: 'org', title: '部门 · 组', width: 160, render: (m: Row) => placeLabel(m.org, state) },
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
              <MenuItem onClick={() => onQuota('temp', [m.id])}>调整临时额度</MenuItem>
              {canMove(m.unitId) && <MenuItem onClick={() => onMove([m.id])}>调整分组</MenuItem>}
              <MenuItem onClick={() => onProjects(m.id)}>调整项目</MenuItem>
              {/* 自己不能改自己的权限、不能把自己移出（不然自己就管不了了） */}
              {m.id !== ME && <MenuItem onClick={() => onRole(m.id, m.unitId)}>调整权限</MenuItem>}
              {m.id !== ME && (
                <MenuItem variant="danger" onClick={() => void remove(m)}>
                  {dim === 'org' ? '移出部门' : '移出项目'}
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
          {scope.unitId && canMove(scope.unitId) && (
            <Button size={28} variant="secondary" onClick={() => onMove(selected)}>
              移到分组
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
          <div className="app-kw-toolbar__end">
            <Button size={32} variant="secondary" leftIcon="Download" disabled={status !== 'ready' || !rows.length} onClick={() => exportRows(rows, '当前筛选')}>
              导出
            </Button>
            <Button size={32} variant="primary" leftIcon="AddSmall" onClick={onAdd}>
              添加成员
            </Button>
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
