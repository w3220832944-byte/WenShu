// @updated 2026-12-19
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, atomicWriteFileSync } from './config.mjs';

const TEMPLATES_FILE = path.join(DATA_DIR, 'templates.json');

export function loadCustomTemplates() {
  try {
    if (fs.existsSync(TEMPLATES_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(TEMPLATES_FILE, 'utf8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

// @mod 2026-12-19 Atomic write
function saveCustomTemplates(list) {
  atomicWriteFileSync(TEMPLATES_FILE, JSON.stringify(list, null, 2), 'utf8');
}

export function upsertCustomTemplate(tpl = {}) {
  const name = String(tpl.name || tpl.fullName || '').trim();
  if (!name) throw new Error('模板名称不能为空');
// @mod 2026-12-19
  const icon = Array.from(String(tpl.icon || '✨').trim()).slice(0, 2).join('') || '✨';
  const id = tpl.id && String(tpl.id).startsWith('custom_')
    ? String(tpl.id)
    : `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;

  const presets = Array.isArray(tpl.presets) && tpl.presets.length
    ? tpl.presets
        .map((p) => ({ label: String(p.label || '').trim(), instruction: String(p.instruction || '').trim() }))
        .filter((p) => p.label && p.instruction)
    : [
        { label: '精简润色', instruction: '精简冗余表达，让行文更清晰有力，保持原意。' },
        { label: '逻辑顺畅', instruction: '理顺上下文衔接与表达层次，避免跳跃。' },
      ];

  const auditChecklist = Array.isArray(tpl.auditChecklist)
    ? tpl.auditChecklist.map((s) => String(s).trim()).filter(Boolean)
    : String(tpl.auditChecklist || '')
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);

  const editRules = Array.isArray(tpl.editRules)
    ? tpl.editRules.map((s) => String(s).trim()).filter(Boolean)
    : String(tpl.editRules || '')
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);

  const rec = {
    id,
    custom: true,
    icon,
    label: `${icon} ${name}`,
    fullName: name,
    usesSettings: tpl.usesSettings !== false,
    rolePrompt: String(tpl.rolePrompt || `你是一位精通「${name}」领域的资深编辑，熟悉该类文档的专业规范与风格。`).trim(),
    warmupInstructions: String(
      tpl.warmupInstructions ||
      `请通读上述【参考资料】与【完整文档】，输出 300~500 字的《${name}理解档案》，总结风格、核心要点、术语与注意事项。`
    ).trim(),
    editRules: editRules.length ? editRules : ['保持专业一致的风格与术语，不擅自篡改关键事实与数据。'],
    auditChecklist: auditChecklist.length
      ? auditChecklist
      : ['逻辑连贯性与前后矛盾', '关键数据/专有名词一致性', '表达冗余或语句不通顺处'],
    presets,
    updatedAt: Date.now(),
  };

  const list = loadCustomTemplates();
  const idx = list.findIndex((x) => x.id === id);
  if (idx >= 0) list[idx] = rec;
  else list.push(rec);
  saveCustomTemplates(list);
  return rec;
}

export function deleteCustomTemplate(id) {
  const list = loadCustomTemplates().filter((x) => x.id !== id);
  saveCustomTemplates(list);
  return { ok: true, templates: list };
}
