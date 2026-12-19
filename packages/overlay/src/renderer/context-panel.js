// @updated 2026-12-19
window.createContextController = function createContextController({ state, $, onRunEdit }) {
  const modeState = {
    mode: localStorage.getItem('inline_ai_mode') || 'novel',
    manualOverride: false,
    isCreatePresets: false,
    customDocPath: '',
    customSettingsDir: '',
    profiles: [],
    cacheStatus: null,
    warmingUp: false,
    warmupAbort: null,
  };

// @mod 2026-12-19 Mode-aware creation presets when no text is selected
  const CREATE_PRESETS = {
    novel: [
      { label: '✨ 续写一段', instruction: '顺着当前剧情和文风自然续写一段约 200 字的正文，推进情节并保持人物性格一致' },
      { label: '🎨 补环境描写', instruction: '在这里补充一段有画面感与压迫感的环境/氛围细节描写（约 120~180 字），不水字数' },
      { label: '💬 补人物对话', instruction: '在这里创作一段贴合角色口吻的短促自然对话，推动当前场景冲突或信息交换' },
      { label: '🔗 补过渡衔接', instruction: '在这里写一段精炼自然的场景/心理过渡段（约 80~120 字），使上下文节奏流畅' },
    ],
    paper: [
      { label: '✨ 续写论证', instruction: '基于当前论点与学术语境续写一段逻辑严密的论证分析（约 150~220 字），客观规范、避免空话' },
      { label: '🔗 补过渡段', instruction: '在这里撰写一段学术过渡段落，自然承上启下引出下一层论述' },
      { label: '📝 写本节引言', instruction: '在这里撰写一段简明扼要的小节引言，点明本节研究问题与分析思路' },
      { label: '🎯 写阶段小结', instruction: '在这里撰写一段凝练的本节小结，概括核心观点并与全文主旨呼应' },
    ],
    script: [
      { label: '✨ 续写台词', instruction: '顺着当前节奏续写一段适合口播或镜头表演的台词，短句有力、有节奏感' },
      { label: '🎬 补动作镜头', instruction: '在这里补充一段简洁有画面感的动作提示或镜头调度描写' },
      { label: '⚡ 加爆点金句', instruction: '在这里创作一句记忆点强、适合停顿强调的核心金句或反转铺垫' },
    ],
    default: [
      { label: '✨ 续写一段', instruction: '顺着当前文章脉络和语气自然续写一段约 150~200 字的正文' },
      { label: '🔗 补过渡段', instruction: '在这里补充一段自然精炼的承上启下过渡文字' },
      { label: '📋 列出要点', instruction: '在这里补充 3~4 条结构清晰、干货满满的核心要点' },
      { label: '🎯 写总结收尾', instruction: '在这里写一段有力凝练的总结收尾段落' },
    ],
  };

  function getActiveProfile() {
    return modeState.profiles.find((p) => p.id === modeState.mode) || null;
  }

  function renderModeTabs() {
    const sel = $('mode-select');
    if (sel) {
      if (modeState.profiles.length) {
        const curIds = Array.from(sel.options).map((o) => o.value).join(',');
        const nextIds = modeState.profiles.map((p) => p.id).join(',');
        if (curIds !== nextIds) {
          sel.innerHTML = '';
          for (const p of modeState.profiles) {
            const opt = document.createElement('option');
            opt.value = p.id;
            opt.textContent = p.label || p.fullName || p.id;
            sel.appendChild(opt);
          }
        }
      }
      if (Array.from(sel.options).some((o) => o.value === modeState.mode)) {
        sel.value = modeState.mode;
      }
    }
    const prof = getActiveProfile();
    const usesSettings = prof ? prof.usesSettings : (modeState.mode === 'novel' || modeState.mode === 'paper');
    $('btn-pick-settings').classList.toggle('hidden', !usesSettings);
  }

// @mod 2026-12-19
  function renderPresetsForMode() {
    const prof = getActiveProfile();
    const list = modeState.isCreatePresets
      ? (CREATE_PRESETS[modeState.mode] || CREATE_PRESETS.default)
      : (prof?.presets?.length ? prof.presets : state.presets || []);
    const row = $('preset-row');
    row.innerHTML = '';
    for (const preset of list) {
      const btn = document.createElement('button');
      btn.className = 'preset-chip';
      btn.textContent = preset.label;
      btn.onclick = () => {
        $('instruction-input').value = preset.instruction;
        onRunEdit();
      };
      row.appendChild(btn);
    }
  }

  function renderCacheBar() {
    const dot = $('cache-dot');
    const label = $('cache-label');
    const btnWarmup = $('btn-warmup');
    const btnView = $('btn-view-digest');
    const st = modeState.cacheStatus;

    dot.className = 'cache-dot';
    if (modeState.warmingUp) {
      dot.classList.add('loading');
      btnWarmup.textContent = '停止预读';
      return;
    }

    if (st?.cached && st.entry) {
      const e = st.entry;
      const parts = [e.docName || '当前文档'];
      if (e.settingsFileCount > 0) parts.push(`${e.settingsFileCount}份设定`);
      if (e.hasAgyConversation) parts.push('会话直连免重读');
      dot.classList.add(st.stale ? 'stale' : 'ready');
      label.textContent = st.stale
        ? `文档有更新 · 沿用记忆 (${parts.join(' + ')})`
        : `已缓存理解 · ${parts.join(' + ')}`;
      btnWarmup.textContent = '↻ 刷新缓存';
      btnWarmup.classList.remove('accent');
      btnView.classList.remove('hidden');
      $('digest-meta').textContent = `AI 理解档案 · ${parts.join(' · ')} (${e.docChars || 0}字正文${e.settingsChars ? ` + ${e.settingsChars}字设定` : ''})`;
      $('digest-body').textContent = e.digest || '（暂无摘要文本）';
    } else {
      const docHint = st?.resolvedDoc?.fileName ? `已识别 ${st.resolvedDoc.fileName}` : '待通读当前文档';
      const setHint = st?.resolvedSettingsRoot ? ' + 设定库' : '';
      label.textContent = `尚未预读 · ${docHint}${setHint}`;
      btnWarmup.textContent = '⚡ 通读全文并缓存';
      btnWarmup.classList.add('accent');
      btnView.classList.add('hidden');
      $('digest-panel').classList.add('hidden');
    }
  }

// @mod 2026-12-19 Attach X-Wenshu-Token, pass projectId, right-click 📚 restores project settings, guard pre-aborted warmup
  function ctxHeaders() {
    return state.bridgeToken
      ? { 'Content-Type': 'application/json', 'X-Wenshu-Token': state.bridgeToken }
      : { 'Content-Type': 'application/json' };
  }

  async function refreshCacheStatus(isRetry = false) {
    try {
      const res = await fetch(`${state.bridgeUrl}/api/context/status`, {
        method: 'POST',
        headers: ctxHeaders(),
        body: JSON.stringify({
          projectId: modeState.customDocPath ? '' : (state.projectId || ''),
          mode: modeState.mode,
          sourceApp: state.sourceApp,
          windowTitle: state.windowTitle,
          docPath: modeState.customDocPath,
          settingsDir: modeState.customSettingsDir,
        }),
      });
      if (res.ok) {
        modeState.cacheStatus = await res.json();
        const proj = modeState.cacheStatus.project;
        if (proj) {
          state.projectId = proj.id || state.projectId || '';
          const chTxt = proj.chapterNum ? ` · 第${proj.chapterNum}章` : '';
          $('source-pill').textContent = `${proj.name}${chTxt}`;
          if (!modeState.manualOverride && proj.type && proj.type !== modeState.mode) {
            modeState.mode = proj.type;
            renderModeTabs();
            renderPresetsForMode();
            if (!isRetry) return refreshCacheStatus(true);
          }
        }
        renderCacheBar();
      }
    } catch {}
  }

  async function runWarmup({ silentCaptureIfNeeded = true } = {}) {
    if (modeState.warmingUp) {
      modeState.warmupAbort?.abort();
      return false;
    }

    let documentText = '';
    const hasDocFile = Boolean(modeState.customDocPath || modeState.cacheStatus?.resolvedDoc?.filePath);
    if (!hasDocFile && silentCaptureIfNeeded && state.canReplace) {
      $('cache-label').textContent = '正在从当前窗口抓取整篇文档…';
      const cap = await window.overlayApi.captureFullDoc();
      if (cap?.ok && cap.text) {
        documentText = cap.text;
      }
    }
    if (!hasDocFile && !documentText && $('source-text').value.trim()) {
      documentText = $('source-text').value.trim();
    }

    modeState.warmingUp = true;
    modeState.warmupAbort = new AbortController();
    renderCacheBar();
    window.petHost?.onState?.('reading', { statusText: '正在认真通读全文与设定…' });
    $('cache-label').textContent = '正在通读全文与设定，建立长期记忆缓存…';
    $('digest-panel').classList.remove('hidden');
    $('digest-body').textContent = '正在读取文件并送入 AI 消化…';

    try {
      const res = await fetch(`${state.bridgeUrl}/api/context/warmup`, {
        method: 'POST',
        headers: ctxHeaders(),
        signal: modeState.warmupAbort.signal,
        body: JSON.stringify({
          projectId: modeState.customDocPath ? '' : (state.projectId || ''),
          mode: modeState.mode,
          provider: $('provider-select').value,
          model: $('provider-select').value === 'agy' ? $('model-select').value : '',
          sourceApp: state.sourceApp,
          windowTitle: state.windowTitle,
          docPath: modeState.customDocPath,
          settingsDir: modeState.customSettingsDir,
          documentText,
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
      let ok = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const blocks = buf.split('\n\n');
        buf = blocks.pop() || '';
        for (const block of blocks) {
          let ev = '';
          let dataLine = '';
          for (const line of block.split(/\r?\n/)) {
            if (line.startsWith('event:')) ev = line.slice(6).trim();
            if (line.startsWith('data:')) dataLine += line.slice(5).trim();
          }
          if (!dataLine) continue;
          currentEvent = ev || currentEvent;
          const payload = JSON.parse(dataLine);
          if (currentEvent === 'meta') {
            $('cache-label').textContent = `正在通读 ${payload.docName} (${payload.docChars}字)${payload.settingsFileCount ? ` + ${payload.settingsFileCount}份设定` : ''}…`;
          } else if (currentEvent === 'status') {
            $('cache-label').textContent = payload.text;
          } else if (currentEvent === 'delta') {
            $('digest-body').textContent = payload.fullText;
            $('digest-body').scrollTop = $('digest-body').scrollHeight;
          } else if (currentEvent === 'done') {
            ok = true;
            $('stream-status').textContent = '✓ 已通读并缓存全文与设定，后续改稿免重读';
            window.petHost?.onState?.('happy', { line: '全文和设定都记住啦！' });
          } else if (currentEvent === 'error') {
            throw new Error(payload.message || '预读失败');
          }
        }
      }
      modeState.warmingUp = false;
      await refreshCacheStatus();
      return ok;
    } catch (err) {
      modeState.warmingUp = false;
      if (err.name === 'AbortError') {
        $('cache-label').textContent = '已停止预读';
        window.petHost?.onState?.('idle', { line: '先暂停通读啦~' });
      } else {
        $('digest-body').textContent = `预读出错：${err.message}`;
        $('cache-label').textContent = `预读失败：${err.message}`;
        window.petHost?.onState?.('oops', { line: err.message });
      }
      renderCacheBar();
      return false;
    }
  }

  function bindEvents() {
    const sel = $('mode-select');
    if (sel) {
      sel.onchange = () => {
        modeState.mode = sel.value;
        modeState.manualOverride = true;
        localStorage.setItem('inline_ai_mode', modeState.mode);
        renderModeTabs();
        renderPresetsForMode();
        refreshCacheStatus();
      };
    }
    $('btn-warmup').onclick = () => runWarmup();
    $('btn-view-digest').onclick = () => $('digest-panel').classList.toggle('hidden');
    $('btn-close-digest').onclick = () => $('digest-panel').classList.add('hidden');
    $('btn-clear-cache').onclick = async () => {
      const cacheKey = modeState.cacheStatus?.entry?.cacheKey || '';
      await fetch(`${state.bridgeUrl}/api/context/clear`, {
        method: 'POST',
        headers: ctxHeaders(),
        body: JSON.stringify({ cacheKey }),
      }).catch(() => {});
      $('digest-panel').classList.add('hidden');
      await refreshCacheStatus();
    };
    $('btn-pick-doc').onclick = async () => {
      const p = await window.overlayApi.pickFile();
      if (p) {
        modeState.customDocPath = p;
        await refreshCacheStatus();
        $('stream-status').textContent = `已选定文档：${p.split(/[\\/]/).pop()}，点击「通读全文并缓存」即可建档`;
      }
    };
    $('btn-pick-settings').onclick = async () => {
      const d = await window.overlayApi.pickFolder();
      if (d) {
        modeState.customSettingsDir = d;
        $('btn-pick-settings').title = `当前临时设定库：${d}（右键点击恢复跟随项目）`;
        await refreshCacheStatus();
        $('stream-status').textContent = `已临时切换设定库：${d.split(/[\\/]/).pop()}（右键 📚 或切换文档可恢复跟随项目）`;
      }
    };
    $('btn-pick-settings').oncontextmenu = async (e) => {
      e.preventDefault();
      if (!modeState.customSettingsDir) return;
      modeState.customSettingsDir = '';
      $('btn-pick-settings').title = '切换设定库目录';
      await refreshCacheStatus();
      $('stream-status').textContent = '✓ 已恢复跟随当前项目设定库';
    };
  }

  return {
    bindEvents,
    setProfiles(profiles) {
      modeState.profiles = Array.isArray(profiles) ? profiles : [];
      renderModeTabs();
      renderPresetsForMode();
    },
    setCreatePresetsMode(isCreate) {
      const next = Boolean(isCreate);
      if (modeState.isCreatePresets === next) return;
      modeState.isCreatePresets = next;
      renderPresetsForMode();
    },
    refreshCacheStatus,
// @mod 2026-12-19
    onNewWindowOpen(docPath = '') {
      modeState.customDocPath = String(docPath || '');
      modeState.customSettingsDir = '';
      modeState.manualOverride = false;
      renderModeTabs();
      refreshCacheStatus();
    },
    abortWarmup() {
      modeState.warmupAbort?.abort();
    },
    async ensureWarmedUpIfAuto(extSignal) {
      if (extSignal?.aborted) return false;
      if (!$('context-toggle').checked || !$('auto-warmup-toggle').checked) return true;
      if (modeState.cacheStatus?.cached) return true;
      await refreshCacheStatus();
      if (extSignal?.aborted) return false;
      if (modeState.cacheStatus?.cached) return true;
      const canAuto = Boolean(
        modeState.customDocPath ||
        modeState.cacheStatus?.resolvedDoc?.filePath ||
        modeState.cacheStatus?.resolvedSettingsRoot
      );
      if (!canAuto) return true;
      $('stream-status').textContent = '首次改稿：先自动通读全文与设定建缓存，之后直接秒改…';
      const onExtAbort = () => modeState.warmupAbort?.abort();
      extSignal?.addEventListener('abort', onExtAbort, { once: true });
      try {
        return await runWarmup({ silentCaptureIfNeeded: false });
      } finally {
        extSignal?.removeEventListener('abort', onExtAbort);
      }
    },
    getEditParams() {
      return {
        mode: modeState.mode,
        docPath: modeState.customDocPath,
        settingsDir: modeState.customSettingsDir,
        cacheKey: modeState.cacheStatus?.entry?.cacheKey || '',
      };
    },
  };
};
