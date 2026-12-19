// @updated 2026-12-19
import fs from 'node:fs';
import path from 'node:path';
import {
  readProjectStore,
  writeProjectStore,
  hydrateProject,
  parseChapterNumber,
  listProjects,
} from './projects.mjs';
import { writeCreativeDocFile } from './doc-creator.mjs';
import { clearWordCountCache } from './doc-meta.mjs';
import { CREATIVE_DOC_EXT_RE } from './doc-readers.mjs';
import { updateMirrorOriginPath } from './mirror-manager.mjs';
import { renameCacheDocPath } from './context-cache.mjs';

// @mod 2026-12-19 Path-traversal hardened safeName & boundary helper
function safeName(s) {
  const clean = String(s || '')
    .replace(/[\x00-\x1f\\/:*?"<>|]/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .trim();
  if (!clean || clean === '.' || clean === '..') return '';
  return clean;
}

function isPathInside(rootDir, targetPath) {
  if (!rootDir || !targetPath) return false;
  const r = path.resolve(rootDir).toLowerCase();
  const t = path.resolve(targetPath).toLowerCase();
  return t === r || t.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
}

function pad3(n) {
  return String(n).padStart(3, '0');
}

// @mod 2026-12-19 Validate ext format & enforce final targetPath inside docsDir (prevents ext path traversal)
export function createProjectDocument({ projectId, title = '', chapterNum = null, ext = '.md', subDir = '' }) {
  const store = readProjectStore();
  const rawProj = store.projects.find((p) => p.id === projectId);
  if (!rawProj) throw new Error('项目不存在');

  const hydrated = hydrateProject(rawProj);
  const rawExt = String(ext || '.md').trim();
  const cleanExt = rawExt.startsWith('.') ? rawExt : `.${rawExt}`;
  if (!/^\.[a-z0-9]{1,10}$/i.test(cleanExt)) {
    throw new Error('文档扩展名格式非法');
  }
  const cleanSub = String(subDir || '').split(/[\\/]+/).map(safeName).filter(Boolean).join(path.sep);
  const targetDir = cleanSub ? path.join(rawProj.docsDir, cleanSub) : rawProj.docsDir;
  if (!isPathInside(rawProj.docsDir, targetDir)) throw new Error('目标目录越界');
  fs.mkdirSync(targetDir, { recursive: true });

  let fileName = '';
  let heading = '';
  if (rawProj.type === 'novel') {
    const ch = Number(chapterNum) || hydrated.nextChapterNum || 1;
    const cleanTitle = safeName(title);
    fileName = cleanTitle
      ? `第${pad3(ch)}章_${cleanTitle}${cleanExt}`
      : `第${pad3(ch)}章${cleanExt}`;
    heading = cleanTitle ? `第${ch}章 ${cleanTitle}` : `第${ch}章`;
  } else {
    const cleanTitle = safeName(title) || `新文档_${hydrated.documents.length + 1}`;
    fileName = `${cleanTitle}${cleanExt}`;
    heading = cleanTitle;
  }

  let targetPath = path.join(targetDir, fileName);
  if (!isPathInside(rawProj.docsDir, targetPath)) throw new Error('目标文件路径越界');
  let suffix = 2;
  while (fs.existsSync(targetPath)) {
    const stem = path.basename(fileName, cleanExt);
    targetPath = path.join(targetDir, `${stem}_${suffix}${cleanExt}`);
    suffix++;
  }

  writeCreativeDocFile(targetPath, heading, cleanExt, rawProj.type);
  rawProj.updatedAt = Date.now();
  writeProjectStore(store);

  const updated = hydrateProject(rawProj);
  const createdDoc = updated.documents.find((d) => d.filePath.toLowerCase() === targetPath.toLowerCase());
  return { project: updated, document: createdDoc || { filePath: targetPath, fileName: path.basename(targetPath) } };
}

export function importProjectDocs({ projectId, filePaths = [] }) {
  const store = readProjectStore();
  const rawProj = store.projects.find((p) => p.id === projectId);
  if (!rawProj) throw new Error('项目不存在');
  rawProj.extraDocs = rawProj.extraDocs || [];
  rawProj.hiddenFiles = rawProj.hiddenFiles || [];
  for (const fp of filePaths) {
    if (!fp || !fs.existsSync(fp)) continue;
    const norm = path.normalize(fp);
    rawProj.hiddenFiles = rawProj.hiddenFiles.filter((x) => path.normalize(x).toLowerCase() !== norm.toLowerCase());
    if (!rawProj.extraDocs.some((x) => x.toLowerCase() === norm.toLowerCase())) {
      rawProj.extraDocs.push(norm);
    }
  }
  rawProj.updatedAt = Date.now();
  writeProjectStore(store);
  return hydrateProject(rawProj);
}

export function importProjectSettings({ projectId, folderPath = '', filePaths = [] }) {
  const store = readProjectStore();
  const rawProj = store.projects.find((p) => p.id === projectId);
  if (!rawProj) throw new Error('项目不存在');

  if (folderPath && fs.existsSync(folderPath)) {
    rawProj.settingsDir = path.normalize(folderPath);
  }
// @mod 2026-12-19 Clear hiddenFiles when re-importing settings
  if (Array.isArray(filePaths) && filePaths.length) {
    rawProj.extraSettings = rawProj.extraSettings || [];
    rawProj.hiddenFiles = rawProj.hiddenFiles || [];
    for (const fp of filePaths) {
      if (!fp || !fs.existsSync(fp)) continue;
      const norm = path.normalize(fp);
      const normLower = norm.toLowerCase();
      rawProj.hiddenFiles = rawProj.hiddenFiles.filter((x) => path.normalize(x).toLowerCase() !== normLower);
      if (!rawProj.extraSettings.some((x) => x.toLowerCase() === normLower)) {
        rawProj.extraSettings.push(norm);
      }
    }
  }
  rawProj.updatedAt = Date.now();
  writeProjectStore(store);
  return hydrateProject(rawProj);
}

// @mod 2026-12-18
export function renameProject({ projectId, newName }) {
  const store = readProjectStore();
  const rawProj = store.projects.find((p) => p.id === projectId);
  if (!rawProj) throw new Error('项目不存在');
  const clean = String(newName || '').trim();
  if (!clean) throw new Error('项目名不能为空');
  rawProj.name = clean;
  rawProj.updatedAt = Date.now();
  writeProjectStore(store);
  return hydrateProject(rawProj);
}

// @mod 2026-12-19 Verify project ownership, block path traversal, and migrate docMeta on rename
export function renameProjectFile({ projectId, filePath, newBaseName }) {
  if (!filePath || !fs.existsSync(filePath)) throw new Error('文件不存在');
  const cleanBase = safeName(newBaseName);
  if (!cleanBase) throw new Error('文件名不能为空或包含非法路径字符');

  const store = readProjectStore();
  const rawProj = store.projects.find((p) => p.id === projectId);
  if (!rawProj) throw new Error('项目不存在');

  const normOld = path.normalize(filePath);
  const oldLower = normOld.toLowerCase();
  const belongsToProject =
    isPathInside(rawProj.docsDir, normOld) ||
    isPathInside(rawProj.settingsDir, normOld) ||
    (rawProj.extraDocs || []).some((x) => path.normalize(x).toLowerCase() === oldLower) ||
    (rawProj.extraSettings || []).some((x) => path.normalize(x).toLowerCase() === oldLower);
  if (!belongsToProject) throw new Error('该文件不属于当前项目，已拦截重命名');

// @mod 2026-12-19 Keep original ext on dotted titles like "v1.2 草稿" + sync active mirrors & cache paths
  const dir = path.dirname(normOld);
  const oldExt = path.extname(normOld);
  const hasKnownExt = CREATIVE_DOC_EXT_RE.test(cleanBase) || (oldExt && cleanBase.toLowerCase().endsWith(oldExt.toLowerCase()));
  const finalName = hasKnownExt ? cleanBase : `${cleanBase}${oldExt}`;
  const targetPath = path.join(dir, finalName);
  if (path.dirname(path.resolve(targetPath)).toLowerCase() !== path.resolve(dir).toLowerCase()) {
    throw new Error('目标文件名非法');
  }
  if (targetPath.toLowerCase() !== oldLower && fs.existsSync(targetPath)) {
    throw new Error(`目标文件已存在：${finalName}`);
  }
  fs.renameSync(normOld, targetPath);
  try { updateMirrorOriginPath(normOld, targetPath); } catch {}
  try { renameCacheDocPath(normOld, targetPath); } catch {}

  rawProj.extraDocs = (rawProj.extraDocs || []).map((x) =>
    path.normalize(x).toLowerCase() === oldLower ? targetPath : x
  );
  rawProj.extraSettings = (rawProj.extraSettings || []).map((x) =>
    path.normalize(x).toLowerCase() === oldLower ? targetPath : x
  );
  if (rawProj.docMeta && rawProj.docMeta[oldLower]) {
    const newLower = path.normalize(targetPath).toLowerCase();
    rawProj.docMeta[newLower] = rawProj.docMeta[oldLower];
    if (newLower !== oldLower) delete rawProj.docMeta[oldLower];
  }
  rawProj.updatedAt = Date.now();
  writeProjectStore(store);
  return { project: hydrateProject(rawProj), newPath: targetPath };
}

export function removeProjectItem({ projectId, kind, filePath }) {
  const store = readProjectStore();
  const rawProj = store.projects.find((p) => p.id === projectId);
  if (!rawProj) throw new Error('项目不存在');
  if (!filePath || !String(filePath).trim()) return hydrateProject(rawProj);
  const norm = path.normalize(filePath);
  const normLower = norm.toLowerCase();
  let wasExtra = false;
  if (kind === 'doc') {
    const before = (rawProj.extraDocs || []).length;
    rawProj.extraDocs = (rawProj.extraDocs || []).filter((x) => path.normalize(x).toLowerCase() !== normLower);
    wasExtra = rawProj.extraDocs.length < before;
  } else if (kind === 'setting') {
    const before = (rawProj.extraSettings || []).length;
    rawProj.extraSettings = (rawProj.extraSettings || []).filter((x) => path.normalize(x).toLowerCase() !== normLower);
    wasExtra = rawProj.extraSettings.length < before;
  }
  const insideDir = kind === 'setting' ? isPathInside(rawProj.settingsDir, norm) : isPathInside(rawProj.docsDir, norm);
  rawProj.hiddenFiles = rawProj.hiddenFiles || [];
  if (insideDir && !wasExtra && fs.existsSync(norm) && !rawProj.hiddenFiles.some((x) => path.normalize(x).toLowerCase() === normLower)) {
    rawProj.hiddenFiles.push(norm);
  }
  rawProj.updatedAt = Date.now();
  writeProjectStore(store);
  return hydrateProject(rawProj);
}

export function matchProjectForDoc(docPath = '') {
  const store = readProjectStore();
  const norm = docPath ? path.normalize(docPath).toLowerCase() : '';
  if (norm) {
    for (const p of store.projects) {
      const h = hydrateProject(p);
      const hit = h.documents.find((d) => d.filePath.toLowerCase() === norm);
      if (hit) {
        return { project: h, document: hit, chapterNum: hit.chapterNum };
      }
      if (p.docsDir && isPathInside(p.docsDir, norm)) {
        return { project: h, document: null, chapterNum: parseChapterNumber(docPath) };
      }
    }
  }
  const active = store.projects.find((p) => p.id === store.activeProjectId) || store.projects[0];
  return active
    ? { project: hydrateProject(active), document: null, chapterNum: docPath ? parseChapterNumber(docPath) : null }
    : null;
}

// @mod 2026-12-18
export function unbindSettingsDir({ projectId }) {
  const store = readProjectStore();
  const rawProj = store.projects.find((p) => p.id === projectId);
  if (!rawProj) throw new Error('项目不存在');
  rawProj.settingsDir = '';
  rawProj.updatedAt = Date.now();
  writeProjectStore(store);
  return hydrateProject(rawProj);
}

export function updateDocMeta({ projectId, filePaths = [], filePath = '', status, tags, addTag, removeTag, starred }) {
  const store = readProjectStore();
  const rawProj = store.projects.find((p) => p.id === projectId);
  if (!rawProj) throw new Error('项目不存在');
  rawProj.docMeta = rawProj.docMeta || {};
  const list = Array.isArray(filePaths) && filePaths.length ? filePaths : (filePath ? [filePath] : []);
  const VALID_STATUS = new Set(['draft', 'review', 'final']);

  for (const fp of list) {
    if (!fp) continue;
    const key = path.normalize(fp).toLowerCase();
    const cur = rawProj.docMeta[key] || { status: 'draft', tags: [], starred: false };
    if (status && VALID_STATUS.has(status)) cur.status = status;
    if (typeof starred === 'boolean') cur.starred = starred;
    if (Array.isArray(tags)) {
      cur.tags = Array.from(new Set(tags.map((t) => String(t).trim().replace(/^#/, '')).filter(Boolean)));
    }
    if (addTag) {
      const clean = String(addTag).trim().replace(/^#/, '');
      if (clean && !cur.tags.includes(clean)) cur.tags = [...cur.tags, clean];
    }
    if (removeTag) {
      const clean = String(removeTag).trim().replace(/^#/, '');
      cur.tags = (cur.tags || []).filter((t) => t !== clean);
    }
    rawProj.docMeta[key] = cur;
  }
  rawProj.updatedAt = Date.now();
  writeProjectStore(store);
  return hydrateProject(rawProj);
}

export function createProjectFolder({ projectId, folderName, kind = 'doc' }) {
  const store = readProjectStore();
  const rawProj = store.projects.find((p) => p.id === projectId);
  if (!rawProj) throw new Error('项目不存在');
  const clean = safeName(folderName);
  if (!clean) throw new Error('文件夹名称不能为空');
  const base = kind === 'setting' ? rawProj.settingsDir : rawProj.docsDir;
  if (!base) throw new Error('该项目尚未绑定对应目录');
  const full = path.join(base, clean);
  if (!isPathInside(base, full)) throw new Error('目标目录越界');
  fs.mkdirSync(full, { recursive: true });
  return { ok: true, folderPath: full, project: hydrateProject(rawProj) };
}

// @mod 2026-12-19 Do not pollute hiddenFiles when batch-removing external docs/settings
export function batchRemoveProjectItems({ projectId, kind = 'doc', filePaths = [] }) {
  const store = readProjectStore();
  const rawProj = store.projects.find((p) => p.id === projectId);
  if (!rawProj) throw new Error('项目不存在');
  rawProj.hiddenFiles = rawProj.hiddenFiles || [];
  for (const fp of filePaths) {
    if (!fp || !String(fp).trim()) continue;
    const norm = path.normalize(fp);
    const normLower = norm.toLowerCase();
    let wasExtra = false;
    if (kind === 'doc') {
      const before = (rawProj.extraDocs || []).length;
      rawProj.extraDocs = (rawProj.extraDocs || []).filter((x) => path.normalize(x).toLowerCase() !== normLower);
      wasExtra = (rawProj.extraDocs || []).length < before;
    } else if (kind === 'setting') {
      const before = (rawProj.extraSettings || []).length;
      rawProj.extraSettings = (rawProj.extraSettings || []).filter((x) => path.normalize(x).toLowerCase() !== normLower);
      wasExtra = (rawProj.extraSettings || []).length < before;
    }
    const insideDir = kind === 'setting' ? isPathInside(rawProj.settingsDir, norm) : isPathInside(rawProj.docsDir, norm);
    if (insideDir && !wasExtra && fs.existsSync(norm) && !rawProj.hiddenFiles.some((x) => path.normalize(x).toLowerCase() === normLower)) {
      rawProj.hiddenFiles.push(norm);
    }
  }
  rawProj.updatedAt = Date.now();
  writeProjectStore(store);
  return hydrateProject(rawProj);
}


// @mod 2026-12-18
export function syncProjectFiles({ projectId = '' } = {}) {
  clearWordCountCache();
  const store = readProjectStore();
  let changed = false;
  for (const p of store.projects) {
    if (projectId && p.id !== projectId) continue;
    const beforeExtraDocs = (p.extraDocs || []).length;
    const beforeExtraSet = (p.extraSettings || []).length;
    const beforeHidden = (p.hiddenFiles || []).length;
    p.extraDocs = (p.extraDocs || []).filter((fp) => fp && fs.existsSync(fp));
    p.extraSettings = (p.extraSettings || []).filter((fp) => fp && fs.existsSync(fp));
    p.hiddenFiles = (p.hiddenFiles || []).filter((fp) => fp && fs.existsSync(fp));
    if (
      p.extraDocs.length !== beforeExtraDocs ||
      p.extraSettings.length !== beforeExtraSet ||
      p.hiddenFiles.length !== beforeHidden
    ) {
      p.updatedAt = Date.now();
      changed = true;
    }
  }
  if (changed) writeProjectStore(store);

  const all = listProjects();
  const active = all.projects.find((p) => p.id === (projectId || all.activeProjectId)) || all.projects[0] || null;
  return {
    ok: true,
    syncedAt: Date.now(),
    project: active,
    ...all,
  };
}

// @mod 2026-12-19
export function updateProjectPrompt({ projectId, customPrompt = '' }) {
  const store = readProjectStore();
  const rawProj = store.projects.find((p) => p.id === projectId);
  if (!rawProj) throw new Error('项目不存在');
  rawProj.customPrompt = String(customPrompt || '').trim();
  rawProj.updatedAt = Date.now();
  writeProjectStore(store);
  return hydrateProject(rawProj);
}
