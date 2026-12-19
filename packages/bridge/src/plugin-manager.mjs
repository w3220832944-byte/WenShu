// @updated 2026-12-19
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { PLUGINS_DIR_PATH, atomicWriteFileSync } from './config.mjs';
import { readDocumentFileTextAsync } from './context-collector.mjs';
import { openOrCreateMirror, incrementMirrorEditCount } from './mirror-manager.mjs';

export const PLUGINS_DIR = PLUGINS_DIR_PATH;

// @mod 2026-12-19 Fix novel-punct-cleaner frontmatter regex (no /m eating horizontal rules), upgrade word-freq-analyzer, bump builtin versions to 1.1.0
const BUILTIN_PLUGINS = [
  {
    id: 'novel-punct-cleaner',
    name: '网文标点与破折号净化器',
    icon: '🧹',
    version: '1.1.0',
    author: '文枢内置',
    builtin: true,
    enabled: true,
    description: '一键清除禁用破折号（——）、规范中文弯引号与多余空行，自动进安全镜像对比原稿。',
    modes: ['novel', 'article', 'other'],
    capabilities: ['doc-transform', 'doc-audit'],
    overlayPresets: [],
    extraSystemPrompt: '',
    code: [
      'function audit(text) {',
      '  const issues = [];',
      '  const em = (text.match(/——/g) || []).length;',
      '  if (em) issues.push({ severity: "high", category: "禁用破折号", excerpt: `全文共 ${em} 处 ——`, problem: "违反网文禁用破折号规范", suggestion: "运行本插件一键净化或改用逗号断句" });',
      '  const sq = (text.match(/"[^"\\n]{1,60}"/g) || []).length;',
      '  if (sq) issues.push({ severity: "medium", category: "英文直引号", excerpt: `共 ${sq} 组英文直引号`, problem: "中文正文建议使用全角弯引号“”", suggestion: "运行本插件自动转换" });',
      '  return { score: Math.max(50, 100 - em * 10 - sq * 3), summary: `检出 ${em} 处破折号、${sq} 组直引号`, issues };',
      '}',
      'function transform(text) {',
      '  const masks = [];',
      '  const stash = (m) => { masks.push(m); return `\\x00M${masks.length - 1}\\x00`; };',
      '  let masked = text.replace(/^(?:\\uFEFF)?---[ \\t]*\\r?\\n[\\s\\S]*?\\r?\\n---(?=[ \\t]*(?:\\r?\\n|$))/, stash);',
      '  masked = masked.replace(/```[\\s\\S]*?```|`[^`\\n]+`|<[^>]+>/g, stash);',
      '  let out = masked.replace(/——+/g, "，").replace(/"([^"\\n]+)"/g, "“$1”").replace(/\\n{4,}/g, "\\n\\n\\n");',
      '  out = out.replace(/\\x00M(\\d+)\\x00/g, (_, i) => masks[Number(i)]);',
      '  return { text: out, summary: "已清除破折号、规范中文弯引号并收紧多余空行（自动跳过 Frontmatter、代码块与 HTML 标签）" };',
      '}',
    ].join('\n'),
  },
  {
    id: 'word-freq-analyzer',
    name: '人物出场与对话占比分析器',
    icon: '📊',
    version: '1.1.0',
    author: '文枢内置',
    builtin: true,
    enabled: true,
    description: '秒算全文对话占比、平均句长、超长段预警与高频词 Top10（去停用词），帮作者控节奏。',
    modes: ['novel', 'script', 'article', 'paper', 'other'],
    capabilities: ['doc-audit'],
    overlayPresets: [],
    extraSystemPrompt: '',
    code: [
      'function audit(text) {',
      '  const total = text.replace(/\\s+/g, "").length || 1;',
      '  const quotes = (text.match(/[“「『][^”」』]{1,200}[”」』]/g) || []).join("").length;',
      '  const ratio = Math.round((quotes / total) * 100);',
      '  const paras = text.split(/\\r?\\n/).map(s => s.trim()).filter(Boolean);',
      '  const longParas = paras.filter(p => p.length > 260);',
      '  const stop = new Set(["一个","没有","自己","知道","什么","这个","那个","我们","他们","你们","不是","可以","已经","因为","所以","但是","还是","就是","这里","那里","现在","时候","东西","一样","这么","那么","起来","出来","进去","一下","看着","说道","心里","觉得","开始","突然","慢慢"]);',
      '  const freq = {};',
      '  for (const seg of text.match(/[\\u4e00-\\u9fff]{2,}/g) || []) {',
      '    for (let i = 0; i <= seg.length - 2; i++) {',
      '      const w2 = seg.slice(i, i + 2);',
      '      if (!stop.has(w2)) freq[w2] = (freq[w2] || 0) + 1;',
      '    }',
      '  }',
      '  const top = Object.entries(freq).filter(([,c]) => c >= 3).sort((a,b) => b[1]-a[1]).slice(0, 10).map(([w,c]) => `${w}(${c})`).join("、");',
      '  const issues = [{ severity: "low", category: "节奏体检", excerpt: `全文 ${total} 字 · 对话占比 ${ratio}% · 共 ${paras.length} 段`, problem: `高频双字词：${top || "暂无重复≥3次的词"}`, suggestion: ratio < 15 ? "对话偏少，可适当增加互动拉快节奏" : "对话与叙述比例较均衡" }];',
      '  if (longParas.length) issues.push({ severity: "medium", category: "超长段预警", excerpt: `发现 ${longParas.length} 段超过 260 字（首段：${longParas[0].slice(0, 26)}…）`, problem: "手机阅读大段文字容易产生压迫感", suggestion: "建议按动作或语气拆成 2~3 个短段" });',
      '  return { score: Math.max(60, 100 - longParas.length * 8), summary: `对话占比 ${ratio}% · 超长段 ${longParas.length} 处`, issues };',
      '}',
    ].join('\n'),
  },
  {
    id: 'bilingual-polish-kit',
    name: '双语润色与术语增强包',
    icon: '🌐',
    version: '1.0.0',
    author: '文枢内置',
    builtin: true,
    enabled: false,
    description: '启用后在 Alt+Q 悬浮窗注入「中英双语对照」与「专业术语统一」两个快捷改稿按钮。',
    modes: ['paper', 'report', 'article', 'other'],
    capabilities: ['overlay-preset'],
    overlayPresets: [
      { label: '🌐 双语对照', instruction: '保留中文原段并在其下方紧跟一段地道严谨的英文对应译文，术语准确一致。' },
      { label: '🔤 术语统一', instruction: '检查并统一选中段落中的中英文专业术语、大小写与缩写口径，不改动原意。' },
    ],
    extraSystemPrompt: '',
    code: '',
  },
];

export function ensureBuiltinPlugins() {
  fs.mkdirSync(PLUGINS_DIR, { recursive: true });
  for (const bp of BUILTIN_PLUGINS) {
    const dir = path.join(PLUGINS_DIR, bp.id);
    const mf = path.join(dir, 'plugin.json');
    if (fs.existsSync(mf)) {
      try {
        const cur = JSON.parse(fs.readFileSync(mf, 'utf8'));
        if (cur.builtin && cur.version !== bp.version && !cur.userModified) {
          const { code, ...manifest } = bp;
          const next = { ...manifest, enabled: cur.enabled !== false, entry: code ? 'index.js' : '' };
          atomicWriteFileSync(mf, JSON.stringify(next, null, 2), 'utf8');
          if (code) atomicWriteFileSync(path.join(dir, 'index.js'), code + '\n', 'utf8');
        }
      } catch {}
      continue;
    }
    fs.mkdirSync(dir, { recursive: true });
    const { code, ...manifest } = bp;
    atomicWriteFileSync(mf, JSON.stringify({ ...manifest, entry: code ? 'index.js' : '' }, null, 2), 'utf8');
    if (code) atomicWriteFileSync(path.join(dir, 'index.js'), code + '\n', 'utf8');
  }
}

function safePluginId(raw) {
  const clean = String(raw || '').toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return clean || `plugin-${Date.now().toString(36)}`;
}

// @mod 2026-12-19 Hardened sandbox validation & entry path boundary check
const FORBIDDEN_PLUGIN_RE = /\b(?:require|process|child_process|globalThis|__dirname|__filename|Function)\b|\.constructor\s*\(|\[\s*['"`]constructor['"`]\s*\]/;

export function validatePluginCode(code) {
  const src = String(code || '').trim();
  if (!src) return { ok: true, hasTransform: false, hasAudit: false };
  if (FORBIDDEN_PLUGIN_RE.test(src)) {
    return { ok: false, error: '插件代码包含受限关键字（禁止访问 process / require / constructor / Function 等宿主 API）' };
  }
  try {
    new vm.Script(src, { filename: 'plugin.js' });
  } catch (err) {
    return { ok: false, error: `插件 JS 语法错误：${err.message}` };
  }
  return {
    ok: true,
    hasTransform: /\bfunction\s+transform\b|transform\s*=/.test(src),
    hasAudit: /\bfunction\s+audit\b|audit\s*=/.test(src),
  };
}

function isInsideDir(parent, child) {
  const r = path.resolve(parent).toLowerCase();
  const t = path.resolve(child).toLowerCase();
  return t.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
}

export function listPlugins() {
  ensureBuiltinPlugins();
  const out = [];
  for (const ent of fs.readdirSync(PLUGINS_DIR, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    const dir = path.join(PLUGINS_DIR, ent.name);
    const mf = path.join(dir, 'plugin.json');
    if (!fs.existsSync(mf)) continue;
    try {
      const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
      const entryFile = m.entry ? path.join(dir, m.entry) : '';
      const safeEntry = entryFile && isInsideDir(dir, entryFile) && fs.existsSync(entryFile) ? entryFile : '';
      const code = safeEntry ? fs.readFileSync(safeEntry, 'utf8') : '';
      const check = validatePluginCode(code);
      out.push({
        ...m,
        id: m.id || ent.name,
        enabled: m.enabled !== false,
        dir,
        code,
        hasTransform: check.hasTransform,
        hasAudit: check.hasAudit,
      });
    } catch {}
  }
  return out.sort((a, b) => (b.enabled ? 1 : 0) - (a.enabled ? 1 : 0) || (a.builtin ? -1 : 1));
}

export function savePlugin(pkg = {}) {
  ensureBuiltinPlugins();
  const name = String(pkg.name || '').trim();
  if (!name) throw new Error('插件名称不能为空');
  const code = String(pkg.code || '').trim();
  const v = validatePluginCode(code);
  if (!v.ok) throw new Error(v.error);

// @mod 2026-12-19 Preserve existing builtin status (cannot spoof builtin via API), track userModified, atomic writes
  const id = safePluginId(pkg.id || name);
  const dir = path.join(PLUGINS_DIR, id);
  fs.mkdirSync(dir, { recursive: true });
  const mfPath = path.join(dir, 'plugin.json');
  let existingManifest = null;
  if (fs.existsSync(mfPath)) {
    try { existingManifest = JSON.parse(fs.readFileSync(mfPath, 'utf8')); } catch {}
  }
  const isBuiltin = Boolean(existingManifest?.builtin);

  const presets = Array.isArray(pkg.overlayPresets)
    ? pkg.overlayPresets.map((p) => ({ label: String(p.label || '').trim(), instruction: String(p.instruction || '').trim() })).filter((p) => p.label && p.instruction)
    : [];
  const caps = [];
  if (v.hasTransform) caps.push('doc-transform');
  if (v.hasAudit) caps.push('doc-audit');
  if (presets.length) caps.push('overlay-preset');
  if (String(pkg.extraSystemPrompt || '').trim()) caps.push('prompt-hook');

  const manifest = {
    id,
    name,
    icon: Array.from(String(pkg.icon || '🧩').trim()).slice(0, 2).join('') || '🧩',
    version: String(pkg.version || existingManifest?.version || '1.0.0'),
    author: String(pkg.author || existingManifest?.author || '用户 / AI 创作'),
    builtin: isBuiltin,
    ...(isBuiltin ? { userModified: true } : {}),
    enabled: pkg.enabled !== false,
    description: String(pkg.description || '').trim(),
    modes: Array.isArray(pkg.modes) && pkg.modes.length ? pkg.modes : ['novel', 'paper', 'script', 'report', 'article', 'other'],
    capabilities: caps,
    overlayPresets: presets,
    extraSystemPrompt: String(pkg.extraSystemPrompt || '').trim(),
    entry: code ? 'index.js' : '',
    updatedAt: Date.now(),
  };

  atomicWriteFileSync(mfPath, JSON.stringify(manifest, null, 2), 'utf8');
  const idxPath = path.join(dir, 'index.js');
  if (code) atomicWriteFileSync(idxPath, code + '\n', 'utf8');
  else if (fs.existsSync(idxPath)) { try { fs.unlinkSync(idxPath); } catch {} }
  return listPlugins().find((p) => p.id === id);
}

export function togglePlugin(id, enabled) {
  const found = listPlugins().find((p) => p.id === id);
  if (!found) throw new Error('插件不存在');
  const mf = path.join(found.dir, 'plugin.json');
  const raw = JSON.parse(fs.readFileSync(mf, 'utf8'));
  raw.enabled = Boolean(enabled);
  fs.writeFileSync(mf, JSON.stringify(raw, null, 2), 'utf8');
  return { ok: true, plugin: listPlugins().find((p) => p.id === id) };
}

export function deletePlugin(id) {
  const found = listPlugins().find((p) => p.id === id);
  if (!found) return { ok: false, error: '插件不存在' };
  if (found.builtin) return { ok: false, error: '内置插件不可删除，请点击开关停用' };
  fs.rmSync(found.dir, { recursive: true, force: true });
  return { ok: true };
}

export function getActivePluginEnhancements(modeId) {
  const extraPresets = [];
  const extraPrompts = [];
  for (const p of listPlugins()) {
    if (!p.enabled) continue;
    if (Array.isArray(p.modes) && p.modes.length && !p.modes.includes(modeId) && !p.modes.includes('*')) continue;
    for (const pr of p.overlayPresets || []) extraPresets.push(pr);
    if (p.extraSystemPrompt) extraPrompts.push(`[插件 ${p.name}] ${p.extraSystemPrompt}`);
  }
  return { extraPresets, extraPrompts };
}

// @mod 2026-12-19 Zero-host-object VM isolation (primitives only across boundary) + incrementMirrorEditCount
export function executePluginCodeSandboxed(code, { text, ctx, modeToRun = 'audit', filename = 'plugin.js', timeout = 3000 }) {
  const v = validatePluginCode(code);
  if (!v.ok) throw new Error(v.error);
  const vmCtx = vm.createContext(
    Object.assign(Object.create(null), {
      __text: String(text || ''),
      __ctxJson: JSON.stringify(ctx || {}),
      __outJson: '',
    }),
    { codeGeneration: { strings: false, wasm: false } }
  );
  const runner = [
    '"use strict";',
    'const __localCtx = Object.freeze(JSON.parse(__ctxJson));',
    code,
    `;(() => {`,
    `  const __r = (typeof ${modeToRun} === 'function') ? ${modeToRun}(__text, __localCtx) : null;`,
    `  __outJson = JSON.stringify(__r === undefined ? null : __r);`,
    `})();`,
  ].join('\n');
  vm.runInContext(runner, vmCtx, { timeout, filename });
  return vmCtx.__outJson ? JSON.parse(vmCtx.__outJson) : null;
}

export async function runPluginOnDoc({ pluginId, projectId = '', filePath, action = 'auto' }) {
  const plugin = listPlugins().find((p) => p.id === pluginId);
  if (!plugin) return { ok: false, error: '插件不存在' };
  if (!plugin.code) return { ok: false, error: '该插件仅提供悬浮窗指令/提示词增强，不含可执行脚本' };
  if (!filePath || !fs.existsSync(filePath)) return { ok: false, error: '目标文档不存在' };

  const text = await readDocumentFileTextAsync(filePath);
  if (text === null) return { ok: false, error: '无法提取该文档纯文本' };
  const ctx = { fileName: path.basename(filePath), ext: path.extname(filePath).toLowerCase() };

  const modeToRun = action === 'transform' || (action === 'auto' && plugin.hasTransform) ? 'transform' : 'audit';
  let res = null;
  try {
    res = executePluginCodeSandboxed(plugin.code, { text, ctx, modeToRun, filename: `${plugin.id}.js`, timeout: 3000 });
  } catch (err) {
    return { ok: false, error: `插件执行出错：${err.message}` };
  }

  if (modeToRun === 'transform') {
    const newText = typeof res === 'string' ? res : res?.text;
    const summary = typeof res === 'object' ? (res?.summary || '插件处理完成') : '插件处理完成';
    if (typeof newText !== 'string') return { ok: false, error: '插件 transform() 未返回有效字符串' };
    if (newText === text) return { ok: true, mode: 'transform', changed: false, summary: '未检测到需要改动的内容', pluginName: plugin.name };
    const ext = path.extname(filePath).toLowerCase();
    if (!/\.(?:md|markdown|txt|tex|org|fountain|html|csv|srt|vtt)$/i.test(ext)) {
      return { ok: false, error: '文档改写插件目前支持纯文本类文档（如 .md / .txt / .tex / .fountain）' };
    }
    const { mirror } = openOrCreateMirror({ projectId, originPath: filePath });
    fs.writeFileSync(mirror.mirrorPath, newText, 'utf8');
    incrementMirrorEditCount(mirror.id);
    return { ok: true, mode: 'transform', changed: true, summary, mirror, pluginName: plugin.name };
  }

  return {
    ok: true,
    mode: 'audit',
    pluginName: plugin.name,
    score: res?.score ?? null,
    summary: res?.summary || '检查完成',
    issues: Array.isArray(res?.issues) ? res.issues : [],
  };
}
