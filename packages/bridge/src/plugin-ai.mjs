// @updated 2026-12-19
import { executeProvider } from './adapters/registry.mjs';
import { savePlugin, validatePluginCode } from './plugin-manager.mjs';

function buildPluginGenPrompts({ requirement, targetModes = [] }) {
  const modesHint = targetModes.length ? targetModes.join(', ') : 'novel, paper, script, report, article, other';
  const systemPrompt = [
    '你是「文枢 (WenShu)」文档管理与 AI 改稿软件的官方插件架构师。',
    '用户会用自然语言描述他想要的插件，你必须严格输出一个 **纯 JSON 对象**（不要额外解释，不要调用任何文件工具），格式如下：',
    '{',
    '  "id": "kebab-case-english-id",',
    '  "name": "简洁中文插件名",',
    '  "icon": "单个Emoji",',
    '  "description": "一句话说明插件用途",',
    '  "modes": ["novel", "paper"],',
    '  "overlayPresets": [{ "label": "快捷按钮名", "instruction": "给AI的改写指令" }],',
    '  "extraSystemPrompt": "可选：启用时附加给AI改稿的额外约束（不需要则留空字符串）",',
    '  "code": "纯 JavaScript 代码字符串（运行在无 Node API 的纯净安全沙盒中，可使用 ES2022 语法/正则/Math/JSON）"',
    '}',
    '',
    '插件 code 编写规范：',
    '1. 若需要检查/统计文档，定义 `function audit(text, ctx) { return { score: 0-100, summary: "一句话总结", issues: [{ severity: "high"|"medium"|"low", category: "分类", excerpt: "原文摘录", problem: "问题", suggestion: "建议" }] }; }`',
    '2. 若需要一键处理/转换文档文本，定义 `function transform(text, ctx) { return { text: newText, summary: "改了什么" }; }`（系统会自动写入安全镜像，不直接破坏原稿）',
    '3. 可以同时定义 audit 和 transform，也可仅提供 overlayPresets/extraSystemPrompt（此时 code 为空字符串）。',
    '4. 严禁使用 require / import / fs / process / fetch 等 Node 全局对象，只操作传入的字符串 text 与 ctx({ fileName, ext })。',
    '5. 保证 JSON 可被 JSON.parse 直接解析，code 字符串内正确转义换行(\\n)与双引号(\\")。',
  ].join('\n');

  const userPrompt = [
    `【适用创作分类】${modesHint}`,
    `【用户插件需求】\n${requirement}`,
    '请直接输出完整、可立刻运行的插件 JSON：',
  ].join('\n\n');

  return { systemPrompt, userPrompt, combinedPrompt: `${systemPrompt}\n\n---\n\n${userPrompt}` };
}

export function extractPluginJson(raw) {
  const s = String(raw || '').trim();
  const fenced = s.match(/```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```/i);
  const candidate = fenced ? fenced[1].trim() : s;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('AI 未返回有效的插件 JSON 对象');
  return JSON.parse(candidate.slice(start, end + 1));
}

// @mod 2026-12-19 Strict CORS headers + return validated draft for user review before install by default
export async function handleGeneratePluginStream({ req, res, body, cfg, writeSse, corsHeaders }) {
  const hdrs = typeof corsHeaders === 'function' ? corsHeaders(req) : {};
  const requirement = String(body.requirement || '').trim();
  if (!requirement) {
    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', ...hdrs });
    return res.end(JSON.stringify({ error: '请先描述你想要的插件功能' }));
  }
  const providerId = String(body.provider || cfg.defaultProvider || 'agy');
  const model = String(body.model || '').trim();
  const targetModes = Array.isArray(body.modes) ? body.modes : [];
  const autoInstall = body.autoInstall === true;
  const prompts = buildPluginGenPrompts({ requirement, targetModes });

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    ...hdrs,
  });
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });

  let fullText = '';
  try {
    writeSse(res, 'status', { text: '正在让 AI 编写插件清单与安全沙盒脚本…' });
    const finalRaw = await executeProvider({
      providerId,
      cfg,
      model,
      selectedText: requirement.slice(0, 300),
      instruction: '生成文枢插件',
      prompts,
      workspaceDir: cfg.workspaceDir || '',
      signal: controller.signal,
      onStatus: (text) => writeSse(res, 'status', { text }),
      onDelta: (chunk) => {
        fullText += chunk;
        writeSse(res, 'delta', { chunk, fullText });
      },
    });

    const parsed = extractPluginJson(finalRaw || fullText);
    const check = validatePluginCode(parsed.code || '');
    if (!check.ok) throw new Error(check.error);

    const candidate = {
      ...parsed,
      author: `AI 生成 (${providerId})`,
      builtin: false,
      enabled: true,
      modes: targetModes.length ? targetModes : parsed.modes,
    };
    if (autoInstall) {
      const installed = savePlugin(candidate);
      writeSse(res, 'done', { plugin: installed, installed: true });
    } else {
      writeSse(res, 'done', { draft: candidate, installed: false });
    }
  } catch (err) {
    writeSse(res, 'error', { message: err?.message || String(err) });
  } finally {
    if (!res.writableEnded) res.end();
  }
}
