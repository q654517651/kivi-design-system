import { useEffect, useState } from 'react';
import { Button, Dialog, Input, toast } from '@kivi';
import { createGroup, renameGroup, useKiwi, type KwGroup } from '../../data/kiwi';
import { attempt } from '../../flows/errors';

/*
  分组的几个弹窗（部门 / 项目负责人以上，从左栏那一段的「+」和组的「⋯」打开）：新建分组、重命名分组。
  只有两层（11-30 用户定）：部门 → 组、项目 → 分组，组下面不能再分。
*/

export function CreateGroupDialog({ unitId, onCreated, onClose }: { unitId?: string; onCreated?: (id: string) => void; onClose: () => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const groups = useKiwi((s) => s.groups);
  const unit = useKiwi((s) => s.units.find((u) => u.id === unitId));
  useEffect(() => {
    if (unitId) setName('');
  }, [unitId]);
  const dup = groups.some((g) => g.unitId === unitId && g.name === name.trim());
  const submit = async () => {
    if (!unitId) return;
    setBusy(true);
    const id = await attempt(() => createGroup(unitId, name.trim()));
    setBusy(false);
    if (id) {
      toast.success(`已新建「${name.trim()}」，可以在成员的「⋯ → 调整权限」里设组负责人`);
      onCreated?.(id);
      onClose();
    }
  };
  return (
    <Dialog
      open={!!unitId}
      onOpenChange={(v) => !v && !busy && onClose()}
      size={400}
      title={`在「${unit?.name ?? ''}」新建分组`}
      footer={
        <>
          <Button size={36} variant="secondary" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button size={36} variant="primary" disabled={!name.trim() || dup} loading={busy} onClick={submit}>
            新建
          </Button>
        </>
      }
    >
      <div className="app-kw-form">
        <label className="app-kw-form__field">
          <span>分组名</span>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={unit?.dim === 'project' ? '比如 内容制作' : '比如 UI 设计组'} maxLength={20} invalid={dup} onKeyDown={(e) => e.key === 'Enter' && name.trim() && !dup && void submit()} />
          {dup && <span className="app-kw-form__error">已经有同名分组</span>}
        </label>
      </div>
    </Dialog>
  );
}

export function RenameGroupDialog({ group, onClose }: { group?: KwGroup; onClose: () => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => setName(group?.name ?? ''), [group]);
  const submit = async () => {
    if (!group) return;
    setBusy(true);
    const ok = await attempt(() => renameGroup(group.id, name.trim()).then(() => true));
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Dialog
      open={!!group}
      onOpenChange={(v) => !v && !busy && onClose()}
      size={400}
      title="重命名分组"
      footer={
        <>
          <Button size={36} variant="secondary" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button size={36} variant="primary" disabled={!name.trim() || name.trim() === group?.name} loading={busy} onClick={submit}>
            确定
          </Button>
        </>
      }
    >
      <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={20} onKeyDown={(e) => e.key === 'Enter' && name.trim() && void submit()} />
    </Dialog>
  );
}
