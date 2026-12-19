// @updated 2026-12-19
const { screen } = require('electron');

// @mod 2026-12-19 Vertical above-head manga thought-cloud dimensions (bubble on top → 3 circles → pet at bottom)
const EXPANDED_W = 400;
const COLLAPSED_W = 34;
const COLLAPSED_H = 96;
const PET_TRAIL_H = 44;
const PET_BADGE_H = 26;
const PET_CHROME_W = 24;
const PET_CHROME_H = 22;

function getPetCollapsedSize(petSize = 144) {
  const s = Math.max(96, Math.min(220, Number(petSize) || 144));
  return {
    width: Math.round(s + 58),
    height: Math.round(s + 68),
  };
}

function getPetExpandedSize(petSize = 144, availH = 680, bubbleW = 400, bubbleH = 276) {
  const s = Math.max(96, Math.min(220, Number(petSize) || 144));
  const bw = Math.max(320, Math.min(720, Number(bubbleW) || 400));
  const bh = Math.max(210, Math.min(680, Number(bubbleH) || 276));
  const extraH = PET_TRAIL_H + s + PET_BADGE_H + PET_CHROME_H;
  const width = Math.round(Math.max(bw, s + 80) + PET_CHROME_W);
  const height = Math.round(Math.min(bh + extraH, Math.max(380, availH - 16)));
  return { width, height };
}

function setBoundsSafe(win, bounds) {
  if (!win || win.isDestroyed()) return;
  const clean = {
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: Math.round(bounds.width),
    height: Math.round(bounds.height),
  };
  const wasResizable = win.isResizable();
  if (!wasResizable) win.setResizable(true);
  win.setMinimumSize(100, 100);
  win.setBounds(clean, false);
  if (!wasResizable) win.setResizable(false);
}

class CompanionTracker {
  constructor({ winBridge, getOverlayWin, getOverlayStyle, getPetSize, getPetBubbleSize, isInteracting }) {
    this.winBridge = winBridge;
    this.getOverlayWin = getOverlayWin;
    this.getOverlayStyle = getOverlayStyle || (() => 'classic');
    this.getPetSize = getPetSize || (() => 144);
    this.getPetBubbleSize = getPetBubbleSize || (() => ({ width: 400, height: 276 }));
    this.isInteracting = isInteracting || (() => false);
    this.targetHwnd = '0';
    this.enabled = false;
    this.collapsed = false;
    this.bubbleSide = 'top';
    this.timer = null;
    this.busy = false;
    this.lastBoundsKey = '';
  }

  getOverlayHwndStr() {
    const win = this.getOverlayWin();
    if (!win || win.isDestroyed()) return '0';
    try {
      const buf = win.getNativeWindowHandle();
      if (buf.length >= 8) return buf.readBigInt64LE(0).toString();
      if (buf.length >= 4) return String(buf.readInt32LE(0));
    } catch {}
    return '0';
  }

// @mod 2026-12-19 Support Pet Mode bubbleSide + collapsed/expanded dock state
  attach(hwnd, { collapsed = false, initialRect = null, showInactive = false } = {}) {
    this.targetHwnd = String(hwnd || '0');
    this.collapsed = collapsed;
    this.enabled = this.targetHwnd !== '0';
    this.lastBoundsKey = '';
    const win = this.getOverlayWin();
    if (win && !win.isDestroyed()) {
      if (initialRect && initialRect.right > initialRect.left && initialRect.bottom > initialRect.top) {
        const bounds = this.computeDockedBounds(initialRect);
        this.lastBoundsKey = `${bounds.x},${bounds.y},${bounds.width},${bounds.height}`;
        setBoundsSafe(win, bounds);
        win.webContents.send('overlay:dock-state', {
          collapsed: this.collapsed,
          attached: this.enabled,
          bubbleSide: this.bubbleSide,
        });
        if (!win.isVisible()) {
          if (this.collapsed || showInactive) win.showInactive();
          else win.show();
        }
        this.startLoop();
        return Promise.resolve();
      }
      win.webContents.send('overlay:dock-state', {
        collapsed: this.collapsed,
        attached: this.enabled,
        bubbleSide: this.bubbleSide,
      });
    }
    this.startLoop();
    return this.syncOnce({ forceShow: true, focusOnShow: !showInactive });
  }

  setCollapsed(collapsed) {
    this.collapsed = Boolean(collapsed);
    this.lastBoundsKey = '';
    const win = this.getOverlayWin();
    if (win && !win.isDestroyed()) {
      win.webContents.send('overlay:dock-state', {
        collapsed: this.collapsed,
        attached: this.enabled,
        bubbleSide: this.bubbleSide,
      });
    }
    return this.syncOnce({ forceShow: true });
  }

  detach() {
    this.enabled = false;
    this.targetHwnd = '0';
    this.stopLoop();
  }

  startLoop() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.syncOnce({ forceShow: false }).catch(() => {});
    }, 260);
  }

  stopLoop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

// @mod 2026-12-19 Multi-monitor DPI safe conversion using screenToDipPoint per corner (fixes screenToDipRect(null))
  computeDockedBounds(st) {
    const rawW = Math.max(200, st.right - st.left);
    const rawH = Math.max(200, st.bottom - st.top);
    let dipRect = { x: st.left, y: st.top, width: rawW, height: rawH };
    try {
      if (typeof screen.screenToDipPoint === 'function') {
        const tl = screen.screenToDipPoint({ x: st.left, y: st.top });
        const br = screen.screenToDipPoint({ x: st.right, y: st.bottom });
        dipRect = {
          x: tl.x,
          y: tl.y,
          width: Math.max(200, br.x - tl.x),
          height: Math.max(200, br.y - tl.y),
        };
      } else {
        dipRect = screen.screenToDipRect(null, dipRect);
      }
    } catch {}

    const disp = screen.getDisplayMatching(dipRect);
    const wa = disp.workArea;

    if (this.getOverlayStyle() === 'pet') {
      const petSize = this.getPetSize();
      const bSize = this.getPetBubbleSize();
      const dim = this.collapsed
        ? getPetCollapsedSize(petSize)
        : getPetExpandedSize(petSize, wa.height, bSize.width, bSize.height);
      const w = Math.min(dim.width, wa.width - 16);
      const h = Math.min(dim.height, wa.height - 16);

      // Vertical layout: manga thought-cloud blooms directly above the pet's head
      this.bubbleSide = 'top';
      let x = dipRect.x + dipRect.width + 6;
      if (this.collapsed) {
        x = dipRect.x + dipRect.width - 14;
        if (x + w > wa.x + wa.width - 4) {
          x = Math.min(dipRect.x + dipRect.width, wa.x + wa.width) - w - 8;
        }
      } else if (x + w > wa.x + wa.width - 6) {
        x = Math.min(dipRect.x + dipRect.width, wa.x + wa.width) - w - 10;
      }
      if (x < wa.x + 6) x = wa.x + 6;
      if (x + w > wa.x + wa.width - 6) x = wa.x + wa.width - w - 6;

      // Anchor pet cleanly near lower-right of target document so expanding/collapsing keeps her feet steady
      let y = dipRect.y + dipRect.height - h - 18;
      if (y < wa.y + 8) y = wa.y + 8;
      if (y + h > wa.y + wa.height - 8) y = wa.y + wa.height - h - 8;

      return { x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) };
    }

    const w = this.collapsed ? COLLAPSED_W : EXPANDED_W;
    const h = this.collapsed
      ? COLLAPSED_H
      : Math.min(680, Math.max(480, Math.min(dipRect.height - 48, wa.height - 48)));

    // Prefer docking OUTSIDE the right edge of target document if space permits (zero text overlap!)
    let x = dipRect.x + dipRect.width + 6;
    if (x + w > wa.x + wa.width - 4) {
      // Target is maximized or near right screen edge -> snap neatly to inner right edge
      x = Math.min(dipRect.x + dipRect.width, wa.x + wa.width) - w - 8;
    }
    if (x < wa.x + 4) x = wa.x + 4;

    let y = this.collapsed
      ? dipRect.y + Math.round((dipRect.height - h) * 0.42)
      : dipRect.y + Math.round((dipRect.height - h) / 2);
    if (y < wa.y + 8) y = wa.y + 8;
    if (y + h > wa.y + wa.height - 8) y = wa.y + wa.height - h - 8;

    return { x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) };
  }

// @mod 2026-12-19
  async syncOnce({ forceShow = false, focusOnShow = false } = {}) {
    if (!this.enabled || this.targetHwnd === '0' || this.busy || this.isInteracting()) return;
    const win = this.getOverlayWin();
    if (!win || win.isDestroyed()) return;

    this.busy = true;
    try {
      const st = await this.winBridge.getWindowState(this.targetHwnd);
      if (!st || !st.exists) {
        this.detach();
        win.hide();
        return;
      }

      const overlayHwnd = this.getOverlayHwndStr();
      const targetOrOverlayActive =
        forceShow || st.fgHwnd === this.targetHwnd || st.fgRootHwnd === this.targetHwnd || st.fgHwnd === overlayHwnd;

      if (!st.visible || !targetOrOverlayActive) {
        if (win.isVisible()) win.hide();
        return;
      }

      const prevSide = this.bubbleSide;
      const bounds = this.computeDockedBounds(st);
      const bKey = `${bounds.x},${bounds.y},${bounds.width},${bounds.height}`;
      if (bKey !== this.lastBoundsKey) {
        this.lastBoundsKey = bKey;
        setBoundsSafe(win, bounds);
      }
      if (this.getOverlayStyle() === 'pet' && prevSide !== this.bubbleSide) {
        win.webContents.send('overlay:dock-state', {
          collapsed: this.collapsed,
          attached: this.enabled,
          bubbleSide: this.bubbleSide,
        });
      }
      if (!win.isVisible()) {
        if (this.collapsed || !focusOnShow) win.showInactive();
        else win.show();
      }
    } finally {
      this.busy = false;
    }
  }
}

module.exports = {
  CompanionTracker,
  getPetCollapsedSize,
  getPetExpandedSize,
  setBoundsSafe,
  PET_TRAIL_H,
  PET_BADGE_H,
  PET_CHROME_W,
  PET_CHROME_H,
};
