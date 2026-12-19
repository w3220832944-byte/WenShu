// @updated 2026-12-19
// @mod 2026-12-19 Expose webUtils.getPathForFile for Electron 35 drag-drop
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('overlayApi', {
  getPathForFile: (file) => {
    try { return webUtils?.getPathForFile ? webUtils.getPathForFile(file) : (file?.path || ''); }
    catch { return file?.path || ''; }
  },
  getBridgeUrl: () => ipcRenderer.invoke('overlay:get-bridge-url'),
  getBridgeToken: () => ipcRenderer.invoke('overlay:get-bridge-token'),
  notifyConfigChanged: () => ipcRenderer.invoke('overlay:notify-config-changed'),
  applyReplacement: (payload) => ipcRenderer.invoke('overlay:apply-replacement', payload),
  copyText: (text) => ipcRenderer.invoke('overlay:copy-text', text),
  hideWindow: () => ipcRenderer.invoke('overlay:hide'),
  setCollapsed: (collapsed) => ipcRenderer.invoke('overlay:set-collapsed', collapsed),
  openStudio: () => ipcRenderer.invoke('overlay:open-studio'),
  openConfigFile: () => ipcRenderer.invoke('overlay:open-config'),
  setTheme: (theme) => ipcRenderer.invoke('overlay:set-theme', theme),
  updateHotkey: (hotkey) => ipcRenderer.invoke('overlay:update-hotkey', hotkey),
  updateTriggerMode: (opts) => ipcRenderer.invoke('overlay:update-trigger-mode', opts),
  listRunningApps: () => ipcRenderer.invoke('overlay:list-running-apps'),
  setLiveSync: (enabled) => ipcRenderer.invoke('overlay:set-live-sync', enabled),
  openExternalFile: (filePath) => ipcRenderer.invoke('overlay:open-external-file', filePath),
  openExternalUrl: (url) => ipcRenderer.invoke('overlay:open-external-url', url),
  showInFolder: (filePath) => ipcRenderer.invoke('overlay:show-in-folder', filePath),
  trashFile: (filePath) => ipcRenderer.invoke('overlay:trash-file', filePath),
  openCompanionForDoc: (payload) => ipcRenderer.invoke('overlay:open-companion-for-doc', payload),
  pickFile: () => ipcRenderer.invoke('overlay:pick-file'),
  pickFiles: (title) => ipcRenderer.invoke('overlay:pick-files', title),
  pickFolder: (title) => ipcRenderer.invoke('overlay:pick-folder', title),
  // @mod 2026-12-19 Desktop pet window, media picker, dragging, click-through & settings sync APIs
  pickMediaFile: (title) => ipcRenderer.invoke('overlay:pick-media-file', title),
  updatePetSettings: (opts) => ipcRenderer.invoke('overlay:update-pet-settings', opts),
  setPetIgnoreMouse: (ignore) => ipcRenderer.send('overlay:pet-ignore-mouse', Boolean(ignore)),
  petDragStart: () => ipcRenderer.invoke('overlay:pet-drag-start'),
  petDragMove: () => ipcRenderer.send('overlay:pet-drag-move'),
  petDragEnd: () => ipcRenderer.invoke('overlay:pet-drag-end'),
  petResizeStart: (edge) => ipcRenderer.invoke('overlay:pet-resize-start', edge),
  petResizeMove: () => ipcRenderer.send('overlay:pet-resize-move'),
  petResizeEnd: () => ipcRenderer.invoke('overlay:pet-resize-end'),
  petToggleBubble: (open) => ipcRenderer.invoke('overlay:pet-toggle-bubble', open),
  petRedockToLastTarget: () => ipcRenderer.invoke('overlay:pet-redock'),
  petSwitchStyle: (style) => ipcRenderer.invoke('overlay:pet-switch-style', style),
  petShowContextMenu: (payload) => ipcRenderer.invoke('overlay:pet-show-menu', payload),
  captureFullDoc: () => ipcRenderer.invoke('overlay:capture-full-doc'),
  onOpenPayload: (cb) => {
    const handler = (_event, payload) => cb(payload);
    ipcRenderer.on('overlay:open-payload', handler);
    return () => ipcRenderer.removeListener('overlay:open-payload', handler);
  },
  onDockState: (cb) => {
    const handler = (_event, st) => cb(st);
    ipcRenderer.on('overlay:dock-state', handler);
    return () => ipcRenderer.removeListener('overlay:dock-state', handler);
  },
  onThemeChanged: (cb) => {
    const handler = (_event, theme) => cb(theme);
    ipcRenderer.on('overlay:theme-changed', handler);
    return () => ipcRenderer.removeListener('overlay:theme-changed', handler);
  },
  onLiveSelection: (cb) => {
    const handler = (_event, payload) => cb(payload);
    ipcRenderer.on('overlay:live-selection', handler);
    return () => ipcRenderer.removeListener('overlay:live-selection', handler);
  },
  onLiveSyncState: (cb) => {
    const handler = (_event, st) => cb(st);
    ipcRenderer.on('overlay:live-sync-state', handler);
    return () => ipcRenderer.removeListener('overlay:live-sync-state', handler);
  },
  onTargetChanged: (cb) => {
    const handler = (_event, info) => cb(info);
    ipcRenderer.on('overlay:target-changed', handler);
    return () => ipcRenderer.removeListener('overlay:target-changed', handler);
  },
  onConfigChanged: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('overlay:config-changed', handler);
    return () => ipcRenderer.removeListener('overlay:config-changed', handler);
  },
  // @mod 2026-12-19 Pet settings and pose/event listeners
  onPetSettings: (cb) => {
    const handler = (_event, settings) => cb(settings);
    ipcRenderer.on('overlay:pet-settings', handler);
    return () => ipcRenderer.removeListener('overlay:pet-settings', handler);
  },
  onPetEvent: (cb) => {
    const handler = (_event, ev) => cb(ev);
    ipcRenderer.on('overlay:pet-event', handler);
    return () => ipcRenderer.removeListener('overlay:pet-event', handler);
  },
});
