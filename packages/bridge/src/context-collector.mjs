// @updated 2026-12-19
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { getCachedPdfTextSync, extractPdfTextAsync } from './pdf-reader.mjs';
import { readCreativeDocumentSync, CREATIVE_DOC_EXT_RE } from './doc-readers.mjs';

const PRIORITY_SUBDIRS = [
  '00_核心与规范',
  '01_世界观设定',
  '02_人物档案',
  '03_剧情与状态追踪',
  '小说资料',
  '设定',
  '世界观',
  '人物',
];
const SKIP_DIR_RE = /^(?:\.git|\.obsidian|node_modules|\.cache|04_正文|正文|chapters|dist|build)$/i;

export function sha256Short(text) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex').slice(0, 16);
}

export function readDocumentFileText(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.pdf') return getCachedPdfTextSync(filePath);
  return readCreativeDocumentSync(filePath);
}

export async function readDocumentFileTextAsync(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.pdf') return await extractPdfTextAsync(filePath);
  return readDocumentFileText(filePath);
}

function walkTextFiles(dir, out = [], depth = 0) {
  if (depth > 4 || !dir || !fs.existsSync(dir)) return out;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (SKIP_DIR_RE.test(ent.name)) continue;
      walkTextFiles(full, out, depth + 1);
    } else if (ent.isFile() && CREATIVE_DOC_EXT_RE.test(ent.name)) {
      out.push(full);
    }
  }
  return out;
}

export function resolveSettingsRoot({ settingsDir = '', workspaceDir = '', docPath = '' }) {
  const candidates = [];
  if (settingsDir && fs.existsSync(settingsDir)) candidates.push(settingsDir);
  if (docPath) {
    const docDir = path.dirname(docPath);
    for (const sub of ['小说资料', '设定', 'Novel_Project']) {
      const p = path.join(docDir, sub);
      if (fs.existsSync(p)) candidates.push(p);
    }
  }
  if (workspaceDir && fs.existsSync(workspaceDir)) {
    const np = path.join(workspaceDir, 'Novel_Project');
    if (fs.existsSync(np)) candidates.push(np);
    else candidates.push(workspaceDir);
  }
  return candidates[0] || '';
}

// @mod 2026-12-18
const CORE_FILE_SCORE = [
  /文风与写作禁忌/i,
  /当前状态快照/i,
  /主角/i,
  /基础法则|力量体系/i,
  /物品道具|专有名词/i,
  /核心创意|卖点/i,
  /人物关系|次要角色|人物库/i,
  /伏笔|坑位/i,
  /总大纲|世界观/i,
  /分章梗概|章节摘要|时间线/i,
];

function scoreSettingFile(filePath) {
  const name = path.basename(filePath);
  for (let i = 0; i < CORE_FILE_SCORE.length; i++) {
    if (CORE_FILE_SCORE[i].test(name)) return i;
  }
  return CORE_FILE_SCORE.length + 1;
}

// @mod 2026-12-19 Add collectNovelSettingsAsync so uncached PDF settings files are never silently dropped
function gatherSettingFilePaths({ settingsDir = '', extraSettings = [], workspaceDir = '', docPath = '' }) {
  const root = resolveSettingsRoot({ settingsDir, workspaceDir, docPath });
  const hasExtras = Array.isArray(extraSettings) && extraSettings.length > 0;
  if ((!root || !fs.existsSync(root)) && !hasExtras) {
    return { root: '', baseDir: '', filePaths: [] };
  }

  let filePaths = [];
  let baseDir = root || '';
  if (root && fs.existsSync(root)) {
    const stat = fs.statSync(root);
    baseDir = stat.isFile() ? path.dirname(root) : root;
    if (stat.isFile()) {
      filePaths = [root];
    } else {
      const priorityFiles = [];
      const seen = new Set();
      for (const sub of PRIORITY_SUBDIRS) {
        const subPath = path.join(root, sub);
        if (fs.existsSync(subPath) && fs.statSync(subPath).isDirectory()) {
          for (const f of walkTextFiles(subPath)) {
            const k = f.toLowerCase();
            if (!seen.has(k)) { seen.add(k); priorityFiles.push(f); }
          }
        }
      }
      filePaths = priorityFiles.length > 0 ? priorityFiles : walkTextFiles(root);
    }
  }
  if (hasExtras) {
    const seen = new Set(filePaths.map((f) => path.normalize(f).toLowerCase()));
    for (const fp of extraSettings) {
      if (fp && fs.existsSync(fp) && fs.statSync(fp).isFile()) {
        const norm = path.normalize(fp);
        if (!seen.has(norm.toLowerCase())) {
          seen.add(norm.toLowerCase());
          filePaths.push(norm);
        }
      }
    }
  }
  filePaths.sort((a, b) => scoreSettingFile(a) - scoreSettingFile(b));
  return { root, baseDir, filePaths };
}

function appendSettingEntry({ fp, raw, baseDir, maxTotalChars, used, files, chunks, fpParts }) {
  const st = fs.statSync(fp);
  const text = String(raw || '').trim();
  if (!text) return used;
  const baseLower = baseDir ? path.resolve(baseDir).toLowerCase() : '';
  const basePref = baseLower ? (baseLower.endsWith(path.sep) ? baseLower : baseLower + path.sep) : '';
  const rel = basePref && path.resolve(fp).toLowerCase().startsWith(basePref)
    ? path.relative(baseDir, fp).replace(/\\/g, '/')
    : path.basename(fp);
  const isStyleRule = /文风与写作禁忌/i.test(rel);
  const cap = isStyleRule ? 3600 : 2000;
  const perFileCap = Math.min(cap, maxTotalChars - used);
  const body = text.length > perFileCap ? `${text.slice(0, perFileCap)}\n...(略)` : text;
  files.push({ relPath: rel, fullPath: fp, chars: body.length, mtimeMs: Math.round(st.mtimeMs) });
  fpParts.push(`${rel}:${Math.round(st.mtimeMs)}:${st.size}`);
  chunks.push(`### [${rel}]\n${body}`);
  return used + body.length;
}

export function collectNovelSettings({
  settingsDir = '',
  extraSettings = [],
  workspaceDir = '',
  docPath = '',
  maxTotalChars = 15000,
}) {
  const { root, baseDir, filePaths } = gatherSettingFilePaths({ settingsDir, extraSettings, workspaceDir, docPath });
  if (!filePaths.length) {
    return { root: '', files: [], combinedText: '', totalChars: 0, fingerprint: 'no-settings' };
  }
  const files = [];
  const chunks = [];
  const fpParts = [];
  let used = 0;

  for (const fp of filePaths) {
    if (used >= maxTotalChars) break;
    try {
      const raw = readDocumentFileText(fp);
      used = appendSettingEntry({ fp, raw, baseDir, maxTotalChars, used, files, chunks, fpParts });
    } catch {}
  }

  return {
    root,
    files,
    combinedText: chunks.join('\n\n'),
    totalChars: used,
    fingerprint: sha256Short(fpParts.join('|')),
  };
}

export async function collectNovelSettingsAsync({
  settingsDir = '',
  extraSettings = [],
  workspaceDir = '',
  docPath = '',
  maxTotalChars = 15000,
}) {
  const { root, baseDir, filePaths } = gatherSettingFilePaths({ settingsDir, extraSettings, workspaceDir, docPath });
  if (!filePaths.length) {
    return { root: '', files: [], combinedText: '', totalChars: 0, fingerprint: 'no-settings' };
  }
  const files = [];
  const chunks = [];
  const fpParts = [];
  let used = 0;

  for (const fp of filePaths) {
    if (used >= maxTotalChars) break;
    try {
      const raw = await readDocumentFileTextAsync(fp);
      used = appendSettingEntry({ fp, raw, baseDir, maxTotalChars, used, files, chunks, fpParts });
    } catch {}
  }

  return {
    root,
    files,
    combinedText: chunks.join('\n\n'),
    totalChars: used,
    fingerprint: sha256Short(fpParts.join('|')),
  };
}

export function buildDocumentSnapshot({ docPath = '', documentText = '', maxDocChars = 24000 }) {
  let text = String(documentText || '').trim();
  let fileName = docPath ? path.basename(docPath) : '当前文档';
  let mtimeMs = 0;

  if (!text && docPath && fs.existsSync(docPath)) {
    text = (readDocumentFileText(docPath) || '').trim();
  }
  if (docPath && fs.existsSync(docPath)) {
    try { mtimeMs = Math.round(fs.statSync(docPath).mtimeMs); } catch {}
  }

  const clipped = text.length > maxDocChars
    ? `${text.slice(0, Math.floor(maxDocChars * 0.7))}\n\n...(中间省略 ${text.length - maxDocChars} 字)...\n\n${text.slice(-Math.floor(maxDocChars * 0.3))}`
    : text;

  return {
    docPath: docPath ? path.normalize(docPath) : '',
    fileName,
    text: clipped,
    originalChars: text.length,
    mtimeMs,
    fingerprint: sha256Short(text),
  };
}

export async function buildDocumentSnapshotAsync({ docPath = '', documentText = '', maxDocChars = 24000 }) {
  let text = String(documentText || '').trim();
  if (!text && docPath && fs.existsSync(docPath)) {
    text = (await readDocumentFileTextAsync(docPath) || '').trim();
  }
  return buildDocumentSnapshot({ docPath, documentText: text, maxDocChars });
}
