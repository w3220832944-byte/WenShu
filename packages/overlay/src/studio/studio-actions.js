// @updated 2026-12-19
window.createStudioActions = function createStudioActions(ctx) {
  const { $, state, api, authHeaders, setStatus, refreshAll, studioMenu, getActiveProject, jumpToAudit, jumpToFormatCheck, previewCtrl, mirrorsCtrl, pluginsCtrl, switchTab } = ctx;
  // @mod 2026-12-19 Add cancellable AbortController for Studio warmup & settings compression
  let drawerAbort = null;

  function setDrawerStreaming(active) {
    const stopBtn = $('btn-stop-drawer');
    if (!stopBtn) return;
    stopBtn.classList.toggle('hidden', !active);
    stopBtn.onclick = active ? () => drawerAbort?.abort() : null;
  }

  async function showDigest(proj, doc) {
    const st = await api('/api/context/status', 'POST', { projectId: proj.id, mode: proj.type, docPath: doc.filePath });
    $('digest-drawer').classList.remove('hidden');
    setDrawerStreaming(false);
    $('drawer-title').textContent = `AI 理解档案 · ${doc.fileName}`;
    $('drawer-body').textContent = st.entry?.digest || '暂无缓存摘要';
  }

  async function warmupDoc(proj, doc) {
    drawerAbort?.abort();
    drawerAbort = new AbortController();
    $('digest-drawer').classList.remove('hidden');
    setDrawerStreaming(true);
    $('drawer-title').textContent = `正在通读：${doc.fileName} + ${proj.settingFiles.length} 份设定…`;
    $('drawer-body').textContent = '正在读取全文与设定库并送入 AI 消化…';
    setStatus(`正在通读 ${doc.fileName}…`);
    try {
      const res = await fetch(`${state.bridgeUrl}/api/context/warmup`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        signal: drawerAbort.signal,
        body: JSON.stringify({
          projectId: proj.id,
          mode: proj.type,
          docPath: doc.filePath,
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
      const decoder = new TextDecoder('utf8');
      let buf = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const blocks = buf.split('\n\n');
        buf = blocks.pop() || '';
        for (const b of blocks) {
          const ev = (b.match(/^event:\s*(.+)$/m) || [])[1];
          const data = (b.match(/^data:\s*(.+)$/m) || [])[1];
          if (!data) continue;
          const p = JSON.parse(data);
          if (ev === 'delta') {
            $('drawer-body').textContent = p.fullText;
            $('drawer-body').scrollTop = $('drawer-body').scrollHeight;
          } else if (ev === 'done') {
            $('drawer-title').textContent = `✓ 已缓存记忆 · ${doc.fileName}（后续改稿免重读）`;
            setStatus(`✓ ${doc.fileName} 已完成通读缓存`);
          } else if (ev === 'error') {
            throw new Error(p.message);
          }
        }
      }
      await refreshAll();
    } catch (err) {
      if (err.name === 'AbortError') {
        $('drawer-title').textContent = `已停止通读 · ${doc.fileName}`;
        setStatus('已取消通读任务');
      } else {
        $('drawer-body').textContent = `通读出错：${err.message}`;
        setStatus(`出错：${err.message}`);
      }
    } finally {
      drawerAbort = null;
      setDrawerStreaming(false);
    }
  }

  function openFileContextMenu(e, proj, item, kind) {
    const items = [
      ...(kind === 'doc' ? [{ label: '🛡️ 打开安全镜像修改（不伤原稿）', action: () => mirrorsCtrl.openMirrorEdit(proj, item) }] : []),
      { label: '👁 在右侧预览全文', action: () => previewCtrl.loadPreview(proj, item, kind) },
      { label: '📂 直接打开原稿', action: () => window.overlayApi.openExternalFile(item.filePath) },
      { label: '🔍 在文件夹中显示', action: () => window.overlayApi.showInFolder(item.filePath) },
    ];
    if (kind === 'doc') {
      const hasCache = Boolean(state.cacheMap[item.filePath.toLowerCase()]);
      items.push(
        { label: hasCache ? '↻ 重新通读并刷新记忆' : '⚡ 通读全文并缓存记忆', action: () => warmupDoc(proj, item) },
        ...(hasCache ? [{ label: '🧠 查看已缓存理解档案', action: () => showDigest(proj, item) }] : []),
        { label: '📐 一键校对论文格式 (GB/T 7714)', action: () => jumpToFormatCheck(item.filePath) },
        { label: '🩺 AI 全篇体检', action: () => jumpToAudit(item.filePath) }
      );
      const runnablePlugins = (state.plugins || []).filter((pl) => pl.enabled && (pl.hasTransform || pl.hasAudit));
      for (const pl of runnablePlugins.slice(0, 4)) {
        items.push({
          label: `${pl.icon || '🧩'} 插件：${pl.name}`,
          action: async () => {
            if (!pl.hasTransform) switchTab('plugins');
            await pluginsCtrl.runPlugin(pl, item.filePath, pl.hasTransform ? 'transform' : 'audit');
          },
        });
      }
    }
    items.push(
      { sep: true },
      {
        label: item.starred ? '☆ 取消星标' : '⭐ 星标置顶',
        action: async () => {
          await api('/api/projects/doc-meta', 'POST', { projectId: proj.id, filePath: item.filePath, starred: !item.starred });
          await refreshAll();
        },
      },
      {
        label: '🏷️ 添加标签',
        action: async () => {
          const tag = await studioMenu.openRenameModal({ title: '为文档添加标签', placeholder: '例如：大纲 / 重要 / 爽点 / 待改' });
          if (!tag) return;
          await api('/api/projects/doc-meta', 'POST', { projectId: proj.id, filePath: item.filePath, addTag: tag });
          setStatus(`✓ 已添加标签 #${tag}`);
          await refreshAll();
        },
      },
      {
        label: '✏️ 重命名文件',
        action: async () => {
          const curName = item.fileName.replace(/\.[^.]+$/, '');
          const next = await studioMenu.openRenameModal({ title: '重命名文件（自动保留原后缀）', initialValue: curName });
          if (!next || next === curName) return;
          const r = await api('/api/projects/items/rename', 'POST', { projectId: proj.id, filePath: item.filePath, newBaseName: next });
          setStatus(r.error ? `重命名失败：${r.error}` : `✓ 已重命名为 ${next}`);
          await refreshAll();
        },
      },
      { label: '📋 复制文件路径', action: () => { window.overlayApi.copyText(item.filePath); setStatus('✓ 已复制文件路径'); } },
      { sep: true },
      {
        label: '🚫 移出当前列表（保留硬盘原文件）',
        action: async () => {
          const r = await api('/api/projects/items/remove', 'POST', { projectId: proj.id, kind, filePath: item.filePath });
          if (r?.ok === false || r?.error) return setStatus(`移出失败：${r.error}`);
          state.selectedPaths.delete(item.filePath);
          setStatus(`✓ 已将 ${item.fileName} 移出列表`);
          await refreshAll();
        },
      },
      {
        label: '🗑️ 删除文件（移入系统回收站）',
        danger: true,
        action: async () => {
          const ok = await studioMenu.openConfirmModal({
            title: '移入系统回收站',
            message: `确定将「${item.fileName}」移入 Windows 回收站吗？\n（误删可在系统回收站中还原）`,
            okText: '移入回收站',
            danger: true,
          });
          if (!ok) return;
          const tr = await window.overlayApi.trashFile(item.filePath);
          if (!tr?.ok) return setStatus(`删除失败：${tr?.reason || '未知错误'}`);
          await api('/api/projects/items/remove', 'POST', { projectId: proj.id, kind, filePath: item.filePath });
          state.selectedPaths.delete(item.filePath);
          setStatus(`✓ 已移入回收站：${item.fileName}`);
          await refreshAll();
        },
      }
    );
    studioMenu.showMenu(e.clientX, e.clientY, items);
  }

// @mod 2026-12-19 Remove dead #watcher-badge, attach ?token= to SSE, preserve both docs & settings scroll positions, support cancel on compress
  function startFileWatcher() {
    let es = null;
    const connect = () => {
      try {
        const qs = state.bridgeToken ? `?token=${encodeURIComponent(state.bridgeToken)}` : '';
        es = new EventSource(`${state.bridgeUrl}/api/projects/events${qs}`);
        es.addEventListener('fs-change', async (ev) => {
          try {
            const p = JSON.parse(ev.data || '{}');
            const first = (p.files || [])[0];
            setStatus(first ? `↻ 已自动同步：${first}` : '↻ 检测到外部文件变动，已自动同步');
          } catch {}
          const docsEl = $('docs-list');
          const setsEl = $('settings-list');
          const prevDocsScroll = docsEl ? docsEl.scrollTop : 0;
          const prevSetsScroll = setsEl ? setsEl.scrollTop : 0;
          await refreshAll();
          if (docsEl) docsEl.scrollTop = prevDocsScroll;
          if (setsEl) setsEl.scrollTop = prevSetsScroll;
        });
        es.onerror = () => {
          es.close();
          setTimeout(connect, 4000);
        };
      } catch {}
    };
    connect();
  }

  async function compressProjectSettings(proj) {
    if (!proj) return;
    drawerAbort?.abort();
    drawerAbort = new AbortController();
    $('digest-drawer').classList.remove('hidden');
    setDrawerStreaming(true);
    $('drawer-title').textContent = `正在压缩设定库（${proj.settingFiles.length} 份）为高密度核心记忆卡…`;
    $('drawer-body').textContent = '正在提取红线、人设、数值与主线伏笔，去除冗余废话以大幅省 Token…';
    setStatus('正在压缩项目设定记忆…');
    try {
      const res = await fetch(`${state.bridgeUrl}/api/context/compress-settings`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        signal: drawerAbort.signal,
        body: JSON.stringify({
          projectId: proj.id,
          mode: proj.type,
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
          if (ev === 'delta') {
            $('drawer-body').textContent = p.fullText;
            $('drawer-body').scrollTop = $('drawer-body').scrollHeight;
          } else if (ev === 'done' && p.projectMemory) {
            const pm = p.projectMemory;
            $('drawer-title').textContent = `✓ 设定库压缩完成：${pm.rawChars} 字 → ${pm.compressedChars} 字（省 ${pm.compressionPct}% Token）`;
            setStatus(`✓ 设定记忆已压缩 ${pm.compressionPct}%`);
          } else if (ev === 'error') {
            throw new Error(p.message);
          }
        }
      }
      await refreshAll();
    } catch (err) {
      if (err.name === 'AbortError') {
        $('drawer-title').textContent = '已停止设定库压缩';
        setStatus('已取消设定库压缩');
      } else {
        $('drawer-body').textContent = `压缩失败：${err.message}`;
        setStatus(`压缩失败：${err.message}`);
      }
    } finally {
      drawerAbort = null;
      setDrawerStreaming(false);
    }
  }

  async function compactAllSessions() {
    const r = await api('/api/context/compact', 'POST', {});
    setStatus(`✓ 已瘦身 ${r.slimmedSessions || 0} 个长会话、清理 ${r.removedOrphans || 0} 条失效缓存（保留全部精简记忆）`);
    await refreshAll();
  }

  return { showDigest, warmupDoc, openFileContextMenu, startFileWatcher, compressProjectSettings, compactAllSessions };
};
