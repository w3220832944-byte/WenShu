// @updated 2026-12-19
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, atomicWriteFileSync } from './config.mjs';
import { computeDiff } from './diff.mjs';

const SNAP_DIR = path.join(DATA_DIR, 'snapshots');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');
const MAX_ENTRIES = 120;
const diffMemo = new Map();

function loadHistory() {
  try {
    if (fs.existsSync(HISTORY_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

// @mod 2026-12-19 Collision-safe atomic write + memoized diff in listEditHistory
function saveHistory(list) {
  atomicWriteFileSync(HISTORY_FILE, JSON.stringify(list, null, 2), 'utf8');
}

export function recordEditHistory({
  filePath = '',
  fileName = '',
  projectId = '',
  instruction = '',
  provider = '',
  model = '',
  originalText = '',
  newText = '',
  beforeContent = null,
  kind = 'ai-edit',
  mirrorId = '',
  originPath = '',
}) {
  fs.mkdirSync(SNAP_DIR, { recursive: true });
  const id = `hist_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  let snapshotFile = '';
  const hasBefore = beforeContent !== null && beforeContent !== undefined;
  if (hasBefore && filePath) {
    snapshotFile = path.join(SNAP_DIR, `${id}.bak`);
    try {
      if (Buffer.isBuffer(beforeContent)) {
        fs.writeFileSync(snapshotFile, beforeContent);
      } else {
        fs.writeFileSync(snapshotFile, String(beforeContent), 'utf8');
      }
    } catch {
      snapshotFile = '';
    }
  }

  const entry = {
    id,
    kind,
    mirrorId: String(mirrorId || ''),
    originPath: originPath ? path.normalize(originPath) : '',
    timestamp: Date.now(),
    projectId: String(projectId || ''),
    filePath: filePath ? path.normalize(filePath) : '',
    fileName: fileName || (filePath ? path.basename(filePath) : '未命名文档'),
    instruction: String(instruction || '').slice(0, 300),
    provider: String(provider || ''),
    model: String(model || ''),
    originalText: String(originalText || '').slice(0, 4000),
    newText: String(newText || '').slice(0, 4000),
    snapshotFile,
    hasSnapshot: Boolean(snapshotFile),
  };

  const list = loadHistory();
  list.unshift(entry);
  while (list.length > MAX_ENTRIES) {
    const removed = list.pop();
    if (removed?.snapshotFile && fs.existsSync(removed.snapshotFile)) {
      try { fs.unlinkSync(removed.snapshotFile); } catch {}
    }
  }
  saveHistory(list);
  return entry;
}

export function listEditHistory({ projectId = '', filePath = '', limit = 60 } = {}) {
  let list = loadHistory();
  if (projectId) list = list.filter((e) => !e.projectId || e.projectId === projectId);
  if (filePath) {
    const norm = path.normalize(filePath).toLowerCase();
    list = list.filter((e) => e.filePath.toLowerCase() === norm);
  }
  return list.slice(0, limit).map((e) => {
    const dKey = `${e.id}|${e.timestamp}`;
    let diff = diffMemo.get(dKey);
    if (!diff) {
      diff = computeDiff(e.originalText || '', e.newText || '');
      if (diffMemo.size > 200) diffMemo.clear();
      diffMemo.set(dKey, diff);
    }
    return {
      ...e,
      hasSnapshot: Boolean(e.snapshotFile && fs.existsSync(e.snapshotFile)),
      diff,
    };
  });
}

export function rollbackHistoryEntry(historyId) {
  const list = loadHistory();
  const entry = list.find((e) => e.id === historyId);
  if (!entry) return { ok: false, error: '未找到该历史记录' };
  if (!entry.filePath || !fs.existsSync(entry.filePath)) {
    return { ok: false, error: '原文档已不存在，无法回滚' };
  }
  if (!entry.snapshotFile || !fs.existsSync(entry.snapshotFile)) {
    return { ok: false, error: '该记录没有全文快照，无法回滚' };
  }

// @mod 2026-12-19 Binary-safe Buffer rollback (never corrupts .docx / binary files)
  const currentBuffer = fs.readFileSync(entry.filePath);
  const prevBuffer = fs.readFileSync(entry.snapshotFile);

  recordEditHistory({
    filePath: entry.filePath,
    fileName: entry.fileName,
    projectId: entry.projectId,
    instruction: `回滚前自动备份（恢复至 ${new Date(entry.timestamp).toLocaleString('zh-CN')}）`,
    provider: 'rollback',
    originalText: entry.newText,
    newText: entry.originalText,
    beforeContent: currentBuffer,
    kind: 'rollback-backup',
  });

  fs.writeFileSync(entry.filePath, prevBuffer);
  return { ok: true, filePath: entry.filePath, fileName: entry.fileName };
}

export function deleteHistoryEntry(historyId) {
  const list = loadHistory();
  const idx = list.findIndex((e) => e.id === historyId);
  if (idx === -1) return { ok: false };
  const [removed] = list.splice(idx, 1);
  if (removed?.snapshotFile && fs.existsSync(removed.snapshotFile)) {
    try { fs.unlinkSync(removed.snapshotFile); } catch {}
  }
  saveHistory(list);
  return { ok: true };
}
