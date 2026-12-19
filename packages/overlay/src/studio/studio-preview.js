// @updated 2026-12-19
window.createStudioPreview = function createStudioPreview(ctx) {
  const { $, state, api, escapeHtml, fmtSize, setStatus, warmupDoc, jumpToAudit, switchTab, mirrorsCtrl } = ctx;

  function fmtDate(ms) {
    if (!ms) return '';
    return new Date(ms).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

// @mod 2026-12-19 Sequence guard prevents slow preview responses from overwriting newer selections
  let previewSeq = 0;

  async function loadPreview(proj, item, kind = 'doc') {
    if (!item?.filePath) return;
    const seq = ++previewSeq;
    state.previewPath = item.filePath;
    $('preview-pane').classList.remove('hidden');
    $('preview-title').textContent = item.fileName || '预览中…';
    $('preview-meta').textContent = '正在读取文档内容与字数…';
    $('preview-body').textContent = '加载中…';
    $('preview-actions').classList.add('hidden');

    const res = await api('/api/doc/preview', 'POST', { filePath: item.filePath, maxChars: 18000 });
    if (seq !== previewSeq) return;
    if (!res?.ok) {
      $('preview-meta').textContent = res?.error || '读取失败';
      $('preview-body').textContent = '';
      return;
    }

    const stats = res.stats;
    const metaParts = [
      stats ? `📝 ${stats.wordCount.toLocaleString()} 字` : '',
      stats ? `¶ ${stats.paragraphs} 段` : '',
      fmtSize(res.sizeBytes),
      res.mtimeMs ? `更新 ${fmtDate(res.mtimeMs)}` : '',
    ].filter(Boolean);
    $('preview-meta').textContent = metaParts.join(' · ');

    const act = $('preview-actions');
    act.innerHTML = '';
    act.classList.remove('hidden');
    const mkBtn = (label, fn, primary = false) => {
      const b = document.createElement('button');
      b.className = primary ? 'primary-btn' : 'ghost-btn mini';
      b.style.padding = '3px 8px';
      b.style.fontSize = '11px';
      b.textContent = label;
      b.onclick = fn;
      act.appendChild(b);
    };
    if (kind === 'doc' && proj) {
      mkBtn('🛡️ 安全镜像修改', () => mirrorsCtrl.openMirrorEdit(proj, item), true);
      mkBtn('📂 打开原稿', () => window.overlayApi.openExternalFile(item.filePath));
      mkBtn('⚡ 通读缓存', () => warmupDoc(proj, item));
      mkBtn('🩺 全篇体检', () => jumpToAudit(item.filePath));
    } else {
      mkBtn('📂 打开', () => window.overlayApi.openExternalFile(item.filePath), true);
    }
    mkBtn('🔍 定位文件夹', () => window.overlayApi.showInFolder(item.filePath));

    if (!res.supported) {
      $('preview-body').textContent = res.note || '暂不支持纯文本预览';
    } else {
      const suffix = res.truncated ? `\n\n……（已预览前 ${res.text.length} 字，全文共 ${res.totalLength} 字，点击「打开」查看完整文档）` : '';
      $('preview-body').textContent = (res.text || '（空文档）') + suffix;
    }
  }

// @mod 2026-12-19 Sequence guard for full-text search prevents stale results overwriting newer searches
  let searchSeq = 0;

  async function runFullTextSearch(proj, query) {
    const q = String(query || '').trim();
    if (!proj || !q) return;
    const seq = ++searchSeq;
    switchTab('search');
    $('search-summary').textContent = `正在全文检索「${q}」…`;
    $('search-results-list').innerHTML = '<div class="muted" style="padding:14px;">正在扫描全部文档与设定内容（含 Word / PDF）…</div>';

    const data = await api('/api/projects/search', 'POST', { projectId: proj.id, query: q, scope: 'all' });
    if (seq !== searchSeq) return;
    const list = $('search-results-list');
    list.innerHTML = '';
    const hits = data.results || [];
    $('search-summary').textContent = `全文检索「${q}」：在 ${data.totalFiles || 0} 个文件中命中 ${hits.length} 份`;
    setStatus(`✓ 全文检索命中 ${hits.length} 份文件`);

    if (!hits.length) {
      list.innerHTML = '<div class="muted" style="padding:18px;">没有匹配到包含该关键词的内容。</div>';
      return;
    }

    for (const h of hits) {
      const card = document.createElement('div');
      card.className = 'item-card';
      card.style.flexDirection = 'column';
      card.style.alignItems = 'stretch';
      const snipsHtml = (h.snippets || []).map((s) =>
        `<div class="search-snippet"><span class="muted">L${s.line}</span> ${escapeHtml(s.before)}<mark>${escapeHtml(s.match)}</mark>${escapeHtml(s.after)}</div>`
      ).join('');
      card.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <div style="min-width:0;">
            <span class="tag-chip">${h.kind === 'setting' ? '设定' : '文档'}</span>
            <strong style="margin-left:6px;">${escapeHtml(h.fileName)}</strong>
            <span class="muted" style="margin-left:6px;">命中 ${h.matchCount} 处</span>
          </div>
          <div class="item-actions">
            <button class="ghost-btn mini act-prev">预览</button>
            <button class="ghost-btn mini act-open">打开</button>
          </div>
        </div>
        ${snipsHtml}
      `;
      card.querySelector('.act-prev').onclick = () => loadPreview(proj, h, h.kind);
      card.querySelector('.act-open').onclick = () => window.overlayApi.openExternalFile(h.filePath);
      list.appendChild(card);
    }
  }

  return { loadPreview, runFullTextSearch };
};
