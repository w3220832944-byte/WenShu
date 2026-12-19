// @updated 2026-12-19
const $ = (id) => document.getElementById(id);

const state = {
  bridgeUrl: 'http://127.0.0.1:18923',
  bridgeToken: '',
  projects: [],
  profiles: [],
  activeProjectId: '',
  cacheMap: {},
  activeTab: 'docs',
  searchQuery: '',
  searchMode: 'name',
  sortBy: 'chapter',
  filterStatus: '',
  filterTag: '',
  onlyStarred: false,
  selectedPaths: new Set(),
  previewPath: '',
};

let studioMenu, previewCtrl, docsCtrl, historyCtrl, auditCtrl, settingsCtrl, actionsCtrl, mirrorsCtrl, pluginsCtrl;

// @mod 2026-12-19 Full attribute-safe HTML escaping
function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtSize(bytes) {
  if (!bytes) return '0 B';
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

function setStatus(msg) {
  $('studio-status').textContent = msg;
}

function extBadgeHtml(fileName) {
  const ext = (String(fileName || '').match(/\.([^.]+)$/)?.[1] || 'file').toLowerCase();
  let cls = '';
  if (/^(docx?|odt|rtf|wps)$/.test(ext)) cls = 'word';
  else if (/^(xlsx?|ods|csv|tsv|et)$/.test(ext)) cls = 'excel';
  else if (/^(pptx?|odp|dps)$/.test(ext)) cls = 'ppt';
  else if (ext === 'pdf') cls = 'pdf';
  else if (/^(md|markdown|mdx)$/.test(ext)) cls = 'md';
  else if (ext === 'epub') cls = 'ebook';
  else if (/^(fountain|fdx)$/.test(ext)) cls = 'screenplay';
  else if (/^(opml|xmind)$/.test(ext)) cls = 'mindmap';
  else if (/^(tex|org|adoc|asciidoc|rst)$/.test(ext)) cls = 'academic';
  else if (/^(srt|vtt|ass|lrc)$/.test(ext)) cls = 'subtitle';
  return `<span class="ext-badge ${cls}">${escapeHtml(ext)}</span>`;
}

function getTypeLabel(typeId) {
  const found = state.profiles.find((p) => p.id === typeId);
  return found ? found.label : '📝 项目';
}

// @mod 2026-12-19 Attach X-Wenshu-Token header & surface HTTP error cleanly
function authHeaders(extra = {}) {
  return state.bridgeToken ? { 'X-Wenshu-Token': state.bridgeToken, ...extra } : { ...extra };
}

async function api(path, method = 'GET', body = null) {
  const headers = authHeaders(body ? { 'Content-Type': 'application/json' } : {});
  const res = await fetch(`${state.bridgeUrl}${path}`, {
    method,
    headers: Object.keys(headers).length ? headers : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { ok: false, error: data.error || `HTTP ${res.status}`, ...data };
  }
  return data;
}

function getActiveProject() {
  return state.projects.find((p) => p.id === state.activeProjectId) || state.projects[0] || null;
}

function switchTab(tab) {
  if ((tab === 'config' || tab === 'plugins') && state.activeTab !== 'config' && state.activeTab !== 'plugins') {
    state.lastProjectTab = state.activeTab === 'search' ? 'docs' : state.activeTab;
  }
  state.activeTab = tab;
  const map = { docs: 'panel-docs', settings: 'panel-settings', history: 'panel-history', audit: 'panel-audit', config: 'panel-config', plugins: 'panel-plugins', search: 'panel-search' };
  for (const [k, pid] of Object.entries(map)) {
    $(pid).classList.toggle('hidden', k !== tab);
    const tbtn = $(`tab-${k}`);
    if (tbtn) tbtn.classList.toggle('active', k === tab);
  }
  $('btn-open-config')?.classList.toggle('primary-btn', tab === 'config');
  $('btn-open-config')?.classList.toggle('ghost-btn', tab !== 'config');
  $('btn-open-plugins')?.classList.toggle('primary-btn', tab === 'plugins');
  $('btn-open-plugins')?.classList.toggle('ghost-btn', tab !== 'plugins');
  if (tab === 'history') historyCtrl.loadHistory();
  if (tab === 'audit') auditCtrl.syncAuditDocSelect();
  if (tab === 'config') settingsCtrl.renderConfigCenter();
  if (tab === 'plugins') pluginsCtrl.renderPluginsPanel();
}

function loadExpandedCats() {
  try {
    const raw = JSON.parse(localStorage.getItem('wenshu-expanded-cats') || 'null');
    if (raw && typeof raw === 'object') return raw;
  } catch {}
  return {};
}

function saveExpandedCats(map) {
  try { localStorage.setItem('wenshu-expanded-cats', JSON.stringify(map)); } catch {}
}

function openNewProjectModal(defaultType = '') {
  $('mp-name').value = '';
  $('mp-settings-dir').value = '';
  $('mp-custom-prompt').value = '';
  $('mp-ai-desc').value = '';
  $('mp-ai-box').classList.add('hidden');
  $('mp-ai-status').textContent = '输入项目描述后点「生成」（Enter 也可），AI 会结合项目名与类型流式写入下方提示词框。';
  $('mp-save-as-tpl').checked = false;
  $('mp-tpl-extra').classList.add('hidden');
  $('mp-tpl-name').value = '';
  if (defaultType && Array.from($('mp-type').options).some((o) => o.value === defaultType)) {
    $('mp-type').value = defaultType;
  }
  syncNewProjPromptHint();
  $('modal-new-proj').classList.remove('hidden');
  $('mp-name').focus();
}

function syncNewProjPromptHint() {
  const isOther = $('mp-type').value === 'other';
  $('mp-prompt-label').textContent = isOther
    ? '✏️ 自定义专属提示词（完全替代自带规则，自由决定 AI 怎么帮你改）'
    : '专属提示词（可选；填写后覆盖该分类自带提示词，留空则沿用默认）';
}

// @mod 2026-12-19 Shared streaming AI prompt writer for New/Edit Project modals
function wireAiPromptHelper({ toggleBtn, boxEl, descInput, runBtn, statusEl, targetTextarea, getMeta }) {
  let abortCtrl = null;
  const run = async () => {
    if (abortCtrl) {
      abortCtrl.abort();
      return;
    }
    const meta = getMeta();
    const description = descInput.value.trim();
    const existingPrompt = targetTextarea.value.trim();
    if (!description && !meta.projectName && !existingPrompt) {
      statusEl.textContent = '⚠ 请先输入一句话描述你的项目（或填写上方项目名称）';
      descInput.focus();
      return;
    }
    abortCtrl = new AbortController();
    runBtn.textContent = '停止';
    statusEl.textContent = '✨ AI 正在为你量身定制专属提示词…';
    try {
      const res = await fetch(`${state.bridgeUrl}/api/prompts/generate`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        signal: abortCtrl.signal,
        body: JSON.stringify({
          projectName: meta.projectName || '',
          projectType: meta.projectType || 'other',
          description,
          existingPrompt,
          provider: $('studio-provider').value,
          model: $('studio-provider').value === 'agy' ? $('studio-model').value : '',
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `HTTP ${res.status}`);
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder('utf8');
      let buf = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const blocks = buf.split('\n\n');
        buf = blocks.pop() || '';
        for (const b of blocks) {
          const ev = (b.match(/^event:\s*(.+)$/m) || [])[1];
          const raw = (b.match(/^data:\s*(.+)$/m) || [])[1];
          if (!raw) continue;
          const p = JSON.parse(raw);
          if (ev === 'status') statusEl.textContent = p.text;
          else if (ev === 'delta') {
            targetTextarea.value = p.fullText || '';
            targetTextarea.scrollTop = targetTextarea.scrollHeight;
          } else if (ev === 'done') {
            if (p.prompt) targetTextarea.value = p.prompt;
            statusEl.textContent = '✓ 已生成专属提示词！你可以直接在下方微调或确认保存';
          } else if (ev === 'error') {
            throw new Error(p.message || '生成失败');
          }
        }
      }
    } catch (err) {
      statusEl.textContent = err.name === 'AbortError' ? '已停止生成' : `生成失败：${err.message}`;
    } finally {
      abortCtrl = null;
      runBtn.textContent = '✨ 生成';
    }
  };
  toggleBtn.onclick = () => {
    const hidden = boxEl.classList.toggle('hidden');
    if (!hidden) descInput.focus();
  };
  runBtn.onclick = run;
  descInput.onkeydown = (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      run();
    }
  };
  return { abort: () => abortCtrl?.abort() };
}

function openProjectPromptModal(proj) {
  if (!proj) return;
  $('mcp-title').textContent = `🧠 专属提示词 · ${proj.name}`;
  $('mcp-input').value = proj.customPrompt || '';
  $('mcp-ai-desc').value = '';
  $('mcp-ai-box').classList.add('hidden');
  $('mcp-ai-status').textContent = '点「生成」即可按描述自动编写或优化下方专属提示词。';
  $('modal-custom-prompt').classList.remove('hidden');
  const helper = wireAiPromptHelper({
    toggleBtn: $('btn-mcp-ai-toggle'),
    boxEl: $('mcp-ai-box'),
    descInput: $('mcp-ai-desc'),
    runBtn: $('btn-mcp-ai-run'),
    statusEl: $('mcp-ai-status'),
    targetTextarea: $('mcp-input'),
    getMeta: () => ({ projectName: proj.name, projectType: proj.type }),
  });
  $('mcp-cancel').onclick = () => { helper.abort(); $('modal-custom-prompt').classList.add('hidden'); };
  $('mcp-clear').onclick = async () => {
    helper.abort();
    const r = await api('/api/projects/prompt', 'POST', { projectId: proj.id, customPrompt: '' });
    if (r?.ok === false || r?.error) return setStatus(`清空失败：${r.error || '未知错误'}`);
    $('modal-custom-prompt').classList.add('hidden');
    setStatus('✓ 已清空专属提示词，恢复使用分类默认提示词');
    await refreshAll();
  };
  $('mcp-save').onclick = async () => {
    helper.abort();
    const val = $('mcp-input').value.trim();
    const r = await api('/api/projects/prompt', 'POST', { projectId: proj.id, customPrompt: val });
    if (r?.ok === false || r?.error) return setStatus(`保存失败：${r.error || '未知错误'}`);
    $('modal-custom-prompt').classList.add('hidden');
    setStatus(val ? '✓ 已保存本项目专属提示词（改稿即时生效）' : '✓ 已恢复默认提示词');
    await refreshAll();
  };
  setTimeout(() => $('mcp-input').focus(), 20);
}

function renderSidebar() {
  const list = $('project-list');
  list.innerHTML = '';
  const expandedMap = loadExpandedCats();
  const activeProj = getActiveProject();

  // Build ordered categories from profiles + any orphaned project types
  const catOrder = state.profiles.length
    ? state.profiles.map((pr) => ({ id: pr.id, label: pr.label }))
    : [
        { id: 'novel', label: '📖 小说' },
        { id: 'paper', label: '🎓 论文' },
        { id: 'script', label: '🎬 剧本与口播' },
        { id: 'report', label: '📊 报告与方案' },
        { id: 'article', label: '📝 文章与专栏' },
        { id: 'other', label: '📦 其他 / 自定义' },
      ];
  for (const p of state.projects) {
    if (!catOrder.some((c) => c.id === p.type)) {
      catOrder.push({ id: p.type, label: getTypeLabel(p.type) });
    }
  }

  for (const cat of catOrder) {
    const items = state.projects.filter((p) => p.type === cat.id);
    const hasActive = activeProj && activeProj.type === cat.id;
    const isExpanded = expandedMap[cat.id] !== undefined
      ? Boolean(expandedMap[cat.id])
      : (items.length > 0 || hasActive);

    const group = document.createElement('div');
    group.className = 'cat-group';

    const head = document.createElement('div');
    head.className = `cat-header ${hasActive ? 'has-active' : ''}`;
    head.innerHTML = `
      <span class="cat-arrow">${isExpanded ? '▾' : '▸'}</span>
      <span class="cat-label">${escapeHtml(cat.label)}</span>
      <span class="cat-count">${items.length}</span>
      <button class="cat-add" title="在此分类下新建项目">＋</button>
    `;
    head.onclick = (e) => {
      if (e.target.closest('.cat-add')) return;
      expandedMap[cat.id] = !isExpanded;
      saveExpandedCats(expandedMap);
      renderSidebar();
    };
    head.querySelector('.cat-add').onclick = (e) => {
      e.stopPropagation();
      expandedMap[cat.id] = true;
      saveExpandedCats(expandedMap);
      openNewProjectModal(cat.id);
    };
    group.appendChild(head);

    if (isExpanded) {
      const children = document.createElement('div');
      children.className = 'cat-children';
      if (!items.length) {
        const emptyBtn = document.createElement('button');
        emptyBtn.className = 'cat-empty-btn';
        emptyBtn.textContent = `＋ 新建${cat.label.replace(/^[^\u4e00-\u9fffA-Za-z]+/, '')}项目`;
        emptyBtn.onclick = () => openNewProjectModal(cat.id);
        children.appendChild(emptyBtn);
      } else {
        for (const p of items) {
          const btn = document.createElement('button');
          btn.className = `proj-item child-proj ${p.id === state.activeProjectId ? 'active' : ''}`;
          const docLabel = p.type === 'novel' ? `${p.documents.length} 章` : `${p.documents.length} 篇`;
          const words = p.totalWordCount ? ` · ${(p.totalWordCount / 10000).toFixed(1)}万字` : '';
          btn.innerHTML = `
            <div class="proj-item-name">${escapeHtml(p.name)}</div>
            <div class="proj-item-meta">${docLabel}${words}${p.settingFiles.length ? ` · ${p.settingFiles.length} 份资料` : ''}</div>
          `;
// @mod 2026-12-19 Reset filters & refresh mirrors/memory when switching projects
          btn.onclick = async () => {
            state.activeProjectId = p.id;
            state.selectedPaths.clear();
            state.filterStatus = '';
            state.filterTag = '';
            state.onlyStarred = false;
            state.searchQuery = '';
            if ($('search-input')) $('search-input').value = '';
            await api('/api/projects/active', 'POST', { projectId: p.id });
            if (state.activeTab === 'config' || state.activeTab === 'plugins') switchTab(state.lastProjectTab || 'docs');
            await refreshAll();
          };
          btn.oncontextmenu = (e) => {
            e.preventDefault();
            studioMenu.showMenu(e.clientX, e.clientY, [
              {
                label: '✏️ 重命名项目',
                action: async () => {
                  const name = await studioMenu.openRenameModal({ title: '重命名项目', initialValue: p.name });
                  if (!name || name === p.name) return;
                  const r = await api('/api/projects/rename', 'POST', { projectId: p.id, newName: name });
                  setStatus(r?.ok === false || r?.error ? `重命名失败：${r.error}` : `✓ 已重命名为「${name}」`);
                  await refreshAll();
                },
              },
              { label: '📁 打开项目文件夹', action: () => p.docsDir && window.overlayApi.openExternalFile(p.docsDir) },
              { sep: true },
              {
                label: '🗑️ 从工作台移除项目（保留硬盘文件）',
                danger: true,
                action: () => removeProjectWithConfirm(p),
              },
            ]);
          };
          children.appendChild(btn);
        }
      }
      group.appendChild(children);
    }
    list.appendChild(group);
  }
}

async function removeProjectWithConfirm(p) {
  if (!p) return;
  const ok = await studioMenu.openConfirmModal({
    title: '从工作台移除项目',
    message: `确定从工作台移除项目「${p.name}」吗？\n（仅移出列表，不会删除你硬盘里的任何文件）`,
    okText: '确认移除',
    danger: true,
  });
  if (!ok) return;
  await api('/api/projects/delete', 'POST', { projectId: p.id });
  state.selectedPaths.clear();
  setStatus(`✓ 已移除项目「${p.name}」`);
  await refreshAll();
}

function renderAll() {
  renderSidebar();
  const proj = getActiveProject();
  if (!proj) {
    $('proj-name').textContent = '请先新建一个项目';
    $('proj-word-total').textContent = '';
    $('docs-count').textContent = '0';
    $('settings-count').textContent = '0';
    $('docs-list').innerHTML = '<div class="muted" style="padding:18px;">左侧点击「＋ 新建项目」开始管理你的文档。</div>';
    $('settings-list').innerHTML = '';
    return;
  }
  $('proj-type-badge').textContent = getTypeLabel(proj.type);
  $('proj-name').textContent = proj.name;
  $('proj-word-total').textContent = proj.totalWordCount ? `共 ${proj.totalWordCount.toLocaleString()} 字` : '';
  $('docs-count').textContent = proj.documents.length;
  $('settings-tab-label').textContent = proj.type === 'novel' ? '📚 设定库' : '📚 参考资料';
  $('settings-count').textContent = proj.settingFiles.length;

  const pm = state.projectMemory;
  const maxT = state.maxConvTurns || 6;
  if (pm && pm.coreMemory) {
    $('mem-summary').innerHTML = `🧠 核心设定已压缩：${pm.rawChars.toLocaleString()}字 → <strong>${pm.compressedChars}字（省 ${pm.compressionPct}% Token）</strong>${pm.stale ? ' · <span style="color:var(--warning-text, var(--warning));">设定已改建议重压</span>' : ''} · 对话满 ${maxT} 轮自动瘦身`;
    $('btn-view-proj-mem').classList.remove('hidden');
  } else {
    $('mem-summary').textContent = `🧠 设定记忆未压缩（写长篇建议点右侧压缩成 ~700 字核心卡，后续几百章恒定省 Token）· 对话满 ${maxT} 轮自动瘦身`;
    $('btn-view-proj-mem').classList.add('hidden');
  }

  mirrorsCtrl.renderMirrorBanner();
  docsCtrl.renderDocs(proj);
  docsCtrl.renderSettings(proj);
  if (state.activeTab === 'audit') auditCtrl.syncAuditDocSelect();
}

// @mod 2026-12-19 Handle HTTP 4xx/5xx cleanly in refreshAll without wiping projects list
async function refreshAll() {
  let projRes, cfgRes, stRes, mirRes, plRes;
  try {
    [projRes, cfgRes, mirRes, plRes] = await Promise.all([
      api('/api/projects'),
      api('/api/config'),
      api('/api/mirrors?status=active'),
      api('/api/plugins'),
    ]);
    if (!projRes || projRes.ok === false || !cfgRes || cfgRes.ok === false) {
      throw new Error(projRes?.error || cfgRes?.error || '本地服务返回异常');
    }
    const nextActiveId = projRes.activeProjectId || projRes.projects?.[0]?.id || '';
    stRes = await api('/api/context/status', 'POST', { projectId: nextActiveId, force: true });
    if (!stRes || stRes.ok === false) stRes = {};
  } catch (err) {
    $('health-dot').classList.add('offline');
    setStatus(`本地引擎连接异常：${err.message}`);
    return;
  }
  $('health-dot').classList.remove('offline');
  state.projects = projRes.projects || [];
  state.profiles = cfgRes.profiles || [];
  state.plugins = plRes?.plugins || [];
  state.activeProjectId = projRes.activeProjectId || state.projects[0]?.id || '';
  state.projectMemory = stRes.projectMemory || null;
  state.maxConvTurns = stRes.maxConvTurns || 6;
  state.activeMirrors = (mirRes?.mirrors || []).filter((m) => !m.projectId || m.projectId === state.activeProjectId);
  state.cacheMap = {};
  for (const c of stRes.allCaches || []) {
    if (c.docPath) state.cacheMap[c.docPath.toLowerCase()] = c;
  }

  const sel = $('studio-provider');
  const prev = sel.value;
  sel.innerHTML = '';
  for (const [id, p] of Object.entries(cfgRes.config?.providers || {})) {
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = p.label || id;
    sel.appendChild(opt);
  }
  sel.value = prev || cfgRes.config?.defaultProvider || 'agy';
  const agyModel = cfgRes.config?.providers?.agy?.model;
  if (!state._modelInitDone && agyModel) {
    state._modelInitDone = true;
    const ms = $('studio-model');
    if (ms && !Array.from(ms.options).some((o) => o.value === agyModel)) {
      const opt = document.createElement('option');
      opt.value = agyModel;
      opt.textContent = agyModel;
      ms.appendChild(opt);
    }
    if (ms) ms.value = agyModel;
  }
  $('studio-model').classList.toggle('hidden', sel.value !== 'agy');
  if (cfgRes.config?.theme && !state._themeLoaded) {
    state._themeLoaded = true;
    window.applyStudioTheme(cfgRes.config.theme);
  }

  const mpType = $('mp-type');
  const prevType = mpType.value;
  mpType.innerHTML = state.profiles.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)}（${escapeHtml(p.fullName)}）</option>`).join('');
  if (prevType && state.profiles.some((p) => p.id === prevType)) mpType.value = prevType;

  try {
    renderAll();
  } catch (renderErr) {
    setStatus(`界面渲染错误：${renderErr.message}`);
  }
}

function bindEvents() {
  $('tab-docs').onclick = () => switchTab('docs');
  $('tab-settings').onclick = () => switchTab('settings');
  $('tab-history').onclick = () => switchTab('history');
  $('tab-audit').onclick = () => switchTab('audit');
  $('btn-open-config').onclick = () => {
    if (state.activeTab === 'config') switchTab(state.lastProjectTab || 'docs');
    else switchTab('config');
  };
  $('btn-back-from-config').onclick = () => switchTab(state.lastProjectTab || 'docs');
  $('btn-open-plugins').onclick = () => {
    if (state.activeTab === 'plugins') switchTab(state.lastProjectTab || 'docs');
    else switchTab('plugins');
  };
  $('btn-back-from-plugins').onclick = () => switchTab(state.lastProjectTab || 'docs');
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && (state.activeTab === 'config' || state.activeTab === 'plugins')) {
      const anyModalOpen = document.querySelector('.modal:not(.hidden)');
      if (!anyModalOpen) switchTab(state.lastProjectTab || 'docs');
    }
  });
  $('btn-close-search').onclick = () => switchTab('docs');
  $('btn-close-drawer').onclick = () => $('digest-drawer').classList.add('hidden');
  $('btn-close-preview').onclick = () => $('preview-pane').classList.add('hidden');
  $('btn-toggle-sidebar').onclick = () => document.querySelector('.sidebar')?.classList.toggle('collapsed');
  $('btn-refresh-history').onclick = () => historyCtrl.loadHistory();
  $('btn-run-audit').onclick = () => auditCtrl.runAudit();
  $('btn-paper-format-check').onclick = () => auditCtrl.runPaperFormatCheck();
  $('btn-paper-format-fix').onclick = () => auditCtrl.runPaperFormatFix();
  $('studio-provider').onchange = () => $('studio-model').classList.toggle('hidden', $('studio-provider').value !== 'agy');
  $('btn-sync-files').onclick = () => syncLocalFiles();
  $('btn-proj-more').onclick = (e) => {
    e.stopPropagation();
    const p = getActiveProject();
    if (!p) return;
    const rect = e.currentTarget.getBoundingClientRect();
    studioMenu.showMenu(rect.left - 150, rect.bottom + 6, [
      { label: '📁 打开项目文件夹', action: () => p.docsDir && window.overlayApi.openExternalFile(p.docsDir) },
      { label: p.customPrompt ? '🧠 编辑专属提示词（已自定义）' : '🧠 编写本项目专属提示词', action: () => openProjectPromptModal(p) },
      { label: '🎨 切换外观主题（6 套主题）', action: () => switchTab('config') },
      { sep: true },
      { label: '🗜️ 压缩设定库记忆（省 Token）', action: () => actionsCtrl.compressProjectSettings(p) },
      { label: '🧹 一键瘦身长会话缓存', action: () => actionsCtrl.compactAllSessions() },
      { sep: true },
      {
        label: '✏️ 重命名当前项目',
        action: async () => {
          const name = await studioMenu.openRenameModal({ title: '重命名项目', initialValue: p.name });
          if (!name || name === p.name) return;
          const r = await api('/api/projects/rename', 'POST', { projectId: p.id, newName: name });
          setStatus(r?.ok === false || r?.error ? `重命名失败：${r.error}` : `✓ 已重命名为「${name}」`);
          await refreshAll();
        },
      },
      { label: '🗑️ 从工作台移除项目（保留本地文件）', danger: true, action: () => removeProjectWithConfirm(p) },
    ]);
  };
  document.addEventListener('keydown', (e) => {
    if (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r')) {
      e.preventDefault();
      syncLocalFiles();
    }
  });
  $('btn-compress-settings').onclick = () => actionsCtrl.compressProjectSettings(getActiveProject());
  $('btn-compact-sessions').onclick = () => actionsCtrl.compactAllSessions();
  $('btn-view-proj-mem').onclick = () => {
    const pm = state.projectMemory;
    if (!pm?.coreMemory) return;
    $('digest-drawer').classList.remove('hidden');
    $('drawer-title').textContent = `项目核心设定压缩卡（${pm.rawChars}字 → ${pm.compressedChars}字，省 ${pm.compressionPct}% Token）`;
    $('drawer-body').textContent = pm.coreMemory;
  };

  $('search-input').oninput = (e) => {
    state.searchQuery = e.target.value;
    if (state.activeTab === 'search' && !state.searchQuery.trim()) switchTab('docs');
    else renderAll();
  };
  $('search-input').onkeydown = (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && state.searchQuery.trim()) {
      previewCtrl.runFullTextSearch(getActiveProject(), state.searchQuery);
    }
  };
  $('doc-sort-select').onchange = (e) => { state.sortBy = e.target.value; renderAll(); };
}

function bindDocAndBatchEvents() {
  const bindDropZone = (el, kind) => {
    el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drop-over'); });
    el.addEventListener('dragleave', () => el.classList.remove('drop-over'));
    el.addEventListener('drop', async (e) => {
      e.preventDefault();
      el.classList.remove('drop-over');
      const proj = getActiveProject();
      if (!proj) return;
      const paths = Array.from(e.dataTransfer?.files || [])
        .map((f) => (window.overlayApi?.getPathForFile ? window.overlayApi.getPathForFile(f) : f.path))
        .filter(Boolean);
      if (!paths.length) return;
      const r = await api(kind === 'doc' ? '/api/projects/docs/import' : '/api/projects/settings/import', 'POST', { projectId: proj.id, filePaths: paths });
      setStatus(r?.ok === false || r?.error ? `导入失败：${r.error}` : `✓ 已拖入导入 ${paths.length} 个文件`);
      await refreshAll();
    });
  };
  bindDropZone($('panel-docs'), 'doc');
  bindDropZone($('panel-settings'), 'setting');

  $('btn-create-doc').onclick = async () => {
    const proj = getActiveProject();
    if (!proj) return;
    const r = await api('/api/projects/docs/create', 'POST', { projectId: proj.id, title: $('new-doc-title').value.trim(), ext: $('new-doc-ext').value });
    if (r?.ok === false || r?.error) return setStatus(`新建失败：${r.error || '未知错误'}`);
    $('new-doc-title').value = '';
    setStatus(`✓ 已新建 ${r.document?.fileName || '文档'}`);
    await refreshAll();
    if (r.document?.filePath) window.overlayApi.openExternalFile(r.document.filePath);
  };
  $('btn-docs-more').onclick = (e) => {
    e.stopPropagation();
    const proj = getActiveProject();
    if (!proj) return;
    const rect = e.currentTarget.getBoundingClientRect();
    studioMenu.showMenu(rect.left - 90, rect.bottom + 6, [
      {
        label: '📥 导入已有文档（支持全部创作格式）',
        action: async () => {
          const files = await window.overlayApi.pickFiles('选择要导入本项目的已有文档');
          if (!files?.length) return;
          const r = await api('/api/projects/docs/import', 'POST', { projectId: proj.id, filePaths: files });
          setStatus(r?.ok === false || r?.error ? `导入失败：${r.error}` : `✓ 已导入 ${files.length} 个文档`);
          await refreshAll();
        },
      },
      {
        label: '📁 新建分卷 / 子文件夹',
        action: async () => {
          const name = await studioMenu.openRenameModal({ title: '新建分卷 / 子文件夹', placeholder: '例如：第02卷_深渊迷雾' });
          if (!name) return;
          const r = await api('/api/projects/folders/create', 'POST', { projectId: proj.id, folderName: name, kind: 'doc' });
          setStatus(r.error ? `创建失败：${r.error}` : `✓ 已创建子文件夹「${name}」`);
          await refreshAll();
        },
      },
    ]);
  };
  $('btn-toggle-batch').onclick = () => {
    state.batchMode = !state.batchMode;
    if (!state.batchMode) state.selectedPaths.clear();
    renderAll();
  };
  $('btn-import-settings-folder').onclick = async () => {
    const proj = getActiveProject();
    if (!proj) return;
    const folder = await window.overlayApi.pickFolder('选择设定库文件夹');
    if (!folder) return;
    const r = await api('/api/projects/settings/import', 'POST', { projectId: proj.id, folderPath: folder });
    setStatus(r?.ok === false || r?.error ? `绑定失败：${r.error}` : '✓ 已绑定设定库文件夹');
    await refreshAll();
  };
  $('btn-import-settings-files').onclick = async () => {
    const proj = getActiveProject();
    if (!proj) return;
    const files = await window.overlayApi.pickFiles('选择要追加到设定库的文件');
    if (!files?.length) return;
    const r = await api('/api/projects/settings/import', 'POST', { projectId: proj.id, filePaths: files });
    setStatus(r?.ok === false || r?.error ? `追加失败：${r.error}` : `✓ 已追加 ${files.length} 份设定文件`);
    await refreshAll();
  };
  $('btn-unbind-settings').onclick = async () => {
    const proj = getActiveProject();
    if (!proj || !proj.settingsDir) return;
    const ok = await studioMenu.openConfirmModal({
      title: '解绑当前设定目录',
      message: `确定解除绑定设定库目录吗？\n${proj.settingsDir}\n（不会删除硬盘里的任何文件，可随时重新绑定）`,
      okText: '确认解绑',
      danger: true,
    });
    if (!ok) return;
    const r = await api('/api/projects/settings/unbind', 'POST', { projectId: proj.id });
    setStatus(r?.ok === false || r?.error ? `解绑失败：${r.error}` : '✓ 已解绑当前设定库目录');
    await refreshAll();
  };

// @mod 2026-12-19 Select-all operates only on currently visible filtered documents
  $('btn-select-all-docs').onclick = () => {
    const proj = getActiveProject();
    if (!proj) return;
    const visible = docsCtrl.getFilteredDocs ? docsCtrl.getFilteredDocs(proj) : proj.documents;
    const allSelected = visible.length > 0 && visible.every((d) => state.selectedPaths.has(d.filePath));
    if (allSelected) {
      for (const d of visible) state.selectedPaths.delete(d.filePath);
    } else {
      for (const d of visible) state.selectedPaths.add(d.filePath);
    }
    mirrorsCtrl.renderMirrorBanner();
    docsCtrl.renderDocs(proj);
  };
  $('btn-batch-clear').onclick = () => { state.batchMode = false; state.selectedPaths.clear(); renderAll(); };
  $('btn-batch-tag').onclick = async () => {
    const proj = getActiveProject();
    if (!proj || !state.selectedPaths.size) return;
    const tag = await studioMenu.openRenameModal({ title: `为选中的 ${state.selectedPaths.size} 份文档添加标签`, placeholder: '输入标签名' });
    if (!tag) return;
    const r = await api('/api/projects/doc-meta', 'POST', { projectId: proj.id, filePaths: Array.from(state.selectedPaths), addTag: tag });
    setStatus(r?.ok === false || r?.error ? `打标签失败：${r.error}` : `✓ 已为 ${state.selectedPaths.size} 份文档打上 #${tag}`);
    await refreshAll();
  };
  $('batch-status-sel').onchange = async (e) => {
    const st = e.target.value;
    e.target.value = '';
    const proj = getActiveProject();
    if (!proj || !st || !state.selectedPaths.size) return;
    const r = await api('/api/projects/doc-meta', 'POST', { projectId: proj.id, filePaths: Array.from(state.selectedPaths), status: st });
    setStatus(r?.ok === false || r?.error ? `更新状态失败：${r.error}` : `✓ 已批量更新 ${state.selectedPaths.size} 份文档状态`);
    await refreshAll();
  };
  $('btn-batch-remove').onclick = async () => {
    const proj = getActiveProject();
    if (!proj || !state.selectedPaths.size) return;
    const ok = await studioMenu.openConfirmModal({
      title: '批量移出列表',
      message: `确定将选中的 ${state.selectedPaths.size} 份文档移出当前项目列表吗？（保留硬盘原文件）`,
      okText: '批量移出',
      danger: true,
    });
    if (!ok) return;
    const r = await api('/api/projects/items/batch-remove', 'POST', { projectId: proj.id, kind: 'doc', filePaths: Array.from(state.selectedPaths) });
    if (r?.ok === false || r?.error) return setStatus(`批量移出失败：${r.error}`);
    state.selectedPaths.clear();
    setStatus('✓ 已批量移出选中文档');
    await refreshAll();
  };
  $('btn-batch-warm').onclick = async () => {
    const proj = getActiveProject();
    if (!proj || !state.selectedPaths.size) return;
    const targets = proj.documents.filter((d) => state.selectedPaths.has(d.filePath));
    for (const d of targets) await actionsCtrl.warmupDoc(proj, d);
    setStatus(`✓ 已完成 ${targets.length} 份文档的批量通读`);
  };

  $('btn-new-project').onclick = () => openNewProjectModal();
  const mpAiHelper = wireAiPromptHelper({
    toggleBtn: $('btn-mp-ai-toggle'),
    boxEl: $('mp-ai-box'),
    descInput: $('mp-ai-desc'),
    runBtn: $('btn-mp-ai-run'),
    statusEl: $('mp-ai-status'),
    targetTextarea: $('mp-custom-prompt'),
    getMeta: () => ({ projectName: $('mp-name').value.trim(), projectType: $('mp-type').value }),
  });
  $('mp-type').onchange = () => syncNewProjPromptHint();
  $('mp-save-as-tpl').onchange = (e) => {
    $('mp-tpl-extra').classList.toggle('hidden', !e.target.checked);
    if (e.target.checked) $('mp-tpl-name').focus();
  };
  $('btn-mp-cancel').onclick = () => { mpAiHelper.abort(); $('modal-new-proj').classList.add('hidden'); };
  $('btn-mp-pick-settings').onclick = async () => {
    const f = await window.overlayApi.pickFolder('选择该项目的设定库/参考资料目录');
    if (f) $('mp-settings-dir').value = f;
  };
  $('btn-mp-submit').onclick = async () => {
    const name = $('mp-name').value.trim();
    if (!name) return $('mp-name').focus();
    let type = $('mp-type').value;
    const customPrompt = $('mp-custom-prompt').value.trim();
    if ($('mp-save-as-tpl').checked) {
      const tplName = $('mp-tpl-name').value.trim() || name;
      const tplIcon = $('mp-tpl-icon').value.trim() || '✨';
      const tplRes = await api('/api/templates', 'POST', {
        icon: tplIcon,
        name: tplName,
        rolePrompt: customPrompt || `你是一位精通「${tplName}」的资深专家，严格遵循用户的写作要求。`,
      });
      if (tplRes?.template?.id) type = tplRes.template.id;
    }
    const r = await api('/api/projects', 'POST', {
      name,
      type,
      customPrompt,
      settingsDir: $('mp-settings-dir').value.trim(),
    });
    if (r?.ok === false || r?.error) return setStatus(`新建项目失败：${r.error || '未知错误'}`);
    const em = loadExpandedCats();
    em[type] = true;
    saveExpandedCats(em);
    $('modal-new-proj').classList.add('hidden');
    setStatus(`✓ 已新建项目「${name}」`);
    await refreshAll();
  };
}

async function syncLocalFiles() {
  const btn = $('btn-sync-files');
  const proj = getActiveProject();
  if (btn) { btn.disabled = true; btn.textContent = '…'; }
  setStatus('正在同步本地文件…');
  try {
    const res = await api('/api/projects/sync', 'POST', { projectId: proj?.id || '' });
    await refreshAll();
    const curProj = getActiveProject();
    if (curProj && state.previewPath && !$('preview-pane').classList.contains('hidden')) {
      const hitDoc = curProj.documents.find((d) => d.filePath.toLowerCase() === state.previewPath.toLowerCase());
      const hitSet = curProj.settingFiles.find((s) => s.filePath.toLowerCase() === state.previewPath.toLowerCase());
      if (hitDoc) await previewCtrl.loadPreview(curProj, hitDoc, 'doc');
      else if (hitSet) await previewCtrl.loadPreview(curProj, hitSet, 'setting');
    }
    if (state.activeTab === 'history') await historyCtrl.loadHistory();
    const docCnt = curProj?.documents?.length ?? 0;
    const setCnt = curProj?.settingFiles?.length ?? 0;
    const words = curProj?.totalWordCount ? ` · 共 ${curProj.totalWordCount.toLocaleString()} 字` : '';
    setStatus(`✓ 已同步本地文件：${docCnt} 篇文档 · ${setCnt} 份设定${words}`);
    return res;
  } catch (err) {
    setStatus(`同步失败：${err.message}`);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '↻'; }
  }
}

async function init() {
  studioMenu = window.createStudioMenu();
  const jumpToAudit = (fp) => { switchTab('audit'); auditCtrl.runAudit(fp); };
  const jumpToFormatCheck = (fp) => { switchTab('audit'); auditCtrl.runPaperFormatCheck(fp); };
  const shared = {
    $, state, api, authHeaders, escapeHtml, extBadgeHtml, fmtSize, setStatus, refreshAll,
    studioMenu, getActiveProject, switchTab, jumpToAudit, jumpToFormatCheck,
    warmupDoc: (...a) => actionsCtrl.warmupDoc(...a),
    showDigest: (...a) => actionsCtrl.showDigest(...a),
    openFileContextMenu: (...a) => actionsCtrl.openFileContextMenu(...a),
  };
  mirrorsCtrl = window.createStudioMirrors(shared);
  shared.mirrorsCtrl = mirrorsCtrl;
  pluginsCtrl = window.createStudioPlugins(shared);
  shared.pluginsCtrl = pluginsCtrl;
  previewCtrl = window.createStudioPreview(shared);
  shared.previewCtrl = previewCtrl;
  docsCtrl = window.createStudioDocs(shared);
  historyCtrl = window.createStudioHistory(shared);
  auditCtrl = window.createStudioAudit(shared);
  settingsCtrl = window.createStudioSettings(shared);
  actionsCtrl = window.createStudioActions(shared);

  state.bridgeUrl = await window.overlayApi.getBridgeUrl();
  state.bridgeToken = (await window.overlayApi.getBridgeToken?.()) || '';
  // @mod 2026-12-19 Refresh settings view when tray/pet quick-switch modifies config
  window.overlayApi.onConfigChanged?.(() => {
    if (state.activeTab === 'config') settingsCtrl.renderConfigCenter();
  });
  bindEvents();
  bindDocAndBatchEvents();
  await refreshAll();
  actionsCtrl.startFileWatcher();
}

init();
