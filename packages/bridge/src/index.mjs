// @updated 2026-12-19
import crypto from 'node:crypto';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { loadConfig, saveConfig, sanitizeConfigForClient } from './config.mjs';
import { loadWorkspaceContext } from './context.mjs';
import { computeDiff } from './diff.mjs';
import { buildEditPrompt, buildCreatePrompt } from './prompt-builder.mjs';
import { readCreativeDocumentSync } from './doc-readers.mjs';
import { createOrGetSession, appendTurn, getSession, listSessions } from './sessions.mjs';
import { probeAllProviders, executeProvider } from './adapters/registry.mjs';
// @mod 2026-12-18
import { resolveProxy } from './proxy.mjs';
import { locateActiveDocument, locateActiveFileOnly, replaceInDocumentExact, undoDocumentReplace } from './doc-locator.mjs';
import { listProfilesForClient, getProfile } from './profiles.mjs';
import { resolveSettingsRoot } from './context-collector.mjs';
import { getCacheEntry, findCacheEntry, invalidateAgyConversation, getProjectMemory, recordCacheEditTurn, DEFAULT_MAX_CONV_TURNS } from './context-cache.mjs';
import { resolveContextStatus, handleWarmupStream, handleClearCache } from './context-routes.mjs';
import { listProjects, createProject, deleteProject, setActiveProject } from './projects.mjs';
import { createProjectDocument, importProjectDocs, importProjectSettings, removeProjectItem, renameProject, renameProjectFile, matchProjectForDoc } from './projects-actions.mjs';
import { recordEditHistory } from './edit-history.mjs';
import { findMirrorByPath, incrementMirrorEditCount } from './mirror-manager.mjs';
import { handleExtraRoutes, refreshWatcherForActiveProject } from './extra-routes.mjs';

// @mod 2026-12-19 Strict local Host + Origin + optional BRIDGE_TOKEN validation & Buffer-safe body parser
function isAllowedHost(req) {
  const host = String(req?.headers?.host || '').trim();
  if (!host) return true;
  return /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(host);
}

function isAllowedOrigin(req) {
  const origin = String(req?.headers?.origin || '').trim();
  if (!origin) return true;
  if (/^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(origin)) return true;
  if (origin === 'null') {
    const ua = String(req?.headers?.['user-agent'] || '');
    return /Electron\//i.test(ua) || !/Mozilla\//i.test(ua);
  }
  return false;
}

function isAuthorizedToken(req, url) {
  const expected = process.env.WENSHU_BRIDGE_TOKEN || '';
  if (!expected) return true;
  const provided = String(
    req?.headers?.['x-wenshu-token'] ||
    url?.searchParams?.get('token') ||
    ''
  );
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function corsHeaders(req) {
  const origin = String(req?.headers?.origin || '').trim();
  if (origin && isAllowedOrigin(req)) {
    return { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' };
  }
  return {};
}

function sendJson(res, status, data, req = null) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...(req ? corsHeaders(req) : {}),
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > 2 * 1024 * 1024) {
        settled = true;
        req.destroy();
        reject(new Error('Body too large'));
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function writeSse(res, event, data) {
  if (res.writableEnded) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

// @mod 2026-12-19 Strip leading/trailing markdown code fences cleanly even mid-stream
function stripOuterFence(text) {
  const s = String(text || '');
  const trimmed = s.trim();
  const closed = trimmed.match(/^```[\w-]*\r?\n([\s\S]*?)\r?\n```$/);
  if (closed) return closed[1];
  const openOnly = s.match(/^\s*```[\w-]*\r?\n([\s\S]*)$/);
  if (openOnly) return openOnly[1].replace(/\r?\n```\s*$/, '');
  return s;
}

async function handleEditStream(req, res) {
  const body = await readJsonBody(req);
  const cfg = loadConfig();
  const selectedText = String(body.selectedText || '');
  const instruction = String(body.instruction || '').trim();
  const providerId = body.provider || cfg.defaultProvider || 'agy';
// @mod 2026-12-18
  const mode = String(body.mode || 'novel');
  const profile = getProfile(mode);
  const useContext = body.useContext !== false;
  const sourceApp = String(body.sourceApp || '');
  const windowTitle = String(body.windowTitle || '');
  const explicitFilePath = String(body.docPath || '').trim();
  const settingsDir = String(body.settingsDir || '').trim();
  const model = String(body.model || '').trim();

// @mod 2026-12-19 Allow empty selectedText -> automatic Cursor Creation Mode + include CORS on 400
  if (!instruction) {
    return sendJson(res, 400, { error: 'instruction 不能为空' }, req);
  }

  const session = createOrGetSession({
    sessionId: body.sessionId,
    originalText: selectedText,
    sourceApp,
  });

  // For follow-up refinement inside the same session, edit the latest revised text
  const baseText = body.refineFromLatest && session.turns.length > 0
    ? session.currentText
    : selectedText;
  const isCreateMode = !baseText.trim();

  const activeDoc = baseText.trim()
    ? locateActiveDocument({
        sourceApp,
        windowTitle,
        selectedText: session.originalText,
        explicitFilePath,
        workspaceDir: body.workspaceDir || cfg.workspaceDir,
      })
    : null;

// @mod 2026-12-19 Pass workspaceDir to locateActiveFileOnly
  const fallbackFile = activeDoc
    ? null
    : locateActiveFileOnly({
        sourceApp,
        windowTitle,
        explicitFilePath,
        workspaceDir: body.workspaceDir || cfg.workspaceDir,
      });
  const resolvedDocPath = activeDoc?.filePath || fallbackFile?.filePath || explicitFilePath || '';
  const mirrorHit = findMirrorByPath(resolvedDocPath);
  const memoryLookupPath = mirrorHit?.originPath || resolvedDocPath;
  const matchedProj = matchProjectForDoc(memoryLookupPath)?.project || null;
  const projectCustomPrompt = String(body.customPrompt || matchedProj?.customPrompt || '').trim();
  const resolvedDocName = mirrorHit?.originName || activeDoc?.fileName || fallbackFile?.fileName || windowTitle || sourceApp;
  const resolvedSettings = profile.usesSettings
    ? resolveSettingsRoot({
        settingsDir,
        workspaceDir: body.workspaceDir || cfg.workspaceDir,
        docPath: memoryLookupPath,
      })
    : '';

  let cachedEntry = null;
  if (useContext) {
    if (body.cacheKey) {
      cachedEntry = getCacheEntry(String(body.cacheKey));
    }
    if (!cachedEntry) {
      cachedEntry = findCacheEntry({
        mode,
        docPath: memoryLookupPath,
        docTitle: resolvedDocName,
        settingsRoot: resolvedSettings,
      }).entry;
    }
  }

  const maxConvTurns = Number(cfg.maxConvTurns) || DEFAULT_MAX_CONV_TURNS;
  const projMemKey = resolvedSettings || matchedProj?.id || '';
  const projMemEntry = useContext && projMemKey ? getProjectMemory(projMemKey) : null;
  const projectCoreMemory = projMemEntry?.coreMemory || '';
  const canReuseAgyConv = Boolean(
    useContext &&
    providerId === 'agy' &&
    cachedEntry?.agyConversationId &&
    (cachedEntry.editTurns || 0) < maxConvTurns &&
    (!model || !cachedEntry.agyModel || cachedEntry.agyModel === model)
  );
  const cachedDigest = useContext && cachedEntry?.digest ? cachedEntry.digest : '';

  const ctx = !canReuseAgyConv && !cachedDigest && !projectCoreMemory && profile.usesSettings
    ? loadWorkspaceContext(cfg, {
        useContext,
        workspaceOverride: body.workspaceDir || '',
      })
    : { text: '', filesLoaded: [] };

// @mod 2026-12-19
  let recentDocTail = '';
  if (isCreateMode && useContext && resolvedDocPath) {
    try {
      const rawDoc = readCreativeDocumentSync(resolvedDocPath);
      if (rawDoc) recentDocTail = rawDoc.trim().slice(-850);
    } catch {}
  }

  const buildPromptsForMode = (usePersistentConv) =>
    isCreateMode
      ? buildCreatePrompt({
          mode,
          instruction,
          customPrompt: projectCustomPrompt,
          contextText: ctx.text,
          projectCoreMemory,
          cachedDigest,
          usingPersistentConversation: usePersistentConv,
          recentDocTail,
          activeFileName: resolvedDocName,
          sourceApp,
        })
      : buildEditPrompt({
          mode,
          selectedText: baseText,
          instruction,
          customPrompt: projectCustomPrompt,
          contextText: ctx.text,
          projectCoreMemory,
          cachedDigest,
          usingPersistentConversation: usePersistentConv,
          beforeText: useContext && activeDoc ? activeDoc.beforeText : '',
          afterText: useContext && activeDoc ? activeDoc.afterText : '',
          activeFileName: activeDoc ? activeDoc.fileName : '',
          history: session.turns,
          sourceApp,
        });

  const prompts = buildPromptsForMode(canReuseAgyConv);

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    ...corsHeaders(req),
  });

  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  writeSse(res, 'meta', {
    sessionId: session.id,
    action: isCreateMode ? 'create' : 'edit',
    mode,
    provider: providerId,
    model: model || cfg.providers?.[providerId]?.model || '',
    baseText,
    originalText: session.originalText,
    filesLoaded: ctx.filesLoaded,
    cacheUsed: canReuseAgyConv ? 'agy-conversation' : cachedDigest ? 'digest' : 'none',
    cacheInfo: cachedEntry
      ? {
          cacheKey: cachedEntry.cacheKey,
          docName: cachedEntry.docName,
          settingsFileCount: cachedEntry.settingsFileCount || 0,
        }
      : null,
    activeDoc: activeDoc
      ? {
          filePath: activeDoc.filePath,
          fileName: activeDoc.fileName,
          unique: activeDoc.unique,
          hasSurrounding: Boolean(activeDoc.beforeText || activeDoc.afterText),
        }
      : null,
  });

  let fullText = '';
  let lastDiffAt = 0;
  let lastDiffCache = [];
  const runOnce = (useConv, promptPack) =>
    executeProvider({
      providerId,
      cfg,
      model,
      conversationId: useConv ? cachedEntry.agyConversationId : '',
      selectedText: baseText,
      instruction,
      prompts: promptPack,
      workspaceDir: body.workspaceDir || cfg.workspaceDir,
      signal: controller.signal,
      onStatus: (text) => writeSse(res, 'status', { text }),
      onDelta: (chunk) => {
        fullText += chunk;
        const cleanSoFar = stripOuterFence(fullText);
        const now = Date.now();
        if (isCreateMode) {
          lastDiffCache = [];
        } else if (now - lastDiffAt >= 65 || lastDiffCache.length === 0) {
          lastDiffAt = now;
          lastDiffCache = computeDiff(baseText, cleanSoFar);
        }
        writeSse(res, 'delta', {
          chunk,
          fullText: cleanSoFar,
          diff: lastDiffCache,
        });
      },
    });

  let fellBackToDigest = false;
  try {
    let finalRaw;
    try {
      finalRaw = await runOnce(canReuseAgyConv, prompts);
    } catch (firstErr) {
      if (canReuseAgyConv && cachedDigest && !fullText && !controller.signal.aborted) {
        fellBackToDigest = true;
        invalidateAgyConversation(cachedEntry.cacheKey);
        writeSse(res, 'status', { text: '原会话已过期，自动切换至已缓存的理解档案继续改写…' });
        finalRaw = await runOnce(false, buildPromptsForMode(false));
      } else {
        throw firstErr;
      }
    }

    const finalText = stripOuterFence(finalRaw || fullText).trim();
    appendTurn(session.id, {
      instruction,
      inputText: baseText,
      outputText: finalText,
      provider: providerId,
    });

    if (canReuseAgyConv && !fellBackToDigest && cachedEntry?.cacheKey) {
      recordCacheEditTurn(cachedEntry.cacheKey, maxConvTurns);
    }

    writeSse(res, 'done', {
      sessionId: session.id,
      baseText,
      originalText: session.originalText,
      finalText,
      diff: computeDiff(baseText, finalText),
      diffVsOriginal: computeDiff(session.originalText, finalText),
      turnCount: session.turns.length,
    });
  } catch (err) {
    writeSse(res, 'error', { message: err?.message || String(err) });
  } finally {
    if (!res.writableEnded) res.end();
  }
}

// @mod 2026-12-19 Enforce Host/Origin/Token + consistently emit CORS headers on ALL routes
export function createBridgeServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (!isAllowedHost(req)) {
      return sendJson(res, 403, { error: 'Forbidden host' });
    }
    if (!isAllowedOrigin(req)) {
      return sendJson(res, 403, { error: 'Forbidden origin' });
    }
    const send = (r, st, data) => sendJson(r, st, data, req);

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        ...corsHeaders(req),
        'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-Wenshu-Token',
      });
      return res.end();
    }

    if (url.pathname !== '/api/health' && !isAuthorizedToken(req, url)) {
      return send(res, 401, { error: 'Unauthorized bridge token' });
    }

    try {
      if (req.method === 'GET' && url.pathname === '/api/health') {
        const cfg = loadConfig();
        const proxy = await resolveProxy({ cfg });
        return send(res, 200, {
          ok: true,
          version: '0.1.0',
          defaultProvider: cfg.defaultProvider,
          tokenRequired: Boolean(process.env.WENSHU_BRIDGE_TOKEN),
          proxy,
          providers: probeAllProviders(cfg),
        });
      }
      if (req.method === 'GET' && url.pathname === '/api/config') {
        const cfg = loadConfig();
        return send(res, 200, {
          config: sanitizeConfigForClient(cfg),
          providersStatus: probeAllProviders(cfg),
          profiles: listProfilesForClient(),
        });
      }
      if (req.method === 'PUT' && url.pathname === '/api/config') {
        const patch = await readJsonBody(req);
        const updated = saveConfig(patch);
        return send(res, 200, {
          config: sanitizeConfigForClient(updated),
          providersStatus: probeAllProviders(updated),
        });
      }
      if (req.method === 'GET' && url.pathname === '/api/sessions') {
        return send(res, 200, { sessions: listSessions() });
      }
      if (req.method === 'GET' && url.pathname.startsWith('/api/sessions/')) {
        const id = url.pathname.slice('/api/sessions/'.length);
        const s = getSession(id);
        return s ? send(res, 200, s) : send(res, 404, { error: 'Not found' });
      }
      if (req.method === 'POST' && url.pathname === '/api/edit/stream') {
        return await handleEditStream(req, res);
      }
      if (req.method === 'POST' && url.pathname === '/api/context/status') {
        const body = await readJsonBody(req);
        const cfg = loadConfig();
        return send(res, 200, resolveContextStatus(body, cfg));
      }
      if (req.method === 'POST' && url.pathname === '/api/context/warmup') {
        const body = await readJsonBody(req);
        const cfg = loadConfig();
        return await handleWarmupStream({ req, res, body, cfg, writeSse, corsHeaders });
      }
      if (req.method === 'POST' && url.pathname === '/api/context/clear') {
        const body = await readJsonBody(req);
        return send(res, 200, handleClearCache(body));
      }
      if (req.method === 'GET' && url.pathname === '/api/projects') {
        return send(res, 200, listProjects());
      }
      if (req.method === 'POST' && url.pathname === '/api/projects') {
        const body = await readJsonBody(req);
        const created = createProject(body);
        refreshWatcherForActiveProject();
        return send(res, 200, { project: created, ...listProjects() });
      }
      if (req.method === 'POST' && url.pathname === '/api/projects/active') {
        const body = await readJsonBody(req);
        const out = setActiveProject(body.projectId);
        refreshWatcherForActiveProject();
        return send(res, 200, out);
      }
      if (req.method === 'POST' && url.pathname === '/api/projects/delete') {
        const body = await readJsonBody(req);
        return send(res, 200, deleteProject(body.projectId));
      }
      if (req.method === 'POST' && url.pathname === '/api/projects/docs/create') {
        const body = await readJsonBody(req);
        return send(res, 200, createProjectDocument(body));
      }
      if (req.method === 'POST' && url.pathname === '/api/projects/docs/import') {
        const body = await readJsonBody(req);
        return send(res, 200, { project: importProjectDocs(body) });
      }
      if (req.method === 'POST' && url.pathname === '/api/projects/settings/import') {
        const body = await readJsonBody(req);
        return send(res, 200, { project: importProjectSettings(body) });
      }
      if (req.method === 'POST' && url.pathname === '/api/projects/items/remove') {
        const body = await readJsonBody(req);
        return send(res, 200, { project: removeProjectItem(body) });
      }
      if (req.method === 'POST' && url.pathname === '/api/projects/rename') {
        const body = await readJsonBody(req);
        return send(res, 200, { project: renameProject(body), ...listProjects() });
      }
      if (req.method === 'POST' && url.pathname === '/api/projects/items/rename') {
        const body = await readJsonBody(req);
        return send(res, 200, renameProjectFile(body));
      }
      if (req.method === 'POST' && url.pathname === '/api/doc/locate') {
        const body = await readJsonBody(req);
        const cfg = loadConfig();
        const found = locateActiveDocument({
          sourceApp: body.sourceApp,
          windowTitle: body.windowTitle,
          selectedText: body.selectedText,
          workspaceDir: body.workspaceDir || cfg.workspaceDir,
        });
        return send(res, 200, { found });
      }
      if (req.method === 'POST' && url.pathname === '/api/doc/replace') {
        const body = await readJsonBody(req);
        const result = replaceInDocumentExact({
          filePath: body.filePath,
          originalText: body.originalText,
          newText: body.newText,
        });
        if (result.ok) {
          const mir = findMirrorByPath(result.filePath);
          const lookupPath = mir?.originPath || result.filePath;
          const matched = matchProjectForDoc(lookupPath);
          if (mir) incrementMirrorEditCount(mir.id);
          const hist = recordEditHistory({
            filePath: result.filePath,
            fileName: result.fileName,
            projectId: body.projectId || mir?.projectId || matched?.project?.id || '',
            instruction: body.instruction || 'AI 实时改稿替换',
            provider: body.provider || '',
            model: body.model || '',
            originalText: body.originalText,
            newText: body.newText,
            beforeContent: result.beforeContent,
            kind: mir ? 'mirror-edit' : 'ai-edit',
            mirrorId: mir?.id || '',
            originPath: mir?.originPath || '',
          });
          const { beforeContent: _omit, ...publicRes } = result;
          return send(res, 200, { ...publicRes, historyId: hist.id, isMirror: Boolean(mir) });
        }
        return send(res, 200, result);
      }
      if (req.method === 'POST' && url.pathname === '/api/doc/undo') {
        const body = await readJsonBody(req);
        const result = undoDocumentReplace(body.undoId);
        return send(res, 200, result);
      }
      if (await handleExtraRoutes({ req, res, url, readJsonBody, sendJson: send, writeSse, corsHeaders })) {
        return;
      }
      return send(res, 404, { error: 'Route not found' });
    } catch (err) {
      if (!res.headersSent) {
        return send(res, 500, { error: err?.message || String(err) });
      }
      if (!res.writableEnded) {
        try { writeSse(res, 'error', { message: err?.message || String(err) }); } catch {}
        try { res.end(); } catch {}
      }
    }
  });
}

const isMain = process.argv[1] && pathEqual(fileURLToPath(import.meta.url), process.argv[1]);
function pathEqual(a, b) {
  return a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();
}

if (isMain) {
  const cfg = loadConfig();
  const server = createBridgeServer();
  server.listen(cfg.port || 18923, cfg.host || '127.0.0.1', () => {
    console.log(`[Bridge] Listening at http://${cfg.host || '127.0.0.1'}:${cfg.port || 18923}`);
  });
}
