// @updated 2026-12-19
window.createStudioAudit = function createStudioAudit(ctx) {
  const { $, state, api, authHeaders, escapeHtml, setStatus, refreshAll, getActiveProject, mirrorsCtrl } = ctx;
  let lastAuditProjId = '';

  function clearAuditPanel() {
    $('audit-results').innerHTML = '';
    $('btn-paper-format-fix')?.classList.add('hidden');
    $('audit-status').textContent = '支持 0 Token 秒检「GB/T 7714 论文格式 / AIGC 套话 / 隐形水印」，或结合设定库执行 AI 深度体检。';
  }

  function syncAuditDocSelect() {
    const proj = getActiveProject();
    const curProjId = proj?.id || '';
    if (lastAuditProjId && lastAuditProjId !== curProjId) {
      clearAuditPanel();
    }
    lastAuditProjId = curProjId;
    const sel = $('audit-doc-select');
    const prev = sel.value;
    sel.innerHTML = '';
    if (!proj || !proj.documents.length) {
      const o = document.createElement('option');
      o.value = '';
      o.textContent = '（当前项目暂无可体检的文档）';
      sel.appendChild(o);
      return;
    }
    for (const d of proj.documents) {
      const o = document.createElement('option');
      o.value = d.filePath;
      o.textContent = `${d.chapterNum ? `[第${d.chapterNum}章] ` : ''}${d.fileName}`;
      sel.appendChild(o);
    }
// @mod 2026-12-19 Clear stale audit results & fix-button on doc or project switch
    if (prev && proj.documents.some((d) => d.filePath === prev)) sel.value = prev;
    if (!sel._changeBound) {
      sel._changeBound = true;
      sel.onchange = () => clearAuditPanel();
    }
  }

  function renderIssueCards(issues, docPath) {
    const root = $('audit-results');
    const sevLabel = { high: '🔴 严重', medium: '🟡 建议', low: '🟢 优化' };
    if (!issues.length) return;
    const frag = document.createDocumentFragment();
    for (const item of issues) {
      const card = document.createElement('div');
      card.className = `audit-card ${item.severity || 'medium'}`;
      card.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <span class="audit-sev">${sevLabel[item.severity] || '🟡 建议'} · ${escapeHtml(item.category || '问题')}</span>
          <div class="item-actions">
            ${item.excerpt ? '<button class="ghost-btn mini act-copy-ex">复制定位句</button>' : ''}
            ${item.suggestion ? '<button class="ghost-btn mini act-copy-sug">复制建议</button>' : ''}
            ${docPath ? '<button class="ghost-btn mini act-open">打开原稿</button>' : ''}
          </div>
        </div>
        ${item.excerpt ? `<div class="audit-excerpt">原文：${escapeHtml(item.excerpt)}</div>` : ''}
        ${item.problem ? `<div style="font-size:12px;">问题：${escapeHtml(item.problem)}</div>` : ''}
        ${item.suggestion ? `<div style="font-size:12px;color:var(--success-text, #16a34a);">建议：${escapeHtml(item.suggestion)}</div>` : ''}
      `;
      const bEx = card.querySelector('.act-copy-ex');
      if (bEx) bEx.onclick = () => { window.overlayApi.copyText(item.excerpt); setStatus('✓ 已复制原文定位句，可在编辑器 Ctrl+F 跳转'); };
      const bSug = card.querySelector('.act-copy-sug');
      if (bSug) bSug.onclick = () => { window.overlayApi.copyText(item.suggestion); setStatus('✓ 已复制修改建议'); };
      const bOpen = card.querySelector('.act-open');
      if (bOpen) bOpen.onclick = () => window.overlayApi.openExternalFile(docPath);
      frag.appendChild(card);
    }
    root.appendChild(frag);
  }

  async function runAudit(explicitPath = '') {
    const proj = getActiveProject();
    if (!proj) return;
    if (explicitPath) {
      syncAuditDocSelect();
      $('audit-doc-select').value = explicitPath;
    }
    const docPath = $('audit-doc-select').value;
    if (!docPath) return setStatus('请先选择要体检的文档');

    const root = $('audit-results');
    root.innerHTML = '';
    const liveBox = document.createElement('pre');
    liveBox.className = 'diff-box';
    liveBox.style.maxHeight = 'none';
    liveBox.textContent = '正在结合设定记忆通读全文并逐条体检…';
    root.appendChild(liveBox);

    $('btn-run-audit').disabled = true;
    $('audit-status').textContent = '正在执行 AI 全篇体检（本地秒检 + 深度审校）…';
    setStatus('正在执行 AI 全篇体检…');

    try {
      const res = await fetch(`${state.bridgeUrl}/api/context/audit`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          projectId: proj.id,
          mode: proj.type,
          docPath,
          settingsDir: proj.settingsDir,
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
          if (ev === 'meta' && p.localIssues?.length) {
            $('audit-status').textContent = `本地秒检发现 ${p.localIssues.length} 项硬红线，AI 深度审校进行中…`;
          } else if (ev === 'delta') {
            liveBox.textContent = p.fullText;
          } else if (ev === 'done') {
            root.innerHTML = '';
            renderIssueCards(p.issues || [], p.docPath || docPath);
            const rawDetail = document.createElement('details');
            rawDetail.style.marginTop = '6px';
            rawDetail.innerHTML = `<summary class="muted" style="cursor:pointer;">查看完整审校原文</summary><pre class="diff-box" style="max-height:none;">${escapeHtml(p.report || '')}</pre>`;
            root.appendChild(rawDetail);
            $('audit-status').textContent = `✓ 体检完成：共发现 ${(p.issues || []).length} 条建议（${p.docName}）`;
            setStatus(`✓ AI 全篇体检完成，共 ${(p.issues || []).length} 条建议`);
          } else if (ev === 'error') {
            throw new Error(p.message);
          }
        }
      }
    } catch (err) {
      liveBox.textContent = `体检失败：${err.message}`;
      $('audit-status').textContent = `体检出错：${err.message}`;
      setStatus(`体检出错：${err.message}`);
    } finally {
      $('btn-run-audit').disabled = false;
    }
  }

  async function runPaperFormatCheck(explicitPath = '') {
    if (explicitPath) {
      syncAuditDocSelect();
      $('audit-doc-select').value = explicitPath;
    }
    const docPath = $('audit-doc-select').value;
    if (!docPath) return setStatus('请先选择要校对格式的论文文档');

    $('audit-status').textContent = '正在执行 GB/T 7713.1 & GB/T 7714 论文格式秒检…';
    const root = $('audit-results');
    root.innerHTML = '';

    const r = await api('/api/paper/format-check', 'POST', { filePath: docPath });
    if (!r?.ok) {
      $('audit-status').textContent = `格式校对失败：${r?.error || '未知错误'}`;
      return;
    }
    const c = r.counts || {};
    $('audit-status').innerHTML = `📐 格式校对得分：<strong>${r.score} / 100</strong>（🔴 严重 ${c.high || 0} · 🟡 建议 ${c.medium || 0} · 🟢 优化 ${c.low || 0}）· ${escapeHtml(r.fileName)}`;
    $('btn-paper-format-fix').classList.toggle('hidden', (c.total || 0) === 0);

    if (!r.issues?.length) {
      root.innerHTML = '<div class="audit-card low"><div class="audit-sev">🟢 完美通过</div><div style="font-size:12px;">未检出 GB/T 7713.1 / GB/T 7714 格式违规、隐形水印或高频 AIGC 套话！</div></div>';
    } else {
      renderIssueCards(r.issues, r.filePath);
    }
    setStatus(`✓ 论文格式校对完成：${r.score} 分（${c.total || 0} 项建议）`);
  }

  async function runPaperFormatFix() {
    const proj = getActiveProject();
    const docPath = $('audit-doc-select').value;
    if (!docPath) return;
    setStatus('正在安全镜像中自动修正论文格式…');
    const r = await api('/api/paper/format-fix', 'POST', { projectId: proj?.id || '', filePath: docPath });
    if (!r?.ok) {
      setStatus(`自动修格式失败：${r?.error || '未知错误'}`);
      $('audit-status').textContent = `自动修格式提示：${r?.error || '未知错误'}`;
      return;
    }
    if (!r.changed) {
      setStatus('未检测到可自动修正的标点/水印项（其余结构或文献问题需人工核对）');
      return;
    }
    setStatus(`✨ 已在安全镜像中自动完成：${(r.fixSummary || []).join('；')}`);
    await refreshAll();
    if (r.mirror && mirrorsCtrl) {
      mirrorsCtrl.openMirrorDiffModal(r.mirror);
    }
  }

  return { syncAuditDocSelect, runAudit, runPaperFormatCheck, runPaperFormatFix };
};
