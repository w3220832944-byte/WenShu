// @updated 2026-12-19
window.createStudioMirrors = function createStudioMirrors(ctx) {
  const { $, state, api, escapeHtml, setStatus, refreshAll, studioMenu } = ctx;

  function renderDiffTokens(tokens) {
    if (!Array.isArray(tokens) || !tokens.length) return '<span class="muted">镜像内容与原稿完全一致，暂无改动。</span>';
    return tokens.map((t) => {
      const txt = escapeHtml(t.text ?? t.value ?? '');
      if (t.type === 'del') return `<span class="diff-del">${txt}</span>`;
      if (t.type === 'add') return `<span class="diff-add">${txt}</span>`;
      return txt;
    }).join('');
  }

  async function openMirrorEdit(proj, doc) {
    if (!doc?.filePath) return;
    const r = await api('/api/mirrors/open', 'POST', {
      projectId: proj?.id || '',
      originPath: doc.filePath,
    });
    if (!r?.mirror?.mirrorPath) {
      return setStatus(`打开镜像失败：${r?.error || '未知错误'}`);
    }
    await window.overlayApi.openExternalFile(r.mirror.mirrorPath);
    setStatus(`🛡️ 已打开安全镜像「${r.mirror.mirrorFileName}」（原稿完全不受影响，改满意后点「确认替换原稿」）`);
    await refreshAll();
  }

  async function openMirrorDiffModal(mirror) {
    const modal = $('modal-mirror-diff');
    $('mmd-title').textContent = `🔍 镜像 vs 原稿对比 · ${mirror.originName}`;
    $('mmd-warn').classList.add('hidden');
    $('mmd-body').innerHTML = '<span class="muted">正在计算完整红绿差异…</span>';
    modal.classList.remove('hidden');

    const r = await api('/api/mirrors/diff', 'POST', { mirrorId: mirror.id });
    if (!r?.ok) {
      $('mmd-body').textContent = r?.error || '读取对比失败';
      return;
    }
    if (r.originModifiedExternally) {
      $('mmd-warn').textContent = '⚠ 注意：在你编辑镜像期间，原稿文件似乎也被外部修改过！替换前请仔细核对下方差异。';
      $('mmd-warn').classList.remove('hidden');
    }
    if (!r.isTextDiff) {
      $('mmd-body').textContent = r.changed
        ? '该文档为二进制格式（如 Word/PDF），镜像文件已发生改动。点击下方「确认替换原稿」即可覆盖原文件（原稿会自动备份）。'
        : '镜像文件与原稿完全一致，尚无改动。';
    } else if (!r.changed) {
      $('mmd-body').innerHTML = '<span class="muted">镜像文件目前与原稿完全一致，尚未检测到改动（请在编辑器中保存镜像后再点对比）。</span>';
    } else {
      $('mmd-body').innerHTML = renderDiffTokens(r.diff);
    }

    $('mmd-cancel').onclick = () => modal.classList.add('hidden');
    $('mmd-open-mirror').onclick = () => window.overlayApi.openExternalFile(mirror.mirrorPath);
    $('mmd-commit').onclick = async () => {
      modal.classList.add('hidden');
      await confirmCommitMirror(mirror);
    };
  }

// @mod 2026-12-19 Mark commit modal danger:true (no accidental Enter overwrite) + surface discard lock errors
  async function confirmCommitMirror(mirror) {
    const ok = await studioMenu.openConfirmModal({
      title: '确认用镜像替换原稿',
      message: `即将用安全镜像「${mirror.mirrorFileName}」覆盖原稿「${mirror.originName}」。\n\n• 替换前会自动将原稿完整快照写入「改稿历史」，随时可一键回滚\n• 镜像中的改稿记录也会一并留档保存`,
      okText: '✅ 确认替换原稿',
      danger: true,
    });
    if (!ok) return;
    let r = await api('/api/mirrors/commit', 'POST', { mirrorId: mirror.id });
    if (r?.conflict) {
      const forceOk = await studioMenu.openConfirmModal({
        title: '⚠ 原稿已被外部修改',
        message: `${r.error}\n\n确定仍要强制用镜像覆盖原稿吗？（覆盖前原稿仍会自动完整备份至改稿历史）`,
        okText: '强制覆盖原稿',
        danger: true,
      });
      if (!forceOk) return;
      r = await api('/api/mirrors/commit', 'POST', { mirrorId: mirror.id, force: true });
    }
    if (!r?.ok) return setStatus(`替换失败：${r?.error || '未知错误'}`);
    setStatus(`✅ 已安全替换原稿「${mirror.originName}」，原稿旧版已自动存入改稿历史`);
    await refreshAll();
  }

  async function confirmDiscardMirror(mirror) {
    const ok = await studioMenu.openConfirmModal({
      title: '放弃安全镜像',
      message: `确定放弃并删除镜像「${mirror.mirrorFileName}」吗？\n（原稿「${mirror.originName}」丝毫未动，保持原样）`,
      okText: '放弃镜像',
      danger: true,
    });
    if (!ok) return;
    const r = await api('/api/mirrors/discard', 'POST', { mirrorId: mirror.id });
    if (!r?.ok) return setStatus(`放弃失败：${r?.error || '未知错误'}`);
    setStatus(`✓ 已放弃镜像，原稿「${mirror.originName}」未受任何影响`);
    await refreshAll();
  }

  function renderMirrorBanner() {
    const box = $('mirror-banner');
    const mirrors = state.activeMirrors || [];
    if (!mirrors.length) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    box.classList.remove('hidden');
    box.innerHTML = `<div class="mirror-banner-head">🛡️ 正在安全镜像改稿中（原稿 100% 锁定未动 · 确认满意后再替换原稿）</div>`;
    for (const m of mirrors) {
      const row = document.createElement('div');
      row.className = 'mirror-row';
      const stTxt = m.hasChanges ? '已有改动' : '尚无改动';
      row.innerHTML = `
        <div class="mirror-row-info">
          <strong>${escapeHtml(m.originName)}</strong>
          <span class="muted">· ${stTxt}${m.editCount ? ` · 镜像内已 AI 改稿 ${m.editCount} 次` : ''}</span>
        </div>
        <div class="toolbar-actions">
          <button class="ghost-btn mini act-edit">📝 编辑镜像</button>
          <button class="ghost-btn mini act-diff">🔍 对比原稿</button>
          <button class="primary-btn act-commit" style="padding:3px 9px;font-size:11px;">✅ 确认替换原稿</button>
          <button class="danger-ghost-btn mini act-discard" style="padding:3px 8px;font-size:11px;">放弃</button>
        </div>
      `;
      row.querySelector('.act-edit').onclick = () => window.overlayApi.openExternalFile(m.mirrorPath);
      row.querySelector('.act-diff').onclick = () => openMirrorDiffModal(m);
      row.querySelector('.act-commit').onclick = () => confirmCommitMirror(m);
      row.querySelector('.act-discard').onclick = () => confirmDiscardMirror(m);
      box.appendChild(row);
    }
  }

  return { openMirrorEdit, openMirrorDiffModal, confirmCommitMirror, confirmDiscardMirror, renderMirrorBanner };
};
