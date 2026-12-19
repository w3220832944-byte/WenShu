// @updated 2026-12-19
window.createStudioDocs = function createStudioDocs(ctx) {
  const { $, state, api, escapeHtml, extBadgeHtml, fmtSize, setStatus, refreshAll, warmupDoc, showDigest, openFileContextMenu, previewCtrl, mirrorsCtrl } = ctx;

  const STATUS_META = {
    draft: { label: '草稿', next: 'review' },
    review: { label: '审校中', next: 'final' },
    final: { label: '已定稿', next: 'draft' },
  };

  function updateBatchBar() {
    const count = state.selectedPaths.size;
    $('batch-bar').classList.toggle('hidden', !state.batchMode && count === 0);
    $('batch-count').textContent = `已选 ${count} 项`;
    const btn = $('btn-toggle-batch');
    if (btn) btn.classList.toggle('active-chip', Boolean(state.batchMode));
  }

  function renderFilterChips(proj) {
    const box = $('doc-filter-chips');
    box.innerHTML = '';
    const mk = (label, active, fn) => {
      const b = document.createElement('button');
      b.className = `chip ${active ? 'active' : ''}`;
      b.textContent = label;
      b.onclick = fn;
      box.appendChild(b);
    };
    mk('全部', !state.filterStatus && !state.filterTag && !state.onlyStarred, () => {
      state.filterStatus = ''; state.filterTag = ''; state.onlyStarred = false; renderDocs(proj);
    });
    mk('⭐ 星标', state.onlyStarred, () => {
      state.onlyStarred = !state.onlyStarred; renderDocs(proj);
    });
    for (const [k, v] of Object.entries(STATUS_META)) {
      mk(v.label, state.filterStatus === k, () => {
        state.filterStatus = state.filterStatus === k ? '' : k; renderDocs(proj);
      });
    }
    for (const t of proj.allTags || []) {
      mk(`#${t}`, state.filterTag === t, () => {
        state.filterTag = state.filterTag === t ? '' : t; renderDocs(proj);
      });
    }
  }

  function sortItems(items) {
    const mode = state.sortBy || 'chapter';
    return [...items].sort((a, b) => {
      if (a.starred !== b.starred) return a.starred ? -1 : 1;
      if (mode === 'mtime') return (b.mtimeMs || 0) - (a.mtimeMs || 0);
      if (mode === 'words') return (b.wordCount || 0) - (a.wordCount || 0);
      if (mode === 'name') return a.fileName.localeCompare(b.fileName, 'zh-CN');
      if (mode === 'ext') return (a.ext || '').localeCompare(b.ext || '') || a.fileName.localeCompare(b.fileName, 'zh-CN');
      if (a.chapterNum != null && b.chapterNum != null) return a.chapterNum - b.chapterNum;
      if (a.chapterNum != null) return -1;
      if (b.chapterNum != null) return 1;
      return a.fileName.localeCompare(b.fileName, 'zh-CN');
    });
  }

// @mod 2026-12-19 Shared filter helper for renderDocs & Select-All
  function getFilteredDocs(proj) {
    const q = state.searchQuery.trim().toLowerCase();
    const docs = proj.documents.filter((d) => {
      if (q && !d.fileName.toLowerCase().includes(q) && !(d.chapterNum && `第${d.chapterNum}章`.includes(q))) return false;
      if (state.onlyStarred && !d.starred) return false;
      if (state.filterStatus && (d.status || 'draft') !== state.filterStatus) return false;
      if (state.filterTag && !(d.tags || []).includes(state.filterTag)) return false;
      return true;
    });
    return sortItems(docs);
  }

  function renderDocs(proj) {
    const isNovel = proj.type === 'novel';
    $('btn-create-doc').textContent = isNovel ? `＋ 新建第 ${proj.nextChapterNum} 章` : '＋ 新建文档';
    renderFilterChips(proj);
    updateBatchBar();

    const list = $('docs-list');
    list.innerHTML = '';
    const q = state.searchQuery.trim().toLowerCase();
    const docs = getFilteredDocs(proj);

    if (!docs.length) {
      list.innerHTML = `<div class="muted" style="padding:18px;">${q || state.filterStatus || state.filterTag || state.onlyStarred ? '当前筛选条件下没有文档。' : '暂无文档。可在上方新建、导入，或直接把文件拖到这里。'}</div>`;
      return;
    }

    const hasSubDirs = docs.some((d) => d.relDir);
    const groups = new Map();
    for (const d of docs) {
      const g = hasSubDirs ? (d.relDir || '根目录') : '';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(d);
    }

    for (const [groupName, items] of groups.entries()) {
      if (groupName) {
        const gh = document.createElement('div');
        gh.className = 'group-header';
        gh.textContent = `📂 ${groupName} (${items.length})`;
        list.appendChild(gh);
      }
      for (const d of items) list.appendChild(buildDocCard(proj, d));
    }
  }

  function buildDocCard(proj, d) {
    const cache = state.cacheMap[d.filePath.toLowerCase()];
    const activeMirror = (state.activeMirrors || []).find((m) => m.originPath.toLowerCase() === d.filePath.toLowerCase());
    const card = document.createElement('div');
    const isSelPreview = state.previewPath && state.previewPath.toLowerCase() === d.filePath.toLowerCase();
    card.className = `item-card doc-card ${isSelPreview ? 'selected-preview' : ''}`;
    const stInfo = STATUS_META[d.status || 'draft'] || STATUS_META.draft;
    const chHtml = d.chapterNum ? `<span class="ch-tag">第 ${d.chapterNum} 章</span>` : '';
    const wordHtml = d.wordCount != null ? `📝 ${d.wordCount.toLocaleString()}字 · ` : '';
    const tagsHtml = (d.tags || []).map((t) => `<span class="tag-chip">#${escapeHtml(t)}</span>`).join('');
    const mirHtml = activeMirror ? `<span class="mirror-pill">🛡️ 镜像改稿中</span>` : '';
    const turns = cache?.editTurns || 0;
    const maxT = cache?.maxConvTurns || 6;
    const cacheHtml = cache
      ? `<button class="cache-tag ok act-view" title="已压缩记忆（省 ${cache.compressionPct || 0}% Token · 会话 ${turns}/${maxT} 轮），点击查看理解档案">● 已记忆</button>`
      : '';

    card.innerHTML = `
      <div class="doc-row-top">
        ${state.batchMode ? `<input type="checkbox" class="item-check" ${state.selectedPaths.has(d.filePath) ? 'checked' : ''} />` : ''}
        <button class="star-btn ${d.starred ? 'on' : ''}" title="星标置顶">${d.starred ? '★' : '☆'}</button>
        ${chHtml}
        <div class="item-title" title="${escapeHtml(d.filePath)}">${escapeHtml(d.fileName)}</div>
        ${mirHtml}
      </div>
      <div class="doc-row-bottom">
        <div class="doc-meta-left">
          ${extBadgeHtml(d.fileName)}
          <span class="item-sub">${wordHtml}${fmtSize(d.sizeBytes)}</span>
          <button class="status-pill ${d.status || 'draft'}" title="点击切换文档状态">${stInfo.label}</button>
          ${tagsHtml}
        </div>
        <div class="item-actions">
          ${cacheHtml}
          ${activeMirror ? '<button class="ghost-btn mini act-diff">对比</button><button class="ghost-btn mini act-commit" style="color:var(--success-text);">✅ 替换原稿</button>' : ''}
          <button class="primary-btn act-mirror" style="padding:3px 9px;font-size:11px;" title="打开安全镜像副本进行修改，原稿 100% 不受影响">${activeMirror ? '继续镜像' : '🛡️ 镜像修改'}</button>
          <button class="ghost-btn mini act-more" title="更多操作（打开原稿 / 通读 / 体检 / 重命名 / 删除）">⋯</button>
        </div>
      </div>
    `;

// @mod 2026-12-19 Toggle selected-preview class in place so dblclick never loses target DOM
    card.onclick = (e) => {
      if (e.target.closest('button, input')) return;
      document.querySelectorAll('#docs-list .doc-card.selected-preview').forEach((el) => el.classList.remove('selected-preview'));
      card.classList.add('selected-preview');
      previewCtrl.loadPreview(proj, d, 'doc');
    };
    card.ondblclick = (e) => {
      if (e.target.closest('button, input')) return;
      mirrorsCtrl.openMirrorEdit(proj, d);
    };
    const chk = card.querySelector('.item-check');
    if (chk) {
      chk.onchange = (e) => {
        if (e.target.checked) state.selectedPaths.add(d.filePath);
        else state.selectedPaths.delete(d.filePath);
        updateBatchBar();
      };
    }
    card.querySelector('.star-btn').onclick = async () => {
      await api('/api/projects/doc-meta', 'POST', { projectId: proj.id, filePath: d.filePath, starred: !d.starred });
      await refreshAll();
    };
    card.querySelector('.status-pill').onclick = async () => {
      await api('/api/projects/doc-meta', 'POST', { projectId: proj.id, filePath: d.filePath, status: stInfo.next });
      setStatus(`✓ 已切换状态为「${STATUS_META[stInfo.next].label}」`);
      await refreshAll();
    };
    card.querySelector('.act-mirror').onclick = () => mirrorsCtrl.openMirrorEdit(proj, d);
    card.querySelector('.act-more').onclick = (e) => {
      e.stopPropagation();
      const rect = e.currentTarget.getBoundingClientRect();
      openFileContextMenu({ clientX: rect.left - 140, clientY: rect.bottom + 4 }, proj, d, 'doc');
    };
    const diffBtn = card.querySelector('.act-diff');
    if (diffBtn && activeMirror) diffBtn.onclick = () => mirrorsCtrl.openMirrorDiffModal(activeMirror);
    const commitBtn = card.querySelector('.act-commit');
    if (commitBtn && activeMirror) commitBtn.onclick = () => mirrorsCtrl.confirmCommitMirror(activeMirror);
    const viewBtn = card.querySelector('.act-view');
    if (viewBtn) viewBtn.onclick = () => showDigest(proj, d);
    card.oncontextmenu = (e) => { e.preventDefault(); openFileContextMenu(e, proj, d, 'doc'); };
    return card;
  }

  function renderSettings(proj) {
    $('settings-dir-text').textContent = proj.settingsDir || '未绑定';
    $('btn-unbind-settings').disabled = !proj.settingsDir;
    const list = $('settings-list');
    list.innerHTML = '';
    const q = state.searchQuery.trim().toLowerCase();
    const sfiles = q ? proj.settingFiles.filter((sf) => sf.relPath.toLowerCase().includes(q)) : proj.settingFiles;
    if (!sfiles.length) {
      list.innerHTML = `<div class="muted" style="padding:18px;">${q ? '未找到匹配的设定文件。' : '暂无设定文件。点击右上角「📂 绑定设定目录」或直接拖入文件。'}</div>`;
      return;
    }
    for (const sf of sfiles) {
      const card = document.createElement('div');
      const isSelSet = state.previewPath && state.previewPath.toLowerCase() === sf.filePath.toLowerCase();
      card.className = `item-card doc-card ${isSelSet ? 'selected-preview' : ''}`;
      const wordHtml = sf.wordCount != null ? `📝 ${sf.wordCount.toLocaleString()}字 · ` : '';
      card.innerHTML = `
        <div class="doc-row-top">
          ${extBadgeHtml(sf.fileName)}
          <div class="item-title" title="${escapeHtml(sf.filePath)}">${escapeHtml(sf.relPath)}</div>
        </div>
        <div class="doc-row-bottom" style="padding-left:0;">
          <span class="item-sub">${wordHtml}${fmtSize(sf.sizeBytes)}</span>
          <div class="item-actions">
            <button class="ghost-btn mini act-open">打开查看</button>
          </div>
        </div>
      `;
      card.onclick = (e) => {
        if (e.target.closest('button')) return;
        document.querySelectorAll('#settings-list .doc-card.selected-preview').forEach((el) => el.classList.remove('selected-preview'));
        card.classList.add('selected-preview');
        previewCtrl.loadPreview(proj, sf, 'setting');
      };
      card.ondblclick = () => window.overlayApi.openExternalFile(sf.filePath);
      card.querySelector('.act-open').onclick = () => window.overlayApi.openExternalFile(sf.filePath);
      card.oncontextmenu = (e) => { e.preventDefault(); openFileContextMenu(e, proj, sf, 'setting'); };
      list.appendChild(card);
    }
  }

  return { renderDocs, renderSettings, updateBatchBar, getFilteredDocs };
};
