// @updated 2026-12-19
window.renderStudioPetSettingsSection = async function renderStudioPetSettingsSection({
  root,
  cfg,
  state,
  api,
  escapeHtml,
  setStatus,
  reloadSettings,
}) {
  const petRes = await api('/api/pets');
  const pets = Array.isArray(petRes?.pets) ? petRes.pets : [];
  const credits = Array.isArray(petRes?.credits) && petRes.credits.length
    ? petRes.credits
    : [
        {
          id: 'crosspet',
          repo: 'lokicorvus/crosspet',
          url: 'https://github.com/lokicorvus/crosspet',
          badge: '内置 4 位桌宠直接来源',
          primary: true,
          license: 'CC BY-NC-SA 4.0（立绘）/ MIT（代码）',
          summary: '内置 DeepSeek 蓝鲸女仆、Gemini 星辰紫猫、Claude 橙花书娘、GPT 御姐白龙全套多状态立绘与性格台词来源。鸣谢原型「溟月」上善无形、B站 ZipZipPipe 与社区画师。',
        },
      ];
  const curStyle = cfg.overlayStyle === 'pet' ? 'pet' : 'classic';
  const curPetId = cfg.activePetId || petRes?.activePetId || pets[0]?.id || 'deepseek';
  const curSize = Math.max(96, Math.min(220, Number(cfg.petSize) || 144));
  const curAutoSwitch = cfg.petAutoSwitchByProvider === true;

  const withToken = (relUrl) => {
    if (!relUrl) return '';
    const full = relUrl.startsWith('http') ? relUrl : `${state.bridgeUrl}${relUrl}`;
    if (!state.bridgeToken) return full;
    const sep = full.includes('?') ? '&' : '?';
    return `${full}${sep}token=${encodeURIComponent(state.bridgeToken)}`;
  };

  const savePetConfig = async (patch, statusMsg) => {
    const r = await api('/api/config', 'PUT', patch);
    if (r?.ok === false || r?.error) {
      setStatus(`桌宠配置保存失败：${r.error || '未知错误'}`);
      return false;
    }
    await window.overlayApi.updatePetSettings?.(patch);
    window.overlayApi.notifyConfigChanged?.();
    if (statusMsg) setStatus(statusMsg);
    return true;
  };

  const sec = document.createElement('div');
  sec.className = 'cfg-section';
  sec.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
      <h3>🐾 悬浮窗皮肤样式（保留经典皮肤 · 可切换桌宠漫画皮肤 · 支持自定义添加）</h3>
      ${curStyle === 'pet' ? '<button type="button" id="pet-try-open" class="primary-btn mini">💬 预览桌宠皮肤悬浮窗</button>' : ''}
    </div>

    <div class="theme-grid" style="grid-template-columns:repeat(auto-fit,minmax(250px,1fr));">
      <button type="button" class="theme-swatch ${curStyle === 'classic' ? 'active' : ''}" data-overlay-style="classic" style="align-items:flex-start;text-align:left;padding:10px 12px;">
        <span style="font-size:20px;line-height:1;">🪟</span>
        <span>
          <div style="font-weight:600;font-size:12.5px;">经典贴边悬浮窗（原版保留）</div>
          <div class="muted" style="margin-top:3px;line-height:1.45;">紧凑矩形侧边改稿面板，收起后变为文档右侧迷你耳标，专注简洁高效。</div>
        </span>
      </button>
      <button type="button" class="theme-swatch ${curStyle === 'pet' ? 'active' : ''}" data-overlay-style="pet" style="align-items:flex-start;text-align:left;padding:10px 12px;">
        <span style="font-size:20px;line-height:1;">🐾</span>
        <span>
          <div style="font-weight:600;font-size:12.5px;">桌宠漫画思考气泡皮肤（跟随悬浮窗唤起/隐藏）</div>
          <div class="muted" style="margin-top:3px;line-height:1.45;">不常驻占屏！按快捷键或授权软件自动弹出时，以「AI 桌宠 + 头顶渐大漫画思考气泡」形态出现，支持自由拖拽边角缩放大小，关闭即隐藏。</div>
        </span>
      </button>
    </div>

    <div class="pet-panel-box">
      <div class="pet-options-bar">
        <label class="pet-opt-check">
          <input type="checkbox" id="pet-opt-autoswitch" ${curAutoSwitch ? 'checked' : ''} />
          <span>随所选 AI 引擎自动变身（DeepSeek 蓝鲸 / Gemini 紫猫 / Claude / GPT）</span>
        </label>
        <div class="pet-size-group">
          <span class="muted">桌宠立绘尺寸：</span>
          <button type="button" class="chip ${curSize <= 124 ? 'active' : ''}" data-pet-size="116">小巧</button>
          <button type="button" class="chip ${curSize > 124 && curSize < 164 ? 'active' : ''}" data-pet-size="144">标准</button>
          <button type="button" class="chip ${curSize >= 164 ? 'active' : ''}" data-pet-size="176">大号</button>
          <span class="muted" style="margin-left:6px;">（漫画对话框四边及右下角 ◢ 均可拖拽自由调大小）</span>
        </div>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <strong style="font-size:12.5px;">🎭 选择你的 AI 桌宠（内置 4 只开源热门角色 + 你添加的自定义桌宠）</strong>
        <button type="button" id="pet-toggle-importer" class="ghost-btn mini">＋ 添加自定义桌宠</button>
      </div>

      <div id="pet-gallery" class="pet-gallery"></div>

      <!-- Custom Pet Importer Drawer -->
      <div id="pet-importer" class="pet-importer hidden">
        <div class="pet-importer-head">
          <strong>✨ 添加自定义桌宠（支持 PNG / GIF / WebP / APNG / SVG / 透明 WebM）</strong>
          <button type="button" id="pet-close-importer" class="link-btn">收起</button>
        </div>

        <div class="pet-import-block">
          <div style="font-weight:600;font-size:12px;">方式一：📂 一键导入整个角色文件夹（直接兼容 GitHub CrossPet 角色包 / dsh-pet 动画包）</div>
          <div class="muted">自动识别文件夹里的 character.json 与各状态素材（idle / thinking / writing / busy / happy / pat / oops / sleeping 及中文命名），复制进本地目录持久保存。</div>
          <div class="cfg-row" style="margin-top:4px;">
            <input id="pet-folder-name" class="input" style="max-width:220px;" placeholder="自定义名称（留空自动读取）" />
            <button type="button" id="pet-btn-import-folder" class="primary-btn mini">📂 选择角色文件夹并导入</button>
          </div>
        </div>

        <div class="pet-import-block">
          <div style="font-weight:600;font-size:12px;">方式二：🖼️ 上传单张图 / GIF / WebM（也可按动作分别指定素材）</div>
          <div class="cfg-row" style="margin-top:4px;">
            <input id="pet-file-name" class="input" style="max-width:180px;" placeholder="桌宠名称（必填，如 小橘猫）" />
            <input id="pet-file-greeting" class="input" style="max-width:240px;" placeholder="欢迎台词（可选，如 喵~开始改稿吧！）" />
            <label style="display:inline-flex;align-items:center;gap:5px;font-size:12px;color:var(--muted);">
              主色调
              <input id="pet-file-accent" type="color" value="#6366f1" style="width:28px;height:24px;border:none;background:transparent;cursor:pointer;" />
            </label>
          </div>
          <div class="pet-slot-grid" id="pet-slot-grid"></div>
          <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:6px;">
            <button type="button" id="pet-btn-import-files" class="primary-btn mini">✨ 创建并启用这只桌宠</button>
          </div>
        </div>
      </div>

      <!-- @mod 2026-12-19 Open-source project attribution & GitHub Star CTA card -->
      <div class="pet-credits-card">
        <div class="pet-credits-head">
          <div class="pet-credits-title">⭐ 开源桌宠项目致谢 · 去 GitHub 给原作者点亮 Star</div>
        </div>
        <div class="pet-credits-note">
          文枢内置的 AI 桌宠立绘与设定源自以下 GitHub 开源项目。为了开箱即用我们提前内置了素材，但不想因此减少原作者原本应收获的关注与认可——如果你喜欢这些桌宠，顺手点击下方按钮前往原仓库点亮一颗 ⭐ Star 支持开源创作者吧！
        </div>
        <div class="pet-credit-list">
          ${credits.map((c) => `
            <div class="pet-credit-item ${c.primary ? 'is-primary' : ''}">
              <div class="pet-credit-info">
                <div class="pet-credit-repo-row">
                  <strong class="pet-credit-repo">${escapeHtml(c.repo)}</strong>
                  <span class="pet-credit-badge ${c.primary ? 'is-primary' : ''}">${escapeHtml(c.badge || '开源项目')}</span>
                  ${c.license ? `<span class="pet-credit-license">${escapeHtml(c.license)}</span>` : ''}
                </div>
                <div class="pet-credit-summary">${escapeHtml(c.summary || '')}</div>
              </div>
              <button
                type="button"
                class="pet-star-btn ${c.primary ? 'is-primary' : ''}"
                data-external-url="${escapeHtml(c.url)}"
                data-repo-name="${escapeHtml(c.repo)}"
                title="在浏览器中打开 ${escapeHtml(c.url)} 点亮 Star"
              >
                <span>⭐</span>
                <span>${c.primary ? '去 GitHub 点亮 Star' : '去点亮 Star'}</span>
                <span class="pet-star-arrow">↗</span>
              </button>
            </div>
          `).join('')}
        </div>
      </div>
    </div>
  `;

  // Style switcher buttons
  sec.querySelectorAll('[data-overlay-style]').forEach((btn) => {
    btn.onclick = async () => {
      const nextStyle = btn.dataset.overlayStyle === 'pet' ? 'pet' : 'classic';
      const ok = await savePetConfig(
        { overlayStyle: nextStyle },
        nextStyle === 'pet'
          ? '🐾 已切换为「桌宠漫画气泡皮肤」（平时不占屏，按快捷键或打开授权写作软件时自动以桌宠样式弹出）'
          : '🪟 已切回「经典贴边悬浮窗」皮肤'
      );
      if (ok) reloadSettings();
    };
  });

  sec.querySelector('#pet-try-open')?.addEventListener('click', () => {
    window.overlayApi.openCompanionForDoc?.({ sourceApp: '皮肤预览' });
  });

  sec.querySelector('#pet-opt-autoswitch').onchange = async (e) => {
    const val = e.target.checked;
    await savePetConfig(
      { petAutoSwitchByProvider: val },
      val ? '✨ 已开启随 AI 引擎自动切换桌宠形象' : '已固定使用当前选中的桌宠形象'
    );
  };

  sec.querySelectorAll('[data-pet-size]').forEach((btn) => {
    btn.onclick = async () => {
      const sz = Number(btn.dataset.petSize) || 144;
      const ok = await savePetConfig({ petSize: sz }, `✓ 已调整桌宠尺寸为 ${sz}px`);
      if (ok) reloadSettings();
    };
  });

  // Render Pet Gallery Cards
  const gallery = sec.querySelector('#pet-gallery');
  const PREVIEW_POSES = [
    { key: 'idle', label: '待机' },
    { key: 'thinking', label: '思考' },
    { key: 'writing', label: '忙碌' },
    { key: 'happy', label: '开心' },
    { key: 'pat', label: '摸头' },
  ];

  for (const pet of pets) {
    const isActive = pet.id === curPetId;
    const card = document.createElement('div');
    card.className = `pet-card ${isActive ? 'active' : ''}`;
    card.style.setProperty('--card-accent', pet.accent || '#6366f1');

    const idleAsset = pet.poses?.idle || pet.avatar;
    const mediaHtml = idleAsset?.mediaType === 'video'
      ? `<video class="pet-card-media" src="${escapeHtml(withToken(idleAsset.url))}" autoplay loop muted playsinline></video>`
      : `<img class="pet-card-media" src="${escapeHtml(withToken(idleAsset?.url || ''))}" alt="${escapeHtml(pet.name)}" />`;

    const availPreview = PREVIEW_POSES.filter((p) => pet.poses?.[p.key]);
    card.innerHTML = `
      <div class="pet-card-stage">
        ${mediaHtml}
        <span class="pet-card-tag">${pet.builtin ? '开源内置' : '自定义'} · ${pet.poseCount || 1}动作</span>
      </div>
      <div class="pet-card-meta">
        <div class="pet-card-title">
          <span class="pet-accent-dot" style="background:${escapeHtml(pet.accent || '#6366f1')};"></span>
          <span>${escapeHtml(pet.name)}</span>
        </div>
        <div class="muted" style="font-size:11px;">${escapeHtml(pet.outfit || '')}</div>
        ${pet.sourceRepo?.url ? `
          <button
            type="button"
            class="pet-card-source-link"
            data-external-url="${escapeHtml(pet.sourceRepo.url)}"
            data-repo-name="${escapeHtml(pet.sourceRepo.repo)}"
            title="来自开源项目 ${escapeHtml(pet.sourceRepo.repo)}，点击去 GitHub 点亮 Star"
          >
            <span class="pet-card-source-repo">来源：${escapeHtml(pet.sourceRepo.repo)}</span>
            <span class="pet-card-star-tag">⭐ Star</span>
          </button>
        ` : ''}
      </div>
      ${availPreview.length > 1 ? `
        <div class="pet-pose-bar">
          ${availPreview.map((p, idx) => `<button type="button" class="pet-pose-btn ${idx === 0 ? 'on' : ''}" data-pose="${p.key}">${p.label}</button>`).join('')}
        </div>
      ` : ''}
      <div class="pet-card-actions">
        <button type="button" class="pet-use-btn ${isActive ? 'primary-btn' : 'ghost-btn'} mini" style="flex:1;">${isActive ? '✓ 当前使用中' : '选用这只'}</button>
        ${!pet.builtin ? '<button type="button" class="pet-del-btn ghost-btn mini" title="删除该自定义桌宠">🗑</button>' : ''}
      </div>
    `;

    // Live pose preview switcher on card
    card.querySelectorAll('.pet-pose-btn').forEach((pb) => {
      pb.onclick = (e) => {
        e.stopPropagation();
        const poseAsset = pet.poses?.[pb.dataset.pose];
        if (!poseAsset) return;
        card.querySelectorAll('.pet-pose-btn').forEach((x) => x.classList.remove('on'));
        pb.classList.add('on');
        const stage = card.querySelector('.pet-card-stage');
        const oldMedia = stage.querySelector('.pet-card-media');
        if (poseAsset.mediaType === 'video') {
          const v = document.createElement('video');
          v.className = 'pet-card-media';
          v.src = withToken(poseAsset.url);
          v.autoplay = true;
          v.loop = true;
          v.muted = true;
          v.playsInline = true;
          oldMedia?.replaceWith(v);
        } else {
          const img = document.createElement('img');
          img.className = 'pet-card-media';
          img.src = withToken(poseAsset.url);
          img.alt = pet.name;
          oldMedia?.replaceWith(img);
        }
      };
    });

    card.querySelector('.pet-use-btn').onclick = async () => {
      const patch = curStyle === 'pet' ? { activePetId: pet.id } : { overlayStyle: 'pet', activePetId: pet.id };
      const ok = await savePetConfig(patch, `🐾 已启用桌宠「${pet.name}」`);
      if (ok) reloadSettings();
    };

    card.querySelector('.pet-del-btn')?.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!confirm(`确定删除自定义桌宠「${pet.name}」吗？`)) return;
      const res = await api('/api/pets/delete', 'POST', { id: pet.id });
      if (res?.ok === false || res?.error) {
        return setStatus(`删除失败：${res.error || '未知错误'}`);
      }
      if (pet.id === curPetId) {
        const fallback = (res.pets || [])[0]?.id || 'deepseek';
        await savePetConfig({ activePetId: fallback }, `已删除「${pet.name}」`);
      } else {
        window.overlayApi.notifyConfigChanged?.();
        setStatus(`✓ 已删除自定义桌宠「${pet.name}」`);
      }
      reloadSettings();
    });

    gallery.appendChild(card);
  }

  // Custom Importer Drawer
  const importer = sec.querySelector('#pet-importer');
  sec.querySelector('#pet-toggle-importer').onclick = () => importer.classList.toggle('hidden');
  sec.querySelector('#pet-close-importer').onclick = () => importer.classList.add('hidden');

  // Folder Import
  sec.querySelector('#pet-btn-import-folder').onclick = async () => {
    const folderPath = await window.overlayApi.pickFolder('选择桌宠角色文件夹（支持 CrossPet / dsh-pet / 自定义图片目录）');
    if (!folderPath) return;
    const customName = sec.querySelector('#pet-folder-name').value.trim();
    setStatus('正在扫描并导入桌宠角色包…');
    const res = await api('/api/pets/import-folder', 'POST', {
      folderPath,
      name: customName,
    });
    if (res?.ok === false || res?.error) {
      return setStatus(`导入失败：${res.error || '未知错误'}`);
    }
    const newPet = res.pet;
    const matchedCnt = res.matchedPoses?.length || newPet?.poseCount || 1;
    await savePetConfig(
      { overlayStyle: 'pet', activePetId: newPet.id },
      `✨ 已导入并启用桌宠「${newPet.name}」（自动匹配 ${matchedCnt} 个动作）`
    );
    reloadSettings();
  };

  // File-by-File Custom Pet Importer
  const SLOT_DEFS = [
    { key: 'idle', label: '待机形象 (必填)', required: true },
    { key: 'listening', label: '倾听/呼出 (可选)' },
    { key: 'thinking', label: '思考中 (可选)' },
    { key: 'writing', label: '忙碌改稿 (可选)' },
    { key: 'happy', label: '完成开心 (可选)' },
    { key: 'pat', label: '摸头反应 (可选)' },
    { key: 'oops', label: '出错冒汗 (可选)' },
    { key: 'sleeping', label: '打瞌睡 (可选)' },
  ];
  const pickedFiles = {};
  const slotGrid = sec.querySelector('#pet-slot-grid');
  for (const s of SLOT_DEFS) {
    const row = document.createElement('div');
    row.className = 'pet-slot-item';
    row.innerHTML = `
      <span class="pet-slot-label">${s.required ? '<b>*</b> ' : ''}${escapeHtml(s.label)}</span>
      <span class="pet-slot-file muted">未选择</span>
      <button type="button" class="ghost-btn mini">选择文件</button>
    `;
    const fileTxt = row.querySelector('.pet-slot-file');
    row.querySelector('button').onclick = async () => {
      const fp = await window.overlayApi.pickMediaFile(`选择「${s.label}」图片或透明动画`);
      if (!fp) return;
      pickedFiles[s.key] = fp;
      const base = fp.split(/[\\/]/).pop() || fp;
      fileTxt.textContent = base;
      fileTxt.title = fp;
      fileTxt.style.color = 'var(--text)';
    };
    slotGrid.appendChild(row);
  }

  sec.querySelector('#pet-btn-import-files').onclick = async () => {
    const name = sec.querySelector('#pet-file-name').value.trim();
    const greeting = sec.querySelector('#pet-file-greeting').value.trim();
    const accent = sec.querySelector('#pet-file-accent').value || '#6366f1';
    if (!name) {
      sec.querySelector('#pet-file-name').focus();
      return setStatus('请先填写自定义桌宠的名称');
    }
    if (!Object.keys(pickedFiles).length) {
      return setStatus('请至少选择一张「待机形象」图片或 GIF/WebM');
    }
    setStatus('正在保存自定义桌宠…');
    const res = await api('/api/pets/import-files', 'POST', {
      name,
      greeting,
      accent,
      files: pickedFiles,
    });
    if (res?.ok === false || res?.error) {
      return setStatus(`添加失败：${res.error || '未知错误'}`);
    }
    const newPet = res.pet;
    await savePetConfig(
      { overlayStyle: 'pet', activePetId: newPet.id },
      `✨ 已添加并启用自定义桌宠「${newPet.name}」`
    );
    reloadSettings();
  };

  // @mod 2026-12-19 Safe external GitHub Star link opener for credit banner & per-pet source pills
  sec.querySelectorAll('[data-external-url]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const url = btn.dataset.externalUrl;
      const repo = btn.dataset.repoName || url;
      if (!url) return;
      if (window.overlayApi?.openExternalUrl) {
        await window.overlayApi.openExternalUrl(url);
      } else {
        window.open(url, '_blank', 'noopener');
      }
      setStatus(`⭐ 已在浏览器打开 ${repo}，感谢前往 GitHub 给原作者点亮 Star！`);
    });
  });

  root.appendChild(sec);
};
