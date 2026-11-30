import { useEffect, useState } from 'react';
import { Avatar, Button, Dialog, IconButton, Input, Menu, MenuItem, ScrollArea, TabItem, Tabs, toast } from '@kivi';
import { AmountPicker } from '../../parts/kiwi/AmountPicker';
import {
  addMember,
  addToProject,
  canManageUnit,
  DIRECTORY,
  MAX_PROJECTS,
  MEMBER_ROLE_LABEL,
  moveMembers,
  placeIn,
  placeLabel,
  roleOfMember,
  setMemberRole,
  setProjects,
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
  成员的几个弹窗（11-30 改成部门 / 项目两个维度）：
  - 添加成员：部门维度从飞书通讯录里搜人（演示是一份假名单），选部门、组、填初始周上限；项目维度从已在 KIVI 里的人里选，选项目、分组，
    额度是人身上的不用填。已经在的、已经在 2 个项目的直接标出来不能选；后端也再拦一次。
  - 调整分组 / 批量移到分组：同一个部门 / 项目里换组，之前的消耗按原来的组算。
  - 调整项目：0–2 个，分摊跟着变（1 个 100%，2 个各 50%）。
  - 调整权限：成员 / 组负责人 / 部门（项目）负责人，按我能管到哪给选项。
*/

const DEFAULT_LIMIT = '3000';
const NO_GROUP = '';

/** 部门 / 项目和组两个下拉：项目的组可以不选；部门里的人一定在组里，换部门时默认第一个组 */
function PlacePicker({ units, value, onChange, fixed, allowNoGroup }: { units: { id: string; name: string }[]; value: KwPlace; onChange: (p: KwPlace) => void; fixed?: boolean; allowNoGroup?: boolean }) {
  const allGroups = useKiwi((s) => s.groups);
  const groups = allGroups.filter((g) => g.unitId === value.unitId);
  return (
    <div className="app-kw-form__row">
      {units.length > 1 && (
        <FilterSelect
          label="部门或项目"
          value={value.unitId}
          options={units.map((u) => ({ value: u.id, label: u.name }))}
          onChange={(unitId) => onChange({ unitId, groupId: allowNoGroup ? undefined : allGroups.find((g) => g.unitId === unitId)?.id })}
          disabled={fixed}
        />
      )}
      {groups.length > 0 && (
        <FilterSelect
          label="分组"
          value={value.groupId ?? NO_GROUP}
          options={[...(allowNoGroup ? [{ value: NO_GROUP, label: '不分组' }] : []), ...groups.map((g) => ({ value: g.id, label: g.name }))]}
          onChange={(groupId) => onChange({ ...value, groupId: groupId || undefined })}
          disabled={fixed}
        />
      )}
    </div>
  );
}

export function AddMemberDialog({ open, scope, access, onClose }: { open: boolean; scope: KwScope; access: KwAccess; onClose: () => void }) {
  const state = useKiwi((s) => s);
  const dim = scope.dim;
  // 能往哪加：我能管的部门 / 项目；只管某个组的，就只能加到那个组
  const units = state.units.filter((u) => u.dim === dim && canManageUnit(access, u.id));
  const groupOnly = !units.length;
  const initPlace = (): KwPlace => {
    if (scope.unitId) return { unitId: scope.unitId, groupId: scope.groupId ?? (dim === 'org' ? state.groups.find((g) => g.unitId === scope.unitId)?.id : undefined) };
    const u = units[0];
    return { unitId: u?.id ?? '', groupId: dim === 'org' ? state.groups.find((g) => g.unitId === u?.id)?.id : undefined };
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
  // 部门：飞书通讯录；项目：已经在 KIVI 管理里的人
  const people =
    dim === 'org'
      ? DIRECTORY.filter((p) => !term || p.name.includes(term) || p.dept.includes(term)).map((p) => {
          const dup = state.members.find((m) => m.id === p.id || m.name === p.name);
          return { id: p.id, name: p.name, note: dup ? `已在「${placeLabel(dup.org, state)}」` : p.dept, disabled: !!dup };
        })
      : state.members
          .filter((m) => !term || m.name.includes(term) || placeLabel(m.org, state).includes(term))
          .map((m) => {
            const here = m.projects.some((p) => p.unitId === place.unitId);
            const full = m.projects.length >= MAX_PROJECTS;
            const note = here ? '已在这个项目' : full ? `已在 ${MAX_PROJECTS} 个项目：${m.projects.map((p) => placeLabel(p, state)).join('、')}` : m.projects.length ? `${placeLabel(m.org, state)} · 已在「${placeLabel(m.projects[0], state)}」，加入后各分摊 50%` : placeLabel(m.org, state);
            return { id: m.id, name: m.name, note, disabled: here || full };
          })
          .slice(0, 40);
  const person = people.find((p) => p.id === picked && !p.disabled);
  const n = Number(limit);
  const ok = !!person && !!place.unitId && (dim === 'project' || (!!place.groupId && limit !== '' && Number.isInteger(n) && n >= 0));

  const submit = async () => {
    if (!person) return;
    setBusy(true);
    const done = await attempt(() => (dim === 'org' ? addMember(person, place, n) : addToProject(person.id, place)).then(() => true));
    setBusy(false);
    if (done) {
      toast.success(`已添加 ${person.name}`);
      onClose();
    }
  };

  const placeField = (
    <div className="app-kw-form__field">
      <span>{dim === 'org' ? '所属部门和组' : '加入项目'}</span>
      <PlacePicker units={groupOnly ? state.units.filter((u) => u.id === place.unitId) : units} value={place} onChange={setPlace} fixed={groupOnly} allowNoGroup={dim === 'project'} />
    </div>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => !v && !busy && onClose()}
      // 定高（设计规则 · 浮层）：搜人、切「自定义」时弹窗不跳
      size={560}
      height={640}
      title={dim === 'org' ? '添加成员' : '添加到项目'}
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
        {/* 项目维度先选项目：下面的人谁已在这个项目要看选的是哪个 */}
        {dim === 'project' && placeField}
        <label className="app-kw-form__field">
          <span>{dim === 'org' ? '飞书人员' : 'KIVI 成员'}</span>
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
        {dim === 'org' && placeField}
        {dim === 'org' && (
          <div className="app-kw-form__field">
            <span>初始周上限</span>
            <AmountPicker value={limit} onChange={setLimit} />
          </div>
        )}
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
  // 部门里的人一定在组里；项目可以不分组
  const canEmpty = dim === 'project';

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
          <Button size={36} variant="primary" disabled={crossUnit || (!target && !(canEmpty && group === '')) || !moving.length} loading={busy} onClick={submit}>
            确定
          </Button>
        </>
      }
    >
      {members.length > 0 && !crossUnit && (
        <FilterSelect
          label="分组"
          value={group}
          options={[...(canEmpty ? [{ value: '', label: '不分组' }] : group ? [] : [{ value: '', label: '选择分组' }]), ...options.map((g) => ({ value: g.id, label: g.name }))]}
          onChange={setGroup}
        />
      )}
    </Dialog>
  );
}

/** 调整项目：最多 2 个；1 个分摊 100%，2 个各 50%（11-30 用户定） */
export function ProjectsDialog({ memberId, onClose }: { memberId?: string; onClose: () => void }) {
  const state = useKiwi((s) => s);
  const member = state.members.find((m) => m.id === memberId);
  const projects = state.units.filter((u) => u.dim === 'project');
  const [list, setList] = useState<KwPlace[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (member) setList(member.projects);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberId]);
  const free = projects.filter((p) => !list.some((x) => x.unitId === p.id));
  const same = member && JSON.stringify(member.projects) === JSON.stringify(list);
  const share = list.length ? `${list.map((p) => `${placeLabel({ unitId: p.unitId }, state)} ${Math.round(100 / list.length)}%`).join(' · ')}` : '不在任何项目里，消耗不分摊到项目';

  const submit = async () => {
    if (!member) return;
    setBusy(true);
    const done = await attempt(() => setProjects(member.id, list).then(() => true));
    setBusy(false);
    if (done) {
      toast.success(`已更新 ${member.name} 的项目`);
      onClose();
    }
  };

  return (
    <Dialog
      open={!!memberId}
      onOpenChange={(v) => !v && !busy && onClose()}
      // 定高：加一行、删一行时弹窗不跳
      size={560}
      height={400}
      title={`调整项目 · ${member?.name ?? ''}`}
      description={`一个人最多在 ${MAX_PROJECTS} 个项目，在 1 个项目算 100%，在 2 个项目各算 50%`}
      footer={
        <>
          <Button size={36} variant="secondary" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button size={36} variant="primary" disabled={!member || same} loading={busy} onClick={submit}>
            确定
          </Button>
        </>
      }
    >
      <div className="app-kw-form">
        {list.map((p, i) => (
          <div key={i} className="app-kw-form__row">
            <PlacePicker
              units={projects.filter((u) => u.id === p.unitId || free.some((f) => f.id === u.id))}
              value={p}
              onChange={(next) => setList(list.map((x, j) => (j === i ? next : x)))}
              allowNoGroup
            />
            <IconButton icon="Delete" label="移出这个项目" variant="ghost-muted" size={32} onClick={() => setList(list.filter((_, j) => j !== i))} />
          </div>
        ))}
        {list.length < MAX_PROJECTS && free.length > 0 && (
          <div>
            <Button size={32} variant="secondary" leftIcon="AddSmall" onClick={() => setList([...list, { unitId: free[0].id }])}>
              添加项目
            </Button>
          </div>
        )}
        <span className="app-kw-form__hint">分摊：{share}</span>
      </div>
    </Dialog>
  );
}

/** 调整权限：成员 / 组负责人 / 部门（项目）负责人。只管某个组的人只能设、取消本组的组负责人 */
const ROLE_HINT: Record<KwMemberRole, string> = {
  member: '只能看自己的用量',
  'group-admin': '能看和管本组的用量、成员和额度',
  'unit-admin': '能看和管整块的用量、成员和额度，能建删分组、指定负责人',
};

export function RoleDialog({ memberId, unitId, access, onClose }: { memberId?: string; unitId?: string; access: KwAccess; onClose: () => void }) {
  const state = useKiwi((s) => s);
  const member = state.members.find((m) => m.id === memberId);
  const unit = state.units.find((u) => u.id === unitId);
  const dim = unit?.dim ?? 'org';
  const current = member && unitId ? roleOfMember(member, unitId, state) : 'member';
  const inGroup = !!(member && unit && placeIn(member, dim, unit.id)?.groupId);
  const options: KwMemberRole[] = ['member', ...(inGroup ? (['group-admin'] as const) : []), ...(unit && canManageUnit(access, unit.id) ? (['unit-admin'] as const) : [])];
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
      description={unit ? `在「${unit.name}」里的权限` : undefined}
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
      <div className="app-kw-form">
        <Tabs variant="segment" value={role} onChange={(v) => setRole(v as KwMemberRole)}>
          {[...new Set([...options, current])].map((r) => (
            <TabItem key={r} value={r}>
              {MEMBER_ROLE_LABEL[dim][r]}
            </TabItem>
          ))}
        </Tabs>
        <span className="app-kw-form__hint">{ROLE_HINT[role]}</span>
      </div>
    </Dialog>
  );
}
