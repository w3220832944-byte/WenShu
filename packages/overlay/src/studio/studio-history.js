// @updated 2026-12-19
window.createStudioHistory = function createStudioHistory(ctx) {
  const { $, api, escapeHtml, setStatus, studioMenu, getActiveProject } = ctx;

  function renderDiffHtml(tokens) {
    if (!Array.isArray(tokens) || !tokens.length) return '<span class="muted">（无差异预览）</span>';
    return tokens.map((t) => {
      const txt = escapeHtml(t.text ?? t.value ?? '');
      if (t.type === 'del') return `<span class="diff-del">${txt}</span>`;
      if (t.type === 'add') return `<span class="diff-add">${txt}</span>`;
      return txt;
    }).join('');
  }

  async function loadHistory() {
    const proj = getActiveProject();
    const list = $('history-list');
    list.innerHTML = '<div class="muted" style="padding:14px;">正在加载改稿历史…</div>';
    const qs = proj ? `?projectId=${encodeURIComponent(proj.id)}&limit=60` : '?limit=60';
    const data = await api(`/api/history${qs}`);
    const entries = data.entries || [];
    list.innerHTML = '';

    if (!entries.length) {
      list.innerHTML = '<div class="muted" style="padding:18px;">暂无改稿历史。使用 Alt+Q 实时改稿并「接受替换」后，每次修改都会自动在此留存快照，支持一键回滚。</div>';
      return;
    }

    for (const e of entries) {
      const card = document.createElement('div');
      card.className = 'item-card';
      card.style.flexDirection = 'column';
      card.style.alignItems = 'stretch';
      const timeStr = new Date(e.timestamp).toLocaleString('zh-CN');
// @mod 2026-12-19 Theme-aware badge colors (including ai-insert) & danger:true on rollback confirm
      const kindBadge = e.kind === 'mirror-edit'
        ? '<span class="tag-chip" style="background:rgba(217,119,6,0.14);color:var(--warning, #d97706);border-color:rgba(217,119,6,0.4);">🛡️ 镜像内改稿</span>'
        : e.kind === 'mirror-commit'
        ? '<span class="tag-chip" style="background:var(--success-bg, rgba(34,197,94,0.16));color:var(--success-text, #16a34a);border-color:var(--success-border, rgba(34,197,94,0.45));">✅ 镜像合并入原稿</span>'
        : e.kind === 'ai-insert'
        ? '<span class="tag-chip" style="background:var(--accent-bg, rgba(99,102,241,0.16));color:var(--accent-text, var(--primary));">✨ 光标处创作</span>'
        : e.kind === 'rollback-backup'
        ? '<span class="tag-chip" style="background:rgba(217,119,6,0.14);color:var(--warning, #d97706);">回滚备份</span>'
        : `<span class="tag-chip">${escapeHtml(e.provider || 'AI')}</span>`;

      card.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div style="min-width:0;">
            ${kindBadge}
            <strong style="margin-left:6px;">${escapeHtml(e.fileName)}</strong>
            <span class="muted" style="margin-left:8px;">${timeStr}</span>
          </div>
          <div class="item-actions">
            ${e.hasSnapshot ? '<button class="primary-btn act-rollback" style="padding:3px 9px;font-size:11px;">⏪ 回滚到此版本</button>' : '<span class="muted">无快照</span>'}
            <button class="ghost-btn mini act-open">打开文档</button>
            <button class="danger-ghost-btn mini act-del" style="padding:3px 7px;font-size:11px;">删除记录</button>
          </div>
        </div>
        <div class="muted" style="margin-top:4px;">改稿要求：${escapeHtml(e.instruction || '实时改稿')}</div>
        <div class="diff-box">${renderDiffHtml(e.diff)}</div>
      `;

      const rbBtn = card.querySelector('.act-rollback');
      if (rbBtn) {
        rbBtn.onclick = async () => {
          const ok = await studioMenu.openConfirmModal({
            title: '确认回滚文档版本',
            message: `将把「${e.fileName}」恢复到 ${timeStr} 修改前的完整内容。\n（回滚前会自动把当前版本存为一条安全备份，随时可再切回。）`,
            okText: '确认回滚',
            danger: true,
          });
          if (!ok) return;
          const r = await api('/api/history/rollback', 'POST', { historyId: e.id });
          if (r.ok) {
            setStatus(`✓ 已将 ${r.fileName} 回滚至历史版本`);
            await loadHistory();
          } else {
            setStatus(`回滚失败：${r.error || '未知错误'}`);
          }
        };
      }
      card.querySelector('.act-open').onclick = () => e.filePath && window.overlayApi.openExternalFile(e.filePath);
      card.querySelector('.act-del').onclick = async () => {
        await api('/api/history/delete', 'POST', { historyId: e.id });
        await loadHistory();
      };
      list.appendChild(card);
    }
  }

  return { loadHistory };
};
