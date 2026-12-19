// @updated 2026-12-19
window.createStudioPlugins = function createStudioPlugins(ctx) {
  const { $, state, api, authHeaders, escapeHtml, setStatus, refreshAll, studioMenu, getActiveProject, mirrorsCtrl } = ctx;
  let lastPluginsDir = '';

  function capBadges(p) {
    const map = {
      'doc-transform': '⚡ 文档改写',
      'doc-audit': '🔍 文档检查',
      'overlay-preset': '💬 悬浮窗指令',
      'prompt-hook': '🧠 提示词增强',
    };
    return (p.capabilities || []).map((c) => `<span class="tag-chip">${map[c] || c}</span>`).join('');
  }

  function renderPluginAuditOutput(res, fileName) {
    const box = $('plugin-run-output');
    box.classList.remove('hidden');
    const sevLabel = { high: '🔴 严重', medium: '🟡 建议', low: '🟢 信息' };
    const cards = (res.issues || []).map((it) => `
      <div class="audit-card ${it.severity || 'low'}">
        <div class="audit-sev">${sevLabel[it.severity] || '🟢 信息'} · ${escapeHtml(it.category || '结果')}</div>
        ${it.excerpt ? `<div class="audit-excerpt">${escapeHtml(it.excerpt)}</div>` : ''}
        ${it.problem ? `<div style="font-size:12px;">${escapeHtml(it.problem)}</div>` : ''}
        ${it.suggestion ? `<div style="font-size:12px;color:var(--success-text);">建议：${escapeHtml(it.suggestion)}</div>` : ''}
      </div>
    `).join('');
    box.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
        <strong>🧩 ${escapeHtml(res.pluginName)} · ${escapeHtml(fileName)}${res.score != null ? `（${res.score} 分）` : ''} — ${escapeHtml(res.summary || '')}</strong>
        <button id="btn-close-plugin-out" class="ghost-btn mini">收起</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:6px;">${cards || '<div class="muted">检查通过，未发现异常项。</div>'}</div>
    `;
    box.querySelector('#btn-close-plugin-out').onclick = () => box.classList.add('hidden');
  }

  async function runPlugin(plugin, docPath, action = 'auto') {
    const proj = getActiveProject();
    if (!docPath) return setStatus('请先选择一个目标文档');
    setStatus(`正在运行插件「${plugin.name}」…`);
    const r = await api('/api/plugins/run', 'POST', {
      pluginId: plugin.id,
      projectId: proj?.id || '',
      filePath: docPath,
      action,
    });
    if (!r?.ok) return setStatus(`插件运行失败：${r?.error || '未知错误'}`);
    if (r.mode === 'transform') {
      if (!r.changed) return setStatus(`✓ 「${plugin.name}」：${r.summary}`);
      setStatus(`✓ 「${plugin.name}」已写入安全镜像：${r.summary}`);
      await refreshAll();
      if (r.mirror && mirrorsCtrl) mirrorsCtrl.openMirrorDiffModal(r.mirror);
      return;
    }
    const fname = docPath.split(/[\\/]/).pop() || docPath;
    renderPluginAuditOutput(r, fname);
    setStatus(`✓ 插件「${plugin.name}」检查完成：${r.summary}`);
  }

// @mod 2026-12-19 Keep empty code empty when editing preset-only plugins + support AI draft review before install + broadcast config sync
  function openPluginEditorModal(plugin = null, { isDraft = false } = {}) {
    const isNew = !plugin || isDraft;
    $('pe-title').textContent = isDraft
      ? `🔍 审阅 AI 生成的插件代码 · ${plugin?.name || '新插件'}（确认无误后点击保存安装）`
      : isNew
        ? '＋ 手动创建文枢插件'
        : `📝 编辑插件 · ${plugin.name}`;
    $('pe-id').value = plugin?.id || '';
    $('pe-id').disabled = !isNew;
    $('pe-name').value = plugin?.name || '';
    $('pe-icon').value = plugin?.icon || '🧩';
    $('pe-desc').value = plugin?.description || '';
    $('pe-prompt').value = plugin?.extraSystemPrompt || '';
    $('pe-code').value = plugin
      ? String(plugin.code || '')
      : [
          '// 可实现 audit(text, ctx) 和/或 transform(text, ctx)',
          'function audit(text, ctx) {',
          '  return { score: 100, summary: `共 ${text.length} 字`, issues: [] };',
          '}',
          '',
          'function transform(text, ctx) {',
          '  return { text, summary: "未改动" };',
          '}',
        ].join('\n');
    $('pe-save').textContent = isDraft ? '✓ 确认安装并启用' : '校验并保存热加载';
    $('modal-plugin-editor').classList.remove('hidden');

    $('pe-cancel').onclick = () => $('modal-plugin-editor').classList.add('hidden');
    $('pe-save').onclick = async () => {
      const payload = {
        id: $('pe-id').value.trim(),
        name: $('pe-name').value.trim(),
        icon: $('pe-icon').value.trim() || '🧩',
        description: $('pe-desc').value.trim(),
        extraSystemPrompt: $('pe-prompt').value.trim(),
        code: $('pe-code').value,
        overlayPresets: plugin?.overlayPresets || [],
        modes: plugin?.modes || ['novel', 'paper', 'script', 'report', 'article', 'other'],
        author: plugin?.author || undefined,
      };
      const r = await api('/api/plugins/save', 'POST', payload);
      if (r?.ok === false || r?.error) return setStatus(`保存失败：${r.error || '未知错误'}`);
      $('modal-plugin-editor').classList.add('hidden');
      window.overlayApi.notifyConfigChanged?.();
      setStatus(`✓ 插件「${r.plugin?.name}」已保存并热加载生效`);
      await refreshAll();
      await renderPluginsPanel();
    };
  }

  async function generatePluginWithAi() {
    const reqText = $('ai-plugin-req').value.trim();
    if (!reqText) return $('ai-plugin-req').focus();
    const btn = $('btn-ai-gen-plugin');
    const logBox = $('ai-plugin-log');
    btn.disabled = true;
    btn.textContent = '✨ AI 编写中…';
    logBox.classList.remove('hidden');
    logBox.textContent = '正在请求 AI 架构师设计插件清单与安全沙盒脚本…';
    setStatus('正在让 AI 编写并校验插件…');

    try {
      const proj = getActiveProject();
      const res = await fetch(`${state.bridgeUrl}/api/plugins/generate`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          requirement: reqText,
          modes: proj ? [proj.type, 'other'] : [],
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
          if (ev === 'status') logBox.textContent = p.text;
          else if (ev === 'delta') {
            logBox.textContent = p.fullText;
            logBox.scrollTop = logBox.scrollHeight;
          } else if (ev === 'done' && p.draft) {
            $('ai-plugin-req').value = '';
            logBox.textContent = `✅ AI 已生成并通过安全静态校验：「${p.draft.icon || '🧩'} ${p.draft.name}」— 请在弹出窗口中审阅代码并确认安装`;
            setStatus(`✓ 请审阅并确认安装 AI 生成的插件「${p.draft.name}」`);
            openPluginEditorModal(p.draft, { isDraft: true });
          } else if (ev === 'done' && p.plugin) {
            $('ai-plugin-req').value = '';
            logBox.textContent = `✅ 已生成、通过语法校验并热安装插件：「${p.plugin.icon} ${p.plugin.name}」（无需重启，立刻可运行！）`;
            window.overlayApi.notifyConfigChanged?.();
            setStatus(`✓ AI 已创建并安装插件「${p.plugin.name}」`);
          } else if (ev === 'error') {
            throw new Error(p.message);
          }
        }
      }
      await refreshAll();
      await renderPluginsPanel();
    } catch (err) {
      logBox.textContent = `生成失败：${err.message}`;
      setStatus(`AI 生成插件失败：${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = '✨ AI 生成并安装插件';
    }
  }

  async function renderPluginsPanel() {
    const data = await api('/api/plugins');
    state.plugins = data.plugins || [];
    lastPluginsDir = data.pluginsDir || '';

    const proj = getActiveProject();
    const docSel = $('plugin-target-doc');
    const prevDoc = docSel.value;
    docSel.innerHTML = '';
    for (const d of proj?.documents || []) {
      const o = document.createElement('option');
      o.value = d.filePath;
      o.textContent = `${d.chapterNum ? `[第${d.chapterNum}章] ` : ''}${d.fileName}`;
      docSel.appendChild(o);
    }
    if (prevDoc && Array.from(docSel.options).some((o) => o.value === prevDoc)) docSel.value = prevDoc;

    $('btn-ai-gen-plugin').onclick = () => generatePluginWithAi();
    $('btn-new-plugin-manual').onclick = () => openPluginEditorModal(null);
    $('btn-open-plugins-dir').onclick = () => lastPluginsDir && window.overlayApi.openExternalFile(lastPluginsDir);

    const list = $('plugins-list');
    list.innerHTML = '';
    for (const p of state.plugins) {
      const card = document.createElement('div');
      card.className = 'item-card doc-card';
      card.style.opacity = p.enabled ? '1' : '0.62';
      card.innerHTML = `
        <div class="doc-row-top">
          <span style="font-size:15px;">${escapeHtml(p.icon || '🧩')}</span>
          <div class="item-title">${escapeHtml(p.name)} <span class="muted" style="font-weight:400;">(${escapeHtml(p.id)})</span></div>
          ${capBadges(p)}
          <label style="display:flex;align-items:center;gap:4px;font-size:11px;color:var(--muted);cursor:pointer;margin-left:auto;">
            <input type="checkbox" class="pl-toggle" ${p.enabled ? 'checked' : ''} /> ${p.enabled ? '已启用' : '已停用'}
          </label>
        </div>
        <div class="doc-row-bottom" style="padding-left:0 !important;">
          <span class="item-sub" style="flex:1;">${escapeHtml(p.description || '自定义插件')} · ${escapeHtml(p.author || '')}</span>
          <div class="item-actions">
            ${p.hasAudit ? '<button class="ghost-btn mini act-audit">▶ 检查文档</button>' : ''}
            ${p.hasTransform ? '<button class="primary-btn act-transform" style="padding:3px 9px;font-size:11px;">⚡ 改写(进镜像)</button>' : ''}
            <button class="ghost-btn mini act-code">📝 代码</button>
            ${p.builtin ? '' : '<button class="danger-ghost-btn mini act-del" style="padding:3px 7px;font-size:11px;">删除</button>'}
          </div>
        </div>
      `;
      card.querySelector('.pl-toggle').onchange = async (e) => {
        const r = await api('/api/plugins/toggle', 'POST', { id: p.id, enabled: e.target.checked });
        if (r?.ok === false || r?.error) return setStatus(`切换失败：${r.error}`);
        window.overlayApi.notifyConfigChanged?.();
        setStatus(`✓ 插件「${p.name}」已${e.target.checked ? '启用' : '停用'}`);
        await refreshAll();
        await renderPluginsPanel();
      };
      const bAud = card.querySelector('.act-audit');
      if (bAud) bAud.onclick = () => runPlugin(p, docSel.value, 'audit');
      const bTr = card.querySelector('.act-transform');
      if (bTr) bTr.onclick = () => runPlugin(p, docSel.value, 'transform');
      card.querySelector('.act-code').onclick = () => openPluginEditorModal(p);
      const bDel = card.querySelector('.act-del');
      if (bDel) {
        bDel.onclick = async () => {
          const ok = await studioMenu.openConfirmModal({
            title: '删除插件',
            message: `确定永久删除插件「${p.name}」及其目录吗？`,
            okText: '删除插件',
            danger: true,
          });
          if (!ok) return;
          const dr = await api('/api/plugins/delete', 'POST', { id: p.id });
          if (!dr?.ok) return setStatus(`删除失败：${dr?.error || '未知错误'}`);
          window.overlayApi.notifyConfigChanged?.();
          setStatus(`✓ 已删除插件「${p.name}」`);
          await refreshAll();
          await renderPluginsPanel();
        };
      }
      list.appendChild(card);
    }
  }

  return { renderPluginsPanel, runPlugin, openPluginEditorModal };
};
