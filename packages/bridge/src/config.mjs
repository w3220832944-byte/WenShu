// @updated 2026-12-19
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '../../..');
// @mod 2026-12-19 Support env directory overrides (for test isolation) + collision-safe atomic writes
export const CONFIG_PATH = process.env.WENSHU_CONFIG_PATH
  ? path.resolve(process.env.WENSHU_CONFIG_PATH)
  : path.join(ROOT_DIR, 'config.json');
export const EXAMPLE_CONFIG_PATH = process.env.WENSHU_EXAMPLE_CONFIG_PATH
  ? path.resolve(process.env.WENSHU_EXAMPLE_CONFIG_PATH)
  : path.join(ROOT_DIR, 'config.example.json');
export const DATA_DIR = process.env.WENSHU_DATA_DIR
  ? path.resolve(process.env.WENSHU_DATA_DIR)
  : path.join(ROOT_DIR, '.data');
export const CACHE_DIR = process.env.WENSHU_CACHE_DIR
  ? path.resolve(process.env.WENSHU_CACHE_DIR)
  : path.join(ROOT_DIR, '.cache');
export const DEFAULT_PROJECTS_ROOT = process.env.WENSHU_PROJECTS_DIR
  ? path.resolve(process.env.WENSHU_PROJECTS_DIR)
  : path.join(ROOT_DIR, 'projects');
export const PLUGINS_DIR_PATH = process.env.WENSHU_PLUGINS_DIR
  ? path.resolve(process.env.WENSHU_PLUGINS_DIR)
  : path.join(ROOT_DIR, 'plugins');
// @mod 2026-12-19 Built-in and user custom desktop pet directories
export const BUILTIN_PETS_DIR = process.env.WENSHU_BUILTIN_PETS_DIR
  ? path.resolve(process.env.WENSHU_BUILTIN_PETS_DIR)
  : path.join(ROOT_DIR, 'assets', 'pets');
export const USER_PETS_DIR = path.join(DATA_DIR, 'pets');

export function atomicWriteFileSync(targetPath, data, encoding = 'utf8') {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmp = `${targetPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  if (Buffer.isBuffer(data)) {
    fs.writeFileSync(tmp, data);
  } else {
    fs.writeFileSync(tmp, String(data), encoding);
  }
  fs.renameSync(tmp, targetPath);
}

export function loadConfig() {
  const target = fs.existsSync(CONFIG_PATH) ? CONFIG_PATH : EXAMPLE_CONFIG_PATH;
  const raw = fs.readFileSync(target, 'utf8');
  return JSON.parse(raw);
}

// @mod 2026-12-19 Support clearing saved apiKey + collision-safe atomic config write
export function saveConfig(partial) {
  const current = loadConfig();
  const nextProviders = { ...(current.providers || {}) };
  if (partial.providers && typeof partial.providers === 'object') {
    for (const [id, patch] of Object.entries(partial.providers)) {
      const prev = nextProviders[id] || {};
      const cleanPatch = { ...patch };
      if (cleanPatch.clearApiKey) {
        delete cleanPatch.clearApiKey;
        cleanPatch.apiKey = '';
      } else if (cleanPatch.apiKey === '' || cleanPatch.apiKey === undefined) {
        delete cleanPatch.apiKey;
      }
      nextProviders[id] = { ...prev, ...cleanPatch };
    }
  }
  const merged = {
    ...current,
    ...partial,
    providers: nextProviders,
    modePresets: partial.modePresets
      ? { ...(current.modePresets || {}), ...partial.modePresets }
      : current.modePresets,
  };
  atomicWriteFileSync(CONFIG_PATH, JSON.stringify(merged, null, 2) + '\n', 'utf8');
  return merged;
}

// @mod 2026-12-19
export const DEFAULT_AUTO_DOCK_APPS = [
  'obsidian',
  'winword',
  'wps',
  'wpsoffice',
  'notepad',
  'typora',
];

export function sanitizeConfigForClient(cfg) {
  const providers = {};
  for (const [id, p] of Object.entries(cfg.providers || {})) {
    providers[id] = {
      id,
      type: p.type,
      label: p.label || id,
      model: p.model || '',
      baseUrl: p.baseUrl || '',
      command: p.command || '',
      hasApiKey: Boolean(p.apiKey || (p.apiKeyEnv && process.env[p.apiKeyEnv])),
    };
  }
  return {
    port: cfg.port,
    host: cfg.host,
    hotkey: cfg.hotkey,
    overlayTriggerMode: cfg.overlayTriggerMode === 'auto-dock' ? 'auto-dock' : 'hotkey',
    liveSelectionSync: cfg.liveSelectionSync !== false,
    autoDockApps: Array.isArray(cfg.autoDockApps)
      ? cfg.autoDockApps.map((s) => String(s || '').trim().toLowerCase().replace(/\.exe$/i, '')).filter(Boolean)
      : DEFAULT_AUTO_DOCK_APPS,
    theme: cfg.theme || 'midnight',
    // @mod 2026-12-19 Desktop pet overlay skin settings (including custom bubble dimensions)
    overlayStyle: cfg.overlayStyle === 'pet' ? 'pet' : 'classic',
    activePetId: String(cfg.activePetId || 'deepseek'),
    petSize: Math.max(96, Math.min(220, Number(cfg.petSize) || 144)),
    petBubbleWidth: Math.max(320, Math.min(720, Number(cfg.petBubbleWidth) || 400)),
    petBubbleHeight: Math.max(210, Math.min(680, Number(cfg.petBubbleHeight) || 276)),
    petAutoSwitchByProvider: cfg.petAutoSwitchByProvider === true,
    proxy: cfg.proxy || '',
    defaultProvider: cfg.defaultProvider,
    workspaceDir: cfg.workspaceDir,
    contextFiles: cfg.contextFiles || [],
    maxContextChars: cfg.maxContextChars || 3500,
    providers,
    presets: cfg.presets || [],
    modePresets: cfg.modePresets || {},
  };
}
