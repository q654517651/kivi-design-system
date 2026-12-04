import type { PopoverPlacement } from '@kivi';
import type { ChapterId, HomeMode } from '../../data/onboarding';

/*
  新手引导每一章、每一步指着哪、说什么。目标按 data-tour（页面上标的）或现有的类名、aria-label 找，找不到就跳过那一步。
  文案越短越好：一句说清是什么、什么时候用（11-27 用户定：不要废话）。
*/

export interface GuideStep {
  /** 指着谁：每次现找，页面上没有（或藏着）就返回 null */
  target: () => Element | null;
  /** 标题；说明本身够清楚就不写 */
  title?: string;
  /** 一句话说明 */
  description?: string;
  /** 分几项说：「名称」+ 一句话 */
  items?: [string, string][];
  placement: PopoverPlacement;
  /** 主按钮的字，不写就是「下一步」，最后一步「知道了」 */
  nextText?: string;
  /** 讲这一步时让它保持悬停的样子（侧栏标题右边悬停才出的「+」） */
  hover?: () => Element | null;
}

export interface Chapter {
  steps: GuideStep[];
  /** 分章导览压暗页面；单条小提示不压暗 */
  spotlight: boolean;
  /** 创作首页的章：讲之前切到「生成」还是「画布」 */
  mode?: HomeMode;
}

/** 页面上有、而且没藏着 */
const shown = (el: Element | null | undefined) => (el && el.getClientRects().length > 0 ? el : null);
const q = (selector: string) => () => shown(document.querySelector(selector));

/** 首页两套输入框都挂着，只认正在显示的那套 */
const BOX = '[data-tour="home-composer"] .tpl-home__box[data-active]';

/** 侧栏的一段（对话 / 画布）：标题连着下面的列表；标题右边的「+」悬停才出，讲的时候一直亮着 */
const sideLabel = (name: string) => () => shown(document.querySelector(`[data-tour="${name}"]`));
const sideGroup = (name: string) => () => {
  const label = sideLabel(name)();
  return shown(label?.closest('.kv-menu__group') ?? label);
};

/** AI 工具历史里第一张出好的结果 */
const firstToolResult = () => {
  const records = [...document.querySelectorAll('.tpl-at__side .tpl-at__record')];
  return shown(records.find((r) => r.querySelector('.kv-result-tile:not([aria-busy]):not([aria-invalid])')));
};

export const CHAPTERS: Record<ChapterId, Chapter> = {
  // 创作首页：生成和画布、四种模式、输入框里的专家 / 模型 / 技能、侧栏对话和画布
  home: {
    spotlight: true,
    mode: 'generate',
    steps: [
      {
        target: q('[data-tour="home-mode"]'),
        items: [
          ['生成', '输入一句话即可生成图片、视频、音频，适合目标明确的单次产出'],
          ['画布', '用节点串联多步流程，适合成套物料和反复调整'],
        ],
        placement: 'bottom',
      },
      {
        target: q(`${BOX} [aria-label="任务类型"]`),
        title: '四种模式',
        items: [
          ['Agent', '由 Agent 理解需求并完成生成'],
          ['图片生成', '自选模型、比例等参数生成图片'],
          ['视频生成', '自选模型、比例等参数生成视频'],
          ['音频生成', '文字转语音，可选音色'],
        ],
        placement: 'bottom-start',
      },
      {
        target: q(`${BOX} [aria-label="当前专家"]`),
        title: '专家',
        description: '按任务所属领域选择专家；通用专家不含领域知识，适合经验丰富的用户。',
        placement: 'bottom-start',
      },
      {
        target: q(`${BOX} [aria-label="选择模型"]`),
        title: '模型',
        description: '指定生成所用的模型。',
        placement: 'bottom-start',
      },
      {
        target: q(`${BOX} [aria-label="技能"]`),
        title: '技能',
        description: '从技能广场选用可复用的方案，也可创建个人技能；输入「/」可快速调出。',
        placement: 'bottom-start',
      },
      {
        target: sideGroup('side-chats'),
        hover: sideLabel('side-chats'),
        title: '对话',
        description: '每次提交都会新建一个对话，也可点右侧按钮新建；旧版创作页的记录已合并为一个置顶对话。',
        placement: 'right-start',
      },
      {
        target: sideGroup('side-canvases'),
        hover: sideLabel('side-canvases'),
        title: '画布',
        description: '点「+」新建画布，点「全部」查看所有画布；旧版画布均已迁移至此。',
        placement: 'right-start',
        nextText: '开始创作',
      },
    ],
  },
  // 画布：切换和新建画布、新建对话、分享、Agent 输入框下面那排按钮
  canvas: {
    spotlight: true,
    steps: [
      {
        target: q('.kv-canvas-header__canvas'),
        title: '画布',
        description: '点击可切换画布，或点「+」新建。',
        placement: 'bottom-start',
      },
      {
        target: q('.tpl-ca__panel [aria-label="新对话"]'),
        title: '新建对话',
        description: '一个画布可包含多个对话，点左侧对话名称即可切换。',
        placement: 'bottom-end',
      },
      {
        target: q('.app-cv-corner [aria-label="分享"]'),
        title: '分享',
        description: '复制链接，他人打开即可查看此画布。',
        placement: 'bottom-end',
      },
      {
        target: q('.tpl-ca__composer-slot .tpl-cv__tools > div:first-child'),
        title: 'Agent 输入框',
        items: [
          ['＋', '添加图片、视频等文件'],
          ['模型', '指定生成所用的模型'],
          ['技能', '选用已有的方案'],
          ['手动 / 自动', '设置生成前是否需要确认'],
          ['记忆', '管理 Agent 记住的偏好'],
          ['专家', '切换领域专家'],
        ],
        placement: 'top-end',
        nextText: '开始创作',
      },
    ],
  },
  // 画布里选中的节点有参考素材（连进来的上游）：不压暗
  'canvas-refs': {
    spotlight: false,
    steps: [
      {
        target: q('.kv-node-panel__strip'),
        title: '参考素材',
        description: '单击素材可将其 @ 加入参考，双击可定位到对应节点。',
        placement: 'top-start',
      },
    ],
  },
  // 画布里第一次等确认：不压暗
  'canvas-confirm': {
    spotlight: false,
    steps: [
      {
        target: () => {
          const cards = document.querySelectorAll('.tpl-ca__confirm');
          return shown(cards[cards.length - 1]);
        },
        title: '确认了才生成',
        description: '确认待生成的内容后，点击「确认生成」才会开始生成。',
        placement: 'left',
      },
    ],
  },
  // AI 工具：历史里第一次有出好的图片：不压暗
  tools: {
    spotlight: false,
    steps: [
      {
        target: firstToolResult,
        title: '接着处理',
        description: '右键结果，选择「加入当前工具」即可继续处理。',
        placement: 'left-start',
      },
    ],
  },
};
