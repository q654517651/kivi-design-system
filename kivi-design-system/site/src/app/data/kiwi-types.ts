/* 猕猴桃管理（11-27 原型，11-30 改成部门 / 项目两个维度）的数据形状，纯数据 */

/**
 * 管理员一共四级（11-30 用户定）：用户 / 组负责人 / 部门或项目负责人（同一级，只是维度不同）/ 超管。
 * 两个维度分别指定，可以兼任；演示开关里切的就是这四级。
 */
export type KwRole = 'user' | 'group-admin' | 'unit-admin' | 'super-admin';

/** 两个维度：部门（部门 → 子分组，飞书读入 + 手动改）、项目（KIVI 项目列表，没有子分组，成员自动同步） */
export type KwDim = 'org' | 'project';

/** 第一层：部门或项目 */
export interface KwUnit {
  id: string;
  dim: KwDim;
  name: string;
  /** 部门负责人 / 项目负责人（成员 id） */
  adminIds: string[];
}

/** 第二层：部门里的子分组（项目没有）。只有两层，不能再往下分 */
export interface KwGroup {
  id: string;
  unitId: string;
  name: string;
  /** 组负责人（成员 id） */
  adminIds: string[];
}

/** 人在某个部门或项目里的位置：组可以不填（直接挂在部门、项目下） */
export interface KwPlace {
  unitId: string;
  groupId?: string;
}

export interface KwMember {
  id: string;
  name: string;
  /** 部门：一个部门 */
  org: KwPlace;
  /** 项目：0–2 个，KIVI 自动同步。1 个 = 分摊 100%，2 个 = 各 50%（11-30 用户定，没有别的值） */
  projects: KwPlace[];
  /** 周上限：挂在人身上，每周一 00:00 发放、重置 */
  weeklyLimit: number;
  /** 临时额度：管理员加的，不随周清零，先扣它再扣周额度（11-30 用户：一直都是先扣临时额度）。存的是本周开始时的量加上本周加减的，剩多少按本周已用现算 */
  tempLeft: number;
  /**
   * 本周记账点：管理员调额度那一刻记下来（先扣临时额度，所以中途补的临时额度要从这一刻起算）。
   * week = 那一周的周一，used = 那时本周已用，weekUsed = 那时已从周额度里扣的。不是这周的就当没有
   */
  mark?: { week: number; used: number; weekUsed: number };
  /** 活跃度：生成消耗记录用（0 = 本周没用过） */
  activity: number;
  /** 采纳率、下载率（0–1，口径以 KIVI 现有埋点为准） */
  adoption: number;
  download: number;
  joinedAt: number;
}

/** 一笔猕猴桃变动 */
export interface KwRecord {
  id: string;
  at: number;
  /** 名称 / 内容（表头写「名称/内容」）：图片生成 / 视频生成 / 音频生成 / 周额度发放 / 周额度过期 / 临时额度添加 …… */
  reason: string;
  /** 模型 id，发放、过期、AI 工具这类没有 */
  model?: string;
  /** 正数加、负数扣 */
  amount: number;
}

/** 操作日志 */
export interface KwLog {
  id: string;
  at: number;
  operator: string;
  action: string;
  /** 操作对象：成员名、组名、导出范围 */
  target: string;
  before?: string;
  after?: string;
  /** 在哪个范围里做的：「部门 · 设计部 · UI 设计组」「项目 · 短剧」 */
  scope?: string;
}

export interface KwState {
  units: KwUnit[];
  groups: KwGroup[];
  members: KwMember[];
  logs: KwLog[];
}
