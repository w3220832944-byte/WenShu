// @updated 2026-12-18
window.STUDIO_THEMES = [
  { id: 'midnight', name: '🌌 午夜深空', desc: '经典深蓝暗色', colors: ['#0f1219', '#191e2c', '#6366f1'] },
  { id: 'light', name: '☀️ 极简浅白', desc: '清爽日间办公', colors: ['#f4f6fa', '#ffffff', '#4f46e5'] },
  { id: 'parchment', name: '📜 暖纸护眼', desc: '长篇护眼米黄', colors: ['#f3ece0', '#faf6ee', '#a15c1b'] },
  { id: 'forest', name: '🌲 墨绿松林', desc: '静谧森林护眼', colors: ['#0d1512', '#15231d', '#10b981'] },
  { id: 'amber', name: '🌅 暮光琥珀', desc: '深夜暖金护眼', colors: ['#151210', '#221d19', '#d97706'] },
  { id: 'ocean', name: '🌊 蔚蓝海盐', desc: '冷调清爽报表', colors: ['#edf3f9', '#ffffff', '#0284c7'] },
];

window.applyStudioTheme = function applyStudioTheme(themeId, { persist = false, api = null } = {}) {
  const valid = window.STUDIO_THEMES.some((t) => t.id === themeId) ? themeId : 'midnight';
  document.documentElement.setAttribute('data-theme', valid);
  try { localStorage.setItem('ai-studio-theme', valid); } catch {}
  const sel = document.getElementById('studio-theme');
  if (sel && sel.value !== valid) sel.value = valid;
  if (window.overlayApi?.setTheme) {
    window.overlayApi.setTheme(valid).catch(() => {});
  }
  if (persist && typeof api === 'function') {
    api('/api/config', 'PUT', { theme: valid }).catch(() => {});
  }
  return valid;
};

// Apply saved theme immediately before first paint to prevent flash
try {
  const saved = localStorage.getItem('ai-studio-theme');
  if (saved) document.documentElement.setAttribute('data-theme', saved);
} catch {}
