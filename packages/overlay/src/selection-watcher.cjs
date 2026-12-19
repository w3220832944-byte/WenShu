// @updated 2026-12-19
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class SelectionWatcher {
  constructor({ winBridge, clipboard, getTargetHwnd, isActive, onSelectionChange, logLine }) {
    this.winBridge = winBridge;
    this.clipboard = clipboard;
    this.getTargetHwnd = getTargetHwnd;
    this.isActive = isActive;
    this.onSelectionChange = onSelectionChange;
    this.logLine = logLine || (() => {});

    this.timer = null;
    this.probeTimer = null;
    this.busy = false;
    this.probing = false;
    this.pausedUntil = 0;

    this.prevLbtn = false;
    this.downX = 0;
    this.downY = 0;
    this.lastUpAt = 0;
    this.lastUpX = 0;
    this.lastUpY = 0;
    this.prevShiftNav = false;
    this.prevCtrlA = false;
    this.prevPlainNav = false;

    this.lastEmittedText = '';
    this.uiaUnreliableHwnds = new Set();
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick().catch(() => {});
    }, 80);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.probeTimer) {
      clearTimeout(this.probeTimer);
      this.probeTimer = null;
    }
    this.resetGestureState();
  }

  pause(ms = 650) {
    this.pausedUntil = Math.max(this.pausedUntil, Date.now() + ms);
    if (this.probeTimer) {
      clearTimeout(this.probeTimer);
      this.probeTimer = null;
    }
    this.resetGestureState();
  }

  setKnownText(text) {
    this.lastEmittedText = String(text || '');
  }

  resetGestureState() {
    this.prevLbtn = false;
    this.prevShiftNav = false;
    this.prevCtrlA = false;
    this.prevPlainNav = false;
  }

  async tick() {
    if (this.busy || this.probing) return;
    if (Date.now() < this.pausedUntil || !this.isActive()) {
      this.resetGestureState();
      return;
    }
    const targetHwnd = this.getTargetHwnd();
    if (!targetHwnd || targetHwnd === '0') {
      this.resetGestureState();
      return;
    }

    this.busy = true;
    try {
      const st = await this.winBridge.getInputState();
      if (!st || st.fgHwnd !== targetHwnd) {
        this.resetGestureState();
        return;
      }

      if (!this.prevLbtn && st.lbtn) {
        this.downX = st.x;
        this.downY = st.y;
      } else if (this.prevLbtn && !st.lbtn) {
        const now = Date.now();
        const dragDist = Math.hypot(st.x - this.downX, st.y - this.downY);
        const isMultiClick = (now - this.lastUpAt < 460) && Math.hypot(st.x - this.lastUpX, st.y - this.lastUpY) < 10;
        this.lastUpAt = now;
        this.lastUpX = st.x;
        this.lastUpY = st.y;

        if (!st.ctrl) {
          if (dragDist >= 6 || isMultiClick) {
            this.scheduleProbe('select', dragDist >= 14 || isMultiClick, 45);
          } else if (this.lastEmittedText) {
            this.scheduleProbe('deselect', false, 55);
          }
        }
      }

      const shiftNav = st.shift && st.nav;
      if (this.prevShiftNav && !shiftNav) {
        this.scheduleProbe('select', true, 45);
      }

      const ctrlA = st.ctrl && st.keyA;
      if (this.prevCtrlA && !ctrlA) {
        this.scheduleProbe('select', true, 65);
      }

      const plainNav = !st.shift && !st.ctrl && (st.nav || st.esc);
      if (this.prevPlainNav && !plainNav && this.lastEmittedText) {
        this.scheduleProbe('deselect', false, 55);
      }

      this.prevLbtn = st.lbtn;
      this.prevShiftNav = shiftNav;
      this.prevCtrlA = ctrlA;
      this.prevPlainNav = plainNav;
    } finally {
      this.busy = false;
    }
  }

  scheduleProbe(reason, strongSelect, delayMs) {
    if (this.probeTimer) clearTimeout(this.probeTimer);
    this.probeTimer = setTimeout(() => {
      this.probeTimer = null;
      this.probeSelection(reason, strongSelect).catch(() => {});
    }, delayMs);
  }

  async probeSelection(reason, strongSelect) {
    if (this.probing || Date.now() < this.pausedUntil || !this.isActive()) return;
    const hwnd = this.getTargetHwnd();
    if (!hwnd || hwnd === '0') return;

    this.probing = true;
    try {
      const st = await this.winBridge.getInputState();
      if (!st || st.fgHwnd !== hwnd || st.lbtn || st.ctrl) return;

      let uiaTried = false;
      if (!this.uiaUnreliableHwnds.has(hwnd)) {
        uiaTried = true;
        const uia = await this.winBridge.getUiaSelection();
        if (uia.supported) {
          if (uia.text) {
            this.emitSelection(reason === 'deselect' && uia.text !== this.lastEmittedText ? '' : uia.text);
            return;
          }
          if (!strongSelect) {
            this.emitSelection('');
            return;
          }
        }
      }

// @mod 2026-12-19 Preserve non-text clipboard (images/files/uri-list) + avoid Win+V history pollution
      const hasImage = (() => { try { const img = this.clipboard.readImage(); return Boolean(img && !img.isEmpty()); } catch { return false; } })();
      const fmts = (() => { try { return this.clipboard.availableFormats(); } catch { return []; } })();
      if (hasImage || fmts.some((f) => /image\/|file|hdrop|uri-list/i.test(f))) return;

      const prevClip = this.clipboard.readText();
      const sentinel = `__WENSHU_LIVE_${Date.now()}__`;
      if (!(await this.winBridge.writeClipboardNoHistory(sentinel).catch(() => false))) {
        this.clipboard.writeText(sentinel);
      }
      await this.winBridge.sendCopy();

      let captured = '';
      const t0 = Date.now();
      while (Date.now() - t0 < 95) {
        const cur = this.clipboard.readText();
        if (cur && cur !== sentinel) {
          captured = cur;
          break;
        }
        await sleep(10);
      }
      if (!(await this.winBridge.writeClipboardNoHistory(prevClip).catch(() => false))) {
        this.clipboard.writeText(prevClip);
      }

      if (captured && uiaTried && strongSelect) {
        this.uiaUnreliableHwnds.add(hwnd);
      }

      if (reason === 'deselect') {
        const stillSame = captured && captured.trim() === this.lastEmittedText.trim();
        this.emitSelection(stillSame ? this.lastEmittedText : '');
      } else {
        this.emitSelection(captured);
      }
    } finally {
      this.probing = false;
    }
  }

  emitSelection(text) {
    const next = String(text || '');
    if (next === this.lastEmittedText) return;
    this.lastEmittedText = next;
    this.logLine(`LIVE_SEL len=${next.length}`);
    this.onSelectionChange(next);
  }
}

module.exports = { SelectionWatcher };
