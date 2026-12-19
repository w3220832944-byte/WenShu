// @updated 2026-12-19
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listActiveMirrorPaths } from './mirror-manager.mjs';

const lastUndoMap = new Map();

function normalizeNewlines(s) {
  return String(s || '').replace(/\r\n/g, '\n');
}

function toLocalPath(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let p = raw.trim();
  if (/^file:\/\//i.test(p)) {
    p = decodeURIComponent(p.replace(/^file:\/\/\/?/i, ''));
  } else if (/^file:/i.test(p)) {
    p = p.slice(5);
  }
  if (/^\/[a-zA-Z]:/.test(p)) p = p.slice(1);
  return path.normalize(p);
}

function collectObsidianCandidates(windowTitle) {
  const candidates = [];
  const seen = new Set();
  const add = (p) => {
    if (!p) return;
    const norm = path.normalize(p);
    const key = norm.toLowerCase();
    if (!seen.has(key) && fs.existsSync(norm) && fs.statSync(norm).isFile()) {
      seen.add(key);
      candidates.push(norm);
    }
  };

  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const obsCfgPath = path.join(appData, 'obsidian', 'obsidian.json');
  if (!fs.existsSync(obsCfgPath)) return candidates;

  try {
    const obsCfg = JSON.parse(fs.readFileSync(obsCfgPath, 'utf8'));
    const vaults = Object.values(obsCfg.vaults || {}).sort((a, b) => (b.open ? 1 : 0) - (a.open ? 1 : 0));

    for (const v of vaults) {
      const vaultPath = v?.path;
      if (!vaultPath || !fs.existsSync(vaultPath)) continue;
      const wsPath = path.join(vaultPath, '.obsidian', 'workspace.json');
      if (!fs.existsSync(wsPath)) continue;
      try {
        const ws = JSON.parse(fs.readFileSync(wsPath, 'utf8'));
        const activeFiles = [];
        const walk = (node) => {
          if (!node || typeof node !== 'object') return;
          if (node.state && typeof node.state.file === 'string') {
            activeFiles.push(node.state.file);
          }
          if (Array.isArray(node.children)) node.children.forEach(walk);
        };
        walk(ws.main);
        const rawList = [...activeFiles, ...(Array.isArray(ws.lastOpenFiles) ? ws.lastOpenFiles : [])];
        for (const item of rawList) {
          if (typeof item !== 'string') continue;
          if (/^file:/i.test(item)) {
            add(toLocalPath(item));
          } else {
            add(path.join(vaultPath, item));
          }
        }
      } catch {}
    }
  } catch {}

  if (windowTitle && candidates.length > 1) {
    const titleStem = windowTitle.split(' - ')[0].trim().toLowerCase();
    candidates.sort((a, b) => {
      const aHit = path.basename(a, path.extname(a)).toLowerCase() === titleStem ? 1 : 0;
      const bHit = path.basename(b, path.extname(b)).toLowerCase() === titleStem ? 1 : 0;
      return bHit - aHit;
    });
  }
  return candidates;
}

function findExactNormalizedSpan(content, selectedText) {
  const normContent = normalizeNewlines(content);
  const normSel = normalizeNewlines(selectedText);
  if (!normSel.trim()) return null;

  const firstIdx = normContent.indexOf(normSel);
  if (firstIdx === -1) return null;
  const secondIdx = normContent.indexOf(normSel, firstIdx + 1);
  return {
    normContent,
    normSel,
    start: firstIdx,
    end: firstIdx + normSel.length,
    unique: secondIdx === -1,
  };
}

// @mod 2026-12-19 Safe direct-write whitelist, boundary title matching, workspaceDir scan & undo conflict check
const DIRECT_WRITE_EXTS = new Set([
  '.md', '.markdown', '.mdx', '.txt', '.fountain', '.tex', '.org', '.adoc', '.rst', '.srt', '.vtt', '.ass', '.lrc', '.html', '.htm', '.csv',
]);

function titleMatchesFileName(windowTitle, filePath) {
  const tLow = String(windowTitle || '').toLowerCase();
  if (!tLow) return false;
  const base = path.basename(filePath).toLowerCase();
  const stem = path.basename(filePath, path.extname(filePath)).toLowerCase();
  if (tLow.includes(base)) return true;
  if (stem.length < 3) {
    const segs = tLow.split(/\s+[-–—|·]\s+/).map((s) => s.trim());
    return segs.includes(stem);
  }
  const escaped = stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[\\s\\[\\(\\-–—/|·*●•])${escaped}(?:$|[\\s\\]\\)\\-–—/|·.])`, 'i').test(tLow);
}

function collectWorkspaceCandidates(workspaceDir, windowTitle) {
  if (!workspaceDir || !fs.existsSync(workspaceDir)) return [];
  const out = [];
  const walk = (dir, depth = 0) => {
    if (depth > 3 || out.length >= 60) return;
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of ents) {
      if (ent.name.startsWith('.') || ent.name === 'node_modules') continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full, depth + 1);
      else if (DIRECT_WRITE_EXTS.has(path.extname(ent.name).toLowerCase())) {
        if (!windowTitle || titleMatchesFileName(windowTitle, full)) out.push(full);
      }
    }
  };
  walk(workspaceDir, 0);
  return out;
}

export function locateActiveFileOnly({ sourceApp = '', windowTitle = '', explicitFilePath = '', workspaceDir = '' } = {}) {
  if (explicitFilePath && fs.existsSync(explicitFilePath) && fs.statSync(explicitFilePath).isFile()) {
    const norm = path.normalize(explicitFilePath);
    return { filePath: norm, fileName: path.basename(norm) };
  }
  const mirrors = listActiveMirrorPaths();
  if (windowTitle && mirrors.length) {
    const hit = mirrors.find((mp) => titleMatchesFileName(windowTitle, mp));
    if (hit) return { filePath: hit, fileName: path.basename(hit), isMirror: true };
  }
  if (/obsidian/i.test(sourceApp) || /obsidian/i.test(windowTitle)) {
    const candidates = collectObsidianCandidates(windowTitle);
    if (candidates.length > 0) {
      return { filePath: candidates[0], fileName: path.basename(candidates[0]) };
    }
  }
  if (workspaceDir && windowTitle) {
    const wsHits = collectWorkspaceCandidates(workspaceDir, windowTitle);
    if (wsHits.length > 0) {
      return { filePath: wsHits[0], fileName: path.basename(wsHits[0]) };
    }
  }
  return null;
}

export function locateActiveDocument({ sourceApp = '', windowTitle = '', selectedText = '', explicitFilePath = '', workspaceDir = '' }) {
  if (!selectedText || !selectedText.trim()) return null;

  const candidates = [];
  const seen = new Set();
  const addCand = (p) => {
    if (!p) return;
    const norm = path.normalize(p);
    const key = norm.toLowerCase();
    if (!seen.has(key) && DIRECT_WRITE_EXTS.has(path.extname(norm).toLowerCase()) && fs.existsSync(norm) && fs.statSync(norm).isFile()) {
      seen.add(key);
      candidates.push(norm);
    }
  };

  if (explicitFilePath) addCand(explicitFilePath);
  const mirrors = listActiveMirrorPaths();
  if (mirrors.length) {
    mirrors.sort((a, b) => (titleMatchesFileName(windowTitle, b) ? 1 : 0) - (titleMatchesFileName(windowTitle, a) ? 1 : 0));
    mirrors.forEach(addCand);
  }
  if (/obsidian/i.test(sourceApp) || /obsidian/i.test(windowTitle)) {
    collectObsidianCandidates(windowTitle).forEach(addCand);
  }
  if (workspaceDir) {
    collectWorkspaceCandidates(workspaceDir, windowTitle).forEach(addCand);
  }

  for (const filePath of candidates) {
    try {
      const content = fs.readFileSync(filePath, 'utf8');
      const hit = findExactNormalizedSpan(content, selectedText);
      if (!hit) continue;
      const beforeText = hit.normContent.slice(Math.max(0, hit.start - 650), hit.start).trim();
      const afterText = hit.normContent.slice(hit.end, hit.end + 650).trim();
      return {
        filePath,
        fileName: path.basename(filePath),
        unique: hit.unique,
        beforeText,
        afterText,
      };
    } catch {}
  }
  return null;
}

export function replaceInDocumentExact({ filePath, originalText, newText }) {
  if (!filePath || !fs.existsSync(filePath)) {
    return { ok: false, reason: 'FILE_NOT_FOUND' };
  }
  if (!DIRECT_WRITE_EXTS.has(path.extname(filePath).toLowerCase())) {
    return { ok: false, reason: 'UNSUPPORTED_DIRECT_WRITE_EXT' };
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  if (raw.includes('\uFFFD')) {
    return { ok: false, reason: 'NON_UTF8_ENCODING' };
  }
  const usesCrlf = raw.includes('\r\n');
  const hit = findExactNormalizedSpan(raw, originalText);
  if (!hit) return { ok: false, reason: 'TEXT_NOT_FOUND' };
  if (!hit.unique) return { ok: false, reason: 'MULTIPLE_MATCHES' };

  const normNew = normalizeNewlines(newText);
  const updatedNorm = hit.normContent.slice(0, hit.start) + normNew + hit.normContent.slice(hit.end);
  const finalContent = usesCrlf ? updatedNorm.replace(/\n/g, '\r\n') : updatedNorm;

  const undoId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  lastUndoMap.set(undoId, { filePath, beforeContent: raw, afterContent: finalContent, createdAt: Date.now() });
  if (lastUndoMap.size > 15) {
    const oldest = lastUndoMap.keys().next().value;
    lastUndoMap.delete(oldest);
  }

  fs.writeFileSync(filePath, finalContent, 'utf8');
  return { ok: true, filePath, fileName: path.basename(filePath), undoId, beforeContent: raw };
}

export function undoDocumentReplace(undoId) {
  const rec = lastUndoMap.get(undoId);
  if (!rec) return { ok: false, reason: 'UNDO_NOT_FOUND' };
  if (!fs.existsSync(rec.filePath)) return { ok: false, reason: 'FILE_NOT_FOUND' };
  const current = fs.readFileSync(rec.filePath, 'utf8');
  if (rec.afterContent && current !== rec.afterContent) {
    return { ok: false, reason: 'MODIFIED_EXTERNALLY' };
  }
  fs.writeFileSync(rec.filePath, rec.beforeContent, 'utf8');
  lastUndoMap.delete(undoId);
  return { ok: true, filePath: rec.filePath, fileName: path.basename(rec.filePath) };
}
