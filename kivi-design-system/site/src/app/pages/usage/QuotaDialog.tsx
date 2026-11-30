import { useEffect, useState } from 'react';
import { Button, Dialog, TabItem, Tabs, toast } from '@kivi';
import { AmountPicker, TEMP_PRESETS } from '../../parts/kiwi/AmountPicker';
import { applyQuota, kiwi, previewQuota, statsOf, useKiwi, type KwScope, type QuotaOp } from '../../data/kiwi';
import { handleError } from '../../flows/errors';

/*
  调额度（11-27 原型），单人和批量共用一个弹窗：选好点「确定」立刻生效（11-30 用户定：管理面板没有提交、二次确认这一说，设置了就生效）。
  - limit：调整周上限（填调整后的值）。单人、批量都有
  - add：批量增加额度，选周额度（在周上限上加）还是临时额度
  - temp：添加临时额度（一笔一笔单独入账；只能加不能减，数量下拉选 3,000 / 5,000 / 7,000 / 10,000、不能自定义，标约合美元）
  不合法（调完周上限低于本周已从周额度扣的）就不能点确定，写明是谁。
  批量有人没成功：Toast 写出是谁，弹窗留着只剩这些人，再点确定只重试他们，成功的不再做一遍。
*/

export type QuotaMode = 'limit' | 'add' | 'temp';

const TITLE: Record<QuotaMode, [string, string]> = {
  limit: ['调整周上限', '批量调整周上限'],
  add: ['增加额度', '批量增加额度'],
  temp: ['添加临时额度', '批量添加临时额度'],
};

export function QuotaDialog({ mode, memberIds, scope, onClose }: { mode: QuotaMode | null; memberIds: string[]; /** 从哪个范围调的，记日志用 */ scope?: KwScope; onClose: () => void }) {
  const members = useKiwi((s) => s.members);
  const [value, setValue] = useState('');
  const [kind, setKind] = useState<'week' | 'temp'>('temp');
  const [busy, setBusy] = useState(false);
  // 批量里上次没成功的人：再点确定只重试他们
  const [failedIds, setFailedIds] = useState<string[]>();

  const open = !!mode;
  const batch = memberIds.length > 1;
  const ids = failedIds ?? memberIds;
  const targets = ids.map((id) => members.find((m) => m.id === id)).filter((m): m is NonNullable<typeof m> => !!m);
  const single = !batch ? targets[0] : undefined;

  // 打开时：单人调周上限，先填上现在的值
  useEffect(() => {
    if (!open) return;
    setFailedIds(undefined);
    setKind('temp');
    setValue(mode === 'limit' && single ? String(single.weeklyLimit) : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode]);

  const isTemp = mode === 'temp' || (mode === 'add' && kind === 'temp');
  const n = Number(value);
  const valid = value !== '' && Number.isInteger(n) && (mode === 'limit' ? n >= 0 : n > 0);
  const op: QuotaOp | null = !valid ? null : mode === 'limit' ? { kind: 'set-limit', value: n } : mode === 'add' ? (kind === 'week' ? { kind: 'add-limit', value: n } : { kind: 'temp', value: n }) : { kind: 'temp', value: n };
  const previews = op ? targets.map((m) => ({ m, ...previewQuota(m, op) })) : [];
  const invalid = previews.filter((p) => p.error);
  const canApply = !!op && !invalid.length;

  const opLabel = !op ? '' : op.kind === 'set-limit' ? '调整周上限' : op.kind === 'add-limit' ? '增加周额度（周上限）' : '添加临时额度';

  const apply = async () => {
    if (!op) return;
    setBusy(true);
    try {
      const res = await applyQuota(targets.map((m) => m.id), op, { retry: !!failedIds, scope });
      const failed = res.filter((r) => !r.ok);
      if (!failed.length) {
        toast.success(batch ? `${res.length} 人已${opLabel}` : `已${opLabel}`);
        onClose();
        return;
      }
      const nameOf = (id: string) => kiwi.get().members.find((m) => m.id === id)?.name ?? id;
      toast.error(`${failed.length} 人没调成功：${failed.map((r) => nameOf(r.id)).join('、')}（${failed[0].error}），可以再点确定重试`);
      setFailedIds(failed.map((r) => r.id));
    } catch (e) {
      handleError(e); // 失败时弹窗和选的内容都留着
    } finally {
      setBusy(false);
    }
  };

  const body = (
    <div className="app-kw-form">
      {single && (
        <p className="app-kw-summary">
          {mode === 'limit'
            ? `当前的周上限为 ${single.weeklyLimit.toLocaleString()}`
            : mode === 'temp'
              ? `当前的临时额度为 ${statsOf(single).tempLeft.toLocaleString()}`
              : `${single.name} · 周上限 ${single.weeklyLimit.toLocaleString()} · 本周已用 ${statsOf(single).weekUsed.toLocaleString()} · 本周剩余 ${statsOf(single).weekLeft.toLocaleString()} · 临时额度 ${statsOf(single).tempLeft.toLocaleString()}`}
        </p>
      )}
      {batch && <p className="app-kw-summary">{failedIds ? `还剩 ${targets.length} 人没调成功` : `已选 ${targets.length} 人`}</p>}
      {mode === 'add' && !failedIds && (
        <div className="app-kw-form__field">
          <span>额度类型</span>
          <Tabs variant="segment" value={kind} onChange={(v) => setKind(v as typeof kind)}>
            <TabItem value="temp">临时额度</TabItem>
            <TabItem value="week">周额度</TabItem>
          </Tabs>
          {kind === 'week' && <span className="app-kw-form__hint">加在现有周上限上，以后每周都按新上限发放</span>}
        </div>
      )}
      <div className="app-kw-form__field">
        <span>{mode === 'limit' ? '调整后的周上限' : '数量'}</span>
        {/* 临时额度是下拉，只能选、不能自定义，标约合美元（11-30 用户定） */}
        <AmountPicker
          value={value}
          onChange={setValue}
          placeholder={mode === 'limit' ? '调整后的周上限' : '正整数'}
          custom={!isTemp}
          presets={isTemp ? TEMP_PRESETS : undefined}
        />
        {value !== '' && !valid && <span className="app-kw-form__error">请填{mode === 'limit' ? '不小于 0 的整数' : '正整数'}</span>}
        {invalid.length > 0 && <span className="app-kw-form__error">{batch ? `${invalid.length} 人${invalid[0].error}（${invalid.map((p) => p.m.name).join('、')}）` : invalid[0].error}</span>}
      </div>
    </div>
  );
  const footer = (
    <>
      <Button size={36} variant="secondary" disabled={busy} onClick={onClose}>
        取消
      </Button>
      <Button size={36} variant="primary" disabled={!canApply} loading={busy} onClick={apply}>
        确定
      </Button>
    </>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => !v && !busy && onClose()}
      // 高度跟内容走，不留空（11-30 用户定）；批量人多时弹窗最高到窗口，里面滚
      size={560}
      title={mode ? TITLE[mode][batch ? 1 : 0] : ''}
      footer={footer}
    >
      {body}
    </Dialog>
  );
}
