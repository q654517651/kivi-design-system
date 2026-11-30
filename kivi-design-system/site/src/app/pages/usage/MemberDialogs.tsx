import { useEffect, useState } from 'react';
import { Avatar, Button, Dialog, Input, Menu, MenuItem, ScrollArea, toast } from '@kivi';
import { AmountPicker } from '../../parts/kiwi/AmountPicker';
import {
  addMember,
  canManageUnit,
  DIRECTORY,
  MEMBER_ROLE_LABEL,
  moveMembers,
  placeIn,
  placeLabel,
  roleOfMember,
  setMemberRole,
  useKiwi,
  type KwAccess,
  type KwGroup,
  type KwMemberRole,
  type KwPlace,
  type KwScope,
} from '../../data/kiwi';
import { attempt } from '../../flows/errors';
import { FilterSelect } from '../../parts/kiwi/FilterSelect';

/*
  成员的几个弹窗（只在部门维度：项目成员由 KIVI 自动同步，面板里不能加人、移人、调分组，11-30 用户定）：
  - 添加成员：从飞书通讯录里搜人（演示是一份假名单），选部门、子分组、填初始周上限。已经在的直接标出来不能选；后端也再拦一次。
  - 调整子分组 / 批量移到子分组：同一个部门里换组，之前的消耗按原来的组算。
  - 调整权限：成员 / 组负责人，下拉选。部门 / 项目负责人只在 KIVI 管理后台指定，面板里不能设。
*/

const DEFAULT_LIMIT = '3000';

/** 部门和子分组两个下拉：部门里的人一定在子分组里，换部门时默认第一个组 */
function PlacePicker({ units, value, onChange, fixed }: { units: { id: string; name: string }[]; value: KwPlace; onChange: (p: KwPlace) => void; fixed?: boolean }) {
  const allGroups = useKiwi((s) => s.groups);
  const groups = allGroups.filter((g) => g.unitId === value.unitId);
  return (
    <div className="app-kw-form__row">
      {units.length > 1 && (
        <FilterSelect
          label="部门或项目"
          value={value.unitId}
          options={units.map((u) => ({ value: u.id, label: u.name }))}
          onChange={(unitId) => onChange({ unitId, groupId: allGroups.find((g) => g.unitId === unitId)?.id })}
          disabled={fixed}
        />
      )}
      {groups.length > 0 && (
        <FilterSelect
          label="分组"
          value={value.groupId ?? ''}
          options={groups.map((g) => ({ value: g.id, label: g.name }))}
          onChange={(groupId) => onChange({ ...value, groupId: groupId || undefined })}
          disabled={fixed}
        />
      )}
    </div>
  );
}

export function AddMemberDialog({ open, scope, access, onClose }: { open: boolean; scope: KwScope; access: KwAccess; onClose: () => void }) {
  const state = useKiwi((s) => s);
  // 能往哪加：我能管的部门；只管某个子分组的，就只能加到那个组
  const units = state.units.filter((u) => u.dim === 'org' && canManageUnit(access, u.id));
  const groupOnly = !units.length;
  const initPlace = (): KwPlace => {
    if (scope.unitId) return { unitId: scope.unitId, groupId: scope.groupId ?? state.groups.find((g) => g.unitId === scope.unitId)?.id };
    const u = units[0];
    return { unitId: u?.id ?? '', groupId: state.groups.find((g) => g.unitId === u?.id)?.id };
  };
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string>();
  const [place, setPlace] = useState<KwPlace>(initPlace);
  const [limit, setLimit] = useState(DEFAULT_LIMIT);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setQ('');
    setPicked(undefined);
    setPlace(initPlace());
    setLimit(DEFAULT_LIMIT);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const term = q.trim();
  const people = DIRECTORY.filter((p) => !term || p.name.includes(term) || p.dept.includes(term)).map((p) => {
    const dup = state.members.find((m) => m.id === p.id || m.name === p.name);
    return { id: p.id, name: p.name, note: dup ? `已在「${placeLabel(dup.org, state)}」` : p.dept, disabled: !!dup };
  });
  const person = people.find((p) => p.id === picked && !p.disabled);
  const n = Number(limit);
  const ok = !!person && !!place.groupId && limit !== '' && Number.isInteger(n) && n >= 0;

  const submit = async () => {
    if (!person) return;
    setBusy(true);
    const done = await attempt(() => addMember(person, place, n).then(() => true));
    setBusy(false);
    if (done) {
      toast.success(`已添加 ${person.name}`);
      onClose();
    }
  };

  const placeField = (
    <div className="app-kw-form__field">
      <span>所属部门和子分组</span>
      <PlacePicker units={groupOnly ? state.units.filter((u) => u.id === place.unitId) : units} value={place} onChange={setPlace} fixed={groupOnly} />
    </div>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => !v && !busy && onClose()}
      // 定高（设计规则 · 浮层）：搜人、切「自定义」时弹窗不跳
      size={560}
      height={640}
      title="添加成员"
      footer={
        <>
          <Button size={36} variant="secondary" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button size={36} variant="primary" disabled={!ok} loading={busy} onClick={submit}>
            添加
          </Button>
        </>
      }
    >
      <div className="app-kw-form">
        <label className="app-kw-form__field">
          <span>飞书人员</span>
          <Input value={q} onChange={(e) => setQ(e.target.value)} leftIcon="Search" placeholder="搜姓名或部门" clearable onClear={() => setQ('')} />
        </label>
        <ScrollArea className="app-kw-people">
          <Menu variant="plain" role="listbox" aria-label="人员" width="100%">
            {people.map((p) => (
              <MenuItem key={p.id} thumb={<Avatar name={p.name} size={24} type="text" />} selected={picked === p.id} disabled={p.disabled} onClick={() => setPicked(p.id)} description={p.note}>
                {p.name}
              </MenuItem>
            ))}
          </Menu>
          {!people.length && <p className="app-kw-form__hint">没找到这个人</p>}
        </ScrollArea>
        {placeField}
        <div className="app-kw-form__field">
          <span>初始周上限</span>
          <AmountPicker value={limit} onChange={setLimit} />
        </div>
      </div>
    </Dialog>
  );
}

export function MoveMemberDialog({ memberIds, scope, groups, onDone, onClose }: { memberIds: string[]; scope: KwScope; groups: KwGroup[]; onDone?: () => void; onClose: () => void }) {
  const all = useKiwi((s) => s.members);
  const state = useKiwi((s) => s);
  const members = all.filter((m) => memberIds.includes(m.id));
  const dim = scope.dim;
  const places = members.map((m) => placeIn(m, dim, scope.unitId));
  const unitId = scope.unitId ?? places[0]?.unitId ?? '';
  const options = groups.length ? groups : state.groups.filter((g) => g.unitId === unitId);
  const [group, setGroup] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (places.length) setGroup(places.every((p) => p?.groupId === places[0]?.groupId) ? (places[0]?.groupId ?? '') : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberIds.join()]);
  // 只能在同一个部门 / 项目里换组
  const crossUnit = places.some((p) => p?.unitId !== unitId);
  const moving = members.filter((m) => placeIn(m, dim, unitId)?.groupId !== (group || undefined));
  const target = options.find((g) => g.id === group);

  const submit = async () => {
    setBusy(true);
    const done = await attempt(() => moveMembers(moving.map((m) => m.id), dim, unitId, group || undefined).then(() => true));
    setBusy(false);
    if (done) {
      const where = target ? `调到「${target.name}」` : '移出分组';
      toast.success(moving.length > 1 ? `已把 ${moving.length} 人${where}` : `已把 ${moving[0]?.name} ${where}`);
      onDone?.();
      onClose();
    }
  };

  return (
    <Dialog
      open={memberIds.length > 0}
      onOpenChange={(v) => !v && !busy && onClose()}
      size={400}
      title={members.length > 1 ? `把 ${members.length} 人移到分组` : '调整分组'}
      description={crossUnit ? '选中的人不在同一个部门或项目里，只能在同一个里面调分组' : '之前的消耗还算在原来的组，换组后按新组管理'}
      footer={
        <>
          <Button size={36} variant="secondary" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button size={36} variant="primary" disabled={crossUnit || !target || !moving.length} loading={busy} onClick={submit}>
            确定
          </Button>
        </>
      }
    >
      {members.length > 0 && !crossUnit && (
        <FilterSelect
          label="分组"
          value={group}
          options={[...(group ? [] : [{ value: '', label: '选择子分组' }]), ...options.map((g) => ({ value: g.id, label: g.name }))]}
          onChange={setGroup}
        />
      )}
    </Dialog>
  );
}

/** 调整权限：成员 / 组负责人 / 部门（项目）负责人，下拉选（11-30 用户定，不写说明）。只管某个组的人只能设、取消本组的组负责人 */
export function RoleDialog({ memberId, unitId, onClose }: { memberId?: string; unitId?: string; onClose: () => void }) {
  const state = useKiwi((s) => s);
  const member = state.members.find((m) => m.id === memberId);
  const unit = state.units.find((u) => u.id === unitId);
  const dim = unit?.dim ?? 'org';
  const current = member && unitId ? roleOfMember(member, unitId, state) : 'member';
  const inGroup = !!(member && unit && placeIn(member, dim, unit.id)?.groupId);
  // 部门负责人只在 KIVI 管理后台指定：面板里只能在成员 / 组负责人之间改，本来就是部门负责人的不能改
  const fixed = current === 'unit-admin';
  const options: KwMemberRole[] = fixed ? ['unit-admin'] : ['member', ...(inGroup ? (['group-admin'] as const) : [])];
  const [role, setRole] = useState<KwMemberRole>('member');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (member) setRole(current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberId, unitId]);

  const submit = async () => {
    if (!member || !unitId) return;
    setBusy(true);
    const done = await attempt(() => setMemberRole(member.id, unitId, role).then(() => true));
    setBusy(false);
    if (done) {
      toast.success(`${member.name} 现在是${placeLabel(placeIn(member, dim, unitId), state)}${MEMBER_ROLE_LABEL[dim][role]}`);
      onClose();
    }
  };

  return (
    <Dialog
      open={!!memberId}
      onOpenChange={(v) => !v && !busy && onClose()}
      size={400}
      title={`调整权限 · ${member?.name ?? ''}`}
      description={fixed ? '部门负责人在 KIVI 管理后台指定' : unit ? `在「${unit.name}」里的权限` : undefined}
      footer={
        <>
          <Button size={36} variant="secondary" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button size={36} variant="primary" disabled={!member || role === current} loading={busy} onClick={submit}>
            确定
          </Button>
        </>
      }
    >
      <FilterSelect
        label="权限"
        value={role}
        options={options.map((r) => ({ value: r, label: MEMBER_ROLE_LABEL[dim][r] }))}
        onChange={(v) => setRole(v as KwMemberRole)}
        disabled={fixed}
      />
    </Dialog>
  );
}
