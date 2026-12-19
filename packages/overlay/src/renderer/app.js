// @updated 2026-12-19
const $ = (id) => document.getElementById(id);

// @mod 2026-12-19 Add bridgeToken & helper for authenticated local Bridge requests
const state = {
  bridgeUrl: 'http://127.0.0.1:18923',
  bridgeToken: '',
  providersStatus: {},
  presets: [],
  sessionId: null,
  sourceApp: '就绪',
  windowTitle: '',
  originalCapturedText: '',
  activeDoc: null,
  lastUndoId: null,
  hasTarget: false,
  canReplace: false,
  sessionIsCreate: false,
  refineMode: false,
  viewMode: 'diff', // 'diff' | 'clean'
  streaming: false,
  abortCtrl: null,
  latestDiff: [],
  latestText: '',
  liveSyncEnabled: false,
  hotkey: 'Alt+Q',
};

// @mod 2026-12-19
function syncComposeModeUI() {
  const hasSource = Boolean($('source-text').value.trim());
  const isCreate = !hasSource;
  const lbl = $('source-mode-label');
  if (lbl) lbl.textContent = isCreate ? '✨ 光标处创作模式' : '选中原文';
  if (!state.streaming) {
    $('btn-run').textContent = isCreate ? '✨ 创作' : '改写';
  }
  if (!state.refineMode) {
    $('instruction-input').placeholder = isCreate
      ? '未选中文字 · 直接输入创作要求，AI 将在光标处生成新段落（Enter 发送）…'
      : '输入你的修改要求（Enter 立即流式改写，Shift+Enter 换行）…';
  }
  ctxCtrl?.setCreatePresetsMode?.(isCreate);
}

function updateLiveSyncUi(enabled) {
  state.liveSyncEnabled = Boolean(enabled);
  const btn = $('btn-live-sync');
  if (btn) {
    btn.classList.toggle('on', state.liveSyncEnabled);
    btn.textContent = state.liveSyncEnabled ? '⚡ 实时划词: 开' : '⚡ 实时划词: 关';
  }
  const src = $('source-text');
  if (src) {
    src.placeholder = state.liveSyncEnabled
      ? '划选文字即实时填入改写；不选字直接下方输入要求则自动在光标处创作…'
      : `选中文字按 ${state.hotkey || 'Alt+Q'} 改写；留空直接下方输入要求则自动在光标处创作…`;
  }
}

// @mod 2026-12-19 Full attribute-safe HTML escaping
function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function updateCharCount() {
  const len = $('source-text').value.length;
  $('char-count').textContent = len ? `（${len} 字）` : '';
}

// @mod 2026-12-19 Notify desktop pet host on provider switch
function updateProviderBanner() {
  const pid = $('provider-select').value;
  $('model-select').classList.toggle('hidden', pid !== 'agy');
  window.petHost?.onProviderChange?.(pid, state.providersCfg?.[pid] || null);
  const info = state.providersStatus[pid];
  const banner = $('provider-banner');
  if (!info || info.available) {
    banner.classList.add('hidden');
    return;
  }
  $('provider-banner-text').textContent = info.hint || `${pid} 尚未就绪`;
  $('btn-copy-install').classList.toggle('hidden', pid !== 'agy');
  banner.classList.remove('hidden');
}

// @mod 2026-12-19 Sticky-bottom scroll so user can scroll up while streaming
function renderOutput() {
  const box = $('diff-output');
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 48;
  if (!state.latestText && state.latestDiff.length === 0) {
    box.innerHTML = '<div class="placeholder">提交修改要求后，这里会逐字实时展示改写过程与红绿差异…</div>';
    return;
  }
  const cursor = state.streaming ? '<span class="cursor-blink"></span>' : '';
  if (state.viewMode === 'clean') {
    box.innerHTML = escapeHtml(state.latestText) + cursor;
  } else {
    const html = state.latestDiff
      .map((op) => {
        if (op.type === 'del') return `<span class="diff-del">${escapeHtml(op.text)}</span>`;
        if (op.type === 'add') return `<span class="diff-add">${escapeHtml(op.text)}</span>`;
        return escapeHtml(op.text);
      })
      .join('');
    box.innerHTML = html + cursor;
  }
  if (nearBottom) box.scrollTop = box.scrollHeight;
}

// @mod 2026-12-19
function setActionState({ streaming, hasResult }) {
  state.streaming = streaming;
  $('btn-run').classList.toggle('hidden', streaming);
  $('btn-stop').classList.toggle('hidden', !streaming);
  $('btn-accept').disabled = streaming || !hasResult;
  $('btn-refine').disabled = streaming || !hasResult;
  $('btn-copy').disabled = streaming || !hasResult;
  if (state.sessionIsCreate) {
    $('btn-accept').textContent = state.hasTarget ? '✓ 插入光标处' : '✓ 复制并关闭';
  } else {
    $('btn-accept').textContent = state.canReplace ? '✓ 接受替换' : '✓ 复制并关闭';
  }
}

// @mod 2026-12-18
let ctxCtrl = null;

function bridgeHeaders(extra = {}) {
  return state.bridgeToken ? { 'X-Wenshu-Token': state.bridgeToken, ...extra } : { ...extra };
}

async function refreshConfig() {
  try {
    const res = await fetch(`${state.bridgeUrl}/api/config`, { headers: bridgeHeaders() });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    $('health-dot').classList.remove('offline');
    state.providersStatus = data.providersStatus || {};
    state.presets = data.config.presets || [];
    if (data.config.hotkey) state.hotkey = data.config.hotkey;
    if (!state._liveInitDone) {
      state._liveInitDone = true;
      updateLiveSyncUi(data.config.overlayTriggerMode === 'auto-dock' && data.config.liveSelectionSync !== false);
    }

    const sel = $('provider-select');
    const prev = sel.value;
    sel.innerHTML = '';
    for (const [id, p] of Object.entries(data.config.providers || {})) {
      const st = state.providersStatus[id];
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = `${st?.available ? '●' : '○'} ${p.label || id}`;
      sel.appendChild(opt);
    }
    sel.value = prev && data.config.providers?.[prev] ? prev : data.config.defaultProvider;
    const agyModel = data.config.providers?.agy?.model;
    if (!state._modelInitDone && agyModel) {
      state._modelInitDone = true;
      const msel = $('model-select');
      if (msel && !Array.from(msel.options).some((o) => o.value === agyModel)) {
        const opt = document.createElement('option');
        opt.value = agyModel;
        opt.textContent = agyModel;
        msel.appendChild(opt);
      }
      if (msel) msel.value = agyModel;
    }
    state.providersCfg = data.config.providers || {};
    updateProviderBanner();
    ctxCtrl?.setProfiles(data.profiles || []);
  } catch {
    $('health-dot').classList.add('offline');
    $('stream-status').textContent = '本地引擎未连接';
  }
}

// @mod 2026-12-19 Auto-switch between Rewrite Mode and Cursor Creation Mode
async function runStreamEdit() {
  const selectedText = $('source-text').value;
  const instruction = $('instruction-input').value.trim();
  if (!instruction) {
    $('stream-status').textContent = selectedText.trim() ? '请输入修改要求' : '请输入想在此处创作的内容要求';
    $('instruction-input').focus();
    return;
  }

  const isCreateTurn = !state.refineMode && !selectedText.trim();
  if (!state.refineMode) {
    state.sessionIsCreate = isCreateTurn;
  }
  // Show clean prose during first-turn creation (no glaring all-green diff), Diff when editing/refining
  state.viewMode = isCreateTurn ? 'clean' : 'diff';
  $('tab-diff').classList.toggle('active', state.viewMode === 'diff');
  $('tab-clean').classList.toggle('active', state.viewMode === 'clean');

  state.abortCtrl?.abort();
  state.abortCtrl = new AbortController();
  state.latestText = '';
  state.latestDiff = [];
  setActionState({ streaming: true, hasResult: false });

  // Auto warm-up on first edit for this doc+mode so AI understands the full text & settings
  if (!state.refineMode && ctxCtrl) {
    const warmOk = await ctxCtrl.ensureWarmedUpIfAuto(state.abortCtrl.signal);
    if (warmOk === false || state.abortCtrl.signal.aborted) {
      setActionState({ streaming: false, hasResult: Boolean(state.latestText) });
      return;
    }
  }
  const ctxParams = ctxCtrl ? ctxCtrl.getEditParams() : {};

  $('stream-status').textContent = '正在连接引擎…';
  window.petHost?.onState?.('thinking', { statusText: '正在思考怎么改更出彩…' });
  renderOutput();

  let sawDoneOrErr = false;
  let sawFirstDelta = false;
  try {
    const res = await fetch(`${state.bridgeUrl}/api/edit/stream`, {
      method: 'POST',
      headers: bridgeHeaders({ 'Content-Type': 'application/json' }),
      signal: state.abortCtrl.signal,
// @mod 2026-12-18
      body: JSON.stringify({
        sessionId: state.refineMode ? state.sessionId : undefined,
        selectedText,
        instruction,
        provider: $('provider-select').value,
        model: $('provider-select').value === 'agy' ? $('model-select').value : '',
        useContext: $('context-toggle').checked,
        sourceApp: state.sourceApp,
        windowTitle: state.windowTitle,
        refineFromLatest: state.refineMode,
        ...ctxParams,
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      throw new Error(err.error || `HTTP ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf8');
    let buf = '';
    let currentEvent = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const blocks = buf.split('\n\n');
      buf = blocks.pop() || '';

      for (const block of blocks) {
        let evName = '';
        let dataLine = '';
        for (const line of block.split(/\r?\n/)) {
          if (line.startsWith('event:')) evName = line.slice(6).trim();
          if (line.startsWith('data:')) dataLine += line.slice(5).trim();
        }
        if (!dataLine) continue;
        currentEvent = evName || currentEvent;
        const payload = JSON.parse(dataLine);

// @mod 2026-12-18
        if (currentEvent === 'meta') {
          state.sessionId = payload.sessionId;
          state.activeDoc = payload.activeDoc || null;
          const notes = [];
          if (payload.cacheUsed === 'agy-conversation') {
            notes.push('⚡ 复用记忆会话(免重读)');
          } else if (payload.cacheUsed === 'digest') {
            notes.push('🧠 已挂理解缓存');
          }
          if (payload.activeDoc?.hasSurrounding) notes.push(`前后文(${payload.activeDoc.fileName})`);
          if (payload.filesLoaded?.length) notes.push(`${payload.filesLoaded.length}份设定`);
          const verb = payload.action === 'create' ? '✨ 光标处创作中' : '流式改写中';
          $('stream-status').textContent = `${verb}${notes.length ? ' · ' + notes.join(' · ') : ''}`;
        } else if (currentEvent === 'status') {
          $('stream-status').textContent = payload.text;
        } else if (currentEvent === 'delta') {
          if (!sawFirstDelta) {
            sawFirstDelta = true;
            window.petHost?.onState?.('writing', {
              statusText: state.sessionIsCreate ? '正在奋笔疾书创作中…' : '正在忙碌改稿中…',
            });
          }
          state.latestText = payload.fullText;
          state.latestDiff = payload.diff || [];
          renderOutput();
        } else if (currentEvent === 'done') {
          sawDoneOrErr = true;
          state.sessionId = payload.sessionId;
          state.latestText = payload.finalText;
          state.latestDiff = payload.diff || [];
          state.refineMode = false;
          $('turn-badge').textContent = `第 ${payload.turnCount} 版`;
          $('turn-badge').classList.remove('hidden');
          $('stream-status').textContent = state.sessionIsCreate
            ? '✓ 创作完成，可一键插入光标处或继续追改'
            : '✓ 改写完成，可接受或继续追改';
          window.petHost?.onState?.('happy', {
            statusText: state.sessionIsCreate ? '创作完成啦！' : '改好啦，快看看~',
          });
          setActionState({ streaming: false, hasResult: Boolean(state.latestText) });
          renderOutput();
        } else if (currentEvent === 'error') {
          sawDoneOrErr = true;
          throw new Error(payload.message || '引擎返回错误');
        }
      }
    }
    if (!sawDoneOrErr) {
      $('stream-status').textContent = state.latestText ? '⚠ 连接提前断开，请检查结果是否完整' : '⚠ 连接意外断开，请重试';
      window.petHost?.onState?.('oops', { line: '连接好像意外断开了…' });
    }
  } catch (err) {
    if (err.name === 'AbortError') {
      $('stream-status').textContent = '已停止生成';
      window.petHost?.onState?.('idle', { line: '好哒，先停下来休息~' });
    } else {
      $('stream-status').textContent = `出错：${err.message}`;
      $('diff-output').innerHTML = `<div style="color:var(--danger, var(--error));font-size:12px;">${escapeHtml(err.message)}</div>`;
      window.petHost?.onState?.('oops', { line: err.message });
    }
  } finally {
    if (state.streaming) {
      setActionState({ streaming: false, hasResult: Boolean(state.latestText) });
    }
  }
}

// @mod 2026-12-19 Support both Replace and Cursor Insert Mode
async function acceptResult() {
  if (!state.latestText || state.streaming) return;
  const wantInsert = state.sessionIsCreate && state.hasTarget;
  const wantReplace = !state.sessionIsCreate && state.canReplace;

  if (wantInsert || wantReplace) {
      const curProv = $('provider-select').value;
      const curModel = curProv === 'agy'
        ? ($('model-select')?.value || '')
        : (state.providersCfg?.[curProv]?.model || '');
      const res = await window.overlayApi.applyReplacement({
      newText: state.latestText,
      originalText: wantInsert ? '' : (state.originalCapturedText || $('source-text').value),
      insertMode: wantInsert,
      filePath: wantInsert ? '' : (state.activeDoc?.unique ? state.activeDoc.filePath : ''),
      instruction: $('instruction-input').value.trim(),
      provider: curProv,
      model: curModel,
      projectId: state.projectId || '',
    });
    if (res?.ok) {
      if (res.undoId) {
        state.lastUndoId = res.undoId;
        $('btn-undo').classList.remove('hidden');
      }
      if (res.keepOpen) {
        state.sessionId = null;
        state.sessionIsCreate = false;
        state.refineMode = false;
        state.latestText = '';
        state.latestDiff = [];
        state.originalCapturedText = '';
        state.canReplace = false;
        $('source-text').value = '';
        $('instruction-input').value = '';
        $('turn-badge').classList.add('hidden');
        updateCharCount();
        syncComposeModeUI();
        setActionState({ streaming: false, hasResult: false });
        renderOutput();
        $('stream-status').textContent = wantInsert
          ? '✓ 已插入到光标处！可继续输入要求创作，或划选文字改写…'
          : '✓ 已替换写回文档！继续在文档中划选下一段文字即可…';
        window.petHost?.onStageReset?.();
      }
      return;
    }
    if (res?.reason === 'SELECTION_LOST') {
      $('stream-status').textContent = '⚠ 文档选区已取消（已拦截防重复粘贴）：新版已复制，重新选中后按 Ctrl+V 即可';
      window.petHost?.onState?.('oops', { line: '选区好像丢了，我先帮你复制到剪贴板啦！' });
      return;
    }
    $('stream-status').textContent = wantInsert
      ? '⚠ 无法自动插入，新创作内容已复制到剪贴板，按 Ctrl+V 粘贴即可'
      : '⚠ 无法自动替换，新版已复制到剪贴板，请手动 Ctrl+V';
    window.petHost?.onState?.('oops', { line: '已复制到剪贴板，按 Ctrl+V 粘贴即可~' });
  } else {
    await window.overlayApi.copyText(state.latestText);
    await window.overlayApi.hideWindow();
  }
}

async function init() {
  state.bridgeUrl = await window.overlayApi.getBridgeUrl();
  state.bridgeToken = (await window.overlayApi.getBridgeToken?.()) || '';
  try {
    const savedT = localStorage.getItem('ai-studio-theme');
    if (savedT) document.documentElement.setAttribute('data-theme', savedT);
  } catch {}
  window.overlayApi.onThemeChanged?.((t) => {
    document.documentElement.setAttribute('data-theme', t || 'midnight');
    try { localStorage.setItem('ai-studio-theme', t || 'midnight'); } catch {}
  });
  window.overlayApi.onConfigChanged?.(() => {
    refreshConfig();
  });
  ctxCtrl = window.createContextController({ state, $, onRunEdit: runStreamEdit });
  ctxCtrl.bindEvents();
  await refreshConfig();
  await ctxCtrl.refreshCacheStatus();
  syncComposeModeUI();

  $('source-text').addEventListener('input', () => {
    updateCharCount();
    syncComposeModeUI();
  });
  $('provider-select').addEventListener('change', updateProviderBanner);
  $('btn-config').onclick = () => window.overlayApi.openConfigFile();
  $('btn-studio').onclick = () => window.overlayApi.openStudio();
  $('btn-collapse').onclick = () => window.overlayApi.setCollapsed(true);
  if ($('dock-tab')) $('dock-tab').onclick = () => window.overlayApi.setCollapsed(false);
  $('btn-close').onclick = () => { state.abortCtrl?.abort(); window.overlayApi.hideWindow(); };
  $('btn-cancel').onclick = () => { state.abortCtrl?.abort(); window.overlayApi.hideWindow(); };
  $('btn-run').onclick = runStreamEdit;
  $('btn-stop').onclick = () => {
    state.abortCtrl?.abort();
    ctxCtrl?.abortWarmup?.();
  };
  $('btn-accept').onclick = acceptResult;
// @mod 2026-12-18
  $('btn-copy').onclick = async () => {
    await window.overlayApi.copyText(state.latestText);
    $('stream-status').textContent = '✓ 已复制新版到剪贴板';
  };
// @mod 2026-12-19 Surface MODIFIED_EXTERNALLY undo guard clearly & attach auth header
  $('btn-undo').onclick = async () => {
    if (!state.lastUndoId) return;
    const r = await fetch(`${state.bridgeUrl}/api/doc/undo`, {
      method: 'POST',
      headers: bridgeHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ undoId: state.lastUndoId }),
    }).then((x) => x.json()).catch(() => null);
    if (r?.ok) {
      state.lastUndoId = null;
      $('btn-undo').classList.add('hidden');
      $('stream-status').textContent = `✓ 已撤回 ${r.fileName} 的上次替换`;
    } else if (r?.reason === 'MODIFIED_EXTERNALLY') {
      $('stream-status').textContent = '⚠ 撤回已拦截：文档在替换后已被修改，请从工作台「改稿历史」手动核对回滚';
    } else {
      $('stream-status').textContent = '撤回失败（可能已过期）';
    }
  };
  $('btn-refine').onclick = () => {
    state.refineMode = true;
    $('instruction-input').value = '';
    $('instruction-input').placeholder = '输入追改要求（将基于当前新版继续优化）…';
    window.petHost?.onRefineStart?.();
    $('instruction-input').focus();
  };
  $('btn-copy-install').onclick = async () => {
    await window.overlayApi.copyText('curl.exe -fsSL https://antigravity.google/cli/install.ps1 -o "$env:TEMP\\agy-install.ps1"; powershell -ExecutionPolicy Bypass -File "$env:TEMP\\agy-install.ps1"');
    $('stream-status').textContent = '✓ 已复制 agy CLI 安装命令，粘贴到 PowerShell 运行即可';
  };
  $('btn-switch-mock').onclick = () => {
    $('provider-select').value = 'mock';
    updateProviderBanner();
    $('stream-status').textContent = '已切换到离线演示引擎，可以直接体验流式红绿 Diff！';
  };
  $('btn-toggle-source').onclick = () => {
    const box = $('source-text');
    const hidden = box.classList.toggle('hidden');
    $('btn-toggle-source').textContent = hidden ? '展开' : '折叠';
  };
  $('btn-live-sync').onclick = async () => {
    const next = !state.liveSyncEnabled;
    await window.overlayApi.setLiveSync?.(next);
    updateLiveSyncUi(next);
    $('stream-status').textContent = next
      ? '⚡ 已开启实时划词同步：在文档里划选文字自动填入，取消选中自动清空'
      : `⏸ 已关闭实时划词（仍可随时按 ${state.hotkey || 'Alt+Q'} 抓词）`;
  };
  $('tab-diff').onclick = () => {
    state.viewMode = 'diff';
    $('tab-diff').classList.add('active');
    $('tab-clean').classList.remove('active');
    renderOutput();
  };
  $('tab-clean').onclick = () => {
    state.viewMode = 'clean';
    $('tab-clean').classList.add('active');
    $('tab-diff').classList.remove('active');
    renderOutput();
  };

// @mod 2026-12-19 Guard against Chinese IME composition Enter
  $('instruction-input').addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey) {
      e.preventDefault();
      runStreamEdit();
    }
  });
  window.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') {
      state.abortCtrl?.abort();
      window.overlayApi.hideWindow();
    } else if (e.key === 'Enter' && e.ctrlKey && !state.streaming && state.latestText) {
      e.preventDefault();
      acceptResult();
    }
  });

// @mod 2026-12-19 Guard #dock-tab for Pet Mode and notify petHost on dock/selection/open events
  window.overlayApi.onDockState?.((st) => {
    const collapsed = Boolean(st?.collapsed);
    if (window.petHost?.onDockState) {
      window.petHost.onDockState(st);
      return;
    }
    $('dock-tab')?.classList.toggle('hidden', !collapsed);
    $('main-shell')?.classList.toggle('hidden', collapsed);
  });

// @mod 2026-12-19
  window.overlayApi.onLiveSyncState?.((st) => {
    updateLiveSyncUi(Boolean(st?.liveSyncEnabled));
  });

  window.overlayApi.onTargetChanged?.((info) => {
    state.sourceApp = info?.sourceApp || state.sourceApp;
    state.windowTitle = info?.windowTitle || '';
    state.lastUndoId = null;
    $('btn-undo').classList.add('hidden');
    $('source-pill').textContent = state.sourceApp;
    ctxCtrl?.onNewWindowOpen('');
  });

  window.overlayApi.onLiveSelection?.((payload) => {
    const txt = String(payload?.text || '');
    if (typeof payload?.hasTarget === 'boolean') state.hasTarget = payload.hasTarget;
    if (state.streaming) return;

    if (!txt) {
      // Safety guard: never clear when user clicked into overlay or has an unaccepted AI Diff
      if (document.hasFocus() || state.latestText) return;
      if (!$('source-text').value) {
        syncComposeModeUI();
        return;
      }
      $('source-text').value = '';
      state.originalCapturedText = '';
      state.canReplace = false;
      state.sessionIsCreate = true;
      updateCharCount();
      syncComposeModeUI();
      setActionState({ streaming: false, hasResult: false });
      $('stream-status').textContent = '✨ 已切回光标处创作模式（划选文字自动改写，直接输入要求则创作新段落）';
      return;
    }

    if (txt === state.originalCapturedText && $('source-text').value === txt) return;
    state.originalCapturedText = txt;
    state.canReplace = Boolean(payload?.canReplace);
    state.sessionIsCreate = false;
    if (state.latestText) {
      state.sessionId = null;
      state.refineMode = false;
      state.latestText = '';
      state.latestDiff = [];
      $('turn-badge').classList.add('hidden');
      renderOutput();
    }
    $('source-text').value = txt;
    $('source-text').classList.remove('hidden');
    $('btn-toggle-source').textContent = '折叠';
    updateCharCount();
    syncComposeModeUI();
    setActionState({ streaming: false, hasResult: false });
    $('stream-status').textContent = `⚡ 已实时同步选区（${txt.length} 字），输入要求或点预设即可`;
    window.petHost?.onState?.('listening', { textLen: txt.length });
  });

// @mod 2026-12-19
  window.overlayApi.onOpenPayload((payload) => {
    state.abortCtrl?.abort();
    state.sessionId = null;
    state.refineMode = false;
    state.latestText = '';
    state.latestDiff = [];
    state.activeDoc = null;
    const prevTitle = state.windowTitle;
    const prevApp = state.sourceApp;
    state.sourceApp = payload.sourceApp || '当前文档';
    state.windowTitle = payload.windowTitle || '';
    if (payload.projectId) state.projectId = payload.projectId;
    if (prevTitle !== state.windowTitle || prevApp !== state.sourceApp) {
      state.lastUndoId = null;
    }
    state.originalCapturedText = payload.selectedText || '';
    state.hasTarget = Boolean(payload.hasTarget || payload.canReplace);
    state.canReplace = Boolean(payload.canReplace);
    state.sessionIsCreate = !String(payload.selectedText || '').trim();
    if (payload.hotkey) state.hotkey = payload.hotkey;
    if (typeof payload.liveSyncEnabled === 'boolean') updateLiveSyncUi(payload.liveSyncEnabled);

    $('source-pill').textContent = state.sourceApp;
    $('source-text').value = payload.selectedText || '';
    $('source-text').classList.remove('hidden');
    $('btn-toggle-source').textContent = '折叠';
    $('instruction-input').value = '';
    $('turn-badge').classList.add('hidden');
    $('btn-undo').classList.toggle('hidden', !state.lastUndoId);
    $('stream-status').textContent = payload.selectedText
      ? '已抓取选区，输入修改要求即可'
      : payload.clipProtected
        ? '🛡️ 剪贴板含图片/文件已保护未覆盖；可手动粘贴原文，或直接输入要求在光标处创作'
        : payload.autoDocked
          ? '✨ 已自动贴边！划选文字可改写，不选字直接输入要求即可在光标处创作'
          : '✨ 光标处创作模式：直接输入要求即可生成新段落';
    updateCharCount();
    syncComposeModeUI();
    setActionState({ streaming: false, hasResult: false });
    renderOutput();
    window.petHost?.onState?.('listening', {
      textLen: (payload.selectedText || '').length,
      createMode: !String(payload.selectedText || '').trim(),
    });
    if (!payload.noFocus) {
      requestAnimationFrame(() => $('instruction-input').focus());
    }
    if (!state._lastCfgTs || Date.now() - state._lastCfgTs > 60000) {
      state._lastCfgTs = Date.now();
      refreshConfig();
    }
    ctxCtrl?.onNewWindowOpen(payload.docPath || '');
  });
}

init();
