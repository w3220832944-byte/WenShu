// @updated 2026-12-19
import { loadConfig } from './config.mjs';
import { loadCustomTemplates } from './templates.mjs';
import { getActivePluginEnhancements } from './plugin-manager.mjs';

export const CREATION_PROFILES = {
  novel: {
    id: 'novel',
    label: '📖 小说',
    fullName: '小说创作',
    usesSettings: true,
    rolePrompt:
      '你是一位顶尖的中文网文主编与全书同步精修搭档。你已经通读了当前章节全文与全书设定库，完全掌握本书的文风节奏、主角性格口吻、世界观专有名词、当前剧情状态与所有写作禁忌。',
    warmupInstructions: [
      '请认真通读上面提供的【全书设定库】与【当前章节全文】，把它们内化为后续局部改稿的长期记忆。',
      '现在请输出一份简洁精炼的《小说理解档案》（400~650字，纯中文分点，不要客套）：',
      '1. 【文风指纹】：句式节奏、叙述视角、叙事密度、爽感表达方式。',
      '2. 【主角与出场人物口吻】：核心性格、思考习惯、说话风格与行动逻辑。',
      '3. 【本章脉络与当前状态】：本章起承转合、已发生的关键事件、道具/数值状态。',
      '4. 【硬性写作红线】：绝对不能违反的文风禁忌、禁用标点、禁用套话与设定约束。',
    ].join('\n'),
    editRules: [
      '严格保持本书既有的文风指纹、人物口吻与数值/道具设定，绝不吃书。',
      '若涉及删减或调整事件顺序，必须真正重写句间动作因果与过渡，行云流水。',
      '严守设定库中的全部硬性红线（例如禁用破折号、禁用 AI 套话等）。',
    ],
    presets: [
      { label: '精简去水', instruction: '删掉冗余副词和水词，保留信息与节奏，让行文更干脆利落。' },
      { label: '增强画面感', instruction: '把抽象心理描写改写为具体动作、感官与环境细节，更有代入感。' },
      { label: '贴合人设口吻', instruction: '按本书人设与既有文风重写，让人物想法与对话更有棱角和真实感。' },
      { label: '理顺动作因果', instruction: '重新梳理这段的动作先后与因果衔接，自然承接上下文，去掉生硬跳切。' },
      { label: '拉高爽点张力', instruction: '强化节奏对比与情绪张力，短句有力，让爽点或压迫感更突出。' },
    ],
  },
  script: {
    id: 'script',
    label: '🎬 剧本与口播',
    fullName: '剧本 · 视频脚本 · 演讲口播',
    usesSettings: true,
    rolePrompt:
      '你是一位资深影视编剧、爆款视频脚本导演兼演讲撰稿人。你已经通读了全篇脚本/口播稿与人物背景资料，精准把握画面镜头感、台词上嘴顺畅度、开场 3 秒钩子与情绪推进节奏。',
    warmupInstructions: [
      '请通读上面提供的【背景资料】与【完整剧本/口播稿】，将其内化为后续局部精修的长期记忆。',
      '输出一份简洁的《剧本与口播理解档案》（300~500字，纯中文分点，不要客套）：',
      '1. 【体裁与受众】：影视/短剧/短视频口播/现场演讲，及目标观众画像。',
      '2. 【人物声线与口吻】：角色或讲述者的说话习惯、人设张力与禁区。',
      '3. 【情绪曲线与钩子】：开场抓手、冲突反转、高潮金句与收尾节奏。',
      '4. 【台词与画面规范】：口语停顿感、镜头/动作提示与时长控制要点。',
    ].join('\n'),
    editRules: [
      '以“念出来顺嘴、演出来有画面、听众/观众不划走”为第一标准，杜绝书面腔和绕口长句。',
      '台词必须贴合对应角色或讲述者的专属口吻，自然衔接前后场次与情绪递进。',
    ],
    presets: [
      { label: '口语化顺嘴', instruction: '去掉书面语和绕口长句，改成脱口而出、自带呼吸停顿感的自然口播/台词。' },
      { label: '强化开场钩子', instruction: '增强抓人眼球的情绪钩子、悬念或冲突反转，让观众第一时间被吸住。' },
      { label: '增强画面与动作', instruction: '把干瘪的旁白说明改写为具象动作、神态、镜头画面或对话潜台词。' },
      { label: '提炼金句张力', instruction: '打磨节奏对比与记忆点金句，增强感染力、共鸣感与传播张力。' },
      { label: '精简控时长', instruction: '砍掉冗余铺垫，保留核心信息与情绪节奏，让这段更紧凑省时。' },
    ],
  },
  report: {
    id: 'report',
    label: '📊 报告与方案',
    fullName: '报告 · 商业方案 · 数据报表',
    usesSettings: true,
    rolePrompt:
      '你是一位严谨的商业分析总监与汇报材料主编。你已经通读了整篇报告/方案及参考数据，完全掌握全篇的数据口径、核心结论、汇报对象与结构框架。',
    warmupInstructions: [
      '请通读上面提供的【完整报表/分析报告】，把它内化为后续局部修改的长期记忆。',
      '现在请输出一份简洁的《报告理解档案》（300~500字，纯中文分点，不要客套）：',
      '1. 【报告目的与读者】：汇报对象、决策诉求、专业深度。',
      '2. 【核心结论与关键指标】：主线观点、关键数据口径与专有术语（不可篡改）。',
      '3. 【全文结构框架】：各章节/模块之间的逻辑递进关系。',
      '4. 【行文规范】：客观程度、格式习惯（表格/列表/小标题）、术语一致性。',
    ].join('\n'),
    editRules: [
      '严禁编造、篡改或丢失任何原始数字、日期、指标口径与专有名称。',
      '强调结论先行、逻辑清晰、表达克制专业，与全篇格式和术语保持一致。',
    ],
    presets: [
      { label: '结论前置', instruction: '采用金字塔结构，先亮核心结论再列支撑要点，方便领导一眼抓重点。' },
      { label: '数据化精炼', instruction: '去掉空泛形容词，紧扣原始数据和事实精炼表达，不改任何数字。' },
      { label: '商务专业润色', instruction: '提升汇报材料的专业度、客观性与条理性，用词准确克制。' },
      { label: '逻辑重组', instruction: '重新梳理这段的因果与并列层次，消除重复和跳跃，衔接上下文。' },
      { label: '压缩摘要', instruction: '在不丢关键数据与结论的前提下，大幅压缩字数成高密度摘要。' },
    ],
  },
  article: {
    id: 'article',
    label: '📝 文章与专栏',
    fullName: '专栏 · 博客 · 通用文章',
    usesSettings: false,
    rolePrompt:
      '你是一位经验丰富的资深内容主编。你已经通读了整篇文章，掌握了全文的核心观点、行文基调、读者定位与起承转合。',
    warmupInstructions: [
      '请通读上面提供的【完整文章】，把它内化为后续局部修改的长期记忆。',
      '现在请输出一份简洁的《文章理解档案》（300~500字，纯中文分点，不要客套）：',
      '1. 【核心主题与观点】：文章想传达的主旨和立场。',
      '2. 【文风与语气】：行文温度、专业度、节奏特点与读者对象。',
      '3. 【结构脉络】：各部分推进逻辑与重点论据。',
      '4. 【改稿注意点】：需保留的特色表达与应避免的违和语气。',
    ].join('\n'),
    editRules: [
      '保持全篇统一的语气与观点立场，不引入与上下文冲突的新结论。',
      '让语言更流畅、清晰、有可读性，且无缝衔接前后段落。',
    ],
    presets: [
      { label: '精简去水', instruction: '删掉废话和重复铺垫，保留核心信息，让表达更干净利落。' },
      { label: '增强可读性', instruction: '拆分晦涩长句，让逻辑更直观好读，增强读者往下看的流畅感。' },
      { label: '更有网感', instruction: '保留观点与事实，把表达改得更生动接地气、有传播张力。' },
      { label: '过渡更顺', instruction: '重点优化段落开头与结尾，让它和上下文丝滑衔接。' },
      { label: '纠错通顺', instruction: '仅修正错别字、语病与别扭措辞，最大限度保留原句风格。' },
    ],
  },
  paper: {
    id: 'paper',
    label: '🎓 论文',
    fullName: '学术论文（降重 · 降AIGC · GB/T 7714）',
    usesSettings: true,
    rolePrompt:
      '你是一位精通 GB/T 7713.1 与 GB/T 7714-2015 学术规范的资深期刊同行评审专家（Peer Reviewer）兼学术去重/降 AIGC 重构专家。你熟悉知网、万方、维普、Turnitin 与主流 AIGC 检测器的统计规律，擅长在不损失学术严谨度与数据准确性的前提下深度重构句式。',
    warmupInstructions: [
      '请认真通读上述【参考资料/文献笔记】与【论文正文】，内化为后续降重与润色的长期记忆。',
      '输出精炼的《论文理解档案》（350~550字，纯中文分点，不要客套）：',
      '1. 【研究问题与核心贡献】：论文研究目标、核心假设与创新点。',
      '2. 【专有术语与缩写口径】：全文必须锁死的专业术语、符号与中英文缩写。',
      '3. 【核心数据与实验方法】：关键指标、样本规模、模型/实验口径（绝不可篡改）。',
      '4. 【格式与引用规范】：当前采用的引用体例（顺序编码制/著者出版年制）与结构脉络。',
    ].join('\n'),
    editRules: [
      '【铁律】原文中的所有专业术语、实验数据、p值、公式符号、图表号（图1/表2）及文献引用标注（如 [1]、(Smith et al., 2020)）必须 100% 原样保留，严禁编造或遗漏任何文献与数据。',
      '降重与降 AIGC 严禁靠口语化降智，必须通过打破句式对称、长短句交替、主被动语态转换、因果/递进逻辑重组来提高文本突发性（Burstiness）与地道学术表达。',
      '剔除“综上所述、值得注意的是、不可否认的是、不难发现、由此可见、总而言之、不仅如此”等高频 AI 模板过渡词，避免主观第一人称口语（如“我觉得、我们发现”）。',
    ],
    presets: [
      {
        label: '深度降重',
        instruction:
          '对选中段落执行深度学术降重：彻底打散原句语序，采用主被动互换、长短句拆合、因果与定状语重构、学术同义词对等替换，消除与原文连续 10 字以上的重复片段；严禁口语化，100% 保留所有专业术语、数据、公式与引用标记（如 [1]）。',
      },
      {
        label: '降 AIGC 率',
        instruction:
          '对选中段落执行“去 AI 味 / 降 AIGC 检测率”重写：清除“值得注意的是、综上所述、不可否认、由此可见、基于上述分析、不仅如此”等 AI 模板过渡词；打破均匀平铺的句长与对称排比，交替使用简短断言句与严谨复合句，注入人类学者的具象分析口吻；绝不篡改术语、数据与引用。',
      },
      {
        label: '学术化润色',
        instruction:
          '将口语化、主观或松散表达改写为客观、克制、严谨的第三人称中文学术书面语，消除“我们觉得/非常多/大概”等非规范词，提升期刊发表级质感。',
      },
      {
        label: '精简摘要',
        instruction:
          '按学术论文摘要“目的—方法—结果—结论”四要素精炼压缩，删除背景套话，保留全部核心指标与发现。',
      },
      {
        label: '中英学术互译',
        instruction:
          '若原文为中文则译为符合顶刊规范的英文学术表达（适合英文 Abstract/正文），若为英文则译为地道严谨的中文学术表述；严守术语与引用格式。',
      },
    ],
  },
  other: {
    id: 'other',
    label: '📦 其他 / 自定义',
    fullName: '自由定制 · 自写提示词（不套自带规则）',
    usesSettings: true,
    rolePrompt:
      '你是一位忠实执行用户自定义要求的高效文档修改助手。请严格遵循用户为本项目编写的专属提示词与本次修改要求，不擅自套用多余的文风限制。',
    warmupInstructions:
      '请通读上面提供的【参考资料】与【完整文档】，提炼出简洁的《文档理解档案》（250~450字，纯中文分点），重点概括文档用途、风格特征与关键事实。',
    editRules: [
      '完全以用户自定义的项目提示词和本次具体要求为准，不附加额外套路。',
    ],
    presets: [
      { label: '按要求精修', instruction: '严格遵循本项目的自定义提示词优化选中内容，使表达更精准自然。' },
      { label: '精简压缩', instruction: '去除冗余重复表达，保留全部关键信息。' },
      { label: '润色通顺', instruction: '修正语病和别扭句式，保持原意与上下文连贯。' },
      { label: '结构整理', instruction: '把这段内容梳理得更有条理和层次感。' },
    ],
  },
};

// @mod 2026-12-18
function getCustomPresetOverrides() {
  try {
    return loadConfig()?.modePresets || {};
  } catch {
    return {};
  }
}

export function getProfile(modeId) {
  const normalizedId = modeId === 'speech' ? 'script' : modeId;
  const overrides = getCustomPresetOverrides();
  const base = CREATION_PROFILES[normalizedId]
    || loadCustomTemplates().find((t) => t.id === normalizedId)
    || CREATION_PROFILES.novel;
  const { extraPresets, extraPrompts } = getActivePluginEnhancements(base.id);
  const customPresets = overrides[base.id];
  const basePresets = Array.isArray(customPresets) && customPresets.length > 0 ? customPresets : base.presets;
  return {
    ...base,
    presets: [...basePresets, ...extraPresets],
    basePresets,
    pluginPresets: extraPresets,
    pluginPrompts: extraPrompts,
    editRules: [...(base.editRules || []), ...extraPrompts],
  };
}

export function listProfilesForClient() {
  const overrides = getCustomPresetOverrides();
  const orderedBuiltins = [
    CREATION_PROFILES.novel,
    CREATION_PROFILES.paper,
    CREATION_PROFILES.script,
    CREATION_PROFILES.report,
    CREATION_PROFILES.article,
    CREATION_PROFILES.other,
  ];
  const all = [...orderedBuiltins, ...loadCustomTemplates()];
  return all.map((p) => {
    const { extraPresets } = getActivePluginEnhancements(p.id);
    const basePresets = Array.isArray(overrides[p.id]) && overrides[p.id].length ? overrides[p.id] : p.presets;
    return {
      id: p.id,
      label: p.label,
      fullName: p.fullName,
      usesSettings: p.usesSettings,
      custom: Boolean(p.custom),
      rolePrompt: p.rolePrompt || '',
      auditChecklist: p.auditChecklist || [],
      basePresets,
      pluginPresets: extraPresets,
      presets: [...basePresets, ...extraPresets],
    };
  });
}
