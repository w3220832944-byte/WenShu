// @updated 2026-12-19
class AppWatcher {
  constructor({
    winBridge,
    getTracker,
    getOwnHwnds,
    isEnabled,
    isAppAuthorized,
    onAutoAttach,
    onTitleChange,
    logLine,
  }) {
    this.winBridge = winBridge;
    this.getTracker = getTracker;
    this.getOwnHwnds = getOwnHwnds;
    this.isEnabled = isEnabled;
    this.isAppAuthorized = isAppAuthorized;
    this.onAutoAttach = onAutoAttach;
    this.onTitleChange = onTitleChange;
    this.logLine = logLine || (() => {});

    this.timer = null;
    this.busy = false;
    // @mod 2026-12-19 Keep dismissed HWNDs across Alt-Tab so closing overlay does not immediately re-popup
    this.dismissedHwnds = new Set();
    this.lastTrackedTitle = '';
    this.pausedUntil = 0;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick().catch(() => {});
    }, 420);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  pause(ms = 600) {
    this.pausedUntil = Math.max(this.pausedUntil, Date.now() + ms);
  }

  dismiss(hwnd) {
    if (hwnd && hwnd !== '0') {
      if (this.dismissedHwnds.size > 32) this.dismissedHwnds.clear();
      this.dismissedHwnds.add(String(hwnd));
    }
  }

  clearDismiss() {
    this.dismissedHwnds.clear();
  }

  async tick() {
    if (this.busy || Date.now() < this.pausedUntil || !this.isEnabled()) return;
    this.busy = true;
    try {
      const fg = await this.winBridge.getForegroundWindow();
      if (!fg || !fg.hwnd || fg.hwnd === '0') return;

// @mod 2026-12-19 Ignore Studio, Classic Overlay, and Pet Overlay HWNDs
      const { studioHwnd, overlayHwnd, petHwnd } = this.getOwnHwnds();
      if (fg.hwnd === studioHwnd || fg.hwnd === overlayHwnd || (petHwnd && fg.hwnd === petHwnd)) return;

      const proc = String(fg.processName || '').trim().toLowerCase().replace(/\.exe$/i, '');
      if (!proc || !this.isAppAuthorized(proc)) return;
      if (this.dismissedHwnds.has(fg.hwnd)) return;

      const tracker = this.getTracker();
      if (!tracker.enabled || tracker.targetHwnd !== fg.hwnd) {
        const st = await this.winBridge.getWindowState(fg.hwnd);
        if (!st || !st.exists || !st.visible) return;
        const w = st.right - st.left;
        const h = st.bottom - st.top;
        if (w < 320 || h < 220) return;

        this.lastTrackedTitle = fg.title || '';
        this.logLine(`AUTO_DOCK_APP proc=${fg.processName}(${fg.hwnd}) title=${(fg.title || '').slice(0, 40)}`);
        await this.onAutoAttach({ fg, rect: st });
        return;
      }

      if (fg.title && fg.title !== this.lastTrackedTitle) {
        this.lastTrackedTitle = fg.title;
        this.onTitleChange?.(fg);
      }
    } finally {
      this.busy = false;
    }
  }
}

module.exports = { AppWatcher };
