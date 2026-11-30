import { Divider, Icon, IconButton, Menu, MenuItem, MenuLabel, ScrollArea, TabItem, Tabs } from '@kivi';
import { canManageUnit, DIM_LABEL, type KwAccess, type KwDim, type KwGroup, type KwScope, type KwUnit } from '../../data/kiwi';

/*
  用量管理后台的侧栏：和主站侧栏同一套（tpl-ms__side 那几个类、Menu 无底、MenuLabel 分段），不另画（11-27 用户说：我们有侧边导航）。
  11-30 用户定：两个维度（架构：部门 → 组；项目：项目 → 项目分组），都只有两层。
  - 顶上 Logo，点了回 KIVI。
  - 两个维度都有管理身份的人（超管、兼任的）Logo 下面切「架构 / 项目」；只有一边的不出。
  - 超管第一项「全部部门 / 全部项目」。
  - 下面每个部门 / 项目一段：标题点了展开收起；第一项「整个部门 / 整个项目」，下面是组。能管整块的，标题右边「+」新建分组、组悬停出「⋯」重命名 / 删除；
    只管某个组的，只列自己的组。项目可以不分组，就只有「整个项目」一项。
  - 条目用导航那种图标（20，不带方框；11-27 用户定）。条目必须带图标：侧栏菜单里不带的会被当成「更多」（12 号灰字、悬停没底色）。
  只管一个组的人没有这一栏。
*/

export interface GroupSideProps {
  access: KwAccess;
  dim: KwDim;
  onDimChange: (dim: KwDim) => void;
  units: KwUnit[];
  groups: KwGroup[];
  scope: KwScope;
  onSelect: (scope: KwScope) => void;
  onHome: () => void;
  onCreate: (unitId: string) => void;
  onRename: (g: KwGroup) => void;
  onDelete: (g: KwGroup) => void;
}

export function GroupSide({ access, dim, onDimChange, units, groups, scope, onSelect, onHome, onCreate, onRename, onDelete }: GroupSideProps) {
  const is = (unitId?: string, groupId?: string) => (scope.unitId === unitId && scope.groupId === groupId) || undefined;
  const shown = units.filter((u) => u.dim === dim && (canManageUnit(access, u.id) || groups.some((g) => g.unitId === u.id && access.groups.includes(g.id))));

  const groupItem = (g: KwGroup, manage: boolean) => (
    <MenuItem
      key={g.id}
      icon="UserMultiple"
      selected={is(g.unitId, g.id)}
      onClick={() => onSelect({ dim, unitId: g.unitId, groupId: g.id })}
      more={
        manage ? (
          <Menu>
            <MenuItem icon="Rename" onClick={() => onRename(g)}>
              重命名
            </MenuItem>
            <Divider />
            <MenuItem variant="danger" icon="Delete" onClick={() => onDelete(g)}>
              删除
            </MenuItem>
          </Menu>
        ) : undefined
      }
    >
      {g.name}
    </MenuItem>
  );

  return (
    <div className="tpl-ms__side-wrap">
      <ScrollArea className="tpl-ms__side-scroll">
        <aside className="tpl-ms__side">
          <div className="tpl-ms__brand">
            <button type="button" className="tpl-ms__home" aria-label="返回 KIVI" onClick={onHome}>
              <Icon name="Logo" />
            </button>
          </div>
          {access.dims.length > 1 && (
            <Tabs className="app-kw-side__dim" variant="segment" value={dim} onChange={(v) => onDimChange(v as KwDim)}>
              {access.dims.map((d) => (
                <TabItem key={d} value={d}>
                  {DIM_LABEL[d]}
                </TabItem>
              ))}
            </Tabs>
          )}
          <Menu variant="plain" aria-label="用量管理导航">
            {access.all && (
              <>
                <MenuItem icon="UserGroup" selected={is(undefined, undefined)} onClick={() => onSelect({ dim })}>
                  {dim === 'org' ? '全部部门' : '全部项目'}
                </MenuItem>
                <div className="tpl-ms__gap" />
              </>
            )}
            {shown.map((u, i) => {
              const manage = canManageUnit(access, u.id);
              const list = groups.filter((g) => g.unitId === u.id && (manage || access.groups.includes(g.id)));
              return (
                <div key={u.id}>
                  {i > 0 && <div className="tpl-ms__gap" />}
                  <MenuLabel
                    collapsible
                    defaultExpanded
                    action={manage ? <IconButton icon="Add" label="新建分组" size={28} variant="ghost-muted" onClick={() => onCreate(u.id)} /> : undefined}
                    items={
                      <>
                        {manage && (
                          <MenuItem icon="UserGroup" selected={is(u.id, undefined)} onClick={() => onSelect({ dim, unitId: u.id })}>
                            {dim === 'org' ? '整个部门' : '整个项目'}
                          </MenuItem>
                        )}
                        {list.map((g) => groupItem(g, manage))}
                      </>
                    }
                  >
                    {u.name}
                  </MenuLabel>
                </div>
              );
            })}
          </Menu>
        </aside>
      </ScrollArea>
    </div>
  );
}
