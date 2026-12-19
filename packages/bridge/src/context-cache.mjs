// @updated 2026-12-19
import fs from 'node:fs';
import path from 'node:path';
import { CACHE_DIR, atomicWriteFileSync } from './config.mjs';
import { sha256Short } from './context-collector.mjs';

const CACHE_FILE = path.join(CACHE_DIR, 'context-cache.json');
const MAX_ENTRIES = 24;
export const DEFAULT_MAX_CONV_TURNS = 6;

let storeCache = null;

function loadStore() {
  if (storeCache) return storeCache;
  try {
    if (fs.existsSync(CACHE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
      if (parsed && typeof parsed.entries === 'object') {
        parsed.projectMemories = parsed.projectMemories || {};
        storeCache = parsed;
        return storeCache;
      }
    }
  } catch {}
  storeCache = { version: 2, entries: {}, projectMemories: {} };
  return storeCache;
}

// @mod 2026-12-19 Atomic persistStore + renameCacheDocPath helper
function persistStore() {
  const store = loadStore();
  const keys = Object.keys(store.entries);
  if (keys.length > MAX_ENTRIES) {
    keys
      .sort((a, b) => (store.entries[a].updatedAt || 0) - (store.entries[b].updatedAt || 0))
      .slice(0, keys.length - MAX_ENTRIES)
      .forEach((k) => delete store.entries[k]);
  }
  atomicWriteFileSync(CACHE_FILE, JSON.stringify(store, null, 2), 'utf8');
}

export function renameCacheDocPath(oldPath, newPath) {
  if (!oldPath || !newPath) return;
  const oldLower = path.normalize(oldPath).toLowerCase();
  const normNew = path.normalize(newPath);
  const store = loadStore();
  let changed = false;
  for (const [k, entry] of Object.entries(store.entries)) {
    if (entry.docPath && path.normalize(entry.docPath).toLowerCase() === oldLower) {
      const nextKey = makeCacheKey({
        mode: entry.mode,
        docPath: normNew,
        docTitle: path.basename(normNew),
        settingsRoot: entry.settingsRoot || '',
      });
      const updated = {
        ...entry,
        cacheKey: nextKey,
        docPath: normNew,
        docName: path.basename(normNew),
      };
      delete store.entries[k];
      store.entries[nextKey] = updated;
      changed = true;
    }
  }
  if (changed) persistStore();
}

function projMemKey(settingsRoot) {
  return settingsRoot ? sha256Short(path.normalize(settingsRoot).toLowerCase()) : '';
}

export function getProjectMemory(settingsRoot) {
  const k = projMemKey(settingsRoot);
  if (!k) return null;
  return loadStore().projectMemories[k] || null;
}

export function saveProjectMemory(settingsRoot, data) {
  const k = projMemKey(settingsRoot);
  if (!k) return null;
  const store = loadStore();
  const rawChars = Number(data.rawChars || 0);
  const compressedChars = String(data.coreMemory || '').length;
  const compressionPct = rawChars > 0 ? Math.max(0, Math.round((1 - compressedChars / rawChars) * 100)) : 0;
  store.projectMemories[k] = {
    ...(store.projectMemories[k] || {}),
    ...data,
    key: k,
    settingsRoot: path.normalize(settingsRoot),
    rawChars,
    compressedChars,
    compressionPct,
    updatedAt: Date.now(),
  };
  persistStore();
  return store.projectMemories[k];
}

export function makeCacheKey({ mode = 'novel', docPath = '', docTitle = '', settingsRoot = '' }) {
  const normDoc = docPath
    ? path.normalize(docPath).toLowerCase()
    : `adhoc:${String(docTitle || 'current').trim().toLowerCase()}`;
  const normSettings = settingsRoot ? path.normalize(settingsRoot).toLowerCase() : '';
  return `${mode}:${sha256Short(`${normDoc}|${normSettings}`)}`;
}

export function getCacheEntry(cacheKey) {
  if (!cacheKey) return null;
  return loadStore().entries[cacheKey] || null;
}

export function findCacheEntry({ mode = 'novel', docPath = '', docTitle = '', settingsRoot = '' }) {
  const key = makeCacheKey({ mode, docPath, docTitle, settingsRoot });
  const exact = getCacheEntry(key);
  if (exact) return { cacheKey: key, entry: exact };
  if (docPath) {
    const normDoc = path.normalize(docPath).toLowerCase();
    for (const [k, v] of Object.entries(loadStore().entries)) {
      if (v.mode === mode && v.docPath && path.normalize(v.docPath).toLowerCase() === normDoc) {
        return { cacheKey: k, entry: v };
      }
    }
  }
  return { cacheKey: key, entry: null };
}

export function saveCacheEntry(cacheKey, data) {
  const store = loadStore();
  const prev = store.entries[cacheKey] || {};
  store.entries[cacheKey] = {
    ...prev,
    ...data,
    cacheKey,
    editTurns: data.agyConversationId !== undefined ? 0 : (prev.editTurns || 0),
    updatedAt: Date.now(),
  };
  persistStore();
  return store.entries[cacheKey];
}

export function recordCacheEditTurn(cacheKey, maxTurns = DEFAULT_MAX_CONV_TURNS) {
  const store = loadStore();
  const e = store.entries[cacheKey];
  if (!e) return { compacted: false, editTurns: 0 };
  e.editTurns = (e.editTurns || 0) + 1;
  let compacted = false;
  if (e.agyConversationId && e.editTurns >= maxTurns) {
    e.agyConversationId = '';
    e.editTurns = 0;
    e.compactedCount = (e.compactedCount || 0) + 1;
    compacted = true;
  }
  persistStore();
  return { compacted, editTurns: e.editTurns };
}

export function invalidateAgyConversation(cacheKey) {
  const store = loadStore();
  if (store.entries[cacheKey]) {
    store.entries[cacheKey].agyConversationId = '';
    store.entries[cacheKey].editTurns = 0;
    persistStore();
  }
}

export function compactAllCaches() {
  const store = loadStore();
  let slimmedSessions = 0;
  let removedOrphans = 0;
  for (const [k, e] of Object.entries(store.entries)) {
    if (e.docPath && !fs.existsSync(e.docPath)) {
      delete store.entries[k];
      removedOrphans++;
      continue;
    }
    if (e.agyConversationId) {
      e.agyConversationId = '';
      e.editTurns = 0;
      e.compactedCount = (e.compactedCount || 0) + 1;
      slimmedSessions++;
    }
  }
  persistStore();
  return { ok: true, slimmedSessions, removedOrphans, remainingEntries: Object.keys(store.entries).length };
}

export function deleteCacheEntry(cacheKey) {
  const store = loadStore();
  if (cacheKey && store.entries[cacheKey]) {
    delete store.entries[cacheKey];
    persistStore();
    return true;
  }
  return false;
}

export function clearAllCache() {
  storeCache = { version: 2, entries: {}, projectMemories: {} };
  persistStore();
}

export function listCacheSummaries(maxConvTurns = DEFAULT_MAX_CONV_TURNS) {
  const store = loadStore();
  return Object.values(store.entries)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .map((e) => {
      const rawTotal = (e.docChars || 0) + (e.settingsChars || 0);
      const digestChars = (e.digest || '').length;
      const compressionPct = rawTotal > 0 && digestChars > 0
        ? Math.max(0, Math.round((1 - digestChars / rawTotal) * 100))
        : 0;
      return {
        cacheKey: e.cacheKey,
        mode: e.mode,
        docName: e.docName,
        docPath: e.docPath,
        settingsRoot: e.settingsRoot,
        settingsFileCount: e.settingsFileCount || 0,
        docChars: e.docChars || 0,
        settingsChars: e.settingsChars || 0,
        digestChars,
        compressionPct,
        editTurns: e.editTurns || 0,
        maxConvTurns,
        hasAgyConversation: Boolean(e.agyConversationId),
        agyModel: e.agyModel || '',
        updatedAt: e.updatedAt,
        digestPreview: (e.digest || '').slice(0, 120),
      };
    });
}
