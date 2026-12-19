// @updated 2026-12-19
import { getProfile } from './profiles.mjs';

// @mod 2026-12-18
export function buildProjectMemoryPrompt({ mode = 'novel', settingsBundle, customPrompt = '' }) {
  const profile = getProfile(mode);
  const role = customPrompt ? customPrompt : profile.rolePrompt;
  const systemPrompt = [
    role,
    '你正在执行【项目设定库极限压缩建档】任务。目标是把上万字的设定/规范浓缩为一份「恒定低 Token、高密度、零失真」的长期记忆卡片，供后续几百章改稿反复复用。',
    '要求：采用极简电报体/键值分点，严禁客套和废话，总字数严格控制在 500~750 字以内，100% 保留所有硬红线、专有名词、人物性格口吻、当前道具数值和未解伏笔。',
  ].join('\n');
  const userPrompt = [
    `【设定库原文（共 ${settingsBundle.files.length} 份，${settingsBundle.totalChars} 字）】`,
    settingsBundle.combinedText,
    '请直接输出压缩后的《项目核心记忆卡》（500~750字）：',
    '1. 【硬红线/禁忌】：文风规则、禁用标点、禁用套话。',
    '2. 【主角与核心角色】：姓名/性格/口吻/行动逻辑。',
    '3. 【世界观与数值道具】：核心法则、当前装备/资源/能力状态。',
    '4. 【主线与关键伏笔】：当前剧情节点、核心悬念与不可冲突事实。',
  ].join('\n\n');
  return { systemPrompt, userPrompt, combinedPrompt: `${systemPrompt}\n\n---\n\n${userPrompt}` };
}

export function buildWarmupPrompt({ mode = 'novel', docSnapshot, settingsBundle, projectCoreMemory = '', customPrompt = '' }) {
  const profile = getProfile(mode);
  const systemLines = [
    customPrompt ? customPrompt : profile.rolePrompt,
    '你正在执行【写前通读与极简建档】任务。接下来用户会连续让你局部改写这篇文章中的不同段落，请把全文与核心设定内化，并输出高度浓缩的《文档理解档案》（严格控制在 350~500 字以内，节省后续上下文 Token）。',
    '不要改写原文，不要调用任何编辑文件工具。',
  ];

  const userParts = [`【创作类型】${profile.fullName}`];
  if (projectCoreMemory) {
    userParts.push(`【已压缩的项目核心设定记忆（省 Token 复用版）】\n${projectCoreMemory}`);
  } else if (settingsBundle && settingsBundle.combinedText) {
    userParts.push(
      `【全书设定与规范库（共 ${settingsBundle.files.length} 份文件，${settingsBundle.totalChars} 字）】\n${settingsBundle.combinedText}`
    );
  }
  if (docSnapshot && docSnapshot.text) {
    userParts.push(
      `【当前完整文档：${docSnapshot.fileName}（${docSnapshot.originalChars} 字）】\n${docSnapshot.text}`
    );
  }
  userParts.push(`【建档任务】\n${profile.warmupInstructions}`);

  const systemPrompt = systemLines.join('\n');
  const userPrompt = userParts.join('\n\n');
  return {
    systemPrompt,
    userPrompt,
    combinedPrompt: `${systemPrompt}\n\n---\n\n${userPrompt}`,
  };
}

// @mod 2026-12-19
// @mod 2026-12-19
export function buildProjectPromptGeneratorPrompts({
  projectName = '',
  projectType = 'other',
  description = '',
  existingPrompt = '',
}) {
  const profile = getProfile(projectType);
  const systemPrompt = [
    '你是资深 Prompt 工程师与内容主编。',
    '请根据用户对自己创作项目的简短描述，编写一份高质量、可直接用于「AI 实时改稿与光标处续写」的【项目专属提示词】。',
    '要求：',
    '1. 精炼可执行，控制在 140~320 字左右，采用第二人称（「你是一位……」）。',
    '2. 明确包含：角色定位、目标读者/风格基调、语言节奏与结构原则、核心禁忌红线。',
    '3. 只输出可直接粘贴使用的最终提示词正文：不要开场白、不要解释、不要 Markdown 代码块包裹，也不要调用任何文件工具。',
  ].join('\n');

  const parts = [];
  if (projectName) parts.push(`【项目名称】${projectName}`);
  parts.push(`【所选分类】${profile.fullName}`);
  if (description) parts.push(`【用户对项目的描述与要求】\n${description}`);
  if (existingPrompt) parts.push(`【用户已有草稿提示词（可在此基础上优化扩写）】\n${existingPrompt}`);
  parts.push('请现在直接输出最终的项目专属提示词正文：');
  const userPrompt = parts.join('\n\n');
  return { systemPrompt, userPrompt, combinedPrompt: `${systemPrompt}\n\n---\n\n${userPrompt}` };
}

export function buildCreatePrompt({
  mode = 'novel',
  instruction,
  customPrompt = '',
  contextText = '',
  projectCoreMemory = '',
  cachedDigest = '',
  usingPersistentConversation = false,
  recentDocTail = '',
  activeFileName = '',
  sourceApp = '',
}) {
  const profile = getProfile(mode);
  const cleanCustom = String(customPrompt || '').trim();
  const activeRole = cleanCustom || profile.rolePrompt;
  const activeRules = cleanCustom
    ? [`严格遵循项目专属自定义提示词：${cleanCustom}`, ...(profile.pluginPrompts || [])]
    : profile.editRules;

  const outputRules = [
    '1. 当前处于【光标处新段落创作模式】：用户未选中已有文字，要求你在文档光标所在位置全新创作一段正文。',
    '2. 严格遵循【本次创作要求】以及已记住的全文脉络、设定与风格，保持语气、人称、用词与当前文档完全一致。',
    '3. 只输出可直接插入文档光标处的最终正文：不要开场白、不要解释、不要小标题（除非用户明确要求）、不要 Markdown 代码块包裹，也不要调用任何文件工具。',
    ...activeRules.map((r, i) => `${i + 4}. ${r}`),
  ];

  if (usingPersistentConversation) {
    const parts = [
      `【沿用已记住的《${profile.fullName}》全文与设定记忆，进入光标处新段落创作模式】`,
      '硬性输出要求：\n' + outputRules.join('\n'),
    ];
    if (recentDocTail) {
      parts.push(`【当前文档近期正文参考（仅用于风格与剧情衔接，严禁重复照抄）】\n${recentDocTail}`);
    }
    parts.push(`【本次创作要求】\n${instruction}`);
    parts.push('请现在直接输出要插入文档光标处的新创作正文：');
    const combinedPrompt = parts.join('\n\n');
    return { systemPrompt: activeRole, userPrompt: combinedPrompt, combinedPrompt };
  }

  const systemPrompt = [activeRole, '核心要求：', ...outputRules].join('\n');
  const userParts = [`【创作类型】${profile.fullName}`];
  if (projectCoreMemory) {
    userParts.push(`【项目核心设定压缩记忆】\n${projectCoreMemory}`);
  }
  if (cachedDigest) {
    userParts.push(`【本章压缩理解档案】\n${cachedDigest}`);
  } else if (!projectCoreMemory && contextText) {
    userParts.push(`【项目参考规范 / 上下文】\n${contextText}`);
  }
  if (sourceApp || activeFileName) {
    userParts.push(`【当前文档】${[sourceApp, activeFileName].filter(Boolean).join(' · ')}`);
  }
  if (recentDocTail) {
    userParts.push(`【当前文档近期正文参考（仅用于风格与剧情衔接，严禁重复照抄）】\n${recentDocTail}`);
  }
  userParts.push(`【本次创作要求】\n${instruction}`);
  userParts.push('请现在直接输出要插入文档光标处的新创作正文：');

  const userPrompt = userParts.join('\n\n');
  return {
    systemPrompt,
    userPrompt,
    combinedPrompt: `${systemPrompt}\n\n---\n\n${userPrompt}`,
  };
}

export function buildEditPrompt({
  mode = 'novel',
  selectedText,
  instruction,
  customPrompt = '',
  contextText = '',
  projectCoreMemory = '',
  cachedDigest = '',
  usingPersistentConversation = false,
  beforeText = '',
  afterText = '',
  activeFileName = '',
  history = [],
  sourceApp = '',
}) {
  const profile = getProfile(mode);
  const cleanCustom = String(customPrompt || '').trim();
  const activeRole = cleanCustom || profile.rolePrompt;
  const activeRules = cleanCustom
    ? [`严格遵循项目专属自定义提示词：${cleanCustom}`, ...(profile.pluginPrompts || [])]
    : profile.editRules;

  const commonOutputRules = [
    '1. 严格按【本次修改要求】精修【待修改文本】。需要调整顺序或删减时，请真正重写句间因果与过渡衔接，绝不生硬剪切拼凑。',
    '2. 如果提供了【紧邻前文】或【紧邻后文】，改写开头必须自然承接前文，结尾必须无缝衔接后文，绝对不要重复输出前文或后文的内容！',
    '3. 只输出用于**直接替换【待修改文本】**的最终正文：不要开场白、不要解释、不要标题、不要序号、不要 Markdown 代码块包裹，也不要调用任何文件工具。',
    ...activeRules.map((r, i) => `${i + 4}. ${r}`),
  ];

  if (usingPersistentConversation) {
    const parts = [
      `【沿用已记住的《${profile.fullName}》全文与设定记忆，进入局部精修模式】`,
      '硬性输出要求：\n' + commonOutputRules.join('\n'),
    ];
    if (beforeText) {
      parts.push(`【紧邻前文（仅用于衔接定位，严禁重复输出）】\n${beforeText}`);
    }
    parts.push(`【待修改文本（只替换这一段）】\n${selectedText}`);
    if (afterText) {
      parts.push(`【紧邻后文（改写结尾必须自然引出它，严禁重复输出）】\n${afterText}`);
    }
    if (history.length > 0) {
      const recent = history.slice(-3).map((t) => `- 第 ${t.index} 轮要求：${t.instruction}`).join('\n');
      parts.push(`【此前追改记录】\n${recent}`);
    }
    parts.push(`【本次修改要求】\n${instruction}`);
    parts.push('请现在直接输出替换【待修改文本】的最终正文：');
    const combinedPrompt = parts.join('\n\n');
    return { systemPrompt: activeRole, userPrompt: combinedPrompt, combinedPrompt };
  }

  const systemPrompt = [activeRole, '核心要求：', ...commonOutputRules].join('\n');
  const userParts = [`【创作类型】${profile.fullName}`];

  if (projectCoreMemory) {
    userParts.push(`【项目核心设定压缩记忆】\n${projectCoreMemory}`);
  }
  if (cachedDigest) {
    userParts.push(`【本章压缩理解档案】\n${cachedDigest}`);
  } else if (!projectCoreMemory && contextText) {
    userParts.push(`【项目参考规范 / 上下文】\n${contextText}`);
  }
  if (sourceApp || activeFileName) {
    userParts.push(`【当前文档】${[sourceApp, activeFileName].filter(Boolean).join(' · ')}`);
  }
  if (beforeText) {
    userParts.push(`【紧邻前文（仅供衔接参考，严禁重复输出）】\n${beforeText}`);
  }
  userParts.push(`【待修改文本（只替换这一段）】\n${selectedText}`);
  if (afterText) {
    userParts.push(`【紧邻后文（仅供衔接参考，改写结尾必须自然引出它，严禁重复输出）】\n${afterText}`);
  }
  if (history.length > 0) {
    const recent = history.slice(-3).map((t) => `- 第 ${t.index} 轮要求：${t.instruction}`).join('\n');
    userParts.push(`【此前已完成的追改记录】\n${recent}`);
  }
  userParts.push(`【本次修改要求】\n${instruction}`);
  userParts.push('请现在直接输出替换【待修改文本】的最终正文：');

  const userPrompt = userParts.join('\n\n');
  return {
    systemPrompt,
    userPrompt,
    combinedPrompt: `${systemPrompt}\n\n---\n\n${userPrompt}`,
  };
}
