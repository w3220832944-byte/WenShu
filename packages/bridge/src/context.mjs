// @updated 2026-12-18
import fs from 'node:fs';
import path from 'node:path';

export function loadWorkspaceContext(cfg, { useContext = true, workspaceOverride = '' } = {}) {
  if (!useContext) return { text: '', filesLoaded: [] };

  const baseDir = workspaceOverride || cfg.workspaceDir || '';
  if (!baseDir || !fs.existsSync(baseDir)) {
    return { text: '', filesLoaded: [] };
  }

  const maxChars = Number(cfg.maxContextChars) || 3500;
  const relFiles = Array.isArray(cfg.contextFiles) ? cfg.contextFiles : [];
  const chunks = [];
  const filesLoaded = [];
  let used = 0;

  for (const rel of relFiles) {
    const abs = path.isAbsolute(rel) ? rel : path.join(baseDir, rel);
    if (!fs.existsSync(abs)) continue;
    try {
      const content = fs.readFileSync(abs, 'utf8').trim();
      if (!content) continue;
      const remain = maxChars - used;
      if (remain <= 80) break;
      const slice = content.length > remain ? content.slice(0, remain) + '\n...(已截断)' : content;
      chunks.push(`### 参考文档：${path.basename(abs)}\n${slice}`);
      filesLoaded.push(rel);
      used += slice.length;
    } catch {
      // Ignore unreadable files
    }
  }

  return {
    text: chunks.join('\n\n'),
    filesLoaded,
  };
}
