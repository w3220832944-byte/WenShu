// @updated 2026-12-19
import path from 'node:path';
import { getProfile } from './profiles.mjs';
import { locateActiveFileOnly } from './doc-locator.mjs';
import {
  resolveSettingsRoot,
  collectNovelSettings,
  collectNovelSettingsAsync,
  buildDocumentSnapshot,
  buildDocumentSnapshotAsync,
} from './context-collector.mjs';
import {
  findCacheEntry,
  saveCacheEntry,
  deleteCacheEntry,
  clearAllCache,
  listCacheSummaries,
  getProjectMemory,
  saveProjectMemory,
  compactAllCaches,
  DEFAULT_MAX_CONV_TURNS,
} from './context-cache.mjs';
import { buildWarmupPrompt, buildProjectMemoryPrompt } from './prompt-builder.mjs';
import { executeProvider } from './adapters/registry.mjs';
import { getProjectById } from './projects.mjs';
import { matchProjectForDoc } from './projects-actions.mjs';
import { findMirrorByPath } from './mirror-manager.mjs';

const statusMemo = new Map();
const STATUS_TTL_MS = 5000;
// @mod 2026-12-19 Unified settings fingerprint limit across status / warmup / compress
const SETTINGS_FINGERPRINT_LIMIT = 18000;

export function invalidateStatusMemo() {
  statusMemo.clear();
}

// @mod 2026-12-19 Include settingsDir/workspaceDir in memoKey, pass workspaceDir to locateActiveFileOnly, fingerprint live mirror
export function resolveContextStatus(body, cfg) {
  const sourceApp = String(body.sourceApp || '');
  const windowTitle = String(body.windowTitle || '');
  const explicitFilePath = String(body.docPath || '').trim();
  const reqSettingsDir = String(body.settingsDir || '').trim();
  const reqWorkspaceDir = String(body.workspaceDir || cfg?.workspaceDir || '').trim();
  const memoKey = `${body.projectId || ''}|${body.mode || ''}|${explicitFilePath}|${reqSettingsDir}|${reqWorkspaceDir}|${sourceApp}|${windowTitle}`;
  const memoHit = !body.force && statusMemo.get(memoKey);
  if (memoHit && Date.now() - memoHit.ts < STATUS_TTL_MS) {
    return memoHit.data;
  }

  const located = locateActiveFileOnly({ sourceApp, windowTitle, explicitFilePath, workspaceDir: reqWorkspaceDir });
  const rawDocPath = located?.filePath || explicitFilePath || '';
  const mirrorHit = findMirrorByPath(rawDocPath);
  const docPath = mirrorHit?.originPath || rawDocPath;
  const docTitle = mirrorHit?.originName || located?.fileName || windowTitle || sourceApp || '当前文档';

  const matched = body.projectId
    ? { project: getProjectById(body.projectId), chapterNum: null }
    : matchProjectForDoc(docPath);
  const activeProj = matched?.project || null;

  const mode = String(body.mode || activeProj?.type || 'novel');
  const profile = getProfile(mode);

  const rawSettingsDir = String(reqSettingsDir || activeProj?.settingsDir || '').trim();
  const extraSettings = activeProj?.extraSettings || [];
  const settingsRoot = profile.usesSettings
    ? resolveSettingsRoot({
        settingsDir: rawSettingsDir,
        workspaceDir: reqWorkspaceDir,
        docPath,
      })
    : '';

  const { cacheKey, entry } = findCacheEntry({ mode, docPath, docTitle, settingsRoot });
  let stale = false;
  if (entry) {
    const liveReadPath = mirrorHit?.mirrorPath || docPath;
    if (liveReadPath) {
      const snap = buildDocumentSnapshot({ docPath: liveReadPath, maxDocChars: 12000 });
      if (snap.fingerprint && entry.docFingerprint && snap.fingerprint !== entry.docFingerprint) {
        stale = true;
      }
    }
    if (profile.usesSettings && (settingsRoot || extraSettings.length)) {
      const sb = collectNovelSettings({ settingsDir: settingsRoot, extraSettings, maxTotalChars: SETTINGS_FINGERPRINT_LIMIT });
      if (sb.fingerprint && entry.settingsFingerprint && sb.fingerprint !== entry.settingsFingerprint) {
        stale = true;
      }
    }
  }

  const maxConvTurns = Number(cfg?.maxConvTurns) || DEFAULT_MAX_CONV_TURNS;
  const projMemKey = settingsRoot || activeProj?.id || '';
  const projMem = projMemKey ? getProjectMemory(projMemKey) : null;
  let projMemStale = false;
  if (projMem && profile.usesSettings && (settingsRoot || extraSettings.length)) {
    const sbNow = collectNovelSettings({ settingsDir: settingsRoot, extraSettings, maxTotalChars: SETTINGS_FINGERPRINT_LIMIT });
    if (sbNow.fingerprint && projMem.settingsFingerprint && sbNow.fingerprint !== projMem.settingsFingerprint) {
      projMemStale = true;
    }
  }

  const out = {
    mode,
    cacheKey,
    cached: Boolean(entry),
    stale,
    maxConvTurns,
    projectMemory: projMem ? { ...projMem, stale: projMemStale } : null,
    project: activeProj
      ? {
          id: activeProj.id,
          name: activeProj.name,
          type: activeProj.type,
          settingsDir: activeProj.settingsDir,
          chapterNum: matched?.chapterNum || null,
        }
      : null,
    resolvedDoc: located || (docPath ? { filePath: docPath, fileName: path.basename(docPath) } : null),
    resolvedSettingsRoot: settingsRoot,
    entry: entry
      ? {
          cacheKey: entry.cacheKey,
          mode: entry.mode,
          docName: entry.docName,
          docPath: entry.docPath,
          docChars: entry.docChars,
          settingsRoot: entry.settingsRoot,
          settingsFileCount: entry.settingsFileCount || 0,
          settingsFiles: entry.settingsFiles || [],
          settingsChars: entry.settingsChars || 0,
          hasAgyConversation: Boolean(entry.agyConversationId),
          agyModel: entry.agyModel || '',
          digest: entry.digest || '',
          updatedAt: entry.updatedAt,
        }
      : null,
    allCaches: listCacheSummaries(maxConvTurns),
  };
  if (statusMemo.size > 30) statusMemo.clear();
  statusMemo.set(memoKey, { ts: Date.now(), data: out });
  return out;
}

// @mod 2026-12-19 Pass workspaceDir, async PDF settings, strict CORS headers
export async function handleWarmupStream({ req, res, body, cfg, writeSse, corsHeaders }) {
  const proj = body.projectId ? getProjectById(body.projectId) : null;
  const mode = String(body.mode || proj?.type || 'novel');
  const profile = getProfile(mode);
  const providerId = String(body.provider || cfg.defaultProvider || 'agy');
  const model = String(body.model || '').trim();
  const sourceApp = String(body.sourceApp || '');
  const windowTitle = String(body.windowTitle || '');
  const explicitFilePath = String(body.docPath || '').trim();
  const documentText = String(body.documentText || '');
  const wsDir = String(body.workspaceDir || cfg.workspaceDir || '').trim();
  const hdrs = typeof corsHeaders === 'function' ? corsHeaders(req) : {};

  const located = locateActiveFileOnly({ sourceApp, windowTitle, explicitFilePath, workspaceDir: wsDir });
  const rawDocPath = located?.filePath || explicitFilePath || '';
  const mirrorHit = findMirrorByPath(rawDocPath);
  const anchorDocPath = mirrorHit?.originPath || rawDocPath;
  const docSnapshot = await buildDocumentSnapshotAsync({
    docPath: rawDocPath,
    documentText,
    maxDocChars: 12000,
  });
  if (mirrorHit?.originName) {
    docSnapshot.fileName = mirrorHit.originName;
  } else if (!docSnapshot.docPath && windowTitle) {
    docSnapshot.fileName = windowTitle.slice(0, 60);
  }
  const finalAnchorPath = mirrorHit?.originPath || docSnapshot.docPath;

  const matchedProj = proj || matchProjectForDoc(anchorDocPath)?.project || null;
  const settingsBundle = profile.usesSettings
    ? await collectNovelSettingsAsync({
        settingsDir: String(body.settingsDir || matchedProj?.settingsDir || '').trim(),
        extraSettings: matchedProj?.extraSettings || [],
        workspaceDir: wsDir,
        docPath: anchorDocPath,
        maxTotalChars: SETTINGS_FINGERPRINT_LIMIT,
      })
    : { root: '', files: [], combinedText: '', totalChars: 0, fingerprint: '' };

  if (!docSnapshot.text && !settingsBundle.combinedText) {
    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', ...hdrs });
    res.end(JSON.stringify({
      error: '未读取到整篇文档或设定内容。请先选定文档文件、或在 Word/记事本中点击「抓取当前文档全文」。',
    }));
    return;
  }

  const { cacheKey } = findCacheEntry({
    mode,
    docPath: finalAnchorPath,
    docTitle: docSnapshot.fileName,
    settingsRoot: settingsBundle.root,
  });

  const projMemKey = settingsBundle.root || matchedProj?.id || '';
  const existingProjMem = projMemKey ? getProjectMemory(projMemKey) : null;
  const freshProjMem = existingProjMem && existingProjMem.settingsFingerprint === settingsBundle.fingerprint
    ? existingProjMem.coreMemory
    : '';

  const prompts = buildWarmupPrompt({
    mode,
    docSnapshot,
    settingsBundle,
    projectCoreMemory: freshProjMem,
    customPrompt: matchedProj?.customPrompt || '',
  });

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    ...hdrs,
  });

  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  writeSse(res, 'meta', {
    mode,
    cacheKey,
    docName: docSnapshot.fileName,
    docPath: finalAnchorPath,
    docChars: docSnapshot.originalChars,
    settingsRoot: settingsBundle.root,
    settingsFileCount: settingsBundle.files.length,
    settingsFiles: settingsBundle.files.map((f) => f.relPath),
    settingsChars: settingsBundle.totalChars,
  });

  let digestText = '';
  let agyConversationId = '';
  try {
    const finalRaw = await executeProvider({
      providerId,
      cfg,
      model,
      selectedText: docSnapshot.text.slice(0, 400),
      instruction: `通读并建档（${profile.fullName}）`,
      prompts,
      workspaceDir: String(body.workspaceDir || cfg.workspaceDir || ''),
      signal: controller.signal,
      onStatus: (text) => writeSse(res, 'status', { text }),
      onMeta: (meta) => {
        if (meta?.conversationId) agyConversationId = meta.conversationId;
      },
      onDelta: (chunk) => {
        digestText += chunk;
        writeSse(res, 'delta', { chunk, fullText: digestText });
      },
    });

    const finalDigest = (finalRaw || digestText).trim();
    const saved = saveCacheEntry(cacheKey, {
      mode,
      docName: docSnapshot.fileName,
      docPath: finalAnchorPath,
      docChars: docSnapshot.originalChars,
      docFingerprint: docSnapshot.fingerprint,
      settingsRoot: settingsBundle.root,
      settingsFileCount: settingsBundle.files.length,
      settingsFiles: settingsBundle.files.map((f) => f.relPath),
      settingsChars: settingsBundle.totalChars,
      settingsFingerprint: settingsBundle.fingerprint,
      provider: providerId,
      agyModel: providerId === 'agy' ? model || cfg.providers?.agy?.model || '' : '',
      agyConversationId: providerId === 'agy' ? agyConversationId : '',
      digest: finalDigest,
    });
    invalidateStatusMemo();

    writeSse(res, 'done', {
      cacheKey: saved.cacheKey,
      entry: {
        ...saved,
        hasAgyConversation: Boolean(saved.agyConversationId),
      },
    });
  } catch (err) {
    writeSse(res, 'error', { message: err?.message || String(err) });
  } finally {
    if (!res.writableEnded) res.end();
  }
}

export function handleClearCache(body) {
  invalidateStatusMemo();
  if (body?.cacheKey) {
    return { ok: deleteCacheEntry(body.cacheKey) };
  }
  clearAllCache();
  return { ok: true };
}

// @mod 2026-12-18
export function handleCompactCaches() {
  invalidateStatusMemo();
  return compactAllCaches();
}

// @mod 2026-12-19 Async PDF settings + strict CORS headers on compress-settings
export async function handleCompressSettingsStream({ req, res, body, cfg, writeSse, corsHeaders }) {
  const proj = body.projectId ? getProjectById(body.projectId) : null;
  const mode = String(body.mode || proj?.type || 'novel');
  const providerId = String(body.provider || cfg.defaultProvider || 'agy');
  const model = String(body.model || '').trim();
  const settingsDir = String(body.settingsDir || proj?.settingsDir || '').trim();
  const extraSettings = proj?.extraSettings || [];
  const hdrs = typeof corsHeaders === 'function' ? corsHeaders(req) : {};

  const settingsBundle = await collectNovelSettingsAsync({
    settingsDir,
    extraSettings,
    workspaceDir: cfg.workspaceDir || '',
    maxTotalChars: SETTINGS_FINGERPRINT_LIMIT,
  });
  if (!settingsBundle.combinedText) {
    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', ...hdrs });
    return res.end(JSON.stringify({ error: '该项目暂无可压缩的设定库文本文件' }));
  }

  const prompts = buildProjectMemoryPrompt({ mode, settingsBundle, customPrompt: proj?.customPrompt || '' });
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    ...hdrs,
  });
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });

  writeSse(res, 'meta', {
    rawChars: settingsBundle.totalChars,
    fileCount: settingsBundle.files.length,
    settingsRoot: settingsBundle.root || settingsDir,
  });

  let out = '';
  try {
    const finalRaw = await executeProvider({
      providerId,
      cfg,
      model,
      selectedText: '压缩设定库',
      instruction: '生成高密度项目核心记忆卡',
      prompts,
      workspaceDir: cfg.workspaceDir || '',
      signal: controller.signal,
      onStatus: (text) => writeSse(res, 'status', { text }),
      onDelta: (chunk) => {
        out += chunk;
        writeSse(res, 'delta', { chunk, fullText: out });
      },
    });
    const coreMemory = (finalRaw || out).trim();
    const saved = saveProjectMemory(settingsBundle.root || settingsDir || proj?.id || 'default', {
      mode,
      settingsFingerprint: settingsBundle.fingerprint,
      rawChars: settingsBundle.totalChars,
      fileCount: settingsBundle.files.length,
      coreMemory,
    });
    invalidateStatusMemo();
    writeSse(res, 'done', { projectMemory: saved });
  } catch (err) {
    writeSse(res, 'error', { message: err?.message || String(err) });
  } finally {
    if (!res.writableEnded) res.end();
  }
}
