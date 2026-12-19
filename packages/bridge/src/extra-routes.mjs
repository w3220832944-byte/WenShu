// @updated 2026-12-19
import path from 'node:path';
import { loadConfig } from './config.mjs';
import { getProjectById, listProjects } from './projects.mjs';
import {
  unbindSettingsDir,
  updateDocMeta,
  createProjectFolder,
  batchRemoveProjectItems,
  syncProjectFiles,
  updateProjectPrompt,
} from './projects-actions.mjs';
import { getDocumentPreview, searchProjectDocuments } from './doc-meta.mjs';
import { listEditHistory, recordEditHistory, rollbackHistoryEntry, deleteHistoryEntry } from './edit-history.mjs';
import { attachEventsClient, syncWatchedDirs } from './file-watcher.mjs';
import { loadCustomTemplates, upsertCustomTemplate, deleteCustomTemplate } from './templates.mjs';
import { listProfilesForClient } from './profiles.mjs';
import { testProviderConnection } from './provider-test.mjs';
import { handleAuditStream } from './audit-routes.mjs';
import { handleCompactCaches, handleCompressSettingsStream } from './context-routes.mjs';
import { openOrCreateMirror, listMirrors, getMirrorDiff, commitMirror, discardMirror } from './mirror-manager.mjs';
import { checkPaperFormat, autoFixPaperFormat } from './paper-format.mjs';
import { listPlugins, savePlugin, togglePlugin, deletePlugin, runPluginOnDoc, PLUGINS_DIR } from './plugin-manager.mjs';
import { handleGeneratePluginStream } from './plugin-ai.mjs';
import { buildProjectPromptGeneratorPrompts } from './prompt-builder.mjs';
import { executeProvider } from './adapters/registry.mjs';
// @mod 2026-12-19 Desktop pet manager routes + open-source repository credits
import { listPets, importPetFromFiles, importPetFromFolder, deleteCustomPet, servePetAsset, PET_POSES, PET_OPEN_SOURCE_CREDITS } from './pets.mjs';

// @mod 2026-12-19 Watch extraDocs/extraSettings parent dirs too + forward strict CORS headers
function collectProjectWatchDirs(proj) {
  const dirs = [];
  if (proj?.docsDir) dirs.push(proj.docsDir);
  if (proj?.settingsDir) dirs.push(proj.settingsDir);
  for (const fp of proj?.extraDocs || []) {
    if (fp) dirs.push(path.dirname(fp));
  }
  for (const fp of proj?.extraSettings || []) {
    if (fp) dirs.push(path.dirname(fp));
  }
  return dirs;
}

export function refreshWatcherForActiveProject() {
  const { activeProjectId, projects } = listProjects();
  const active = projects.find((p) => p.id === activeProjectId) || projects[0];
  syncWatchedDirs(collectProjectWatchDirs(active));
}

export async function handleExtraRoutes({ req, res, url, readJsonBody, sendJson, writeSse, corsHeaders }) {
  const p = url.pathname;
  const m = req.method;
  const hdrs = typeof corsHeaders === 'function' ? corsHeaders(req) : {};

  if (m === 'GET' && p === '/api/projects/events') {
    const { activeProjectId, projects } = listProjects();
    const active = projects.find((x) => x.id === activeProjectId) || projects[0];
    attachEventsClient(req, res, collectProjectWatchDirs(active), hdrs);
    return true;
  }

  if (m === 'POST' && p === '/api/doc/preview') {
    const body = await readJsonBody(req);
    const data = await getDocumentPreview(body.filePath, { maxChars: body.maxChars || 16000 });
    sendJson(res, data.ok ? 200 : 404, data);
    return true;
  }

  if (m === 'POST' && p === '/api/projects/search') {
    const body = await readJsonBody(req);
    const proj = getProjectById(body.projectId);
    const data = await searchProjectDocuments(proj, body.query, { scope: body.scope || 'all' });
    sendJson(res, 200, data);
    return true;
  }

  if (m === 'POST' && p === '/api/projects/doc-meta') {
    const body = await readJsonBody(req);
    sendJson(res, 200, { project: updateDocMeta(body) });
    return true;
  }

  if (m === 'POST' && p === '/api/projects/folders/create') {
    const body = await readJsonBody(req);
    sendJson(res, 200, createProjectFolder(body));
    return true;
  }

  if (m === 'POST' && p === '/api/projects/items/batch-remove') {
    const body = await readJsonBody(req);
    sendJson(res, 200, { project: batchRemoveProjectItems(body) });
    return true;
  }

  if (m === 'POST' && p === '/api/projects/settings/unbind') {
    const body = await readJsonBody(req);
    const project = unbindSettingsDir(body);
    refreshWatcherForActiveProject();
    sendJson(res, 200, { project });
    return true;
  }

  if (m === 'POST' && p === '/api/projects/sync') {
    const body = await readJsonBody(req);
    const synced = syncProjectFiles({ projectId: body.projectId || '' });
    refreshWatcherForActiveProject();
    sendJson(res, 200, synced);
    return true;
  }

  if (m === 'POST' && p === '/api/projects/prompt') {
    const body = await readJsonBody(req);
    sendJson(res, 200, { project: updateProjectPrompt(body) });
    return true;
  }

  if (m === 'GET' && p === '/api/history') {
    const projectId = url.searchParams.get('projectId') || '';
    const filePath = url.searchParams.get('filePath') || '';
    const limit = Number(url.searchParams.get('limit') || 60);
    sendJson(res, 200, { entries: listEditHistory({ projectId, filePath, limit }) });
    return true;
  }

  if (m === 'POST' && p === '/api/history/rollback') {
    const body = await readJsonBody(req);
    sendJson(res, 200, rollbackHistoryEntry(body.historyId));
    return true;
  }

  if (m === 'POST' && p === '/api/history/delete') {
    const body = await readJsonBody(req);
    sendJson(res, 200, deleteHistoryEntry(body.historyId));
    return true;
  }

  // @mod 2026-12-19 Record cursor-insert history entries cleanly
  if (m === 'POST' && p === '/api/history/record') {
    const body = await readJsonBody(req);
    const entry = recordEditHistory({
      filePath: body.filePath || '',
      fileName: body.fileName || '',
      projectId: body.projectId || '',
      instruction: body.instruction || 'AI 光标处创作插入',
      provider: body.provider || '',
      model: body.model || '',
      originalText: body.originalText || '',
      newText: body.newText || '',
      beforeContent: body.beforeContent ?? null,
      kind: body.kind || 'ai-insert',
    });
    sendJson(res, 200, { ok: true, entry });
    return true;
  }

  if (m === 'GET' && p === '/api/templates') {
    sendJson(res, 200, { customTemplates: loadCustomTemplates(), profiles: listProfilesForClient() });
    return true;
  }

  if (m === 'POST' && p === '/api/templates') {
    const body = await readJsonBody(req);
    const tpl = upsertCustomTemplate(body);
    sendJson(res, 200, { template: tpl, profiles: listProfilesForClient() });
    return true;
  }

  if (m === 'POST' && p === '/api/templates/delete') {
    const body = await readJsonBody(req);
    sendJson(res, 200, { ...deleteCustomTemplate(body.id), profiles: listProfilesForClient() });
    return true;
  }

  if (m === 'POST' && p === '/api/providers/test') {
    const body = await readJsonBody(req);
    const result = await testProviderConnection({
      providerId: body.providerId,
      cfg: loadConfig(),
      override: body.override || {},
    });
    sendJson(res, 200, result);
    return true;
  }

  if (m === 'POST' && p === '/api/context/audit') {
    const body = await readJsonBody(req);
    await handleAuditStream({ req, res, body, cfg: loadConfig(), writeSse, corsHeaders });
    return true;
  }

  if (m === 'POST' && p === '/api/context/compact') {
    sendJson(res, 200, handleCompactCaches());
    return true;
  }

  if (m === 'POST' && p === '/api/context/compress-settings') {
    const body = await readJsonBody(req);
    await handleCompressSettingsStream({ req, res, body, cfg: loadConfig(), writeSse, corsHeaders });
    return true;
  }

  if (m === 'GET' && p === '/api/mirrors') {
    const projectId = url.searchParams.get('projectId') || '';
    const status = url.searchParams.get('status') || 'active';
    sendJson(res, 200, { mirrors: listMirrors({ projectId, status }) });
    return true;
  }

  if (m === 'POST' && p === '/api/mirrors/open') {
    const body = await readJsonBody(req);
    sendJson(res, 200, openOrCreateMirror(body));
    return true;
  }

  if (m === 'POST' && p === '/api/mirrors/diff') {
    const body = await readJsonBody(req);
    sendJson(res, 200, getMirrorDiff(body.mirrorId));
    return true;
  }

  if (m === 'POST' && p === '/api/mirrors/commit') {
    const body = await readJsonBody(req);
    sendJson(res, 200, commitMirror(body.mirrorId, { force: Boolean(body.force) }));
    return true;
  }

  if (m === 'POST' && p === '/api/mirrors/discard') {
    const body = await readJsonBody(req);
    sendJson(res, 200, discardMirror(body.mirrorId));
    return true;
  }

  if (m === 'POST' && p === '/api/paper/format-check') {
    const body = await readJsonBody(req);
    sendJson(res, 200, await checkPaperFormat(body.filePath));
    return true;
  }

  if (m === 'POST' && p === '/api/paper/format-fix') {
    const body = await readJsonBody(req);
    sendJson(res, 200, await autoFixPaperFormat({ projectId: body.projectId, filePath: body.filePath }));
    return true;
  }

  if (m === 'GET' && p === '/api/plugins') {
    sendJson(res, 200, { plugins: listPlugins(), pluginsDir: PLUGINS_DIR });
    return true;
  }

  if (m === 'POST' && p === '/api/plugins/save') {
    const body = await readJsonBody(req);
    sendJson(res, 200, { ok: true, plugin: savePlugin(body) });
    return true;
  }

  if (m === 'POST' && p === '/api/plugins/toggle') {
    const body = await readJsonBody(req);
    sendJson(res, 200, togglePlugin(body.id, body.enabled));
    return true;
  }

  if (m === 'POST' && p === '/api/plugins/delete') {
    const body = await readJsonBody(req);
    sendJson(res, 200, deletePlugin(body.id));
    return true;
  }

  if (m === 'POST' && p === '/api/plugins/run') {
    const body = await readJsonBody(req);
    sendJson(res, 200, await runPluginOnDoc(body));
    return true;
  }

  if (m === 'POST' && p === '/api/plugins/generate') {
    const body = await readJsonBody(req);
    await handleGeneratePluginStream({ req, res, body, cfg: loadConfig(), writeSse, corsHeaders });
    return true;
  }

// @mod 2026-12-19 AI-assisted project prompt generator (SSE) with strict CORS
  if (m === 'POST' && p === '/api/prompts/generate') {
    const body = await readJsonBody(req);
    const cfg = loadConfig();
    const description = String(body.description || '').trim();
    const projectName = String(body.projectName || '').trim();
    const existingPrompt = String(body.existingPrompt || '').trim();
    if (!description && !projectName && !existingPrompt) {
      sendJson(res, 400, { error: '请先输入项目名称或项目描述' });
      return true;
    }
    const prompts = buildProjectPromptGeneratorPrompts({
      projectName,
      projectType: body.projectType || 'other',
      description,
      existingPrompt,
    });
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      ...hdrs,
    });
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    let acc = '';
    try {
      const finalRaw = await executeProvider({
        providerId: body.provider || cfg.defaultProvider,
        cfg,
        model: body.model || '',
        selectedText: '',
        instruction: description || projectName || existingPrompt,
        prompts,
        workspaceDir: cfg.workspaceDir,
        signal: controller.signal,
        onStatus: (text) => writeSse(res, 'status', { text }),
        onDelta: (chunk) => {
          acc += chunk;
          const clean = acc.replace(/^```[\w-]*\s*\n?/i, '').replace(/\n?```\s*$/i, '').trimStart();
          writeSse(res, 'delta', { chunk, fullText: clean });
        },
      });
      const finalText = String(finalRaw || acc)
        .replace(/^```[\w-]*\s*\n?/i, '')
        .replace(/\n?```\s*$/i, '')
        .trim();
      writeSse(res, 'done', { prompt: finalText });
    } catch (err) {
      writeSse(res, 'error', { message: err?.message || String(err) });
    } finally {
      if (!res.writableEnded) res.end();
    }
    return true;
  }

// @mod 2026-12-19 Desktop pet routes (list + open-source GitHub credits, custom file/folder import, delete, safe asset stream)
  if (m === 'GET' && p === '/api/pets') {
    const cfg = loadConfig();
    sendJson(res, 200, {
      pets: listPets(),
      poses: PET_POSES,
      credits: PET_OPEN_SOURCE_CREDITS,
      activePetId: String(cfg.activePetId || 'deepseek'),
      overlayStyle: cfg.overlayStyle === 'pet' ? 'pet' : 'classic',
      petSize: Math.max(96, Math.min(220, Number(cfg.petSize) || 144)),
      petBubbleWidth: Math.max(320, Math.min(720, Number(cfg.petBubbleWidth) || 400)),
      petBubbleHeight: Math.max(210, Math.min(680, Number(cfg.petBubbleHeight) || 276)),
      petAutoSwitchByProvider: cfg.petAutoSwitchByProvider === true,
    });
    return true;
  }

  if (m === 'POST' && p === '/api/pets/import-files') {
    const body = await readJsonBody(req);
    const out = importPetFromFiles(body);
    sendJson(res, 200, { ...out, pets: listPets() });
    return true;
  }

  if (m === 'POST' && p === '/api/pets/import-folder') {
    const body = await readJsonBody(req);
    const out = importPetFromFolder(body);
    sendJson(res, 200, { ...out, pets: listPets() });
    return true;
  }

  if (m === 'POST' && p === '/api/pets/delete') {
    const body = await readJsonBody(req);
    const out = deleteCustomPet(body.id);
    sendJson(res, out.ok ? 200 : 400, { ...out, pets: listPets() });
    return true;
  }

  if (m === 'GET' && p.startsWith('/api/pets/asset/')) {
    const parts = p.slice('/api/pets/asset/'.length).split('/');
    if (parts.length === 3) {
      const scope = decodeURIComponent(parts[0]);
      const petId = decodeURIComponent(parts[1]);
      const fileName = decodeURIComponent(parts[2]);
      servePetAsset(req, res, scope, petId, fileName, hdrs);
      return true;
    }
    sendJson(res, 404, { error: 'Invalid pet asset path' });
    return true;
  }

  return false;
}
