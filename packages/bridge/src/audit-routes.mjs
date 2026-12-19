// @updated 2026-12-19
import { getProfile } from './profiles.mjs';
import { getProjectById } from './projects.mjs';
import { matchProjectForDoc } from './projects-actions.mjs';
import { buildDocumentSnapshotAsync, collectNovelSettingsAsync } from './context-collector.mjs';
import { findCacheEntry } from './context-cache.mjs';
import { executeProvider } from './adapters/registry.mjs';

const DEFAULT_CHECKLISTS = {
  novel: [
    '设定与剧情连续性（是否吃书、道具/数值/时间线是否前后打架）',
    '人物口吻与人设（主角或配角说话/思维是否跑偏）',
    '文风红线与标点禁忌（破折号 ——、分号、AI 套话与机械总结结尾）',
    '叙事节奏、动作因果与爽点张力（是否拖沓、跳切或重复）',
  ],
  report: [
    '数字、日期、百分比与指标口径是否前后矛盾',
    '核心结论是否前置清晰，论据是否支撑结论',
    '逻辑跳跃、重复表述与商务措辞不够克制之处',
  ],
  script: [
    '口播/台词顺口度（排查绕口长句、书面腔过重与生硬说教）',
    '开场钩子、冲突反转、金句记忆点与画面动作表现力',
    '场次/段落衔接与整体节奏时长控制',
  ],
  speech: [
    '口播/台词顺口度（排查绕口长句、书面腔过重）',
    '情绪曲线推进、金句记忆点与前后呼应',
  ],
  article: [
    '核心观点一致性与逻辑衔接',
    '表达冗余、晦涩长句与语气割裂',
    '错别字、语病与可读性优化点',
  ],
  paper: [
    '学术逻辑严谨性：论点—论据—结论是否闭环，是否存在过度断言或缺乏引用支撑的结论',
    '降重与 AIGC 风险点：找出模板化 AI 句式（如“综上所述、值得注意的是、不可否认、由此可见”）和机械对称排比段',
    'GB/T 7714-2015 引用与格式合规：核对正文引用与文末参考文献是否一一对应、类型标识([J]/[M]/[D]/[C])、中英文标点与图表号一致性',
    '学术书面语规范：指出口语化词、第一人称主观表述、术语缩写首次出现未释义与数值单位书写错误',
  ],
};

// @mod 2026-12-19 Respect project-specific em-dash rules instead of hardcoding high-severity for all novels
function runQuickLocalChecks(text, mode, ruleContextText = '') {
  const issues = [];
  if (mode === 'novel') {
    const emMatches = text.match(/——/g) || [];
    if (emMatches.length > 0) {
      const strictBan = /禁用破折号|不用破折号|禁止破折号|破折号/.test(ruleContextText);
      issues.push({
        severity: strictBan ? 'high' : 'low',
        category: strictBan ? '标点红线（本地秒检）' : '标点风格提示（本地秒检）',
        excerpt: `全文共出现 ${emMatches.length} 处破折号「——」`,
        problem: strictBan ? '违反设定/提示词中的禁用破折号约束。' : '网文长篇中高频使用破折号易显 AI 腔，可按个人文风酌情精简。',
        suggestion: '可用逗号、句号或拆成短句替代多余破折号。',
      });
    }
    const aiCliches = ['不禁', '缓缓', '微微一笑', '眼中闪过一丝', '深吸一口气', '嘴角勾起一抹'];
    const hits = aiCliches.filter((w) => text.includes(w));
    if (hits.length > 0) {
      issues.push({
        severity: 'medium',
        category: 'AI 套话检测（本地秒检）',
        excerpt: `命中高频套话：${hits.join('、')}`,
        problem: '容易显出 AI 味或削弱真实感。',
        suggestion: '改为更具体的肢体动作、环境反馈或直白叙述。',
      });
    }
  }
  return issues;
}

function buildAuditPrompts({ profile, mode, docSnapshot, settingsBundle, cachedDigest, customPrompt = '' }) {
  const checklist = (profile.auditChecklist && profile.auditChecklist.length)
    ? profile.auditChecklist
    : (DEFAULT_CHECKLISTS[mode] || DEFAULT_CHECKLISTS.article);

  const systemPrompt = [
    customPrompt || profile.rolePrompt,
    '你现在执行【AI 全篇体检 / 深度审校】任务。请客观、精准、直击痛点，绝不凑数，也不要复述整篇原文。',
    '请按以下固定格式逐条列出发现的问题（每条必须以 `### [严重|建议|优化] 分类名` 开头）：',
    '### [严重] 分类名',
    '- 原文：「引用原文中 10~40 字的定位片段」',
    '- 问题：一句话说清问题所在',
    '- 建议：给出可直接落地的改写方向或替换示例',
    '',
    '最后用 `## 总结评分` 给出 100 分制综合打分与 2 句总评。',
  ].join('\n');

  const parts = [`【检查清单】\n${checklist.map((c, i) => `${i + 1}. ${c}`).join('\n')}`];
  if (cachedDigest) {
    parts.push(`【已缓存的理解档案】\n${cachedDigest}`);
  } else if (settingsBundle.combinedText) {
    parts.push(`【设定与参考资料】\n${settingsBundle.combinedText.slice(0, 10000)}`);
  }
  parts.push(`【待体检全文：${docSnapshot.fileName}（共 ${docSnapshot.originalChars} 字）】\n${docSnapshot.text}`);
  parts.push('请立刻输出结构化体检报告：');

  const userPrompt = parts.join('\n\n');
  return { systemPrompt, userPrompt, combinedPrompt: `${systemPrompt}\n\n---\n\n${userPrompt}` };
}

export function parseAuditIssues(markdown) {
  const issues = [];
  const blocks = String(markdown || '').split(/(?=^###\s+\[)/m);
  for (const b of blocks) {
    const head = b.match(/^###\s+\[(严重|建议|优化)\]\s*(.+)$/m);
    if (!head) continue;
    const sevMap = { 严重: 'high', 建议: 'medium', 优化: 'low' };
    const excerpt = (b.match(/[-*]\s*原文[:：]\s*(.+)/) || [])[1] || '';
    const problem = (b.match(/[-*]\s*问题[:：]\s*(.+)/) || [])[1] || '';
    const suggestion = (b.match(/[-*]\s*建议[:：]\s*([\s\S]+?)(?=\n##|$)/) || [])[1] || '';
    issues.push({
      severity: sevMap[head[1]] || 'medium',
      category: head[2].trim(),
      excerpt: excerpt.trim(),
      problem: problem.trim(),
      suggestion: suggestion.trim(),
    });
  }
  return issues;
}

// @mod 2026-12-19 Raise audit snapshot cap to 24k, async PDF settings, strict CORS headers
export async function handleAuditStream({ req, res, body, cfg, writeSse, corsHeaders }) {
  const proj = body.projectId ? getProjectById(body.projectId) : null;
  const docPath = String(body.docPath || '').trim();
  const matchedProj = proj || matchProjectForDoc(docPath)?.project || null;
  const mode = String(body.mode || matchedProj?.type || 'novel');
  const profile = getProfile(mode);
  const providerId = String(body.provider || cfg.defaultProvider || 'agy');
  const model = String(body.model || '').trim();
  const hdrs = typeof corsHeaders === 'function' ? corsHeaders(req) : {};

  const docSnapshot = await buildDocumentSnapshotAsync({ docPath, maxDocChars: 24000 });
  if (!docSnapshot.text) {
    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', ...hdrs });
    return res.end(JSON.stringify({ error: '无法读取该文档文本内容（请检查文件是否存在或格式受支持）' }));
  }

  const settingsBundle = profile.usesSettings
    ? await collectNovelSettingsAsync({
        settingsDir: String(body.settingsDir || matchedProj?.settingsDir || '').trim(),
        extraSettings: matchedProj?.extraSettings || [],
        workspaceDir: cfg.workspaceDir || '',
        docPath,
        maxTotalChars: 10000,
      })
    : { root: '', files: [], combinedText: '', totalChars: 0, fingerprint: '' };

  const cached = findCacheEntry({ mode, docPath: docSnapshot.docPath, docTitle: docSnapshot.fileName, settingsRoot: settingsBundle.root }).entry;
  const ruleContext = `${matchedProj?.customPrompt || ''}\n${settingsBundle.combinedText || ''}`;
  const localIssues = runQuickLocalChecks(docSnapshot.text, mode, ruleContext);
  const prompts = buildAuditPrompts({ profile, mode, docSnapshot, settingsBundle, cachedDigest: cached?.digest || '', customPrompt: matchedProj?.customPrompt || '' });

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    ...hdrs,
  });
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });

  writeSse(res, 'meta', {
    docPath: docSnapshot.docPath,
    docName: docSnapshot.fileName,
    docChars: docSnapshot.originalChars,
    mode,
    localIssues,
    usedCache: Boolean(cached?.digest),
  });

  let fullText = '';
  try {
    const finalRaw = await executeProvider({
      providerId,
      cfg,
      model,
      selectedText: docSnapshot.text.slice(0, 300),
      instruction: `AI全篇体检：${docSnapshot.fileName}`,
      prompts,
      workspaceDir: cfg.workspaceDir || '',
      signal: controller.signal,
      onStatus: (text) => writeSse(res, 'status', { text }),
      onDelta: (chunk) => {
        fullText += chunk;
        writeSse(res, 'delta', { chunk, fullText });
      },
    });
    const report = (finalRaw || fullText).trim();
    const issues = [...localIssues, ...parseAuditIssues(report)];
    writeSse(res, 'done', { report, issues, docPath: docSnapshot.docPath, docName: docSnapshot.fileName });
  } catch (err) {
    writeSse(res, 'error', { message: err?.message || String(err) });
  } finally {
    if (!res.writableEnded) res.end();
  }
}
