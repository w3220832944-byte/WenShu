// @updated 2026-12-19
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const {
  app,
  BrowserWindow,
  globalShortcut,
  clipboard,
  ipcMain,
  screen,
  Tray,
  Menu,
  nativeImage,
  shell,
  dialog,
} = require('electron');
const { WinBridge } = require('./win-bridge.cjs');
// @mod 2026-12-19 Import pet overlay skin dimension & safe-bounds helpers (above-head vertical thought-cloud)
const {
  CompanionTracker,
  getPetCollapsedSize,
  getPetExpandedSize,
  setBoundsSafe,
  PET_TRAIL_H,
  PET_BADGE_H,
  PET_CHROME_W,
  PET_CHROME_H,
} = require('./companion-tracker.cjs');
const { SelectionWatcher } = require('./selection-watcher.cjs');
const { AppWatcher } = require('./app-watcher.cjs');

const DEFAULT_AUTO_DOCK_APPS = ['obsidian', 'winword', 'wps', 'wpsoffice', 'notepad', 'typora'];

// @mod 2026-12-19 Packaged-mode dual path resolution (writable %APPDATA%\WenShu vs bundled read-only app resources)
const IS_PACKAGED = app.isPackaged;
if (IS_PACKAGED) {
  app.setName('WenShu');
}
const ROOT_DIR = path.resolve(__dirname, '../../..');
const USER_DATA_DIR = IS_PACKAGED ? app.getPath('userData') : ROOT_DIR;
const CONFIG_PATH = path.join(USER_DATA_DIR, 'config.json');
const EXAMPLE_CONFIG_PATH = path.join(ROOT_DIR, 'config.example.json');
const LOG_PATH = path.join(USER_DATA_DIR, 'overlay.log');
const ICON_ICO = path.join(ROOT_DIR, 'assets', 'wenshu-icon.ico');
const ICON_PNG = path.join(ROOT_DIR, 'assets', 'wenshu-icon.png');
const BRIDGE_ENTRY = path.join(ROOT_DIR, 'packages', 'bridge', 'src', 'index.mjs');

function ensureUserConfigFile() {
  if (!IS_PACKAGED) return;
  try {
    fs.mkdirSync(USER_DATA_DIR, { recursive: true });
    if (!fs.existsSync(CONFIG_PATH) && fs.existsSync(EXAMPLE_CONFIG_PATH)) {
      fs.copyFileSync(EXAMPLE_CONFIG_PATH, CONFIG_PATH);
    }
  } catch {}
}

// @mod 2026-12-19 Single-instance hard exit + log rotation + executable open blocklist + hotkey mutex
const gotSingleLock = app.requestSingleInstanceLock();
if (!gotSingleLock) {
  app.quit();
  process.exit(0);
}
app.on('second-instance', () => {
  openStudioWindow();
});

const BLOCKED_OPEN_EXTS = new Set([
  '.exe', '.bat', '.cmd', '.com', '.msi', '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh', '.ps1', '.scr', '.pif', '.hta', '.lnk', '.reg', '.dll',
]);
const IGNORED_OVERLAY_PROCS = new Set(['nvidia overlay', 'textinputhost', 'searchhost', 'lockapp', 'shellexperiencehost']);
let hotkeyBusy = false;

function logLine(msg) {
  try {
    if (fs.existsSync(LOG_PATH) && fs.statSync(LOG_PATH).size > 2 * 1024 * 1024) {
      const tail = fs.readFileSync(LOG_PATH, 'utf8').slice(-180000);
      fs.writeFileSync(LOG_PATH, tail, 'utf8');
    }
    fs.appendFileSync(LOG_PATH, `[${new Date().toISOString()}] ${msg}\n`, 'utf8');
  } catch {}
}

// @mod 2026-12-19 Detect image/file/rich clipboard + snapshot/restore image clipboard safely
function hasNonTextClipboard() {
  try {
    const img = clipboard.readImage();
    if (img && !img.isEmpty()) return true;
    const fmts = clipboard.availableFormats();
    if (!fmts.length) return false;
    return fmts.some((f) => /image\/|file|hdrop|uri-list/i.test(f));
  } catch {
    return false;
  }
}

function snapshotClipboard() {
  try {
    const img = clipboard.readImage();
    if (img && !img.isEmpty()) return { kind: 'image', image: img };
    const html = clipboard.readHTML();
    const text = clipboard.readText();
    if (html) return { kind: 'html', html, text };
    return { kind: 'text', text };
  } catch {
    return { kind: 'text', text: '' };
  }
}

async function restoreClipboardSnapshot(snap) {
  if (!snap) return;
  try {
    if (snap.kind === 'image' && snap.image && !snap.image.isEmpty()) {
      clipboard.writeImage(snap.image);
      return;
    }
    if (snap.kind === 'html' && snap.html) {
      clipboard.write({ text: snap.text || '', html: snap.html });
      return;
    }
    await writeClipNoHist(snap.text || '');
  } catch {}
}

async function writeClipNoHist(text) {
  try {
    if (await winBridge.writeClipboardNoHistory(text)) return;
  } catch {}
  clipboard.writeText(String(text || ''));
}

const winBridge = new WinBridge();
let studioWin = null;
let overlayWin = null;
// @mod 2026-12-19 Transparent Desktop Pet + Comic Bubble window state
let petWin = null;
let tray = null;
let bridgeProc = null;
let bridgeRestartCount = 0;
let bridgeToken = '';
let bridgeUrl = 'http://127.0.0.1:18923';
let activeHotkey = 'Alt+Q';
let overlayTriggerMode = 'hotkey'; // 'hotkey' | 'auto-dock'
let liveSyncRuntime = false;
let autoDockApps = new Set(DEFAULT_AUTO_DOCK_APPS);
let overlayStyle = 'classic'; // 'classic' | 'pet'
let activePetId = 'deepseek';
let petSize = 144;
let petBubbleWidth = 400;
let petBubbleHeight = 276;
let petAutoSwitchByProvider = false;
let petCollapsed = true;
let petBubbleSide = 'top';
let petAnchor = null;
let petDragState = null;
let petResizeState = null;
let pendingOpenedFile = { path: '', ts: 0 };
let lastTarget = { hwnd: '0', processName: '', title: '' };

function getActiveOverlayWin() {
  return overlayStyle === 'pet' ? petWin : overlayWin;
}

function getPetSettingsPayload() {
  return {
    overlayStyle,
    activePetId,
    petSize,
    petBubbleWidth,
    petBubbleHeight,
    petAutoSwitchByProvider,
  };
}

function ensurePetAnchor() {
  if (petAnchor && Number.isFinite(petAnchor.x) && Number.isFinite(petAnchor.y)) return petAnchor;
  const cursor = screen.getCursorScreenPoint();
  const wa = screen.getDisplayNearestPoint(cursor).workArea;
  petAnchor = {
    x: Math.min(wa.x + wa.width - 220, Math.max(wa.x + 220, cursor.x + 120)),
    y: Math.min(wa.y + wa.height - 20, Math.max(wa.y + 420, cursor.y + 280)),
  };
  return petAnchor;
}

function capturePetAnchorFromWin() {
  if (!petWin || petWin.isDestroyed()) return ensurePetAnchor();
  const b = petWin.getBounds();
  // In both collapsed and above-head expanded states, pet stays centered horizontally at bottom
  petAnchor = {
    x: Math.round(b.x + b.width / 2),
    y: Math.round(b.y + b.height - 10),
  };
  return petAnchor;
}

function computeFreePetBounds({ collapsed }) {
  const anchor = ensurePetAnchor();
  const disp = screen.getDisplayNearestPoint({ x: Math.round(anchor.x), y: Math.round(anchor.y) });
  const wa = disp.workArea;

  if (collapsed) {
    const { width, height } = getPetCollapsedSize(petSize);
    let x = Math.round(anchor.x - width / 2);
    let y = Math.round(anchor.y - height + 10);
    if (x < wa.x + 4) x = wa.x + 4;
    if (x + width > wa.x + wa.width - 4) x = wa.x + wa.width - width - 4;
    if (y < wa.y + 4) y = wa.y + 4;
    if (y + height > wa.y + wa.height - 4) y = wa.y + wa.height - height - 4;
    return { bounds: { x, y, width, height }, bubbleSide: 'top' };
  }

  const dim = getPetExpandedSize(petSize, wa.height, petBubbleWidth, petBubbleHeight);
  const width = Math.min(dim.width, wa.width - 12);
  const height = Math.min(dim.height, wa.height - 12);

  // Thought-cloud blooms centered straight above the pet's head
  let x = Math.round(anchor.x - width / 2);
  if (x < wa.x + 6) x = wa.x + 6;
  if (x + width > wa.x + wa.width - 6) x = wa.x + wa.width - width - 6;

  let y = Math.round(anchor.y - height + 10);
  if (y < wa.y + 6) y = wa.y + 6;
  if (y + height > wa.y + wa.height - 6) y = wa.y + wa.height - height - 6;
  return { bounds: { x, y, width, height }, bubbleSide: 'top' };
}

function setPetBubbleOpen(open, { focus = true } = {}) {
  if (overlayStyle !== 'pet' || !petWin || petWin.isDestroyed()) return;
  if (petWin.isVisible()) {
    capturePetAnchorFromWin();
  }
  petCollapsed = !open;
  if (tracker.enabled) {
    tracker.setCollapsed(petCollapsed);
    if (open && focus) {
      petWin.setIgnoreMouseEvents(false);
      petWin.show();
      petWin.focus();
    }
    return;
  }
  if (!open) {
    // Pure overlay skin: collapsing an unattached manual overlay hides it cleanly (same as Classic mode)
    petWin.hide();
    return;
  }
  const { bounds, bubbleSide } = computeFreePetBounds({ collapsed: false });
  petBubbleSide = bubbleSide;
  setBoundsSafe(petWin, bounds);
  petWin.webContents.send('overlay:dock-state', {
    collapsed: false,
    attached: false,
    bubbleSide,
  });
  petWin.setIgnoreMouseEvents(false);
  petWin.show();
  if (focus) petWin.focus();
}

const tracker = new CompanionTracker({
  winBridge,
  getOverlayWin: () => getActiveOverlayWin(),
  getOverlayStyle: () => overlayStyle,
  getPetSize: () => petSize,
  getPetBubbleSize: () => ({ width: petBubbleWidth, height: petBubbleHeight }),
  isInteracting: () => Boolean(petDragState || petResizeState),
});

function normalizeAppList(list) {
  const arr = Array.isArray(list) ? list : DEFAULT_AUTO_DOCK_APPS;
  return new Set(arr.map((s) => String(s || '').trim().toLowerCase().replace(/\.exe$/i, '')).filter(Boolean));
}

function getWinHwndStr(win) {
  if (!win || win.isDestroyed()) return '0';
  try {
    const buf = win.getNativeWindowHandle();
    if (buf.length >= 8) return buf.readBigInt64LE(0).toString();
    if (buf.length >= 4) return String(buf.readInt32LE(0));
  } catch {}
  return '0';
}

// @mod 2026-12-19 Support active overlay window (classic or pet) in SelectionWatcher & AppWatcher
const selectionWatcher = new SelectionWatcher({
  winBridge,
  clipboard,
  getTargetHwnd: () => tracker.targetHwnd,
  isActive: () => {
    const win = getActiveOverlayWin();
    const expanded = overlayStyle === 'pet' ? !petCollapsed : !tracker.collapsed;
    return Boolean(
      liveSyncRuntime &&
      tracker.enabled &&
      expanded &&
      win &&
      !win.isDestroyed() &&
      win.isVisible()
    );
  },
  onSelectionChange: (text) => {
    const win = getActiveOverlayWin();
    if (!win || win.isDestroyed()) return;
    const hasTarget = Boolean(tracker.targetHwnd && tracker.targetHwnd !== '0');
    win.webContents.send('overlay:live-selection', {
      text,
      sourceApp: lastTarget.processName || '当前文档',
      windowTitle: lastTarget.title || '',
      hasTarget,
      canReplace: Boolean(hasTarget && text),
    });
  },
  logLine,
});

const appWatcher = new AppWatcher({
  winBridge,
  getTracker: () => tracker,
  getOwnHwnds: () => ({
    studioHwnd: getWinHwndStr(studioWin),
    overlayHwnd: getWinHwndStr(overlayWin),
    petHwnd: getWinHwndStr(petWin),
  }),
  isEnabled: () => overlayTriggerMode === 'auto-dock' && autoDockApps.size > 0,
  isAppAuthorized: (proc) => autoDockApps.has(proc),
  onAutoAttach: async ({ fg, rect }) => {
    const win = getActiveOverlayWin();
    if (!win || win.isDestroyed()) return;
    let recentDoc = '';
    if (pendingOpenedFile.path && (Date.now() - pendingOpenedFile.ts < 9000)) {
      const stem = path.basename(pendingOpenedFile.path, path.extname(pendingOpenedFile.path)).toLowerCase();
      const titleLow = String(fg.title || '').toLowerCase();
      if (!titleLow || (stem && titleLow.includes(stem))) {
        recentDoc = pendingOpenedFile.path;
        pendingOpenedFile = { path: '', ts: 0 };
      }
    }

    lastTarget = fg;
    selectionWatcher.pause(350);
    selectionWatcher.setKnownText('');
    if (overlayStyle === 'pet') {
      petCollapsed = false;
      petWin.setIgnoreMouseEvents(false);
    }
    win.webContents.send('overlay:open-payload', {
      selectedText: '',
      sourceApp: fg.processName || '当前文档',
      windowTitle: fg.title || '',
      docPath: recentDoc,
      hasTarget: Boolean(fg.hwnd && fg.hwnd !== '0'),
      canReplace: false,
      hotkey: activeHotkey,
      autoDocked: true,
      liveSyncEnabled: liveSyncRuntime,
      noFocus: true,
    });
    await tracker.attach(fg.hwnd, { collapsed: false, initialRect: rect, showInactive: true });
    if (overlayStyle === 'pet') {
      petBubbleSide = tracker.bubbleSide || 'top';
      capturePetAnchorFromWin();
    }
  },
  onTitleChange: (fg) => {
    lastTarget = fg;
    const win = getActiveOverlayWin();
    if (!win || win.isDestroyed()) return;
    win.webContents.send('overlay:target-changed', {
      sourceApp: fg.processName || '当前文档',
      windowTitle: fg.title || '',
    });
  },
  logLine,
});

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function readRootConfig() {
  try {
    ensureUserConfigFile();
    const p = fs.existsSync(CONFIG_PATH) ? CONFIG_PATH : EXAMPLE_CONFIG_PATH;
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return { host: '127.0.0.1', port: 18923, hotkey: 'Alt+Q' };
  }
}

function checkHealth(url) {
  return new Promise((resolve) => {
    const req = http.get(`${url}/api/health`, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(800, () => { req.destroy(); resolve(false); });
  });
}

// @mod 2026-12-19 Inject random WENSHU_BRIDGE_TOKEN, use ELECTRON_RUN_AS_NODE in packaged build (zero Node.js prerequisite), pass userData paths
function spawnBridgeProcess() {
  ensureUserConfigFile();
  if (!bridgeToken) bridgeToken = crypto.randomBytes(24).toString('hex');
  const nodeBin = IS_PACKAGED
    ? process.execPath
    : (process.execPath.toLowerCase().includes('electron') ? 'node' : process.execPath);
  const bridgeEnv = {
    ...process.env,
    WENSHU_BRIDGE_TOKEN: bridgeToken,
    ...(IS_PACKAGED
      ? {
          ELECTRON_RUN_AS_NODE: '1',
          WENSHU_CONFIG_PATH: CONFIG_PATH,
          WENSHU_EXAMPLE_CONFIG_PATH: EXAMPLE_CONFIG_PATH,
          WENSHU_DATA_DIR: path.join(USER_DATA_DIR, '.data'),
          WENSHU_CACHE_DIR: path.join(USER_DATA_DIR, '.cache'),
          WENSHU_PROJECTS_DIR: path.join(USER_DATA_DIR, 'projects'),
          WENSHU_PLUGINS_DIR: path.join(USER_DATA_DIR, 'plugins'),
          WENSHU_BUILTIN_PETS_DIR: path.join(ROOT_DIR, 'assets', 'pets'),
        }
      : {}),
  };
  bridgeProc = spawn(nodeBin, [BRIDGE_ENTRY], {
    cwd: ROOT_DIR,
    env: bridgeEnv,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  bridgeProc.stdout?.on('data', (d) => {
    const line = d.toString('utf8').trim();
    if (line) logLine(`BRIDGE_OUT ${line.slice(0, 200)}`);
  });
  bridgeProc.stderr?.on('data', (d) => {
    const line = d.toString('utf8').trim();
    if (line) logLine(`BRIDGE_ERR ${line.slice(0, 300)}`);
  });
  bridgeProc.on('exit', (code, sig) => {
    logLine(`BRIDGE_EXIT code=${code} sig=${sig || ''}`);
    bridgeProc = null;
    if (!app.isQuitting && bridgeRestartCount < 3) {
      bridgeRestartCount++;
      setTimeout(() => {
        if (!app.isQuitting) ensureBridgeRunning().catch(() => {});
      }, 800);
    }
  });
}

async function ensureBridgeRunning() {
  if (await checkHealth(bridgeUrl)) return true;
  spawnBridgeProcess();
  for (let i = 0; i < 20; i++) {
    await sleep(150);
    if (await checkHealth(bridgeUrl)) {
      bridgeRestartCount = 0;
      return true;
    }
  }
  return false;
}

// @mod 2026-12-19 Tray menu switches Classic vs Pet overlay skin cleanly (no standalone always-on pet)
function refreshTrayMenu() {
  if (!tray) return;
  const isPet = overlayStyle === 'pet';
  tray.setToolTip(`文枢 WenShu (${activeHotkey} 唤起${isPet ? '萌宠悬浮窗' : '贴边改稿'})`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开文枢工作台（文档与设定中枢）', click: () => openStudioWindow() },
    { label: `唤起${isPet ? '萌宠皮肤悬浮窗' : '贴边改稿悬浮窗'} (${activeHotkey})`, click: () => openOverlayManual() },
    {
      label: isPet ? '🪟 悬浮窗皮肤：切回经典样式' : '🐾 悬浮窗皮肤：切换桌宠漫画样式',
      click: () => switchOverlayStyleAndPersist(isPet ? 'classic' : 'pet'),
    },
    { label: '打开配置文件 (config.json)', click: () => shell.openPath(CONFIG_PATH) },
    { type: 'separator' },
    { label: '退出文枢', click: () => { app.isQuitting = true; app.quit(); } },
  ]));
}

function createTrayIcon() {
  const img = fs.existsSync(ICON_PNG)
    ? nativeImage.createFromPath(ICON_PNG)
    : nativeImage.createFromDataURL(
        'data:image/svg+xml;base64,' +
          Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" rx="8" fill="#6366f1"/></svg>').toString('base64')
      );
  tray = new Tray(img.resize({ width: 16, height: 16 }));
  refreshTrayMenu();
  tray.on('double-click', () => openStudioWindow());
}

// @mod 2026-12-18
function createStudioWindow() {
  studioWin = new BrowserWindow({
    width: 1180,
    height: 740,
    minWidth: 680,
    minHeight: 520,
    show: false,
    title: '文枢 WenShu — 全格式文档中枢 · 安全镜像改稿',
    icon: fs.existsSync(ICON_ICO) ? ICON_ICO : undefined,
    backgroundColor: '#11131a',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  studioWin.loadFile(path.join(__dirname, 'studio', 'index.html'));
  studioWin.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      studioWin.hide();
    }
  });
}

function openStudioWindow() {
  if (!studioWin || studioWin.isDestroyed()) createStudioWindow();
  if (studioWin.isMinimized()) studioWin.restore();
  studioWin.show();
  studioWin.focus();
}

// @mod 2026-12-18
function createOverlayWindow() {
  overlayWin = new BrowserWindow({
    width: 400,
    height: 580,
    show: false,
    frame: false,
    transparent: false,
    resizable: true,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    icon: fs.existsSync(ICON_ICO) ? ICON_ICO : undefined,
    backgroundColor: '#13151c',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  overlayWin.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  overlayWin.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      tracker.detach();
      overlayWin.hide();
    }
  });
}

// @mod 2026-12-19 Transparent frameless Desktop Pet + Comic Speech Bubble window
function createPetWindow() {
  const initSize = getPetCollapsedSize(petSize);
  petWin = new BrowserWindow({
    width: initSize.width,
    height: initSize.height,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    icon: fs.existsSync(ICON_ICO) ? ICON_ICO : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  petWin.loadFile(path.join(__dirname, 'pet', 'index.html'));
  petWin.webContents.on('did-finish-load', () => {
    try {
      const cfg = readRootConfig();
      petWin.webContents.send('overlay:theme-changed', cfg.theme || 'midnight');
      petWin.webContents.send('overlay:pet-settings', getPetSettingsPayload());
      petWin.webContents.send('overlay:dock-state', {
        collapsed: petCollapsed,
        attached: tracker.enabled,
        bubbleSide: petBubbleSide,
      });
    } catch {}
  });
  petWin.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      tracker.detach();
      petWin.hide();
    }
  });
}

function applyPetSettingsRuntime(opts = {}) {
  const prevStyle = overlayStyle;
  if (opts.overlayStyle === 'pet' || opts.overlayStyle === 'classic') {
    overlayStyle = opts.overlayStyle;
  }
  if (typeof opts.activePetId === 'string' && opts.activePetId.trim()) {
    activePetId = opts.activePetId.trim();
  }
  if (opts.petSize !== undefined) {
    petSize = Math.max(96, Math.min(220, Number(opts.petSize) || 144));
  }
  if (opts.petBubbleWidth !== undefined) {
    petBubbleWidth = Math.max(320, Math.min(720, Number(opts.petBubbleWidth) || 400));
  }
  if (opts.petBubbleHeight !== undefined) {
    petBubbleHeight = Math.max(210, Math.min(680, Number(opts.petBubbleHeight) || 276));
  }
  if (typeof opts.petAutoSwitchByProvider === 'boolean') {
    petAutoSwitchByProvider = opts.petAutoSwitchByProvider;
  }

  const payload = getPetSettingsPayload();
  try { petWin?.webContents?.send('overlay:pet-settings', payload); } catch {}
  try { overlayWin?.webContents?.send('overlay:config-changed'); } catch {}
  try { petWin?.webContents?.send('overlay:config-changed'); } catch {}

  // Pure overlay skin semantics: switching skin NEVER spawns a permanent desktop pet
  if (overlayStyle === 'pet') {
    if (prevStyle !== 'pet') {
      tracker.detach();
      overlayWin?.hide();
    } else if (petWin?.isVisible()) {
      // Refresh live bounds if currently shown (e.g. user changed petSize while visible)
      if (tracker.enabled) {
        tracker.lastBoundsKey = '';
        tracker.syncOnce({ forceShow: true }).catch(() => {});
      } else {
        setPetBubbleOpen(!petCollapsed, { focus: false });
      }
    }
  } else {
    if (prevStyle === 'pet') {
      tracker.detach();
      petCollapsed = true;
      petWin?.hide();
    }
  }
  refreshTrayMenu();
  return payload;
}

async function switchOverlayStyleAndPersist(nextStyle) {
  const style = nextStyle === 'pet' ? 'pet' : 'classic';
  applyPetSettingsRuntime({ overlayStyle: style });
  await requestBridgeJson('PUT', '/api/config', { overlayStyle: style });
  try { studioWin?.webContents?.send('overlay:config-changed'); } catch {}
  return style;
}

function positionNearCursor() {
  if (!overlayWin) return;
  const cursor = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursor);
  const { x: waX, y: waY, width: waW, height: waH } = display.workArea;
  const [winW, winH] = overlayWin.getSize();

  let x = cursor.x + 16;
  let y = cursor.y + 18;
  if (x + winW > waX + waW - 12) x = waX + waW - winW - 12;
  if (y + winH > waY + waH - 12) y = waY + waH - winH - 12;
  if (x < waX + 12) x = waX + 12;
  if (y < waY + 12) y = waY + 12;

  overlayWin.setPosition(Math.round(x), Math.round(y));
}

async function openOverlayManual(extra = {}) {
  const activeWin = getActiveOverlayWin();
  if (!activeWin || activeWin.isDestroyed()) return;
  tracker.detach();
  if (overlayStyle === 'pet') {
    const cursor = screen.getCursorScreenPoint();
    const wa = screen.getDisplayNearestPoint(cursor).workArea;
    petAnchor = {
      x: Math.min(wa.x + wa.width - 220, Math.max(wa.x + 220, cursor.x + 120)),
      y: Math.min(wa.y + wa.height - 20, Math.max(wa.y + 420, cursor.y + 280)),
    };
    setPetBubbleOpen(true, { focus: true });
  } else {
    overlayWin.setBounds({ width: 420, height: 600 }, false);
    positionNearCursor();
    overlayWin.show();
    overlayWin.focus();
    overlayWin.webContents.send('overlay:dock-state', { collapsed: false, attached: false });
  }
  activeWin.webContents.send('overlay:open-payload', {
    selectedText: '',
    sourceApp: extra.sourceApp || '手动输入',
    windowTitle: extra.windowTitle || '',
    docPath: extra.docPath || '',
    projectId: extra.projectId || '',
    canReplace: false,
    hotkey: activeHotkey,
  });
}

async function waitForClipboardChange(sentinel, maxMs = 130) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    const cur = clipboard.readText();
    if (cur && cur !== sentinel) return cur;
    await sleep(10);
  }
  const last = clipboard.readText();
  return last && last !== sentinel ? last : '';
}

async function handleGlobalHotkey() {
  const activeWin = getActiveOverlayWin();
  if (!activeWin || activeWin.isDestroyed() || hotkeyBusy) return;
  if (overlayStyle === 'pet') {
    if (petWin.isVisible() && petWin.isFocused() && !petCollapsed) {
      setPetBubbleOpen(false, { focus: false });
      return;
    }
  } else if (overlayWin.isVisible() && overlayWin.isFocused() && !tracker.collapsed) {
    tracker.setCollapsed(true);
    return;
  }

  hotkeyBusy = true;
  const t0 = Date.now();
  let selectedText = '';
  let fg = { hwnd: '0', processName: '', title: '', rect: null };

// @mod 2026-12-19 Mutex-guarded hotkey capture + Win+V-safe sentinel + ignore system overlays
  selectionWatcher.pause(650);
  appWatcher.pause(650);
  appWatcher.clearDismiss();
  try {
    const preFg = await winBridge.getForegroundWindow().catch(() => null);
    const procLow = String(preFg?.processName || '').toLowerCase();
    const studioHwnd = getWinHwndStr(studioWin);
    if (preFg && (preFg.hwnd === studioHwnd || IGNORED_OVERLAY_PROCS.has(procLow))) {
      openOverlayManual();
      return;
    }

    const hadNonText = hasNonTextClipboard();
    const prevClip = hadNonText ? null : clipboard.readText();
    let clipProtected = false;
    const uia = await winBridge.getUiaSelection().catch(() => ({ supported: false, text: '' }));
    if (uia.supported && uia.text && preFg?.hwnd) {
      const st = await winBridge.getWindowState(preFg.hwnd).catch(() => null);
      fg = { ...preFg, rect: st || null };
      selectedText = uia.text;
    } else if (!hadNonText) {
      const sentinel = `__INLINE_AI_SENTINEL_${t0}__`;
      await writeClipNoHist(sentinel);
      fg = await winBridge.hotkeyCapture();
      selectedText = await waitForClipboardChange(sentinel, 130);
      await writeClipNoHist(prevClip);
    } else {
      clipProtected = true;
      const st = preFg?.hwnd ? await winBridge.getWindowState(preFg.hwnd).catch(() => null) : null;
      fg = { ...(preFg || fg), rect: st || null };
    }
    logLine(`HOTKEY fg=${fg.processName}(${fg.hwnd}) copiedLen=${selectedText.length} clipProtected=${clipProtected} ms=${Date.now() - t0}`);
  } catch (err) {
    logLine(`HOTKEY_ERR ${err?.message || err}`);
  } finally {
    hotkeyBusy = false;
  }

  lastTarget = fg;
  selectionWatcher.setKnownText(selectedText);
  // Push payload BEFORE show so renderer already has the exact text painted on frame 1!
  if (overlayStyle === 'pet') {
    petCollapsed = false;
    petWin.setIgnoreMouseEvents(false);
  }
  activeWin.webContents.send('overlay:open-payload', {
    selectedText,
    sourceApp: fg.processName || '当前文档',
    windowTitle: fg.title || '',
    hasTarget: Boolean(fg.hwnd && fg.hwnd !== '0'),
    canReplace: Boolean(fg.hwnd && fg.hwnd !== '0' && selectedText),
    hotkey: activeHotkey,
    liveSyncEnabled: liveSyncRuntime,
    clipProtected: Boolean(!selectedText && hasNonTextClipboard()),
  });

  if (fg.hwnd && fg.hwnd !== '0') {
    await tracker.attach(fg.hwnd, { collapsed: false, initialRect: fg.rect });
    if (overlayStyle === 'pet') {
      petBubbleSide = tracker.bubbleSide || 'top';
      capturePetAnchorFromWin();
    }
  } else if (overlayStyle === 'pet') {
    setPetBubbleOpen(true, { focus: true });
  } else {
    positionNearCursor();
    overlayWin.show();
  }
  activeWin.focus();
}

ipcMain.handle('overlay:get-bridge-url', () => bridgeUrl);
ipcMain.handle('overlay:get-bridge-token', () => bridgeToken);
ipcMain.handle('overlay:notify-config-changed', () => {
  try { overlayWin?.webContents?.send('overlay:config-changed'); } catch {}
  try { petWin?.webContents?.send('overlay:config-changed'); } catch {}
  return true;
});
ipcMain.handle('overlay:hide', () => {
  appWatcher.dismiss(tracker.targetHwnd);
  selectionWatcher.setKnownText('');
  tracker.detach();
  if (overlayStyle === 'pet') {
    petCollapsed = true;
    petWin?.hide();
    return;
  }
  overlayWin?.hide();
});
ipcMain.handle('overlay:set-collapsed', (_e, collapsed) => {
  if (overlayStyle === 'pet') {
    setPetBubbleOpen(!collapsed, { focus: !collapsed });
    return true;
  }
  if (tracker.enabled) {
    tracker.setCollapsed(Boolean(collapsed));
    if (!collapsed) overlayWin?.focus();
  } else if (collapsed) {
    overlayWin?.hide();
  }
  return true;
});
ipcMain.handle('overlay:open-studio', () => {
  openStudioWindow();
  return true;
});
// @mod 2026-12-19 Block opening executable file types via shell.openPath
ipcMain.handle('overlay:open-external-file', async (_e, filePath) => {
  if (!filePath || !fs.existsSync(filePath)) return false;
  const st = fs.statSync(filePath);
  if (st.isFile()) {
    const ext = path.extname(filePath).toLowerCase();
    if (BLOCKED_OPEN_EXTS.has(ext)) {
      logLine(`BLOCKED_OPEN_EXEC ${filePath}`);
      return false;
    }
    pendingOpenedFile = { path: filePath, ts: Date.now() };
    appWatcher.clearDismiss();
    winBridge.start().catch(() => {});
    postBridgeJson('/api/context/status', { docPath: filePath }).catch(() => {});
  }
  await shell.openPath(filePath);
  return true;
});
// @mod 2026-12-19 Safe external http/https URL launcher (for GitHub Star attribution links)
ipcMain.handle('overlay:open-external-url', async (_e, rawUrl) => {
  try {
    const u = new URL(String(rawUrl || '').trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') {
      logLine(`BLOCKED_OPEN_URL ${rawUrl}`);
      return { ok: false, error: 'INVALID_PROTOCOL' };
    }
    await shell.openExternal(u.toString());
    return { ok: true };
  } catch {
    return { ok: false, error: 'INVALID_URL' };
  }
});
ipcMain.handle('overlay:show-in-folder', (_e, filePath) => {
  if (filePath && fs.existsSync(filePath)) shell.showItemInFolder(filePath);
  return true;
});
ipcMain.handle('overlay:trash-file', async (_e, filePath) => {
  if (!filePath || !fs.existsSync(filePath)) return { ok: false, reason: 'NOT_FOUND' };
  try {
    await shell.trashItem(filePath);
    logLine(`TRASH_FILE ${filePath}`);
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: err?.message || 'TRASH_FAILED' };
  }
});
ipcMain.handle('overlay:open-companion-for-doc', (_e, payload) => {
  openOverlayManual(payload || {});
  return true;
});
ipcMain.handle('overlay:open-config', () => {
  ensureUserConfigFile();
  return shell.openPath(CONFIG_PATH);
});
ipcMain.handle('overlay:set-theme', (_e, theme) => {
  const t = String(theme || 'midnight');
  try { overlayWin?.webContents?.send('overlay:theme-changed', t); } catch {}
  try { petWin?.webContents?.send('overlay:theme-changed', t); } catch {}
  return true;
});
// @mod 2026-12-19 Desktop Pet IPC handlers (settings, click-through, DPI-safe drag, bubble toggle, media picker)
ipcMain.handle('overlay:update-pet-settings', (_e, opts) => {
  return { ok: true, ...applyPetSettingsRuntime(opts || {}) };
});
ipcMain.on('overlay:pet-ignore-mouse', (_e, ignore) => {
  if (!petWin || petWin.isDestroyed() || petDragState || petResizeState) return;
  try {
    if (ignore) petWin.setIgnoreMouseEvents(true, { forward: true });
    else petWin.setIgnoreMouseEvents(false);
  } catch {}
});
ipcMain.handle('overlay:pet-drag-start', () => {
  if (!petWin || petWin.isDestroyed()) return false;
  const cursor = screen.getCursorScreenPoint();
  const b = petWin.getBounds();
  petDragState = { cursorX: cursor.x, cursorY: cursor.y, winX: b.x, winY: b.y, winW: b.width, winH: b.height };
  try { petWin.setIgnoreMouseEvents(false); } catch {}
  return true;
});
ipcMain.on('overlay:pet-drag-move', () => {
  if (!petDragState || !petWin || petWin.isDestroyed()) return;
  if (tracker.enabled) tracker.detach();
  const cursor = screen.getCursorScreenPoint();
  const nextX = Math.round(petDragState.winX + (cursor.x - petDragState.cursorX));
  const nextY = Math.round(petDragState.winY + (cursor.y - petDragState.cursorY));
  petWin.setPosition(nextX, nextY, false);
});
ipcMain.handle('overlay:pet-drag-end', () => {
  if (petDragState && petWin && !petWin.isDestroyed()) {
    capturePetAnchorFromWin();
  }
  petDragState = null;
  return true;
});
// @mod 2026-12-19 Smooth DPI-safe 8-way resizing for above-head Pet Thought-Cloud Bubble
ipcMain.handle('overlay:pet-resize-start', (_e, edge) => {
  if (!petWin || petWin.isDestroyed() || petCollapsed) return false;
  const cursor = screen.getCursorScreenPoint();
  const b = petWin.getBounds();
  const extraH = PET_TRAIL_H + petSize + PET_BADGE_H + PET_CHROME_H;
  petResizeState = {
    edge: String(edge || 'se'),
    cursorX: cursor.x,
    cursorY: cursor.y,
    startBounds: b,
    startBubbleW: Math.max(320, b.width - PET_CHROME_W),
    startBubbleH: Math.max(210, b.height - extraH),
  };
  try { petWin.setIgnoreMouseEvents(false); } catch {}
  return true;
});
ipcMain.on('overlay:pet-resize-move', () => {
  if (!petResizeState || !petWin || petWin.isDestroyed()) return;
  const cur = screen.getCursorScreenPoint();
  const dx = cur.x - petResizeState.cursorX;
  const dy = cur.y - petResizeState.cursorY;
  const { edge, startBounds, startBubbleW, startBubbleH } = petResizeState;
  const disp = screen.getDisplayNearestPoint(cur);
  const wa = disp.workArea;

  const extraW = PET_CHROME_W;
  const extraH = PET_TRAIL_H + petSize + PET_BADGE_H + PET_CHROME_H;
  const minBubbleW = Math.max(320, petSize + 80);
  const maxBubbleW = Math.min(720, Math.max(minBubbleW, wa.width - extraW - 16));
  const maxBubbleH = Math.min(680, Math.max(210, wa.height - extraH - 16));

  let nextBubbleW = startBubbleW;
  let nextBubbleH = startBubbleH;
  if (edge.includes('w')) nextBubbleW = startBubbleW - dx;
  if (edge.includes('e')) nextBubbleW = startBubbleW + dx;
  if (edge.includes('n')) nextBubbleH = startBubbleH - dy;
  if (edge.includes('s')) nextBubbleH = startBubbleH + dy;

  nextBubbleW = Math.round(Math.max(minBubbleW, Math.min(maxBubbleW, nextBubbleW)));
  nextBubbleH = Math.round(Math.max(210, Math.min(maxBubbleH, nextBubbleH)));

  const nextWinW = Math.round(nextBubbleW + extraW);
  const nextWinH = Math.round(nextBubbleH + extraH);
  const dw = nextWinW - startBounds.width;
  const dh = nextWinH - startBounds.height;

  let nextX = edge.includes('w') ? startBounds.x - dw : startBounds.x;
  let nextY = edge.includes('n') ? startBounds.y - dh : startBounds.y;
  if (nextX < wa.x + 4) nextX = wa.x + 4;
  if (nextX + nextWinW > wa.x + wa.width - 4) nextX = wa.x + wa.width - nextWinW - 4;
  if (nextY < wa.y + 4) nextY = wa.y + 4;
  if (nextY + nextWinH > wa.y + wa.height - 4) nextY = wa.y + wa.height - nextWinH - 4;

  petBubbleWidth = nextBubbleW;
  petBubbleHeight = nextBubbleH;
  const nextBounds = { x: Math.round(nextX), y: Math.round(nextY), width: nextWinW, height: nextWinH };
  setBoundsSafe(petWin, nextBounds);
  tracker.lastBoundsKey = `${nextBounds.x},${nextBounds.y},${nextBounds.width},${nextBounds.height}`;
});
ipcMain.handle('overlay:pet-resize-end', async () => {
  if (!petResizeState) return false;
  petResizeState = null;
  capturePetAnchorFromWin();
  await requestBridgeJson('PUT', '/api/config', {
    petBubbleWidth,
    petBubbleHeight,
  });
  return { ok: true, petBubbleWidth, petBubbleHeight };
});
ipcMain.handle('overlay:pet-toggle-bubble', (_e, open) => {
  const nextOpen = typeof open === 'boolean' ? open : petCollapsed;
  setPetBubbleOpen(nextOpen, { focus: nextOpen });
  return { ok: true, open: nextOpen };
});
ipcMain.handle('overlay:pet-redock', async () => {
  if (overlayStyle !== 'pet' || !lastTarget.hwnd || lastTarget.hwnd === '0') return false;
  await tracker.attach(lastTarget.hwnd, { collapsed: petCollapsed });
  petBubbleSide = tracker.bubbleSide || 'top';
  capturePetAnchorFromWin();
  return true;
});
ipcMain.handle('overlay:pet-switch-style', async (_e, style) => {
  const next = await switchOverlayStyleAndPersist(style);
  return { ok: true, overlayStyle: next };
});
ipcMain.handle('overlay:pet-show-menu', (_e, payload) => {
  if (!petWin || petWin.isDestroyed()) return false;
  const pets = Array.isArray(payload?.pets) ? payload.pets : [];
  const curId = String(payload?.activePetId || activePetId);
  const template = [
    {
      label: petCollapsed ? '💬 展开漫画改稿气泡' : '⌄ 收起为迷你桌宠',
      click: () => setPetBubbleOpen(petCollapsed, { focus: petCollapsed }),
    },
    {
      label: '🤗 摸摸头',
      click: () => {
        try { petWin?.webContents?.send('overlay:pet-event', { pose: 'pat', whisperMs: 2400 }); } catch {}
      },
    },
    { type: 'separator' },
    {
      label: '🐾 切换桌宠形象',
      submenu: pets.length
        ? pets.map((p) => ({
            label: p.name || p.id,
            type: 'radio',
            checked: p.id === curId,
            click: async () => {
              applyPetSettingsRuntime({ activePetId: p.id });
              await requestBridgeJson('PUT', '/api/config', { activePetId: p.id });
              try {
                petWin?.webContents?.send('overlay:pet-event', {
                  pose: 'happy',
                  line: p.greeting || `${p.name || p.id} 来啦！`,
                  whisperMs: 2800,
                });
              } catch {}
            },
          }))
        : [{ label: '（暂无可用桌宠）', enabled: false }],
    },
    { type: 'separator' },
    {
      label: '⭐ 去 GitHub 给桌宠原作者点亮 Star',
      click: () => {
        const curPet = pets.find((p) => p.id === curId);
        const url = curPet?.sourceRepo?.url || 'https://github.com/lokicorvus/crosspet';
        shell.openExternal(url).catch(() => {});
      },
    },
    {
      label: '🪟 切回经典悬浮窗皮肤',
      click: () => switchOverlayStyleAndPersist('classic'),
    },
    {
      label: '🏠 打开工作台 / 管理桌宠',
      click: () => openStudioWindow(),
    },
    { type: 'separator' },
    {
      label: '✕ 关闭悬浮窗 (Esc)',
      click: () => {
        appWatcher.dismiss(tracker.targetHwnd);
        selectionWatcher.setKnownText('');
        tracker.detach();
        petCollapsed = true;
        petWin?.hide();
      },
    },
  ];
  const menu = Menu.buildFromTemplate(template);
  menu.popup({ window: petWin });
  return true;
});
ipcMain.handle('overlay:pick-media-file', async (event, title) => {
  const parent = BrowserWindow.fromWebContents(event.sender) || studioWin || getActiveOverlayWin();
  const res = await dialog.showOpenDialog(parent, {
    title: title || '选择桌宠图片或透明动画（PNG / GIF / WebP / APNG / SVG / WebM）',
    properties: ['openFile'],
    filters: [
      { name: '桌宠图片与动画', extensions: ['webp', 'png', 'gif', 'apng', 'svg', 'webm', 'jpg', 'jpeg'] },
      { name: '所有文件', extensions: ['*'] },
    ],
  });
  return res.canceled || !res.filePaths?.length ? '' : res.filePaths[0];
});
// @mod 2026-12-19
ipcMain.handle('overlay:update-trigger-mode', (_e, opts) => {
  const mode = opts?.overlayTriggerMode === 'auto-dock' ? 'auto-dock' : 'hotkey';
  overlayTriggerMode = mode;
  liveSyncRuntime = mode === 'auto-dock' ? (opts?.liveSelectionSync !== false) : false;
  if (Array.isArray(opts?.autoDockApps)) {
    autoDockApps = normalizeAppList(opts.autoDockApps);
  }
  appWatcher.clearDismiss();
  for (const w of [overlayWin, petWin]) {
    try {
      w?.webContents?.send('overlay:live-sync-state', {
        overlayTriggerMode,
        liveSyncEnabled: liveSyncRuntime,
      });
    } catch {}
  }
  logLine(`TRIGGER_MODE mode=${overlayTriggerMode} liveSync=${liveSyncRuntime} apps=[${[...autoDockApps].join(',')}]`);
  return { ok: true, overlayTriggerMode, liveSyncEnabled: liveSyncRuntime, autoDockApps: [...autoDockApps] };
});
ipcMain.handle('overlay:list-running-apps', async () => {
  try {
    return await winBridge.listRunningApps();
  } catch {
    return [];
  }
});
ipcMain.handle('overlay:set-live-sync', (_e, enabled) => {
  liveSyncRuntime = Boolean(enabled);
  if (!liveSyncRuntime) selectionWatcher.setKnownText('');
  for (const w of [overlayWin, petWin]) {
    try {
      w?.webContents?.send('overlay:live-sync-state', {
        overlayTriggerMode,
        liveSyncEnabled: liveSyncRuntime,
      });
    } catch {}
  }
  return { ok: true, liveSyncEnabled: liveSyncRuntime };
});
ipcMain.handle('overlay:update-hotkey', (_e, newHotkey) => {
  const hk = String(newHotkey || '').trim();
  if (!hk) return { ok: false, error: '快捷键不能为空' };
  const prev = activeHotkey;
  try {
    globalShortcut.unregister(prev);
    const ok = globalShortcut.register(hk, () => handleGlobalHotkey());
    if (!ok) {
      globalShortcut.register(prev, () => handleGlobalHotkey());
      return { ok: false, error: `快捷键 ${hk} 已被系统其他软件占用` };
    }
    activeHotkey = hk;
    refreshTrayMenu();
    logLine(`HOTKEY_UPDATED ${prev} -> ${hk}`);
    return { ok: true, hotkey: hk };
  } catch (err) {
    try { globalShortcut.register(prev, () => handleGlobalHotkey()); } catch {}
    return { ok: false, error: err?.message || '快捷键格式无效' };
  }
});
ipcMain.handle('overlay:copy-text', (_e, text) => {
  clipboard.writeText(String(text || ''));
  return true;
});

// @mod 2026-12-18
ipcMain.handle('overlay:pick-file', async (event) => {
  const parent = BrowserWindow.fromWebContents(event.sender) || studioWin || overlayWin;
  const res = await dialog.showOpenDialog(parent, {
    title: '选择文档文件（支持 .md / .txt / .docx）',
    properties: ['openFile'],
    filters: [
      { name: '文档文件', extensions: ['md', 'txt', 'docx', 'markdown', 'csv'] },
      { name: '所有文件', extensions: ['*'] },
    ],
  });
  return res.canceled || !res.filePaths?.length ? '' : res.filePaths[0];
});

ipcMain.handle('overlay:pick-files', async (event, title) => {
  const parent = BrowserWindow.fromWebContents(event.sender) || studioWin || overlayWin;
  const res = await dialog.showOpenDialog(parent, {
    title: title || '选择要导入的文档（支持任意类型，可多选）',
    properties: ['openFile', 'multiSelections'],
    filters: [
      {
        name: '全部创作与办公文档',
        extensions: [
          'md', 'markdown', 'mdx', 'txt', 'docx', 'doc', 'odt', 'rtf', 'wps',
          'pdf', 'epub', 'fountain', 'fdx', 'opml', 'xmind', 'tex', 'org', 'adoc', 'rst',
          'srt', 'vtt', 'ass', 'lrc', 'xlsx', 'xls', 'ods', 'csv', 'tsv', 'et',
          'pptx', 'ppt', 'odp', 'dps', 'html', 'htm', 'json', 'yaml', 'yml', 'xml',
        ],
      },
      { name: '小说与写作 (MD/Word/TXT/RTF/ODT/EPUB/PDF)', extensions: ['md', 'markdown', 'mdx', 'txt', 'docx', 'doc', 'odt', 'rtf', 'wps', 'epub', 'pdf'] },
      { name: '剧本与字幕 (Fountain/FDX/SRT/VTT/ASS/LRC)', extensions: ['fountain', 'fdx', 'srt', 'vtt', 'ass', 'lrc'] },
      { name: '大纲与脑图 (OPML/XMind/Org/LaTeX/AsciiDoc)', extensions: ['opml', 'xmind', 'org', 'tex', 'adoc', 'rst'] },
      { name: '表格与演示 (Excel/PPT/CSV/ODS/ODP)', extensions: ['xlsx', 'xls', 'ods', 'csv', 'tsv', 'et', 'pptx', 'ppt', 'odp', 'dps'] },
      { name: '所有文件 (*.*)', extensions: ['*'] },
    ],
  });
  return res.canceled ? [] : res.filePaths || [];
});

ipcMain.handle('overlay:pick-folder', async (event, title) => {
  const parent = BrowserWindow.fromWebContents(event.sender) || studioWin || overlayWin;
  const res = await dialog.showOpenDialog(parent, {
    title: title || '选择文件夹（如设定库目录或文档目录）',
    properties: ['openDirectory'],
  });
  return res.canceled || !res.filePaths?.length ? '' : res.filePaths[0];
});

// @mod 2026-12-19 Snapshot/restore image/HTML clipboard in capture-full-doc (classic + pet)
ipcMain.handle('overlay:capture-full-doc', async () => {
  if (!lastTarget.hwnd || lastTarget.hwnd === '0') {
    return { ok: false, reason: 'NO_TARGET' };
  }
  const activeWin = getActiveOverlayWin();
  selectionWatcher.pause(1200);
  const clipSnap = snapshotClipboard();
  const sentinel = `__INLINE_AI_FULLDOC_${Date.now()}__`;
  await writeClipNoHist(sentinel);
  activeWin?.hide();
  await sleep(70);
  try {
    const ok = await winBridge.focusSelectAllAndCopy(lastTarget.hwnd);
    await sleep(160);
    const fullText = clipboard.readText();
    await restoreClipboardSnapshot(clipSnap);
    activeWin?.show();
    activeWin?.focus();
    if (!ok || !fullText || fullText === sentinel) {
      return { ok: false, reason: 'CAPTURE_EMPTY' };
    }
    logLine(`CAPTURE_FULLDOC fg=${lastTarget.processName} len=${fullText.length}`);
    return { ok: true, text: fullText, title: lastTarget.title || lastTarget.processName };
  } catch (err) {
    await restoreClipboardSnapshot(clipSnap);
    activeWin?.show();
    activeWin?.focus();
    return { ok: false, reason: err?.message || 'CAPTURE_ERR' };
  }
});

// @mod 2026-12-19 Include X-Wenshu-Token header on Bridge calls (POST & PUT)
function requestBridgeJson(method, endpoint, payload) {
  return new Promise((resolve) => {
    try {
      const data = Buffer.from(JSON.stringify(payload || {}), 'utf8');
      const u = new URL(`${bridgeUrl}${endpoint}`);
      const req = http.request(
        {
          hostname: u.hostname,
          port: u.port,
          path: u.pathname,
          method,
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': data.length,
            ...(bridgeToken ? { 'X-Wenshu-Token': bridgeToken } : {}),
          },
          timeout: 2500,
        },
        (res) => {
          let buf = '';
          res.on('data', (c) => { buf += c.toString('utf8'); });
          res.on('end', () => {
            try { resolve(JSON.parse(buf)); } catch { resolve(null); }
          });
        }
      );
      req.on('error', () => resolve(null));
      req.on('timeout', () => { req.destroy(); resolve(null); });
      req.write(data);
      req.end();
    } catch {
      resolve(null);
    }
  });
}

function postBridgeJson(endpoint, payload) {
  return requestBridgeJson('POST', endpoint, payload);
}

function normText(s) {
  return String(s || '').replace(/\r\n/g, '\n').trim();
}

// @mod 2026-12-19 Support both Replace Mode and Cursor Insert Mode across Classic & Pet overlay
function finishOverlayAfterApply({ keepOpen, activeWin, celebrateText }) {
  if (overlayStyle === 'pet') {
    try {
      petWin?.webContents?.send('overlay:pet-event', {
        pose: 'proud',
        line: celebrateText || '已经帮你写回文档啦~',
        whisperMs: 3200,
      });
    } catch {}
    if (keepOpen) {
      petWin?.showInactive();
    } else if (tracker.enabled) {
      setPetBubbleOpen(false, { focus: false });
    } else {
      petCollapsed = true;
      petWin?.hide();
    }
    return;
  }
  if (keepOpen) {
    activeWin?.showInactive();
  } else if (tracker.enabled) {
    tracker.setCollapsed(true);
  } else {
    activeWin?.hide();
  }
}

ipcMain.handle('overlay:apply-replacement', async (_e, payload) => {
  const activeWin = getActiveOverlayWin();
  const isObj = payload && typeof payload === 'object';
  const text = String(isObj ? payload.newText : payload || '');
  const originalText = String(isObj ? payload.originalText || '' : '');
  const insertMode = Boolean(isObj && payload.insertMode);
  let filePath = String(isObj ? payload.filePath || '' : '');
  if (!text) return { ok: false, reason: 'EMPTY' };

  // Tier 0: Direct Cursor Insert Mode (creation with no selected text)
  if (insertMode) {
    if (!lastTarget.hwnd || lastTarget.hwnd === '0') {
      clipboard.writeText(text);
      return { ok: false, reason: 'NO_TARGET' };
    }
    const clipSnap = snapshotClipboard();
    selectionWatcher.pause(850);
    appWatcher.pause(600);
    activeWin?.hide();
    await sleep(60);
    try {
      const focused = await winBridge.focusWindow(lastTarget.hwnd);
      if (!focused) throw new Error('FOCUS_FAILED');
      await writeClipNoHist(text);
      await sleep(30);
      await winBridge.sendPasteOnly();
      await sleep(240);
      await restoreClipboardSnapshot(clipSnap);
      selectionWatcher.setKnownText('');
      logLine(`INSERT_CURSOR fg=${lastTarget.processName} len=${text.length}`);
      postBridgeJson('/api/history/record', {
        filePath: filePath || '',
        fileName: (filePath ? path.basename(filePath) : lastTarget.title || lastTarget.processName || '光标创作'),
        projectId: isObj ? payload.projectId || '' : '',
        instruction: isObj ? payload.instruction || 'AI 光标处创作插入' : 'AI 光标处创作插入',
        provider: isObj ? payload.provider || '' : '',
        model: isObj ? payload.model || '' : '',
        originalText: '',
        newText: text,
        kind: 'ai-insert',
      }).catch(() => {});
      const keepOpen = Boolean(tracker.enabled && (overlayTriggerMode === 'auto-dock' || liveSyncRuntime));
      finishOverlayAfterApply({ keepOpen, activeWin, celebrateText: '已经稳稳插到光标处啦~' });
      return { ok: true, mode: 'insert', keepOpen };
    } catch (err) {
      clipboard.writeText(text);
      activeWin?.show();
      activeWin?.focus();
      logLine(`INSERT_ERR ${err?.message || err}`);
      return { ok: false, reason: 'PASTE_ERROR' };
    }
  }

  // Tier 1: Direct atomic file replace (immune to selection loss in Obsidian & active safe mirrors)
  if (!filePath && originalText) {
    const loc = await postBridgeJson('/api/doc/locate', {
      sourceApp: lastTarget.processName,
      windowTitle: lastTarget.title,
      selectedText: originalText,
    });
    if (loc?.found?.unique && loc.found.filePath) filePath = loc.found.filePath;
  }
  if (filePath && originalText) {
    const rep = await postBridgeJson('/api/doc/replace', {
      filePath,
      originalText,
      newText: text,
      instruction: isObj ? payload.instruction || '' : '',
      provider: isObj ? payload.provider || '' : '',
      model: isObj ? payload.model || '' : '',
      projectId: isObj ? payload.projectId || '' : '',
    });
    if (rep?.ok) {
      logLine(`REPLACE_FILE file=${rep.fileName} undoId=${rep.undoId}`);
      selectionWatcher.pause(750);
      selectionWatcher.setKnownText('');
      const keepOpen = Boolean(tracker.enabled && (overlayTriggerMode === 'auto-dock' || liveSyncRuntime));
      finishOverlayAfterApply({ keepOpen, activeWin, celebrateText: '已经帮你替换写回文档啦！' });
      if (lastTarget.hwnd && lastTarget.hwnd !== '0') {
        winBridge.focusWindow(lastTarget.hwnd).catch(() => {});
      }
      return { ok: true, mode: 'file', fileName: rep.fileName, undoId: rep.undoId, keepOpen };
    }
  }

  // Tier 2: Selection-verified Win32 Ctrl+V paste (Word, Notepad, unsaved buffers)
  if (!lastTarget.hwnd || lastTarget.hwnd === '0') {
    clipboard.writeText(text);
    return { ok: false, reason: 'NO_TARGET' };
  }

  const clipSnap = snapshotClipboard();
  activeWin?.hide();
  await sleep(70);

  try {
    const focused = await winBridge.focusWindow(lastTarget.hwnd);
    if (!focused) throw new Error('FOCUS_FAILED');

    if (originalText) {
      const sentinel = `__INLINE_AI_CHECK_${Date.now()}__`;
      await writeClipNoHist(sentinel);
      await winBridge.sendCopy();
      await sleep(110);
      const curSel = clipboard.readText();
      if (curSel === sentinel || normText(curSel) !== normText(originalText)) {
        clipboard.writeText(text);
        activeWin?.show();
        activeWin?.focus();
        logLine(`REPLACE_BLOCKED_SELECTION_LOST copiedLen=${curSel === sentinel ? 0 : curSel.length}`);
        return { ok: false, reason: 'SELECTION_LOST' };
      }
    }

    await writeClipNoHist(text);
    await sleep(30);
    await winBridge.sendPasteOnly();
    await sleep(240);
    await restoreClipboardSnapshot(clipSnap);
    logLine(`REPLACE_CLIPBOARD fg=${lastTarget.processName}`);
    selectionWatcher.pause(750);
    selectionWatcher.setKnownText('');
    const keepOpen = Boolean(tracker.enabled && (overlayTriggerMode === 'auto-dock' || liveSyncRuntime));
    finishOverlayAfterApply({ keepOpen, activeWin, celebrateText: '搞定啦！已经帮你替换好~' });
    return { ok: true, mode: 'clipboard', keepOpen };
  } catch (err) {
    clipboard.writeText(text);
    activeWin?.show();
    activeWin?.focus();
    logLine(`REPLACE_ERR ${err?.message || err}`);
    return { ok: false, reason: 'PASTE_ERROR' };
  }
});

app.whenReady().then(async () => {
// @mod 2026-12-19 Load pet mode settings on startup and initialize petWin alongside classic overlayWin
  const cfg = readRootConfig();
  bridgeUrl = `http://${cfg.host || '127.0.0.1'}:${cfg.port || 18923}`;
  activeHotkey = cfg.hotkey || 'Alt+Q';
  overlayTriggerMode = cfg.overlayTriggerMode === 'auto-dock' ? 'auto-dock' : 'hotkey';
  liveSyncRuntime = overlayTriggerMode === 'auto-dock' && cfg.liveSelectionSync !== false;
  autoDockApps = normalizeAppList(cfg.autoDockApps);
  overlayStyle = cfg.overlayStyle === 'pet' ? 'pet' : 'classic';
  activePetId = String(cfg.activePetId || 'deepseek');
  petSize = Math.max(96, Math.min(220, Number(cfg.petSize) || 144));
  petBubbleWidth = Math.max(320, Math.min(720, Number(cfg.petBubbleWidth) || 400));
  petBubbleHeight = Math.max(210, Math.min(680, Number(cfg.petBubbleHeight) || 276));
  petAutoSwitchByProvider = cfg.petAutoSwitchByProvider === true;

  await ensureBridgeRunning();
  winBridge.start().catch(() => {});
  selectionWatcher.start();
  appWatcher.start();
  createTrayIcon();
  createStudioWindow();
  createOverlayWindow();
  createPetWindow();

// @mod 2026-12-18
  const registered = globalShortcut.register(activeHotkey, () => {
    handleGlobalHotkey();
  });
  if (!registered) {
    logLine(`Failed to register hotkey ${activeHotkey}, falling back to Ctrl+Alt+E`);
    activeHotkey = 'Ctrl+Alt+E';
    const fb = globalShortcut.register(activeHotkey, () => handleGlobalHotkey());
    refreshTrayMenu();
    logLine(`Fallback hotkey ${activeHotkey} registered=${fb}`);
  } else {
    logLine(`Ready! bridge=${bridgeUrl} hotkey=${activeHotkey}`);
  }

  // Launch main Studio window directly unless --background is passed
  if (!process.argv.includes('--background')) {
    openStudioWindow();
  }
});

app.on('will-quit', () => {
  appWatcher.stop();
  selectionWatcher.stop();
  tracker.stopLoop();
  globalShortcut.unregisterAll();
  winBridge.stop();
  if (bridgeProc) {
    try { bridgeProc.kill(); } catch {}
  }
});
