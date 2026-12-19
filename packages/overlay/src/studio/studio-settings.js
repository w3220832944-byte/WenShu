// @updated 2026-12-19
window.createStudioSettings = function createStudioSettings(ctx) {
  // @mod 2026-12-19 Include state in destructured ctx for Studio Pet settings
  const { $, state, api, escapeHtml, setStatus, refreshAll, studioMenu } = ctx;

  async function renderConfigCenter() {
    const root = $('config-center-root');
    root.innerHTML = '<div class="muted" style="padding:12px;">正在加载配置…</div>';
    const [cfgRes, tplRes] = await Promise.all([api('/api/config'), api('/api/templates')]);
    const cfg = cfgRes.config || {};
    const statuses = cfgRes.providersStatus || {};
    const profiles = tplRes.profiles || cfgRes.profiles || [];
    const customTpls = tplRes.customTemplates || [];
    root.innerHTML = '';

    // 0. Visual Theme Picker
    const themeSec = document.createElement('div');
    themeSec.className = 'cfg-section';
    const curTheme = document.documentElement.getAttribute('data-theme') || cfg.theme || 'midnight';
    themeSec.innerHTML = '<h3>🎨 界面外观主题（工作台与贴边悬浮窗同步切换）</h3><div class="theme-grid"></div>';
    const grid = themeSec.querySelector('.theme-grid');
    for (const t of window.STUDIO_THEMES || []) {
      const btn = document.createElement('button');
      btn.className = `theme-swatch ${t.id === curTheme ? 'active' : ''}`;
      btn.innerHTML = `
        <span class="swatch-dots">${t.colors.map((c) => `<span class="swatch-dot" style="background:${c};"></span>`).join('')}</span>
        <span><div style="font-weight:600;font-size:12px;">${escapeHtml(t.name)}</div><div class="muted">${escapeHtml(t.desc)}</div></span>
      `;
      btn.onclick = () => {
        window.applyStudioTheme(t.id, { persist: true, api });
        setStatus(`🎨 已切换主题：${t.name}`);
        renderConfigCenter();
      };
      grid.appendChild(btn);
    }
    root.appendChild(themeSec);

    // @mod 2026-12-19 0.5 Overlay Style (Classic vs AI Desktop Pet Comic Bubble) & Custom Pet Manager
    if (typeof window.renderStudioPetSettingsSection === 'function') {
      await window.renderStudioPetSettingsSection({
        root,
        cfg,
        state,
        api,
        escapeHtml,
        setStatus,
        reloadSettings: () => renderConfigCenter(),
      });
    }

    // 1. Overlay Trigger Mode & Authorized Auto-Dock Apps
    // @mod 2026-12-19
    const KNOWN_APPS = [
      { id: 'obsidian', name: 'Obsidian', procs: ['obsidian'] },
      { id: 'word', name: 'Microsoft Word', procs: ['winword'] },
      { id: 'wps', name: 'WPS Office', procs: ['wps', 'wpsoffice'] },
      { id: 'typora', name: 'Typora', procs: ['typora'] },
      { id: 'notepad', name: '记事本', procs: ['notepad'] },
      { id: 'vscode', name: 'VS Code', procs: ['code'] },
      { id: 'cursor', name: 'Cursor', procs: ['cursor'] },
      { id: 'notion', name: 'Notion', procs: ['notion'] },
      { id: 'excel', name: 'Excel 表格', procs: ['excel', 'et'] },
      { id: 'ppt', name: 'PPT 演示', procs: ['powerpnt', 'wpp'] },
      { id: 'scrivener', name: 'Scrivener', procs: ['scrivener'] },
    ];
    const knownProcSet = new Set(KNOWN_APPS.flatMap((a) => a.procs));

    const modeSec = document.createElement('div');
    modeSec.className = 'cfg-section';
    const curTrigger = cfg.overlayTriggerMode === 'auto-dock' ? 'auto-dock' : 'hotkey';
    let authorizedSet = new Set(Array.isArray(cfg.autoDockApps) ? cfg.autoDockApps : ['obsidian', 'winword', 'wps', 'wpsoffice', 'notepad', 'typora']);

    const saveTriggerState = async (nextMode, msg) => {
      const apps = [...authorizedSet];
      await api('/api/config', 'PUT', {
        overlayTriggerMode: nextMode,
        liveSelectionSync: nextMode === 'auto-dock',
        autoDockApps: apps,
      });
      await window.overlayApi.updateTriggerMode?.({
        overlayTriggerMode: nextMode,
        liveSelectionSync: nextMode === 'auto-dock',
        autoDockApps: apps,
      });
      if (msg) setStatus(msg);
    };

    modeSec.innerHTML = `
      <h3>🪟 悬浮窗唤起与授权自动弹出</h3>
      <div class="theme-grid" style="grid-template-columns:repeat(auto-fit,minmax(240px,1fr));">
        <button type="button" class="theme-swatch ${curTrigger === 'hotkey' ? 'active' : ''}" data-trigger="hotkey" style="align-items:flex-start;text-align:left;padding:10px 12px;">
          <span style="font-size:18px;line-height:1;">⌨️</span>
          <span>
            <div style="font-weight:600;font-size:12.5px;">纯快捷键呼出（默认）</div>
            <div class="muted" style="margin-top:3px;line-height:1.45;">任意软件都不自动弹出；选中文字后按 <b>${escapeHtml(cfg.hotkey || 'Alt+Q')}</b> 呼出贴边悬浮窗，改完自动缩成耳标。</div>
          </span>
        </button>
        <button type="button" class="theme-swatch ${curTrigger === 'auto-dock' ? 'active' : ''}" data-trigger="auto-dock" style="align-items:flex-start;text-align:left;padding:10px 12px;">
          <span style="font-size:18px;line-height:1;">✨</span>
          <span>
            <div style="font-weight:600;font-size:12.5px;">授权软件自动弹出 + 划词实时同步</div>
            <div class="muted" style="margin-top:3px;line-height:1.45;">打开/切到下方已授权软件时自动贴边弹出，划词实时填入、取消选中自动清空；未授权软件仍需按 <b>${escapeHtml(cfg.hotkey || 'Alt+Q')}</b> 呼出。</div>
          </span>
        </button>
      </div>
      <div id="cfg-autodock-box" class="${curTrigger === 'auto-dock' ? '' : 'hidden'}" style="margin-top:10px;padding:10px 12px;border:1px solid var(--border);border-radius:9px;background:var(--bg);display:flex;flex-direction:column;gap:8px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <strong style="font-size:12px;">✅ 授权自动弹出悬浮窗的软件（点击勾选/取消，未选软件默认不弹出）</strong>
          <button type="button" id="cfg-scan-apps" class="ghost-btn mini">🔍 扫描已打开软件</button>
        </div>
        <div id="cfg-app-chips" style="display:flex;flex-wrap:wrap;gap:6px;"></div>
        <div id="cfg-scanned-box" class="hidden" style="display:flex;flex-wrap:wrap;gap:6px;padding-top:4px;border-top:1px dashed var(--border);"></div>
        <div class="cfg-row" style="margin-top:2px;">
          <input id="cfg-custom-app" class="input" style="max-width:240px;" placeholder="自定义软件进程名（如 notepad++ / sublime_text）" />
          <button type="button" id="cfg-add-app" class="ghost-btn mini">＋ 添加授权</button>
        </div>
      </div>
    `;

    const renderAppChips = () => {
      const box = modeSec.querySelector('#cfg-app-chips');
      box.innerHTML = '';
      for (const item of KNOWN_APPS) {
        const on = item.procs.some((p) => authorizedSet.has(p));
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `chip ${on ? 'active' : ''}`;
        b.textContent = `${on ? '✓ ' : ''}${item.name}`;
        b.title = `进程名: ${item.procs.join(', ')}`;
        b.onclick = async () => {
          if (on) item.procs.forEach((p) => authorizedSet.delete(p));
          else item.procs.forEach((p) => authorizedSet.add(p));
          renderAppChips();
          await saveTriggerState('auto-dock', on ? `已取消「${item.name}」自动弹出授权` : `✓ 已授权「${item.name}」打开时自动弹出悬浮窗`);
        };
        box.appendChild(b);
      }
      for (const proc of [...authorizedSet]) {
        if (knownProcSet.has(proc)) continue;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'chip active';
        b.textContent = `✓ ${proc} ×`;
        b.title = '点击移除该自定义授权软件';
        b.onclick = async () => {
          authorizedSet.delete(proc);
          renderAppChips();
          await saveTriggerState('auto-dock', `已移除自定义软件「${proc}」`);
        };
        box.appendChild(b);
      }
    };
    renderAppChips();

    modeSec.querySelectorAll('[data-trigger]').forEach((btn) => {
      btn.onclick = async () => {
        const nextMode = btn.dataset.trigger === 'auto-dock' ? 'auto-dock' : 'hotkey';
        await saveTriggerState(
          nextMode,
          nextMode === 'auto-dock'
            ? `✨ 已开启「授权软件自动弹出 + 划词实时同步」（已授权 ${authorizedSet.size} 个进程）`
            : `⌨️ 已切换为「纯快捷键呼出 (${cfg.hotkey || 'Alt+Q'})」模式`
        );
        renderConfigCenter();
      };
    });

    modeSec.querySelector('#cfg-add-app').onclick = async () => {
      const inp = modeSec.querySelector('#cfg-custom-app');
      const val = inp.value.trim().toLowerCase().replace(/\.exe$/i, '');
      if (!val) return;
      authorizedSet.add(val);
      inp.value = '';
      renderAppChips();
      await saveTriggerState('auto-dock', `✓ 已授权「${val}」自动弹出悬浮窗`);
    };

    modeSec.querySelector('#cfg-scan-apps').onclick = async () => {
      const scanBox = modeSec.querySelector('#cfg-scanned-box');
      scanBox.classList.remove('hidden');
      scanBox.innerHTML = '<span class="muted">正在扫描桌面已打开的窗口…</span>';
      const running = (await window.overlayApi.listRunningApps?.()) || [];
      scanBox.innerHTML = '';
      if (!running.length) {
        scanBox.innerHTML = '<span class="muted">未扫描到其他已打开窗口。</span>';
        return;
      }
      for (const appInfo of running) {
        const key = String(appInfo.processName || '').toLowerCase();
        const already = authorizedSet.has(key);
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `chip ${already ? 'active' : ''}`;
        b.textContent = `${already ? '✓ ' : '＋ '}${appInfo.processName}`;
        b.title = appInfo.title || appInfo.processName;
        b.onclick = async () => {
          if (authorizedSet.has(key)) authorizedSet.delete(key);
          else authorizedSet.add(key);
          renderAppChips();
          b.classList.toggle('active', authorizedSet.has(key));
          b.textContent = `${authorizedSet.has(key) ? '✓ ' : '＋ '}${appInfo.processName}`;
          await saveTriggerState('auto-dock', authorizedSet.has(key) ? `✓ 已授权「${appInfo.processName}」` : `已取消授权「${appInfo.processName}」`);
        };
        scanBox.appendChild(b);
      }
    };

    root.appendChild(modeSec);

    // 2. Hotkey & Proxy
    const baseSec = document.createElement('div');
    baseSec.className = 'cfg-section';
    baseSec.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <h3>⌨️ 全局快捷键与网络代理</h3>
        <button id="cfg-open-raw" class="ghost-btn mini">打开 config.json 原文件</button>
      </div>
      <div class="cfg-row">
        <label>唤起悬浮窗快捷键</label>
        <input id="cfg-hotkey" class="input" style="max-width:180px;" value="${escapeHtml(cfg.hotkey || 'Alt+Q')}" placeholder="如 Alt+Q / Ctrl+Alt+E" />
        <button id="cfg-save-hotkey" class="primary-btn">应用快捷键</button>
      </div>
      <div class="cfg-row">
        <label>HTTP 代理地址</label>
        <input id="cfg-proxy" class="input" style="max-width:280px;" value="${escapeHtml(cfg.proxy || '')}" placeholder="留空则自动探测本地代理 (17890 / 7890)" />
        <button id="cfg-save-proxy" class="ghost-btn">保存代理</button>
      </div>
    `;
    root.appendChild(baseSec);
    baseSec.querySelector('#cfg-open-raw').onclick = () => window.overlayApi.openConfigFile();
    baseSec.querySelector('#cfg-save-hotkey').onclick = async () => {
      const hk = baseSec.querySelector('#cfg-hotkey').value.trim();
      const res = await window.overlayApi.updateHotkey(hk);
      if (!res?.ok) return setStatus(`快捷键设置失败：${res?.error || '格式无效'}`);
      const r = await api('/api/config', 'PUT', { hotkey: hk });
      if (r?.ok === false || r?.error) return setStatus(`保存失败：${r.error}`);
      window.overlayApi.notifyConfigChanged?.();
      setStatus(`✓ 全局快捷键已生效：${hk}`);
    };
    baseSec.querySelector('#cfg-save-proxy').onclick = async () => {
      const proxy = baseSec.querySelector('#cfg-proxy').value.trim();
      const r = await api('/api/config', 'PUT', { proxy });
      if (r?.ok === false || r?.error) return setStatus(`保存失败：${r.error}`);
      window.overlayApi.notifyConfigChanged?.();
      setStatus(proxy ? `✓ 已保存代理 ${proxy}` : '✓ 已恢复自动探测代理');
    };

    // 2. AI Providers
    const provSec = document.createElement('div');
    provSec.className = 'cfg-section';
    provSec.innerHTML = '<h3>🤖 AI 引擎与 API 接入配置</h3>';
// @mod 2026-12-19 Fix openai-api type check, st.hint, clear API key & light-theme readable status color
    for (const [id, p] of Object.entries(cfg.providers || {})) {
      const st = statuses[id] || {};
      const card = document.createElement('div');
      card.className = 'provider-card';
      const isApi = p.type === 'openai-api' || p.type === 'openai-compatible';
      card.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong>${escapeHtml(p.label || id)} <span class="muted">(${escapeHtml(id)})</span></strong>
          <span class="cache-tag ${st.available ? 'ok' : ''}">${st.available ? '● 可用' : '○ 未配置'}</span>
        </div>
        ${isApi ? `
          <div class="cfg-row"><label>Base URL</label><input class="input p-url" value="${escapeHtml(p.baseUrl || '')}" placeholder="https://api.deepseek.com/v1" /></div>
          <div class="cfg-row">
            <label>API Key</label>
            <input class="input p-key" type="password" placeholder="${p.hasApiKey ? '已保存密钥（留空保持不变）' : '输入 sk-...'}" />
            ${p.hasApiKey ? '<button type="button" class="danger-ghost-btn mini p-clear-key" title="清空已保存的 API Key">清空密钥</button>' : ''}
          </div>
        ` : ''}
        <div class="cfg-row">
          <label>默认模型</label>
          <input class="input p-model" value="${escapeHtml(p.model || '')}" placeholder="模型名称" />
          <button class="ghost-btn mini p-test">测试连通性</button>
          <button class="primary-btn p-save" style="padding:4px 10px;">保存</button>
        </div>
        <div class="muted p-msg">${escapeHtml(st.hint || '')}</div>
      `;
// @mod 2026-12-19 Omit blank apiKey in readPatch (never wipe saved key during connectivity test) & broadcast config sync to overlay
      const readPatch = () => {
        const patch = { model: card.querySelector('.p-model')?.value.trim() || '' };
        if (isApi) {
          patch.baseUrl = card.querySelector('.p-url')?.value.trim() || '';
          const keyVal = card.querySelector('.p-key')?.value.trim() || '';
          if (keyVal) patch.apiKey = keyVal;
        }
        return patch;
      };
      const clearBtn = card.querySelector('.p-clear-key');
      if (clearBtn) {
        clearBtn.onclick = async () => {
          const r = await api('/api/config', 'PUT', { providers: { [id]: { clearApiKey: true } } });
          if (r?.ok === false || r?.error) return setStatus(`清空失败：${r.error}`);
          window.overlayApi.notifyConfigChanged?.();
          setStatus(`✓ 已清空引擎「${p.label || id}」保存的 API Key`);
          await refreshAll();
          renderConfigCenter();
        };
      }
      card.querySelector('.p-save').onclick = async () => {
        const r = await api('/api/config', 'PUT', { providers: { [id]: readPatch() } });
        if (r?.ok === false || r?.error) return setStatus(`保存失败：${r.error}`);
        window.overlayApi.notifyConfigChanged?.();
        setStatus(`✓ 已保存引擎「${p.label || id}」配置`);
        await refreshAll();
        renderConfigCenter();
      };
      card.querySelector('.p-test').onclick = async () => {
        const msg = card.querySelector('.p-msg');
        msg.textContent = '正在测试连通性…';
        msg.style.color = '';
        const r = await api('/api/providers/test', 'POST', { providerId: id, override: readPatch() });
        msg.textContent = (r.ok ? '✓ ' : '✕ ') + (r.message || '');
        msg.style.color = r.ok ? 'var(--success-text, #16a34a)' : 'var(--danger, #dc2626)';
      };
      provSec.appendChild(card);
    }
    root.appendChild(provSec);

    // 3. Per-Mode Custom Presets
    const preSec = document.createElement('div');
    preSec.className = 'cfg-section';
    preSec.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <h3>⚡ 快捷改稿指令自定义（按模式）</h3>
        <select id="cfg-preset-mode" class="select" style="padding:3px 8px;font-size:12px;">
          ${profiles.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)}</option>`).join('')}
        </select>
      </div>
      <div id="cfg-preset-rows" style="display:flex;flex-direction:column;gap:6px;"></div>
      <div class="toolbar-actions">
        <button id="cfg-add-preset" class="ghost-btn mini">＋ 新增指令</button>
        <button id="cfg-save-presets" class="primary-btn">保存当前模式指令</button>
      </div>
    `;
    root.appendChild(preSec);

// @mod 2026-12-19 Edit only basePresets so pluginPresets never duplicate on save
    const drawPresets = () => {
      const modeId = preSec.querySelector('#cfg-preset-mode').value;
      const prof = profiles.find((x) => x.id === modeId) || profiles[0];
      const box = preSec.querySelector('#cfg-preset-rows');
      box.innerHTML = '';
      const editable = prof?.basePresets || prof?.presets || [];
      for (const pr of editable) addPresetRow(box, pr.label, pr.instruction);
      if (prof?.pluginPresets?.length) {
        const note = document.createElement('div');
        note.className = 'muted';
        note.style.marginTop = '4px';
        note.textContent = `🧩 插件自动注入（只读，随插件启停）：${prof.pluginPresets.map((p) => p.label).join('、')}`;
        box.appendChild(note);
      }
    };
    const addPresetRow = (box, lbl = '', ins = '') => {
      const row = document.createElement('div');
      row.className = 'preset-row';
      row.innerHTML = `
        <input class="input pr-lbl" style="max-width:130px;" value="${escapeHtml(lbl)}" placeholder="按钮名" />
        <input class="input pr-ins" value="${escapeHtml(ins)}" placeholder="给 AI 的具体改写指令…" />
        <button class="danger-ghost-btn mini pr-del">✕</button>
      `;
      row.querySelector('.pr-del').onclick = () => row.remove();
      box.appendChild(row);
    };
    preSec.querySelector('#cfg-preset-mode').onchange = drawPresets;
    preSec.querySelector('#cfg-add-preset').onclick = () => addPresetRow(preSec.querySelector('#cfg-preset-rows'));
    preSec.querySelector('#cfg-save-presets').onclick = async () => {
      const modeId = preSec.querySelector('#cfg-preset-mode').value;
      const presets = Array.from(preSec.querySelectorAll('.preset-row')).map((r) => ({
        label: r.querySelector('.pr-lbl').value.trim(),
        instruction: r.querySelector('.pr-ins').value.trim(),
      })).filter((x) => x.label && x.instruction);
      const r = await api('/api/config', 'PUT', { modePresets: { [modeId]: presets } });
      if (r?.ok === false || r?.error) return setStatus(`保存失败：${r.error}`);
      window.overlayApi.notifyConfigChanged?.();
      setStatus('✓ 已保存该模式的快捷改稿指令（悬浮窗已同步）');
      await refreshAll();
      renderConfigCenter();
    };
    drawPresets();

    // 4. Custom Project Templates
    const tplSec = document.createElement('div');
    tplSec.className = 'cfg-section';
    tplSec.innerHTML = `
      <h3>🧩 自定义项目模板（新建项目时可选）</h3>
      <div id="cfg-tpl-list" style="display:flex;flex-direction:column;gap:6px;"></div>
      <div class="cfg-row">
        <input id="tpl-icon" class="input" style="max-width:60px;" value="📑" placeholder="图标" />
        <input id="tpl-name" class="input" placeholder="模板名称（如：法律合同 / 学术论文 / 剧本）" />
      </div>
      <input id="tpl-role" class="input" placeholder="AI 角色定位提示词（如：你是资深法务顾问，严谨审核条款风险）" />
      <input id="tpl-checks" class="input" placeholder="全篇体检检查项（用中文逗号分隔，如：权利义务失衡，违约责任缺失，术语前后不一致）" />
      <div><button id="tpl-create-btn" class="primary-btn">＋ 创建自定义模板</button></div>
    `;
    root.appendChild(tplSec);

    const tplList = tplSec.querySelector('#cfg-tpl-list');
    if (!customTpls.length) {
      tplList.innerHTML = '<div class="muted">暂无自定义模板。在下方创建一个，即可在「＋ 新建项目」的类型下拉框中使用。</div>';
    } else {
      for (const t of customTpls) {
        const row = document.createElement('div');
        row.className = 'preset-row';
        row.innerHTML = `<span class="type-badge">${escapeHtml(t.label)}</span><span class="muted" style="flex:1;">${escapeHtml(t.rolePrompt)}</span><button class="danger-ghost-btn mini">删除</button>`;
        row.querySelector('button').onclick = async () => {
          const ok = await studioMenu.openConfirmModal({ title: '删除模板', message: `确定删除自定义模板「${t.fullName}」吗？`, okText: '删除', danger: true });
          if (!ok) return;
          const r = await api('/api/templates/delete', 'POST', { id: t.id });
          if (r?.ok === false || r?.error) return setStatus(`删除失败：${r.error}`);
          window.overlayApi.notifyConfigChanged?.();
          setStatus(`✓ 已删除模板「${t.fullName}」`);
          await refreshAll();
          renderConfigCenter();
        };
        tplList.appendChild(row);
      }
    }
    tplSec.querySelector('#tpl-create-btn').onclick = async () => {
      const name = tplSec.querySelector('#tpl-name').value.trim();
      if (!name) return setStatus('请填写模板名称');
      const checklist = tplSec.querySelector('#tpl-checks').value.split(/[，,\n]+/).map((s) => s.trim()).filter(Boolean);
      const r = await api('/api/templates', 'POST', {
        icon: tplSec.querySelector('#tpl-icon').value.trim() || '📑',
        name,
        rolePrompt: tplSec.querySelector('#tpl-role').value.trim(),
        auditChecklist: checklist,
      });
      if (r?.ok === false || r?.error) return setStatus(`创建失败：${r.error}`);
      window.overlayApi.notifyConfigChanged?.();
      setStatus(`✓ 已创建自定义模板「${name}」`);
      await refreshAll();
      renderConfigCenter();
    };
  }

  return { renderConfigCenter };
};
