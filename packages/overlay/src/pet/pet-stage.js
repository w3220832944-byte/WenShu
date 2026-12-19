// @updated 2026-12-19
(function initPetStage() {
  const $ = (id) => document.getElementById(id);

  const POSE_LABELS = {
    idle: '待机',
    listening: '倾听中',
    reading: '通读中',
    thinking: '思考中',
    writing: '忙碌改稿',
    busy: '全力赶工',
    happy: '完成啦',
    proud: '已写回',
    pat: '被摸头',
    oops: '出错啦',
    sleeping: '打瞌睡',
  };

  const POSE_FX = {
    listening: '💬 等你指示',
    reading: '📖 通读全文',
    thinking: '💭 思考中…',
    writing: '✍️ 忙碌改稿',
    busy: '⚡ 全力赶工',
    happy: '✨ 改好啦!',
    proud: '🎉 已写回!',
    pat: '♥ 贴贴~',
    oops: '💦 哎呀!',
    sleeping: 'Zzz…',
  };

  const POSE_FALLBACK = {
    busy: ['busy', 'writing', 'thinking', 'idle'],
    writing: ['writing', 'busy', 'thinking', 'idle'],
    thinking: ['thinking', 'listening', 'idle'],
    reading: ['reading', 'thinking', 'listening', 'idle'],
    listening: ['listening', 'idle'],
    happy: ['happy', 'proud', 'idle'],
    proud: ['proud', 'happy', 'idle'],
    pat: ['pat', 'happy', 'idle'],
    oops: ['oops', 'idle'],
    sleeping: ['sleeping', 'idle'],
    idle: ['idle'],
  };

  const petState = {
    bridgeUrl: 'http://127.0.0.1:18923',
    bridgeToken: '',
    pets: [],
    activePetId: 'deepseek',
    petSize: 144,
    autoSwitchByProvider: false,
    collapsed: true,
    bubbleSide: 'top',
    bubbleStage: 'compose', // 'compose' | 'result'
    currentPose: 'idle',
    busyAlternateTimer: null,
    sleepTimer: null,
    whisperTimer: null,
    patRevertTimer: null,
    lastIgnoreMouse: null,
    dragging: false,
    resizing: false,
    ctxOpen: false,
  };

  function getActivePet() {
    return petState.pets.find((p) => p.id === petState.activePetId) || petState.pets[0] || null;
  }

  function withToken(relUrl) {
    if (!relUrl) return '';
    const full = relUrl.startsWith('http') ? relUrl : `${petState.bridgeUrl}${relUrl}`;
    if (!petState.bridgeToken) return full;
    const sep = full.includes('?') ? '&' : '?';
    return `${full}${sep}token=${encodeURIComponent(petState.bridgeToken)}`;
  }

  function pickLine(pet, pose) {
    const arr = pet?.lines?.[pose];
    if (Array.isArray(arr) && arr.length) {
      return arr[Math.floor(Math.random() * arr.length)];
    }
    return pet?.greeting || '随时待命中~';
  }

  function resolvePoseAsset(pet, pose) {
    if (!pet?.poses) return null;
    const chain = POSE_FALLBACK[pose] || [pose, 'idle'];
    for (const slot of chain) {
      if (pet.poses[slot]) return pet.poses[slot];
    }
    return pet.poses.idle || Object.values(pet.poses)[0] || null;
  }

  function showWhisper(text, ms = 2800) {
    const box = $('pet-whisper');
    const txt = $('pet-whisper-text');
    if (!box || !txt) return;
    if (petState.whisperTimer) clearTimeout(petState.whisperTimer);
    if (!text) {
      box.classList.add('hidden');
      return;
    }
    txt.textContent = text;
    box.classList.remove('hidden');
    if (ms > 0) {
      petState.whisperTimer = setTimeout(() => {
        box.classList.add('hidden');
      }, ms);
    }
  }

  function resetSleepTimer() {
    if (petState.sleepTimer) clearTimeout(petState.sleepTimer);
    if (!petState.collapsed) return;
    petState.sleepTimer = setTimeout(() => {
      if (petState.collapsed && petState.currentPose === 'idle') {
        applyPose('sleeping', { silent: true });
      }
    }, 90000);
  }

  function stopBusyAlternate() {
    if (petState.busyAlternateTimer) {
      clearInterval(petState.busyAlternateTimer);
      petState.busyAlternateTimer = null;
    }
  }

  function renderPetMedia(asset) {
    const img = $('pet-img');
    const vid = $('pet-video');
    if (!img || !vid || !asset) return;
    const url = withToken(asset.url);
    if (asset.mediaType === 'video') {
      img.classList.add('hidden');
      vid.classList.remove('hidden');
      if (vid.dataset.src !== url) {
        vid.dataset.src = url;
        vid.src = url;
        vid.play().catch(() => {});
      }
    } else {
      vid.classList.add('hidden');
      if (vid.src) {
        vid.pause();
        vid.removeAttribute('src');
        vid.dataset.src = '';
      }
      img.classList.remove('hidden');
      if (img.dataset.src !== url) {
        img.dataset.src = url;
        img.src = url;
      }
    }
  }

  function applyPetTheme(pet) {
    if (!pet) return;
    document.documentElement.style.setProperty('--pet-accent', pet.accent || '#6366f1');
    document.documentElement.style.setProperty('--pet-size', `${petState.petSize}px`);
    const shortName = pet.name.split(/\s+/)[0] || pet.name;
    const speaker = $('pet-speaker-tag');
    if (speaker) speaker.textContent = shortName;
    const badgeName = $('pet-badge-name');
    if (badgeName) badgeName.textContent = shortName;
    const srcLabel = $('pet-source-label');
    const starBtn = $('btn-pet-star');
    const repoName = pet.sourceRepo?.repo || 'lokicorvus/crosspet';
    const repoUrl = pet.sourceRepo?.url || 'https://github.com/lokicorvus/crosspet';
    if (srcLabel) {
      srcLabel.textContent = pet.sourceRepo?.repo
        ? `开源来源：${repoName}`
        : `内置桌宠致谢：${repoName}`;
      srcLabel.title = pet.credit || repoName;
    }
    if (starBtn) {
      starBtn.dataset.url = repoUrl;
      starBtn.title = `打开 ${repoUrl} 点亮 Star 支持原作者`;
    }
  }

  function setBubbleStage(stage, { refine = false } = {}) {
    const next = stage === 'result' ? 'result' : 'compose';
    petState.bubbleStage = next;
    const shell = $('main-shell');
    if (shell) {
      shell.classList.toggle('stage-compose', next === 'compose');
      shell.classList.toggle('stage-result', next === 'result');
    }
    $('pet-settings-drawer')?.classList.add('hidden');
    const refineHint = $('refine-hint');
    const srcSec = $('source-section');
    if (refineHint) refineHint.classList.toggle('hidden', !(next === 'compose' && refine));
    if (srcSec) srcSec.classList.toggle('hidden', Boolean(next === 'compose' && refine));
    if (next === 'compose') {
      requestAnimationFrame(() => $('instruction-input')?.focus());
    }
  }

  function applyPose(pose, opts = {}) {
    const nextPose = POSE_LABELS[pose] ? pose : 'idle';
    const pet = getActivePet();
    petState.currentPose = nextPose;
    stopBusyAlternate();

    if (pet) {
      applyPetTheme(pet);
      renderPetMedia(resolvePoseAsset(pet, nextPose));
    }

    const actor = $('pet-actor');
    if (actor) {
      actor.className = `pet-actor pet-interactive pose-${nextPose}`;
    }

    // Pulse the 3 growing manga thought circles while thinking/reading/writing!
    const trail = $('thought-trail');
    if (trail) {
      trail.classList.toggle('is-thinking', ['thinking', 'reading', 'writing', 'busy'].includes(nextPose));
    }

    const stateEl = $('pet-badge-state');
    if (stateEl) stateEl.textContent = POSE_LABELS[nextPose] || '待机';

    const fxEl = $('pet-fx');
    if (fxEl) {
      const fx = POSE_FX[nextPose] || '';
      if (fx && (nextPose !== 'listening' || !petState.collapsed)) {
        fxEl.textContent = fx;
        fxEl.classList.remove('hidden');
      } else {
        fxEl.classList.add('hidden');
      }
    }

    // Alternate between writing and busy poses during long streaming so she looks lively
    if (nextPose === 'writing' && pet?.poses?.busy) {
      let toggle = false;
      petState.busyAlternateTimer = setInterval(() => {
        if (petState.currentPose !== 'writing' && petState.currentPose !== 'busy') {
          stopBusyAlternate();
          return;
        }
        toggle = !toggle;
        const altPose = toggle ? 'busy' : 'writing';
        renderPetMedia(resolvePoseAsset(pet, altPose));
        if (stateEl) stateEl.textContent = POSE_LABELS[altPose];
        if (fxEl) fxEl.textContent = POSE_FX[altPose];
      }, 2600);
    }

    if (!opts.silent) {
      const line = opts.line || (petState.collapsed ? pickLine(pet, nextPose) : '');
      if (line && (petState.collapsed || nextPose === 'pat' || nextPose === 'proud')) {
        showWhisper(line, opts.whisperMs || 2800);
      }
    }

    resetSleepTimer();
  }

  async function refreshPets() {
    try {
      const headers = petState.bridgeToken ? { 'X-Wenshu-Token': petState.bridgeToken } : {};
      const res = await fetch(`${petState.bridgeUrl}/api/pets`, { headers });
      if (!res.ok) return;
      const data = await res.json();
      petState.pets = Array.isArray(data.pets) ? data.pets : [];
      if (data.activePetId && petState.pets.some((p) => p.id === data.activePetId)) {
        petState.activePetId = data.activePetId;
      } else if (petState.pets[0] && !petState.pets.some((p) => p.id === petState.activePetId)) {
        petState.activePetId = petState.pets[0].id;
      }
      if (data.petSize) petState.petSize = data.petSize;
      petState.autoSwitchByProvider = Boolean(data.petAutoSwitchByProvider);
      applyPose(petState.currentPose, { silent: true });
    } catch {}
  }

  async function switchActivePet(petId, { persist = true, greet = true } = {}) {
    if (!petState.pets.some((p) => p.id === petId)) return;
    petState.activePetId = petId;
    const pet = getActivePet();
    applyPose(petState.collapsed ? 'idle' : 'listening', {
      silent: !greet,
      line: greet ? (pet?.greeting || `${pet?.name} 来啦！`) : '',
    });
    if (persist) {
      const headers = {
        'Content-Type': 'application/json',
        ...(petState.bridgeToken ? { 'X-Wenshu-Token': petState.bridgeToken } : {}),
      };
      fetch(`${petState.bridgeUrl}/api/config`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ activePetId: petId }),
      }).catch(() => {});
      window.overlayApi.updatePetSettings?.({ activePetId: petId }).catch(() => {});
    }
  }

  function matchPetForProvider(providerId, providerCfg) {
    if (!petState.autoSwitchByProvider || !petState.pets.length) return;
    const hay = `${providerId || ''} ${providerCfg?.label || ''} ${providerCfg?.model || ''} ${providerCfg?.baseUrl || ''}`.toLowerCase();
    let targetId = '';
    if (hay.includes('deepseek')) targetId = 'deepseek';
    else if (hay.includes('claude')) targetId = 'claude';
    else if (hay.includes('gemini') || providerId === 'agy') targetId = 'gemini';
    else if (hay.includes('gpt') || hay.includes('openai') || hay.includes('codex')) targetId = 'gpt';

    if (targetId && targetId !== petState.activePetId && petState.pets.some((p) => p.id === targetId)) {
      switchActivePet(targetId, { persist: false, greet: false });
    }
  }

  function setDockLayout({ collapsed, bubbleSide }) {
    petState.collapsed = Boolean(collapsed);
    if (bubbleSide === 'top' || bubbleSide === 'left' || bubbleSide === 'right') {
      petState.bubbleSide = bubbleSide;
    }
    const scene = $('pet-scene');
    const wrap = $('bubble-wrap');
    if (scene) {
      scene.classList.toggle('is-collapsed', petState.collapsed);
      scene.classList.toggle('side-top', petState.bubbleSide === 'top');
    }
    if (wrap) {
      wrap.classList.toggle('hidden', petState.collapsed);
    }
    if (petState.collapsed) {
      if (petState.currentPose === 'listening') {
        applyPose('idle', { silent: true });
      }
      resetSleepTimer();
    } else {
      showWhisper('');
      if (petState.currentPose === 'sleeping' || petState.currentPose === 'idle') {
        applyPose('listening', { silent: true });
      }
      requestAnimationFrame(() => {
        const inp = $('instruction-input');
        if (inp && document.activeElement !== inp && document.activeElement !== $('source-text')) {
          inp.focus();
        }
      });
    }
  }

  function triggerPat() {
    const prevPose = petState.currentPose === 'pat' ? (petState.collapsed ? 'idle' : 'listening') : petState.currentPose;
    if (petState.patRevertTimer) clearTimeout(petState.patRevertTimer);
    applyPose('pat', { whisperMs: 2400 });
    petState.patRevertTimer = setTimeout(() => {
      if (petState.currentPose === 'pat') {
        applyPose(prevPose === 'sleeping' ? 'idle' : prevPose, { silent: true });
      }
    }, 1700);
  }

  function hideCtxMenu() {
    const menu = $('pet-ctx-menu');
    if (menu) menu.classList.add('hidden');
    petState.ctxOpen = false;
  }

  function showCtxMenu(clientX, clientY) {
    const menu = $('pet-ctx-menu');
    if (!menu) return;
    menu.innerHTML = '';

    const addItem = (label, onClick, { avatarUrl = '', active = false } = {}) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `pet-ctx-item ${active ? 'active' : ''}`;
      if (avatarUrl) {
        const img = document.createElement('img');
        img.className = 'pet-ctx-avatar';
        img.src = withToken(avatarUrl);
        btn.appendChild(img);
      }
      const sp = document.createElement('span');
      sp.textContent = label;
      btn.appendChild(sp);
      btn.onclick = () => {
        hideCtxMenu();
        onClick();
      };
      menu.appendChild(btn);
    };

    const addSep = () => {
      const d = document.createElement('div');
      d.className = 'pet-ctx-sep';
      menu.appendChild(d);
    };

    addItem(petState.collapsed ? '💬 打开漫画改稿气泡' : '⌄ 收起改稿气泡', () => {
      window.overlayApi.petToggleBubble?.(petState.collapsed);
    });
    addItem('🤗 摸摸头', () => triggerPat());
    addSep();

    for (const pet of petState.pets) {
      addItem(
        `${pet.id === petState.activePetId ? '✓ ' : ''}${pet.name}`,
        () => switchActivePet(pet.id, { persist: true, greet: true }),
        { avatarUrl: pet.avatar?.mediaType === 'image' ? pet.avatar.url : '', active: pet.id === petState.activePetId }
      );
    }

    addSep();
    addItem('⭐ 去 GitHub 给原作者点亮 Star', () => {
      const url = getActivePet()?.sourceRepo?.url || 'https://github.com/lokicorvus/crosspet';
      window.overlayApi.openExternalUrl?.(url);
    });
    addItem('🪟 切回经典悬浮窗皮肤', () => window.overlayApi.petSwitchStyle?.('classic'));
    addItem('🏠 打开工作台 / 管理桌宠', () => window.overlayApi.openStudio?.());
    addItem('✕ 关闭悬浮窗 (Esc)', () => window.overlayApi.hideWindow?.());

    menu.classList.remove('hidden');
    petState.ctxOpen = true;
    window.overlayApi.setPetIgnoreMouse?.(false);

    const mw = menu.offsetWidth || 184;
    const mh = menu.offsetHeight || 220;
    const left = Math.max(6, Math.min(window.innerWidth - mw - 6, clientX - mw / 2));
    const top = Math.max(6, Math.min(window.innerHeight - mh - 6, clientY - mh / 2));
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
  }

  function setupPointerInteractions() {
    // Click-through on empty transparent canvas outside pet & comic bubble
    window.addEventListener('mousemove', (e) => {
      if (petState.dragging || petState.resizing || petState.ctxOpen) return;
      const hit = Boolean(e.target && e.target.closest && e.target.closest('.pet-interactive'));
      const wantIgnore = !hit;
      if (wantIgnore !== petState.lastIgnoreMouse) {
        petState.lastIgnoreMouse = wantIgnore;
        window.overlayApi.setPetIgnoreMouse?.(wantIgnore);
      }
    });

    window.addEventListener('mousedown', (e) => {
      if (petState.ctxOpen && !e.target?.closest?.('#pet-ctx-menu')) {
        hideCtxMenu();
      }
    });

    // @mod 2026-12-19 8-way edge & corner drag-resize handles for the comic speech bubble
    document.querySelectorAll('[data-resize]').forEach((handle) => {
      handle.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || petState.collapsed) return;
        e.preventDefault();
        e.stopPropagation();
        hideCtxMenu();
        const edge = handle.dataset.resize || 'se';
        petState.resizing = true;
        window.overlayApi.petResizeStart?.(edge);

        const onMove = () => {
          window.overlayApi.petResizeMove?.();
        };
        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          petState.resizing = false;
          window.overlayApi.petResizeEnd?.();
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
    });

    // @mod 2026-12-19 Allow dragging the comic bubble's topbar to move the overlay window
    const dragBar = $('bubble-drag-bar');
    if (dragBar) {
      dragBar.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if (e.target?.closest?.('button, select, input, #pet-speaker-tag')) return;
        hideCtxMenu();
        petState.dragging = true;
        window.overlayApi.petDragStart?.();
        const onMove = () => window.overlayApi.petDragMove?.();
        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          petState.dragging = false;
          window.overlayApi.petDragEnd?.();
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
    }

    // DPI-safe Drag vs Single-Click on Pet Actor & Badge
    const bindDragTarget = (el, allowClickAction) => {
      if (!el) return;
      el.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        hideCtxMenu();
        const startX = e.screenX;
        const startY = e.screenY;
        let moved = false;
        petState.dragging = true;
        window.overlayApi.petDragStart?.();

        const onMove = (me) => {
          if (!moved && (Math.abs(me.screenX - startX) > 5 || Math.abs(me.screenY - startY) > 5)) {
            moved = true;
          }
          if (moved) {
            window.overlayApi.petDragMove?.();
          }
        };
        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          petState.dragging = false;
          window.overlayApi.petDragEnd?.();
          if (!moved && allowClickAction) {
            if (petState.collapsed) {
              window.overlayApi.petToggleBubble?.(true);
            } else {
              triggerPat();
            }
          }
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });

      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        if (window.overlayApi.petShowContextMenu) {
          window.overlayApi.petShowContextMenu({
            activePetId: petState.activePetId,
            pets: petState.pets.map((p) => ({
              id: p.id,
              name: p.name,
              greeting: p.greeting,
              sourceRepo: p.sourceRepo || null,
            })),
          });
        } else {
          showCtxMenu(e.clientX, e.clientY);
        }
      });
    };

    bindDragTarget($('pet-actor'), true);
    bindDragTarget($('pet-badge'), true);

    $('pet-actor')?.addEventListener('mouseenter', () => {
      if (petState.currentPose === 'sleeping') {
        applyPose('idle', { line: '唔…醒来啦！要改哪段文字？' });
      }
    });

    const cyclePet = () => {
      if (petState.pets.length < 2) return;
      const idx = petState.pets.findIndex((p) => p.id === petState.activePetId);
      const next = petState.pets[(idx + 1) % petState.pets.length];
      if (next) switchActivePet(next.id, { persist: true, greet: true });
    };
    $('btn-pet-cycle')?.addEventListener('click', cyclePet);
    $('pet-speaker-tag')?.addEventListener('click', cyclePet);
    $('btn-pet-star')?.addEventListener('click', (e) => {
      const url = e.currentTarget?.dataset?.url || getActivePet()?.sourceRepo?.url || 'https://github.com/lokicorvus/crosspet';
      window.overlayApi.openExternalUrl?.(url);
    });

    // Toggle floating settings popover (engine, model, mode, memory)
    const drawer = $('pet-settings-drawer');
    $('btn-toggle-drawer')?.addEventListener('click', (e) => {
      e.stopPropagation();
      drawer?.classList.toggle('hidden');
    });
    window.addEventListener('mousedown', (e) => {
      if (drawer && !drawer.classList.contains('hidden')) {
        if (!e.target?.closest?.('#pet-settings-drawer') && !e.target?.closest?.('#btn-toggle-drawer')) {
          drawer.classList.add('hidden');
        }
      }
    });

    // Switch back to Compose view or cancel refine back to Result view
    $('btn-back-compose')?.addEventListener('click', () => {
      setBubbleStage('compose', { refine: false });
      applyPose('listening', { silent: true });
    });
    $('btn-cancel-refine')?.addEventListener('click', () => {
      setBubbleStage('result');
    });
  }

  // Expose petHost bridge for renderer/app.js & context-panel.js
  window.petHost = {
    onDockState(st) {
      setDockLayout(st || {});
    },
    onState(pose, opts = {}) {
      if (pose === 'listening') {
        setBubbleStage('compose', { refine: false });
      } else if (pose === 'thinking' || pose === 'writing') {
        setBubbleStage('result');
      }
      applyPose(pose, opts);
    },
    onRefineStart() {
      setBubbleStage('compose', { refine: true });
      applyPose('listening', { silent: true });
    },
    onStageReset() {
      setBubbleStage('compose', { refine: false });
      applyPose('listening', { silent: true });
    },
    onProviderChange(providerId, providerCfg) {
      matchPetForProvider(providerId, providerCfg);
    },
  };

  async function boot() {
    petState.bridgeUrl = await window.overlayApi.getBridgeUrl();
    petState.bridgeToken = (await window.overlayApi.getBridgeToken?.()) || '';
    setupPointerInteractions();
    await refreshPets();

    window.overlayApi.onPetSettings?.((s) => {
      if (!s) return;
      if (s.activePetId) petState.activePetId = s.activePetId;
      if (s.petSize) petState.petSize = Math.max(96, Math.min(220, Number(s.petSize) || 144));
      if (typeof s.petAutoSwitchByProvider === 'boolean') {
        petState.autoSwitchByProvider = s.petAutoSwitchByProvider;
      }
      refreshPets();
    });

    window.overlayApi.onPetEvent?.((ev) => {
      if (!ev) return;
      if (ev.pose === 'pat') {
        triggerPat();
        return;
      }
      applyPose(ev.pose || 'happy', {
        line: ev.line || '',
        whisperMs: ev.whisperMs || 3200,
      });
      if (ev.pose === 'proud' || ev.pose === 'happy') {
        setTimeout(() => {
          if (petState.currentPose === ev.pose && petState.collapsed) {
            applyPose('idle', { silent: true });
          }
        }, ev.whisperMs || 3200);
      }
    });

    window.overlayApi.onConfigChanged?.(() => {
      refreshPets();
    });
  }

  boot();
})();
