// @updated 2026-12-19
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, atomicWriteFileSync } from './config.mjs';
import { computeDiff } from './diff.mjs';
import { readDocumentFileText } from './context-collector.mjs';
import { recordEditHistory } from './edit-history.mjs';

const MIRRORS_ROOT = path.join(DATA_DIR, 'mirrors');
const MIRRORS_INDEX = path.join(MIRRORS_ROOT, 'mirrors.json');
const changeMemo = new Map();

function loadMirrors() {
  try {
    if (fs.existsSync(MIRRORS_INDEX)) {
      const parsed = JSON.parse(fs.readFileSync(MIRRORS_INDEX, 'utf8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

// @mod 2026-12-19 Atomic save + clean pruned mirror directories
function saveMirrors(list) {
  fs.mkdirSync(MIRRORS_ROOT, { recursive: true });
  const kept = list.slice(0, 80);
  const dropped = list.slice(80);
  for (const old of dropped) {
    if (old?.mirrorPath && fs.existsSync(old.mirrorPath)) {
      try { fs.rmSync(path.dirname(old.mirrorPath), { recursive: true, force: true }); } catch {}
    }
  }
  atomicWriteFileSync(MIRRORS_INDEX, JSON.stringify(kept, null, 2), 'utf8');
}

export function openOrCreateMirror({ projectId = '', originPath }) {
  if (!originPath || !fs.existsSync(originPath)) throw new Error('原文档不存在');
  const normOrigin = path.normalize(originPath);
  const normLower = normOrigin.toLowerCase();
  const list = loadMirrors();

  const existing = list.find(
    (m) => m.status === 'active' && m.originPath.toLowerCase() === normLower && fs.existsSync(m.mirrorPath)
  );
  if (existing) return { mirror: existing, reused: true };

  const id = `mir_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
  const dir = path.join(MIRRORS_ROOT, id);
  fs.mkdirSync(dir, { recursive: true });
  const origName = path.basename(normOrigin);
  const mirrorFileName = `[镜像]_${origName}`;
  const mirrorPath = path.join(dir, mirrorFileName);
  fs.copyFileSync(normOrigin, mirrorPath);

  const st = fs.statSync(normOrigin);
  const rec = {
    id,
    status: 'active',
    projectId: String(projectId || ''),
    originPath: normOrigin,
    originName: origName,
    mirrorPath,
    mirrorFileName,
    originMtimeMs: Math.round(st.mtimeMs),
    originSize: st.size,
    editCount: 0,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  list.unshift(rec);
  saveMirrors(list);
  return { mirror: rec, reused: false };
}

// @mod 2026-12-19 Fast stat-size + mtime memoized diff check in listMirrors + updateMirrorOriginPath
export function listMirrors({ projectId = '', status = 'active' } = {}) {
  const list = loadMirrors();
  return list
    .filter((m) => (!status || m.status === status))
    .filter((m) => (!projectId || !m.projectId || m.projectId === projectId))
    .map((m) => {
      const exists = Boolean(m.mirrorPath && fs.existsSync(m.mirrorPath));
      let hasChanges = false;
      if (exists && fs.existsSync(m.originPath)) {
        try {
          const stA = fs.statSync(m.originPath);
          const stB = fs.statSync(m.mirrorPath);
          if (stA.size !== stB.size) {
            hasChanges = true;
          } else {
            const cKey = `${m.id}|${stA.size}|${Math.round(stA.mtimeMs)}|${stB.size}|${Math.round(stB.mtimeMs)}`;
            if (changeMemo.has(cKey)) {
              hasChanges = changeMemo.get(cKey);
            } else {
              hasChanges = !fs.readFileSync(m.originPath).equals(fs.readFileSync(m.mirrorPath));
              if (changeMemo.size > 160) changeMemo.clear();
              changeMemo.set(cKey, hasChanges);
            }
          }
        } catch {}
      }
      return { ...m, exists, hasChanges };
    })
    .filter((m) => m.status !== 'active' || m.exists);
}

export function updateMirrorOriginPath(oldPath, newPath) {
  if (!oldPath || !newPath) return;
  const oldLower = path.normalize(oldPath).toLowerCase();
  const normNew = path.normalize(newPath);
  const list = loadMirrors();
  let changed = false;
  for (const m of list) {
    if (m.status === 'active' && m.originPath && path.normalize(m.originPath).toLowerCase() === oldLower) {
      m.originPath = normNew;
      m.originName = path.basename(normNew);
      m.updatedAt = Date.now();
      changed = true;
    }
  }
  if (changed) saveMirrors(list);
}

export function findMirrorByPath(filePath) {
  if (!filePath) return null;
  const normLower = path.normalize(filePath).toLowerCase();
  return loadMirrors().find((m) => m.status === 'active' && m.mirrorPath.toLowerCase() === normLower) || null;
}

export function listActiveMirrorPaths() {
  return loadMirrors()
    .filter((m) => m.status === 'active' && m.mirrorPath && fs.existsSync(m.mirrorPath))
    .map((m) => m.mirrorPath);
}

export function incrementMirrorEditCount(mirrorId) {
  if (!mirrorId) return;
  const list = loadMirrors();
  const m = list.find((x) => x.id === mirrorId);
  if (!m) return;
  m.editCount = (m.editCount || 0) + 1;
  m.updatedAt = Date.now();
  saveMirrors(list);
}

export function getMirrorDiff(mirrorId) {
  const list = loadMirrors();
  const m = list.find((x) => x.id === mirrorId);
  if (!m) return { ok: false, error: '未找到该镜像会话' };
  if (!fs.existsSync(m.mirrorPath)) return { ok: false, error: '镜像文件已被移除' };
  if (!fs.existsSync(m.originPath)) return { ok: false, error: '原文档已不存在' };

  const curOriginMtime = Math.round(fs.statSync(m.originPath).mtimeMs);
  const originModifiedExternally = Math.abs(curOriginMtime - (m.originMtimeMs || 0)) > 1500;
  const origText = readDocumentFileText(m.originPath);
  const mirText = readDocumentFileText(m.mirrorPath);

  let diff = [];
  let changed = false;
  if (origText !== null && mirText !== null) {
    changed = origText !== mirText;
    diff = computeDiff(origText.slice(0, 14000), mirText.slice(0, 14000));
  } else {
    changed = !fs.readFileSync(m.originPath).equals(fs.readFileSync(m.mirrorPath));
  }

  return {
    ok: true,
    mirror: m,
    changed,
    originModifiedExternally,
    isTextDiff: origText !== null && mirText !== null,
    diff,
  };
}

// @mod 2026-12-19 Binary-safe Buffer snapshot + external modification conflict check
export function commitMirror(mirrorId, { force = false } = {}) {
  const list = loadMirrors();
  const m = list.find((x) => x.id === mirrorId);
  if (!m) return { ok: false, error: '未找到该镜像会话' };
  if (!fs.existsSync(m.mirrorPath)) return { ok: false, error: '镜像文件不存在' };

  if (!force && fs.existsSync(m.originPath)) {
    const curOriginMtime = Math.round(fs.statSync(m.originPath).mtimeMs);
    if (Math.abs(curOriginMtime - (m.originMtimeMs || 0)) > 1500) {
      return {
        ok: false,
        conflict: true,
        error: '原稿在你编辑镜像期间已被外部修改，请先点击「对比」核对差异后再强制替换。',
      };
    }
  }

  const beforeBuffer = fs.existsSync(m.originPath) ? fs.readFileSync(m.originPath) : null;
  const mirrorText = readDocumentFileText(m.mirrorPath) || '';
  const origText = readDocumentFileText(m.originPath) || '';

  const hist = recordEditHistory({
    filePath: m.originPath,
    fileName: m.originName,
    projectId: m.projectId,
    instruction: `镜像安全合并至原稿（共在镜像中完成 ${m.editCount || 0} 次 AI 改稿）`,
    provider: 'mirror',
    originalText: origText.slice(0, 3500),
    newText: mirrorText.slice(0, 3500),
    beforeContent: beforeBuffer,
    kind: 'mirror-commit',
    mirrorId: m.id,
  });

  fs.copyFileSync(m.mirrorPath, m.originPath);
  try { fs.rmSync(path.dirname(m.mirrorPath), { recursive: true, force: true }); } catch {}
  m.status = 'committed';
  m.committedAt = Date.now();
  m.commitHistoryId = hist.id;
  saveMirrors(list);

  return { ok: true, mirror: m, historyId: hist.id };
}

// @mod 2026-12-19 Surface file-lock error instead of silently leaving orphaned mirror on disk
export function discardMirror(mirrorId) {
  const list = loadMirrors();
  const m = list.find((x) => x.id === mirrorId);
  if (!m) return { ok: false, error: '未找到该镜像会话' };
  if (m.mirrorPath && fs.existsSync(m.mirrorPath)) {
    try {
      fs.rmSync(path.dirname(m.mirrorPath), { recursive: true, force: true });
    } catch {
      return { ok: false, error: '镜像文件正被外部软件（如 Word / Obsidian）占用，请先关闭该文件后再放弃镜像。' };
    }
  }
  m.status = 'discarded';
  m.discardedAt = Date.now();
  saveMirrors(list);
  return { ok: true, mirror: m };
}
