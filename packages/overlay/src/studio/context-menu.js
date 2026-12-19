// @updated 2026-12-19
window.createStudioMenu = function createStudioMenu() {
  const menuEl = document.createElement('div');
  menuEl.className = 'ctx-menu hidden';
  document.body.appendChild(menuEl);

  function hideMenu() {
    menuEl.classList.add('hidden');
  }

  document.addEventListener('click', hideMenu);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideMenu();
  });

  function showMenu(x, y, items) {
    menuEl.innerHTML = '';
    for (const item of items) {
      if (item.sep) {
        const hr = document.createElement('div');
        hr.className = 'ctx-sep';
        menuEl.appendChild(hr);
        continue;
      }
      const btn = document.createElement('button');
      btn.className = `ctx-item ${item.danger ? 'danger' : ''}`;
      btn.textContent = item.label;
      btn.onclick = (e) => {
        e.stopPropagation();
        hideMenu();
        item.action?.();
      };
      menuEl.appendChild(btn);
    }
    menuEl.classList.remove('hidden');
    const mw = menuEl.offsetWidth || 200;
    const mh = menuEl.offsetHeight || 160;
    const left = Math.min(x, window.innerWidth - mw - 8);
    const top = Math.min(y, window.innerHeight - mh - 8);
    menuEl.style.left = `${Math.max(6, left)}px`;
    menuEl.style.top = `${Math.max(6, top)}px`;
  }

// @mod 2026-12-19 IME guard + prevent concurrent modal Promise leaks + disable Enter on danger confirm
  let activeRenameCancel = null;
  let activeConfirmCancel = null;

  function openRenameModal({ title, initialValue = '', placeholder = '' }) {
    if (activeRenameCancel) activeRenameCancel();
    return new Promise((resolve) => {
      const modal = document.getElementById('modal-rename');
      const titleEl = document.getElementById('mr-title');
      const inputEl = document.getElementById('mr-input');
      const okBtn = document.getElementById('mr-ok');
      const cancelBtn = document.getElementById('mr-cancel');

      titleEl.textContent = title;
      inputEl.value = initialValue;
      inputEl.placeholder = placeholder;
      modal.classList.remove('hidden');

      let done = false;
      const cleanup = (val) => {
        if (done) return;
        done = true;
        activeRenameCancel = null;
        modal.classList.add('hidden');
        okBtn.onclick = null;
        cancelBtn.onclick = null;
        inputEl.onkeydown = null;
        resolve(val);
      };
      activeRenameCancel = () => cleanup('');
      okBtn.onclick = () => cleanup(inputEl.value.trim());
      cancelBtn.onclick = () => cleanup('');
      inputEl.onkeydown = (e) => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter') { e.preventDefault(); cleanup(inputEl.value.trim()); }
        if (e.key === 'Escape') { e.preventDefault(); cleanup(''); }
      };
      setTimeout(() => { inputEl.focus(); inputEl.select(); }, 20);
    });
  }

  function openConfirmModal({ title = '确认操作', message = '', okText = '确认', danger = false }) {
    if (activeConfirmCancel) activeConfirmCancel();
    return new Promise((resolve) => {
      const modal = document.getElementById('modal-confirm');
      const titleEl = document.getElementById('mc-title');
      const msgEl = document.getElementById('mc-msg');
      const okBtn = document.getElementById('mc-ok');
      const cancelBtn = document.getElementById('mc-cancel');

      titleEl.textContent = title;
      msgEl.textContent = message;
      okBtn.textContent = okText;
      okBtn.className = danger ? 'danger-ghost-btn' : 'primary-btn';
      modal.classList.remove('hidden');

      let done = false;
      const cleanup = (yes) => {
        if (done) return;
        done = true;
        activeConfirmCancel = null;
        modal.classList.add('hidden');
        okBtn.onclick = null;
        cancelBtn.onclick = null;
        document.removeEventListener('keydown', onKey);
        resolve(yes);
      };
      activeConfirmCancel = () => cleanup(false);
      const onKey = (e) => {
        if (e.key === 'Escape') cleanup(false);
        if (e.key === 'Enter' && !danger) cleanup(true);
      };
      document.addEventListener('keydown', onKey);
      okBtn.onclick = () => cleanup(true);
      cancelBtn.onclick = () => cleanup(false);
    });
  }

  return { showMenu, hideMenu, openRenameModal, openConfirmModal };
};
