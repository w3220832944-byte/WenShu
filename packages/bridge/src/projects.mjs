// @updated 2026-12-19
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, DEFAULT_PROJECTS_ROOT, loadConfig, atomicWriteFileSync } from './config.mjs';
import { getFastWordCountSync } from './doc-meta.mjs';
import { CREATIVE_DOC_EXT_RE } from './doc-readers.mjs';

const PROJECTS_FILE = path.join(DATA_DIR, 'projects.json');

const CN_NUM = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

export function parseChapterNumber(fileName) {
  const base = path.basename(String(fileName || ''), path.extname(String(fileName || '')));
  const mDigit = base.match(/第\s*(\d+)\s*章/) || base.match(/^(\d+)[_\-\s.]/);
  if (mDigit) return Number(mDigit[1]);
  const mCn = base.match(/第([零一二两三四五六七八九十百千]+)章/);
  if (!mCn) return null;
  const s = mCn[1];
  let total = 0;
  let num = 0;
  for (const ch of s) {
    if (ch === '千') { total += (num || 1) * 1000; num = 0; }
    else if (ch === '百') { total += (num || 1) * 100; num = 0; }
    else if (ch === '十') { total += (num || 1) * 10; num = 0; }
    else if (CN_NUM[ch] !== undefined) num = CN_NUM[ch];
  }
  return total + num || null;
}

function safeFileName(name) {
  return String(name || '未命名').replace(/[\\/:*?"<>|]/g, '_').trim() || '未命名';
}

const DOC_EXT_RE = CREATIVE_DOC_EXT_RE;

function scanFilesInDir(dir, { recursive = true, skipPattern = null } = {}) {
  const results = [];
  if (!dir || !fs.existsSync(dir)) return results;
  const walk = (cur, depth) => {
    if (depth > 4) return;
    let ents = [];
    try { ents = fs.readdirSync(cur, { withFileTypes: true }); } catch { return; }
    ents.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    for (const e of ents) {
      const full = path.join(cur, e.name);
      if (e.isDirectory()) {
        if (!recursive) continue;
        if (/^(?:\.git|\.obsidian|node_modules|\.cache)$/i.test(e.name)) continue;
        if (skipPattern && skipPattern.test(e.name)) continue;
        walk(full, depth + 1);
      } else if (e.isFile() && DOC_EXT_RE.test(e.name)) {
        results.push(full);
      }
    }
  };
  walk(dir, 0);
  return results;
}

// @mod 2026-12-19 Remove hardcoded personal desktop path & title + atomic saveStore
function buildSeedStore() {
  const cfg = loadConfig();
  const ws = cfg.workspaceDir || '';
  const novelProj = ws ? path.join(ws, 'Novel_Project') : '';
  const projects = [];
  if (novelProj && fs.existsSync(novelProj)) {
    const chaptersRoot = path.join(novelProj, '04_正文');
    let docsDir = chaptersRoot;
    if (fs.existsSync(chaptersRoot)) {
      const sub = fs.readdirSync(chaptersRoot, { withFileTypes: true }).find((d) => d.isDirectory());
      if (sub) docsDir = path.join(chaptersRoot, sub.name);
    }
    projects.push({
      id: 'proj_workspace_default',
      name: path.basename(ws) || '默认创作项目',
      type: 'novel',
      docsDir: fs.existsSync(docsDir) ? docsDir : novelProj,
      settingsDir: novelProj,
      extraDocs: [],
      extraSettings: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  }
  return { version: 1, activeProjectId: projects[0]?.id || '', projects };
}

function loadStore() {
  try {
    if (fs.existsSync(PROJECTS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(PROJECTS_FILE, 'utf8'));
      if (parsed && Array.isArray(parsed.projects)) return parsed;
    }
  } catch {}
  const seeded = buildSeedStore();
  saveStore(seeded);
  return seeded;
}

function saveStore(store) {
  atomicWriteFileSync(PROJECTS_FILE, JSON.stringify(store, null, 2), 'utf8');
}

// @mod 2026-12-18
export function hydrateProject(proj) {
  const metaMap = proj.docMeta || {};
  const getMeta = (key) => {
    const m = metaMap[key] || {};
    return {
      status: m.status || 'draft',
      tags: Array.isArray(m.tags) ? m.tags : [],
      starred: Boolean(m.starred),
    };
  };

  const docSet = new Map();
  const docsBase = proj.docsDir ? path.normalize(proj.docsDir) : '';
  const docsBaseLower = docsBase.toLowerCase();
  const addDoc = (fp) => {
    if (!fp || !fs.existsSync(fp)) return;
    const norm = path.normalize(fp);
    const key = norm.toLowerCase();
    if (docSet.has(key)) return;
    const st = fs.statSync(norm);
    const fileName = path.basename(norm);
    const ext = path.extname(fileName).toLowerCase();
    const chapterNum = proj.type === 'novel' ? parseChapterNumber(fileName) : null;
    let relDir = '';
    if (docsBase && key.startsWith(docsBaseLower + path.sep)) {
      const rel = path.dirname(path.relative(docsBase, norm)).replace(/\\/g, '/');
      relDir = rel === '.' ? '' : rel;
    }
    const meta = getMeta(key);
    const wordCount = getFastWordCountSync(norm, st);
    docSet.set(key, {
      filePath: norm,
      fileName,
      ext,
      title: path.basename(norm, ext),
      relDir,
      chapterNum,
      sizeBytes: st.size,
      mtimeMs: Math.round(st.mtimeMs),
      wordCount,
      status: meta.status,
      tags: meta.tags,
      starred: meta.starred,
      isExtra: (proj.extraDocs || []).some((x) => path.normalize(x).toLowerCase() === key),
    });
  };
  for (const fp of scanFilesInDir(proj.docsDir, { recursive: true })) addDoc(fp);
  for (const fp of proj.extraDocs || []) addDoc(fp);
  const hiddenSet = new Set((proj.hiddenFiles || []).map((x) => path.normalize(x).toLowerCase()));
  for (const k of hiddenSet) docSet.delete(k);

  const documents = Array.from(docSet.values()).sort((a, b) => {
    if (a.starred !== b.starred) return a.starred ? -1 : 1;
    if (a.chapterNum != null && b.chapterNum != null) return a.chapterNum - b.chapterNum;
    if (a.chapterNum != null) return -1;
    if (b.chapterNum != null) return 1;
    return a.fileName.localeCompare(b.fileName, 'zh-CN');
  });

  const maxChapter = documents.reduce((m, d) => (d.chapterNum && d.chapterNum > m ? d.chapterNum : m), 0);
  const totalWordCount = documents.reduce((sum, d) => sum + (d.wordCount || 0), 0);
  const settingFiles = [];
  const seenSet = new Set();
  const addSetting = (fp, base) => {
    if (!fp || !fs.existsSync(fp)) return;
    const norm = path.normalize(fp);
    const key = norm.toLowerCase();
    if (seenSet.has(key) || hiddenSet.has(key)) return;
    seenSet.add(key);
    const st = fs.statSync(norm);
    const relPath = base ? path.relative(base, norm).replace(/\\/g, '/') : path.basename(norm);
    const relDir = relPath.includes('/') ? relPath.slice(0, relPath.lastIndexOf('/')) : '';
    const meta = getMeta(key);
    settingFiles.push({
      filePath: norm,
      relPath,
      relDir,
      fileName: path.basename(norm),
      ext: path.extname(norm).toLowerCase(),
      sizeBytes: st.size,
      mtimeMs: Math.round(st.mtimeMs),
      wordCount: getFastWordCountSync(norm, st),
      status: meta.status,
      tags: meta.tags,
      starred: meta.starred,
    });
  };
  if (proj.settingsDir && fs.existsSync(proj.settingsDir)) {
    for (const fp of scanFilesInDir(proj.settingsDir, {
      recursive: true,
      skipPattern: /^(?:04_正文|正文|chapters)$/i,
    })) {
      addSetting(fp, proj.settingsDir);
    }
  }
  for (const fp of proj.extraSettings || []) addSetting(fp, '');

  const allTags = new Set();
  for (const d of documents) for (const t of d.tags) allTags.add(t);
  for (const s of settingFiles) for (const t of s.tags) allTags.add(t);

  return {
    ...proj,
    documents,
    nextChapterNum: maxChapter + 1,
    totalWordCount,
    settingFiles,
    allTags: Array.from(allTags).sort((a, b) => a.localeCompare(b, 'zh-CN')),
  };
}

export function listProjects() {
  const store = loadStore();
  return {
    activeProjectId: store.activeProjectId || store.projects[0]?.id || '',
    projects: store.projects.map(hydrateProject),
  };
}

// @mod 2026-12-19 Return null when explicit id not found; unique project IDs & non-colliding folders
export function getProjectById(id) {
  const store = loadStore();
  if (!id) {
    const active = store.projects.find((p) => p.id === store.activeProjectId) || store.projects[0];
    return active ? hydrateProject(active) : null;
  }
  const found = store.projects.find((p) => p.id === id);
  return found ? hydrateProject(found) : null;
}

export function setActiveProject(id) {
  const store = loadStore();
  if (store.projects.some((p) => p.id === id)) {
    store.activeProjectId = id;
    saveStore(store);
  }
  return listProjects();
}

export function createProject({ name, type = 'novel', docsDir = '', settingsDir = '', customPrompt = '' }) {
  const store = loadStore();
  const cleanName = safeFileName(name);
  const id = `proj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  let projRoot = path.join(DEFAULT_PROJECTS_ROOT, cleanName);
  const usedRoots = new Set(
    store.projects.map((p) => (p.docsDir ? path.dirname(path.resolve(p.docsDir)).toLowerCase() : ''))
  );
  let suffix = 2;
  while (usedRoots.has(path.resolve(projRoot).toLowerCase()) || fs.existsSync(projRoot)) {
    projRoot = path.join(DEFAULT_PROJECTS_ROOT, `${cleanName}_${suffix++}`);
  }
  const finalDocsDir = docsDir && fs.existsSync(docsDir) ? path.normalize(docsDir) : path.join(projRoot, type === 'novel' ? '正文' : '文档');
  const finalSettingsDir = settingsDir && fs.existsSync(settingsDir) ? path.normalize(settingsDir) : path.join(projRoot, '设定库');
  fs.mkdirSync(finalDocsDir, { recursive: true });
  fs.mkdirSync(finalSettingsDir, { recursive: true });

  const proj = {
    id,
    name: String(name || '新建项目').trim(),
    type,
    customPrompt: String(customPrompt || '').trim(),
    docsDir: finalDocsDir,
    settingsDir: finalSettingsDir,
    extraDocs: [],
    extraSettings: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  store.projects.unshift(proj);
  store.activeProjectId = id;
  saveStore(store);
  return hydrateProject(proj);
}

export function readProjectStore() {
  return loadStore();
}

export function writeProjectStore(store) {
  saveStore(store);
}

export function deleteProject(id) {
  const store = loadStore();
  store.projects = store.projects.filter((p) => p.id !== id);
  if (store.activeProjectId === id) store.activeProjectId = store.projects[0]?.id || '';
  saveStore(store);
  return listProjects();
}
