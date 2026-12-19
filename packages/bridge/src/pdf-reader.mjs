// @updated 2026-12-18
import fs from 'node:fs';
import path from 'node:path';
import { extractText } from 'unpdf';
import { ROOT_DIR } from './config.mjs';

const CACHE_DIR = path.join(ROOT_DIR, '.cache');
const PDF_CACHE_FILE = path.join(CACHE_DIR, 'pdf-text-cache.json');
let memCache = null;

function loadPdfCache() {
  if (memCache) return memCache;
  try {
    if (fs.existsSync(PDF_CACHE_FILE)) {
      memCache = JSON.parse(fs.readFileSync(PDF_CACHE_FILE, 'utf8')) || {};
      return memCache;
    }
  } catch {}
  memCache = {};
  return memCache;
}

function savePdfCache(cache) {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    const keys = Object.keys(cache);
    if (keys.length > 60) {
      keys.sort((a, b) => (cache[a]?.updatedAt || 0) - (cache[b]?.updatedAt || 0));
      for (const k of keys.slice(0, keys.length - 60)) delete cache[k];
    }
    fs.writeFileSync(PDF_CACHE_FILE, JSON.stringify(cache), 'utf8');
  } catch {}
}

function cacheKeyFor(filePath) {
  const norm = path.normalize(filePath).toLowerCase();
  const st = fs.statSync(filePath);
  return `${norm}|${Math.round(st.mtimeMs)}|${st.size}`;
}

export function getCachedPdfTextSync(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const key = cacheKeyFor(filePath);
    const hit = loadPdfCache()[key];
    return typeof hit?.text === 'string' ? hit.text : null;
  } catch {
    return null;
  }
}

export async function extractPdfTextAsync(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const cached = getCachedPdfTextSync(filePath);
  if (cached !== null) return cached;
  try {
    const buf = fs.readFileSync(filePath);
    const result = await extractText(new Uint8Array(buf), { mergePages: true });
    const raw = Array.isArray(result?.text) ? result.text.join('\n\n') : String(result?.text || '');
    const cleaned = raw.replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    const cache = loadPdfCache();
    cache[cacheKeyFor(filePath)] = { text: cleaned, pages: result?.totalPages || 0, updatedAt: Date.now() };
    savePdfCache(cache);
    return cleaned;
  } catch {
    return null;
  }
}
