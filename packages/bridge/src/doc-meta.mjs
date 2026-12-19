// @updated 2026-12-19
import fs from 'node:fs';
import path from 'node:path';
import { readDocumentFileText, readDocumentFileTextAsync } from './context-collector.mjs';

const wordCountCache = new Map();

export function clearWordCountCache() {
  wordCountCache.clear();
}
// @mod 2026-12-19 Enable fast cached word counts for pure-JS ZIP formats (.docx/.odt/.epub/.xlsx/.pptx)
const FAST_TEXT_EXTS = new Set([
  '.md', '.markdown', '.mdx', '.txt', '.log', '.csv', '.tsv',
  '.fountain', '.fdx', '.opml', '.tex', '.org', '.adoc', '.asciidoc', '.rst',
  '.srt', '.vtt', '.ass', '.lrc', '.rtf', '.html', '.htm', '.xhtml',
  '.json', '.xml', '.yaml', '.yml', '.toml', '.ini',
  '.docx', '.odt', '.epub', '.xlsx', '.pptx',
]);

export function countChineseWords(text) {
  const s = String(text || '');
  const cjk = (s.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) || []).length;
  const latinWords = (s.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) || []).length;
  const nonSpaceChars = s.replace(/\s+/g, '').length;
  const paragraphs = s.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
  return {
    wordCount: cjk + latinWords,
    cjkChars: cjk,
    nonSpaceChars,
    paragraphs,
  };
}

export function getFastWordCountSync(filePath, statObj = null) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const st = statObj || fs.statSync(filePath);
    const key = `${path.normalize(filePath).toLowerCase()}|${Math.round(st.mtimeMs)}|${st.size}`;
    if (wordCountCache.has(key)) return wordCountCache.get(key);

    const ext = path.extname(filePath).toLowerCase();
    if (!FAST_TEXT_EXTS.has(ext) && ext !== '.pdf') return null;
    if (st.size > 4 * 1024 * 1024 && ext !== '.pdf') return null;

    const text = readDocumentFileText(filePath);
    if (text === null) return null;
    const stats = countChineseWords(text);
    if (wordCountCache.size > 500) wordCountCache.clear();
    wordCountCache.set(key, stats.wordCount);
    return stats.wordCount;
  } catch {
    return null;
  }
}

export async function getDocumentPreview(filePath, { maxChars = 16000 } = {}) {
  if (!filePath || !fs.existsSync(filePath)) {
    return { ok: false, error: '文件不存在' };
  }
  const norm = path.normalize(filePath);
  const st = fs.statSync(norm);
  const ext = path.extname(norm).toLowerCase();
  const text = await readDocumentFileTextAsync(norm);
  if (text === null) {
    return {
      ok: true,
      supported: false,
      filePath: norm,
      fileName: path.basename(norm),
      ext,
      sizeBytes: st.size,
      mtimeMs: Math.round(st.mtimeMs),
      text: '',
      truncated: false,
      stats: null,
      note: `暂不支持直接提取 ${ext || '该格式'} 的纯文本预览，可点击「打开」调用本机程序查看。`,
    };
  }
  const stats = countChineseWords(text);
  const key = `${norm.toLowerCase()}|${Math.round(st.mtimeMs)}|${st.size}`;
  wordCountCache.set(key, stats.wordCount);

  return {
    ok: true,
    supported: true,
    filePath: norm,
    fileName: path.basename(norm),
    ext,
    sizeBytes: st.size,
    mtimeMs: Math.round(st.mtimeMs),
    text: text.length > maxChars ? text.slice(0, maxChars) : text,
    truncated: text.length > maxChars,
    totalLength: text.length,
    stats,
  };
}

export async function searchProjectDocuments(project, query, { scope = 'all', maxMatchesPerFile = 3 } = {}) {
  const q = String(query || '').trim();
  if (!project || !q) return { query: q, results: [], totalFiles: 0 };
  const qLower = q.toLowerCase();

  const pool = [];
  if (scope === 'all' || scope === 'docs') {
    for (const d of project.documents || []) pool.push({ ...d, kind: 'doc' });
  }
  if (scope === 'all' || scope === 'settings') {
    for (const s of project.settingFiles || []) pool.push({ ...s, kind: 'setting' });
  }

  const results = [];
  for (const item of pool) {
    const text = await readDocumentFileTextAsync(item.filePath);
    const titleHit = item.fileName.toLowerCase().includes(qLower);
    const snippets = [];
    let matchCount = 0;

    if (text) {
      const lower = text.toLowerCase();
      let idx = 0;
      while (idx < lower.length) {
        const pos = lower.indexOf(qLower, idx);
        if (pos === -1) break;
        matchCount++;
        if (snippets.length < maxMatchesPerFile) {
          const start = Math.max(0, pos - 38);
          const end = Math.min(text.length, pos + q.length + 52);
          const lineNum = text.slice(0, pos).split('\n').length;
          snippets.push({
            line: lineNum,
            before: (start > 0 ? '…' : '') + text.slice(start, pos).replace(/\r?\n/g, ' '),
            match: text.slice(pos, pos + q.length),
            after: text.slice(pos + q.length, end).replace(/\r?\n/g, ' ') + (end < text.length ? '…' : ''),
          });
        }
        idx = pos + qLower.length;
      }
    }

    if (matchCount > 0 || titleHit) {
      results.push({
        kind: item.kind,
        filePath: item.filePath,
        fileName: item.fileName,
        relPath: item.relPath || item.fileName,
        chapterNum: item.chapterNum || null,
        matchCount,
        titleHit,
        snippets,
      });
    }
  }

  results.sort((a, b) => b.matchCount - a.matchCount || (b.titleHit ? 1 : 0) - (a.titleHit ? 1 : 0));
  return { query: q, results, totalFiles: pool.length };
}
