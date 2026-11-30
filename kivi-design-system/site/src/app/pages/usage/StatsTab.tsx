import { useMemo, useState } from 'react';
import { Avatar, Button, DateRangeFilter, TabItem, Tabs, toast, type DateRange } from '@kivi';
import { DIM_LABEL, logExport, money, pct, placeIn, placeLabel, recordsOf, scopeLabel, shareOf, usd, useKiwi, type KwMember, type KwRecord, type KwScope } from '../../data/kiwi';
import { UsageChart } from '../../parts/kiwi/charts';
import { PERIOD_OPTIONS, type PeriodKey } from '../../parts/kiwi/records';
import { downloadCsv, fmtTime, KwTable, Pager, pageOf, Stats, type Column, type LoadStatus } from '../../parts/kiwi/ui';

/*
  用量统计（11-27 用户定）：看任意一段时间的消耗，和「成员与额度」（现在的额度、调额度）分开，免得同一张表里口径混着。
  范围跟侧栏走：组负责人看自己组；看整个部门 / 项目时多一张分组对比；超管看全部时是部门对比 / 项目对比。
  项目维度按分摊算（11-30 用户定：1 个项目 100%，2 个各 50%），部门维度算全额。
  - 周期：本周 / 上周 / 近 4 周 / 近 3 个月 / 自定义；切到别的页签再回来、从成员详情返回都还在
  - 概览：预估花费、消耗合计、人均消耗、采纳率、下载率（花费放前面，猕猴桃数连在一起，11-30 用户定）
  - 消耗趋势（31 天以内按天，更长按周）+ 模型消耗占比
  - 对比（看整块时）：每组一行，按消耗从高到低，点一行进那个组；超管看全部时每个部门 / 项目一行，点一行进去
  - 成员排行：这段时间谁用得多，点一行进成员详情（详情停在同一段时间）
*/

const PAGE = 10;

export interface PeriodState {
  key: PeriodKey;
  custom: DateRange;
}

type MemberRow = KwMember & { used: number; share: number; w: number };
/** 对比表的一行：一个组或一个项目 */
type GroupRow = { id: string; name: string; count: number; used: number; adoption: number; download: number };

const avg = (list: number[]) => {
  const ok = list.filter((n) => !Number.isNaN(n));
  return ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : NaN;
};

export function StatsTab({
  scope,
  members,
  period,
  onPeriodChange,
  range,
  status,
  onRetry,
  onPick,
  onOpenMember,
}: {
  scope: KwScope;
  members: KwMember[];
  period: PeriodState;
  onPeriodChange: (p: PeriodState) => void;
  /** 周期算出来的 [from, to) */
  range: [number, number];
  status: LoadStatus;
  onRetry: () => void;
  /** 点对比表的一行：进那个部门 / 项目 / 组 */
  onPick: (scope: KwScope) => void;
  onOpenMember: (id: string) => void;
}) {
  const [from, to] = range;
  const [page, setPage] = useState(1);

  const state = useKiwi((s) => s);
  const dim = scope.dim;
  // 每个人这段时间的消耗（只算生成扣的，不算发放、过期）；项目维度乘上分摊比例
  const byMember = useMemo(
    () =>
      new Map(
        members.map((m) => {
          const w = shareOf(m, dim);
          return [m.id, recordsOf(m, from, to).map((r) => (w === 1 ? r : { ...r, amount: r.amount * w }))];
        }),
      ),
    [members, from, to, dim],
  );
  const spend = useMemo(() => [...byMember.values()].flat() as KwRecord[], [byMember]);
  const total = useMemo(() => Math.round(spend.reduce((s, r) => s - r.amount, 0)), [spend]);
  const memberRows = useMemo<MemberRow[]>(
    () =>
      members
        .map((m) => {
          const used = Math.round((byMember.get(m.id) ?? []).reduce((s, r) => s - r.amount, 0));
          return { ...m, used, share: total ? used / total : NaN, w: shareOf(m, dim) };
        })
        .sort((a, b) => b.used - a.used),
    [members, byMember, total],
  );
  // 对比表：看全部时按部门 / 项目比，看整块时按组比（没分组的项目不出），看某个组时不出
  const byUnit = !scope.unitId;
  const groupRows = useMemo<GroupRow[]>(() => {
    const units = byUnit
      ? state.units.filter((u) => u.dim === dim).map((u) => ({ id: u.id, name: u.name, has: (m: KwMember) => (dim === 'org' ? m.org.unitId === u.id : m.projects.some((p) => p.unitId === u.id)) }))
      : scope.groupId
        ? []
        : state.groups.filter((g) => g.unitId === scope.unitId).map((g) => ({ id: g.id, name: g.name, has: (m: KwMember) => placeIn(m, dim, scope.unitId)?.groupId === g.id }));
    return units
      .map((u) => {
        const inUnit = memberRows.filter(u.has);
        return { id: u.id, name: u.name, count: inUnit.length, used: inUnit.reduce((s, m) => s + m.used, 0), adoption: avg(inUnit.map((m) => m.adoption)), download: avg(inUnit.map((m) => m.download)) };
      })
      .sort((a, b) => b.used - a.used);
  }, [byUnit, state.units, state.groups, dim, scope.unitId, scope.groupId, memberRows]);
  const unitWord = byUnit ? (dim === 'org' ? '部门' : '项目') : '分组';
  const periodText = `${fmtTime(from, false)} ~ ${fmtTime(Math.min(to, Date.now()) - 1, false)}`;

  const exportStats = () => {
    downloadCsv(
      `猕猴桃用量统计-${DIM_LABEL[dim]}-${scopeLabel(scope)}-${periodText}`,
      ['姓名', '部门 · 组', '项目', ...(dim === 'project' ? ['分摊'] : []), '消耗猕猴桃', '预估花费(美元)', '占比', '采纳率', '下载率'],
      memberRows.map((m) => [m.name, placeLabel(m.org, state), m.projects.map((p) => placeLabel(p, state)).join('、'), ...(dim === 'project' ? [pct(m.w)] : []), m.used, usd(m.used).slice(1), pct(m.share), pct(m.adoption), pct(m.download)]),
      [`范围：${DIM_LABEL[dim]} · ${scopeLabel(scope)}`, `统计周期：${periodText}`, `数据更新时间：${fmtTime(Date.now())}`, '折算汇率：1 猕猴桃 = 0.035 美元', ...(dim === 'project' ? ['分摊：在 1 个项目算 100%，在 2 个项目各算 50%'] : [])],
    );
    logExport(`${scopeLabel(scope)} 用量统计`, periodText, scope);
    toast.success('已导出');
  };

  const groupColumns: Column<GroupRow>[] = [
    { key: 'name', title: unitWord, width: 160, render: (g) => g.name },
    { key: 'count', title: '人数', width: 80, align: 'right', render: (g) => g.count },
    { key: 'used', title: dim === 'project' ? '分摊消耗' : '消耗猕猴桃', width: 120, align: 'right', render: (g) => g.used.toLocaleString() },
    { key: 'cost', title: dim === 'project' ? '分摊花费' : '预估花费', width: 120, align: 'right', render: (g) => usd(g.used) },
    { key: 'per', title: '人均消耗', width: 104, align: 'right', render: (g) => (g.count ? Math.round(g.used / g.count).toLocaleString() : '—') },
    { key: 'share', title: '占比', width: 88, align: 'right', render: (g) => pct(total ? g.used / total : NaN) },
    { key: 'adoption', title: '采纳率', width: 88, align: 'right', render: (g) => pct(g.adoption) },
    { key: 'download', title: '下载率', width: 88, align: 'right', render: (g) => pct(g.download) },
  ];

  const memberColumns: Column<MemberRow>[] = [
    {
      key: 'name',
      title: '姓名',
      width: 180,
      render: (m) => (
        <span className="app-kw-name">
          <Avatar name={m.name} size={24} type="text" />
          <span>{m.name}</span>
        </span>
      ),
    },
    { key: 'org', title: '部门 · 组', width: 160, render: (m: MemberRow) => placeLabel(m.org, state) },
    ...(dim === 'project' ? [{ key: 'w', title: '分摊', width: 72, align: 'right' as const, render: (m: MemberRow) => `${Math.round(m.w * 100)}%` }] : []),
    { key: 'used', title: dim === 'project' ? '分摊消耗' : '消耗猕猴桃', width: 120, align: 'right', render: (m) => m.used.toLocaleString() },
    { key: 'cost', title: dim === 'project' ? '分摊花费' : '预估花费', width: 120, align: 'right', render: (m) => usd(m.used) },
    { key: 'share', title: '占比', width: 88, align: 'right', render: (m) => pct(m.share) },
    { key: 'adoption', title: '采纳率', width: 88, align: 'right', render: (m) => pct(m.adoption) },
    { key: 'download', title: '下载率', width: 88, align: 'right', render: (m) => pct(m.download) },
  ];

  return (
    <>
      <div className="app-kw-toolbar">
        <Tabs
          variant="segment"
          value={period.key}
          onChange={(v) => {
            onPeriodChange({ ...period, key: v as PeriodKey });
            setPage(1);
          }}
        >
          {PERIOD_OPTIONS.map((o) => (
            <TabItem key={o.value} value={o.value}>
              {o.label}
            </TabItem>
          ))}
        </Tabs>
        {period.key === 'custom' && (
          <DateRangeFilter
            value={period.custom}
            onChange={(v) => {
              onPeriodChange({ ...period, custom: v });
              setPage(1);
            }}
            max={new Date()}
          />
        )}
        <span className="app-kw-muted">{periodText}</span>
        <div className="app-kw-toolbar__end">
          <Button size={32} variant="secondary" leftIcon="Download" disabled={status !== 'ready'} onClick={exportStats}>
            导出
          </Button>
        </div>
      </div>

      <Stats
        items={[
          { label: dim === 'project' ? '分摊花费' : '预估花费', value: money(total * 0.035) },
          { label: dim === 'project' ? '分摊消耗合计' : '消耗合计', value: total.toLocaleString(), kiwi: true },
          { label: '人均消耗', value: members.length ? Math.round(total / members.length).toLocaleString() : '—', kiwi: true },
          { label: '采纳率', value: pct(avg(members.map((m) => m.adoption))) },
          { label: '下载率', value: pct(avg(members.map((m) => m.download))) },
        ]}
      />

      <UsageChart spend={spend} from={from} to={to} />

      {groupRows.length > 0 && (
        <section className="app-kw-section">
          <h2>{unitWord}对比</h2>
          <KwTable columns={groupColumns} rows={groupRows} rowKey={(g) => g.id} onRowClick={(g) => onPick(byUnit ? { dim, unitId: g.id } : { dim, unitId: scope.unitId, groupId: g.id })} status={status} onRetry={onRetry} empty="还没有分组" skeletonRows={4} />
        </section>
      )}

      <section className="app-kw-section">
        <h2>成员排行</h2>
        <KwTable columns={memberColumns} rows={pageOf(memberRows, page, PAGE)} rowKey={(m) => m.id} onRowClick={(m) => onOpenMember(m.id)} status={status} onRetry={onRetry} empty="这个范围里还没有成员" skeletonRows={PAGE} />
        {status === 'ready' && <Pager total={memberRows.length} page={page} pageSize={PAGE} onChange={setPage} />}
      </section>
    </>
  );
}
