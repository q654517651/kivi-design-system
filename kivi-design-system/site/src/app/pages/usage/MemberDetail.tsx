import { useMemo, useState } from 'react';
import { Avatar, Button, DateRangeFilter, Icon, TabItem, Tabs, toast, type DateRange } from '@kivi';
import { useBalance, useDB } from '../../data/db';
import { KIWI_USD, logExport, modelInfo, money, pct, placeLabel, statsOf, usd, useKiwi, type KwRecord } from '../../data/kiwi';
import { FilterSelect } from '../../parts/kiwi/FilterSelect';
import { UsageChart } from '../../parts/kiwi/charts';
import { ledgerOf, modelShare, rangeFrom } from '../../parts/kiwi/records';
import { downloadCsv, fmtTime, KwTable, Pager, pageOf, Stats, useLoad, type Column } from '../../parts/kiwi/ui';
import type { QuotaMode } from './QuotaDialog';

/*
  成员详情：额度和花费、消耗趋势（近 7 天 / 近 30 天 / 自定义）、模型消耗占比、逐笔消耗记录（时间、模型筛选，分页）。
  只给用量元数据，不给生成的内容。右上：调整周上限、调整临时额度、导出。
*/

const PAGE = 10;
const DAY = 86_400_000;

type Range = '7' | '30' | 'custom';

export function MemberDetail({
  memberId,
  period,
  onBack,
  onQuota,
}: {
  memberId: string;
  /** 从用量统计点进来：停在那段时间（自定义） */
  period?: [number, number];
  onBack: () => void;
  onQuota: (mode: QuotaMode, ids: string[]) => void;
}) {
  const balance = useBalance();
  const m = useKiwi((s) => s.members.find((x) => x.id === memberId));
  const state = useKiwi((s) => s);
  const logs = useKiwi((s) => s.logs);
  const tasks = useDB((s) => s.tasks);
  const [range, setRange] = useState<Range>(period ? 'custom' : '7');
  const [custom, setCustom] = useState<DateRange>(period ? { start: new Date(period[0]), end: new Date(Math.min(period[1], Date.now()) - 1) } : { start: null, end: null });
  const [model, setModel] = useState('all');
  const [page, setPage] = useState(1);
  const load = useLoad([range, custom.start, custom.end, model]);

  const [from, to] = useMemo(() => {
    if (range === 'custom' && custom.start && custom.end) return [custom.start.getTime(), custom.end.getTime() + DAY];
    return [rangeFrom(range === '30' ? '30' : '7'), Date.now() + 1];
  }, [range, custom]);
  const ledger = useMemo(() => (m ? ledgerOf(m, from, to) : []), [m, from, to, tasks, logs]); // eslint-disable-line react-hooks/exhaustive-deps
  const spend = useMemo(() => ledger.filter((r) => r.amount < 0 && r.model), [ledger]);
  const share = useMemo(() => modelShare(spend), [spend]);
  const rows = model === 'all' ? spend : spend.filter((r) => r.model === model);

  if (!m) {
    return (
      <div className="app-kw-section">
        <Button size={32} variant="ghost-muted" leftIcon="LeftArrowSmall" onClick={onBack}>
          返回成员列表
        </Button>
        <p className="app-kw-muted">这个成员已不在当前范围。</p>
      </div>
    );
  }
  const s = statsOf(m, balance);
  // 在哪：部门 · 组；项目和分摊（1 个 100%，2 个各 50%）
  const where = [placeLabel(m.org, state), ...m.projects.map((p) => `${placeLabel(p, state)} ${Math.round(100 / m.projects.length)}%`)].join('｜');

  const exportDetail = () => {
    downloadCsv(
      `猕猴桃用量-${m.name}-${fmtTime(Date.now(), false)}`,
      ['时间', '模型', '消耗猕猴桃', '预估花费(美元)'],
      spend.map((r) => [fmtTime(r.at), modelInfo(r.model!).label, -r.amount, (-r.amount * KIWI_USD).toFixed(2)]),
      [
        `成员：${m.name}（${where}）`,
        `统计周期：${fmtTime(from, false)} ~ ${fmtTime(Math.min(to, Date.now()) - 1, false)}`,
        `数据更新时间：${fmtTime(Date.now())}`,
        '折算汇率：1 猕猴桃 = 0.035 美元',
        ...share.rows.map((r) => `模型汇总：${modelInfo(r.model).label} ${r.value} 猕猴桃 ${pct(r.share)} ${usd(r.value)}`),
      ],
    );
    logExport(`${m.name} 消耗明细`, `${fmtTime(from, false)} ~ ${fmtTime(Math.min(to, Date.now()) - 1, false)}`);
    toast.success('已导出');
  };

  const columns: Column<KwRecord>[] = [
    { key: 'at', title: '使用时间', width: 160, render: (r) => fmtTime(r.at) },
    {
      key: 'model',
      title: '模型',
      render: (r) => {
        const info = modelInfo(r.model!);
        return (
          <span className="app-kw-name">
            {info.icon && <Icon name={info.icon} size={16} />}
            <span>{info.label}</span>
          </span>
        );
      },
    },
    { key: 'reason', title: '类型', width: 112, render: (r) => r.reason },
    { key: 'amount', title: '消耗猕猴桃', width: 112, align: 'right', render: (r) => -r.amount },
    { key: 'usd', title: '预估花费', width: 104, align: 'right', render: (r) => usd(-r.amount) },
  ];

  return (
    <>
      <div className="app-kw-page__head">
        <Button size={32} variant="ghost-muted" leftIcon="LeftArrowSmall" onClick={onBack}>
          返回
        </Button>
        <Avatar name={m.name} size={32} type="text" />
        <h1>{m.name}</h1>
        <span className="app-kw-page__scope">{where}</span>
        <div className="app-kw-toolbar__end">
          <Button size={32} variant="secondary" onClick={() => onQuota('limit', [m.id])}>
            调整周上限
          </Button>
          <Button size={32} variant="secondary" onClick={() => onQuota('temp', [m.id])}>
            调整临时额度
          </Button>
          <Button size={32} variant="secondary" leftIcon="Download" onClick={exportDetail}>
            导出
          </Button>
        </div>
      </div>

      <Stats
        items={[
          { label: '周上限', value: s.weeklyLimit.toLocaleString(), kiwi: true },
          { label: '本周已用', value: s.weekUsed.toLocaleString(), kiwi: true },
          { label: '本周剩余', value: s.weekLeft.toLocaleString(), kiwi: true },
          { label: '临时额度剩余', value: s.tempLeft.toLocaleString(), kiwi: true },
          { label: '本周预估花费', value: money(s.cost) },
          { label: '采纳率 / 下载率', value: `${pct(m.adoption)} / ${pct(m.download)}` },
        ]}
      />

      <div className="app-kw-page__tabs app-kw-toolbar">
        <Tabs variant="segment" value={range} onChange={(v) => { setRange(v as Range); setPage(1); }}>
          <TabItem value="7">近 7 天</TabItem>
          <TabItem value="30">近 30 天</TabItem>
          <TabItem value="custom">自定义</TabItem>
        </Tabs>
        {range === 'custom' && <DateRangeFilter value={custom} onChange={(v) => { setCustom(v); setPage(1); }} max={new Date()} />}
      </div>

      <UsageChart spend={spend} from={from} to={to} />

      <section className="app-kw-section">
        <div className="app-kw-filters" style={{ marginTop: 'var(--spacing-24)' }}>
          <FilterSelect
            label="模型"
            value={model}
            options={[{ value: 'all', label: '全部模型' }, ...share.rows.map((r) => ({ value: r.model, label: modelInfo(r.model).label, icon: modelInfo(r.model).icon }))]}
            onChange={(v) => { setModel(v); setPage(1); }}
          />
          <span className="app-kw-filters__note">只展示用量，不展示生成的内容</span>
        </div>
        <KwTable columns={columns} rows={pageOf(rows, page, PAGE)} rowKey={(r) => r.id} status={load.status} onRetry={load.retry} empty="这段时间没有消耗" skeletonRows={PAGE} />
        {load.status === 'ready' && <Pager total={rows.length} page={page} pageSize={PAGE} onChange={setPage} />}
      </section>
    </>
  );
}
