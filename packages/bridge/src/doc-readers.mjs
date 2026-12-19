// @updated 2026-12-19
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export const CREATIVE_DOC_EXT_RE = /\.(?:md|markdown|mdx|txt|log|docx|doc|odt|rtf|wps|pdf|epub|xlsx|xls|ods|csv|tsv|et|pptx|ppt|odp|dps|fountain|fdx|opml|xmind|tex|org|adoc|asciidoc|rst|srt|vtt|ass|lrc|html|htm|xhtml|xml|json|yaml|yml|toml|ini)$/i;

export const PLAIN_TEXT_EXTS = new Set([
  '.md', '.markdown', '.mdx', '.txt', '.log', '.csv', '.tsv',
  '.fountain', '.tex', '.org', '.adoc', '.asciidoc', '.rst',
  '.json', '.yaml', '.yml', '.toml', '.ini', '.lrc',
]);

// @mod 2026-12-19 Use String.fromCodePoint safely for >0xFFFF Emoji/CJK entities
function safeFromCodePoint(n) {
  if (!Number.isInteger(n) || n < 0 || n > 0x10ffff) return '';
  try { return String.fromCodePoint(n); } catch { return ''; }
}

function decodeXmlEntities(s) {
  return String(s || '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => safeFromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeFromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, '&');
}

// @mod 2026-12-19 Pure Node.js ZIP reader (50x faster, zero PowerShell spawning) + seamless Chinese DOCX/XLSX/RTF parsing
function readZipEntriesMap(filePath, entryRegex) {
  const buf = fs.readFileSync(filePath);
  const re = new RegExp(entryRegex, 'i');
  // Find End of Central Directory (EOCD) signature 0x06054b50
  let eocd = -1;
  const minPos = Math.max(0, buf.length - 65558);
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return new Map();

  const totalEntries = buf.readUInt16LE(eocd + 10);
  let pos = buf.readUInt32LE(eocd + 16);
  const result = new Map();

  for (let n = 0; n < totalEntries && pos + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.toString('utf8', pos + 46, pos + 46 + nameLen).replace(/\\/g, '/');
    pos += 46 + nameLen + extraLen + commentLen;

    if (!re.test(name)) continue;
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) continue;
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    if (dataStart + compSize > buf.length) continue;
    const rawSlice = buf.subarray(dataStart, dataStart + compSize);
    try {
      const inflated = method === 0 ? rawSlice : method === 8 ? zlib.inflateRawSync(rawSlice) : null;
      if (inflated) result.set(name, inflated.toString('utf8'));
    } catch {}
  }
  return result;
}

function extractDocxXml(xml) {
  return decodeXmlEntities(
    String(xml || '')
      .replace(/<w:tab\b[^>]*\/>/gi, '\t')
      .replace(/<w:(?:br|cr)\b[^>]*\/>/gi, '\n')
      .replace(/<\/w:p>/gi, '\n')
      .replace(/<\/w:tr>/gi, '\n')
      .replace(/<\/w:tc>/gi, '\t')
      .replace(/<[^>]+>/g, '')
  ).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function extractXlsxZip(filePath) {
  try {
    const entries = readZipEntriesMap(filePath, '^xl/(?:sharedStrings|worksheets/sheet\\d+)\\.xml$');
    const shared = [];
    const ssXml = entries.get('xl/sharedStrings.xml') || '';
    for (const m of ssXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/gi)) {
      const parts = Array.from(m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/gi)).map((x) => decodeXmlEntities(x[1]));
      shared.push(parts.join(''));
    }
    const sheets = Array.from(entries.entries())
      .filter(([k]) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
      .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
    const lines = [];
    for (const [, xml] of sheets) {
      for (const rm of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/gi)) {
        const cells = [];
        for (const cm of rm[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/gi)) {
          const attrs = cm[1] || '';
          const body = cm[2] || '';
          const typeM = attrs.match(/\bt="([^"]+)"/i);
          const cType = typeM ? typeM[1] : '';
          if (cType === 's') {
            const vm = body.match(/<v>(\d+)<\/v>/i);
            const idx = vm ? Number(vm[1]) : -1;
            cells.push(idx >= 0 && idx < shared.length ? shared[idx] : '');
          } else if (cType === 'inlineStr') {
            const parts = Array.from(body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/gi)).map((x) => decodeXmlEntities(x[1]));
            cells.push(parts.join(''));
          } else {
            const vm = body.match(/<v>([\s\S]*?)<\/v>/i);
            cells.push(vm ? decodeXmlEntities(vm[1]) : '');
          }
        }
        const rowStr = cells.join('\t').trim();
        if (rowStr) lines.push(rowStr);
      }
    }
    return lines.join('\n').trim();
  } catch {
    return null;
  }
}

export function readZipEntriesText(filePath, entryRegex, mode = 'xml') {
  try {
    const entries = readZipEntriesMap(filePath, entryRegex);
    if (!entries.size) return null;
    const sorted = Array.from(entries.entries()).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
    if (mode === 'json') return sorted.map(([, v]) => v).join('\n').trim();
    if (mode === 'docx') return sorted.map(([, v]) => extractDocxXml(v)).join('\n\n').trim();
    const out = sorted.map(([, txt]) =>
      String(txt || '')
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<br\b[^>]*\/?>/gi, '\n')
        .replace(/<\/(?:w:p|a:p|text:p|text:h|p|div|li|h[1-6]|tr|si|row|br)>/gi, '\n')
        .replace(/<[^>]+>/g, '')
    ).join('\n');
    return decodeXmlEntities(out).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  } catch {
    return null;
  }
}

export function extractXmindText(filePath) {
  const rawJson = readZipEntriesText(filePath, '^content\\.json$', 'json');
  if (rawJson) {
    try {
      const sheets = JSON.parse(rawJson);
      const lines = [];
      const walk = (node, depth = 0) => {
        if (!node) return;
        const prefix = depth === 0 ? '# ' : `${'  '.repeat(depth - 1)}- `;
        if (node.title) lines.push(`${prefix}${String(node.title).trim()}`);
        const note = node.notes?.plain?.content;
        if (note) lines.push(`${'  '.repeat(depth)}${String(note).trim()}`);
        const attached = node.children?.attached || [];
        for (const child of attached) walk(child, depth + 1);
      };
      for (const sh of Array.isArray(sheets) ? sheets : [sheets]) {
        if (sh?.title) lines.push(`## ${sh.title}`);
        walk(sh?.rootTopic, 0);
      }
      if (lines.length) return lines.join('\n').trim();
    } catch {}
  }
  return readZipEntriesText(filePath, '^content\\.xml$', 'xml');
}

// @mod 2026-12-19 Strip Word RTF metadata groups (fonttbl/colortbl/stylesheet/etc.), track \ucN fallback bytes & decode GBK cleanly
const RTF_SKIP_DESTS = new Set([
  '*', 'fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'header', 'footer',
  'headerl', 'headerr', 'headerf', 'footerl', 'footerr', 'footerf', 'listtable',
  'listoverridetable', 'revtbl', 'rsidtbl', 'generator', 'themedata', 'colorschememapping',
  'latentstyles', 'datastore', 'xmlnstbl', 'mmathpr', 'fldinst', 'bkmkstart', 'bkmkend',
]);

export function extractRtfText(raw) {
  const s = String(raw || '');
  let gbkDec = null;
  try { gbkDec = new TextDecoder('gbk'); } catch {}

  const out = [];
  const hexBuf = [];
  const flushHex = () => {
    if (!hexBuf.length) return;
    const bytes = Uint8Array.from(hexBuf);
    hexBuf.length = 0;
    try { out.push(gbkDec ? gbkDec.decode(bytes) : Buffer.from(bytes).toString('utf8')); } catch {}
  };

  const stack = [{ uc: 1, skip: false }];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    const top = stack[stack.length - 1];

    if (ch === '{') {
      flushHex();
      stack.push({ uc: top.uc, skip: top.skip });
      i++;
      // Peek destination control word right after '{'
      if (s[i] === '\\') {
        if (s[i + 1] === '*') {
          stack[stack.length - 1].skip = true;
          i += 2;
        } else {
          const dm = s.slice(i + 1).match(/^([a-zA-Z]+)(-?\d+)? ?/);
          if (dm && RTF_SKIP_DESTS.has(dm[1].toLowerCase())) {
            stack[stack.length - 1].skip = true;
            i += 1 + dm[0].length;
          }
        }
      }
      continue;
    }
    if (ch === '}') {
      flushHex();
      if (stack.length > 1) stack.pop();
      i++;
      continue;
    }
    if (top.skip) {
      if (ch === '\\' && i + 1 < s.length) i += 2;
      else i++;
      continue;
    }

    if (ch === '\\') {
      const next = s[i + 1];
      if (!next) { i++; continue; }
      if (next === '\\' || next === '{' || next === '}') {
        flushHex();
        out.push(next);
        i += 2;
        continue;
      }
      if (next === '~') { flushHex(); out.push(' '); i += 2; continue; }
      if (next === '-' || next === '_') { flushHex(); if (next === '_') out.push('-'); i += 2; continue; }
      if (next === '\r' || next === '\n') { flushHex(); out.push('\n'); i += 2; continue; }
      if (next === "'" && /^[0-9a-f]{2}$/i.test(s.slice(i + 2, i + 4))) {
        hexBuf.push(parseInt(s.slice(i + 2, i + 4), 16));
        i += 4;
        continue;
      }
      const cm = s.slice(i + 1).match(/^([a-zA-Z]+)(-?\d+)? ?/);
      if (cm) {
        const word = cm[1].toLowerCase();
        const arg = cm[2] !== undefined ? Number(cm[2]) : null;
        i += 1 + cm[0].length;
        if (word === 'uc' && arg !== null && arg >= 0) {
          top.uc = arg;
        } else if (word === 'u' && arg !== null) {
          flushHex();
          const code = arg < 0 ? arg + 65536 : arg;
          out.push(String.fromCharCode(code));
          // Skip `top.uc` fallback representations (each either \'xx or 1 raw char)
          let skipLeft = top.uc;
          while (skipLeft > 0 && i < s.length) {
            if (s[i] === '\\' && s[i + 1] === "'" && /^[0-9a-f]{2}$/i.test(s.slice(i + 2, i + 4))) {
              i += 4;
            } else if (s[i] === '{' || s[i] === '}') {
              break;
            } else {
              i++;
            }
            skipLeft--;
          }
        } else if (word === 'par' || word === 'line') {
          flushHex();
          out.push('\n');
        } else if (word === 'tab') {
          flushHex();
          out.push('\t');
        } else if (RTF_SKIP_DESTS.has(word)) {
          flushHex();
          top.skip = true;
        }
        continue;
      }
      i += 2;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      i++;
      continue;
    }
    flushHex();
    out.push(ch);
    i++;
  }
  flushHex();
  return out.join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function extractOpmlText(raw) {
  const lines = [];
  const tagRe = /<(\/?)outline\b([^>]*)>/gi;
  let depth = 0;
  let m;
  while ((m = tagRe.exec(String(raw || ''))) !== null) {
    const isClose = m[1] === '/';
    const attrs = m[2] || '';
    const selfClosing = /\/\s*$/.test(attrs);
    if (isClose) {
      depth = Math.max(0, depth - 1);
      continue;
    }
    const textM = attrs.match(/\btext="([^"]*)"/i);
    const noteM = attrs.match(/\b_note="([^"]*)"/i);
    if (textM && textM[1]) {
      const indent = '  '.repeat(depth);
      lines.push(`${indent}- ${decodeXmlEntities(textM[1])}`);
    }
    if (noteM && noteM[1]) {
      lines.push(`${'  '.repeat(depth + 1)}${decodeXmlEntities(noteM[1])}`);
    }
    if (!selfClosing) depth++;
  }
  return lines.join('\n').trim();
}

export function extractFdxText(raw) {
  const lines = [];
  const paraRe = /<Paragraph\b[^>]*>([\s\S]*?)<\/Paragraph>/gi;
  let m;
  while ((m = paraRe.exec(String(raw || ''))) !== null) {
    const inner = m[1].replace(/<[^>]+>/g, '');
    const clean = decodeXmlEntities(inner).trim();
    if (clean) lines.push(clean);
  }
  return lines.join('\n\n').trim();
}

export function extractHtmlText(raw) {
  return decodeXmlEntities(
    String(raw || '')
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<\/(?:p|div|li|h[1-6]|tr|section|article|blockquote|br)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function extractSubtitleText(raw, ext) {
  const lines = String(raw || '').split(/\r?\n/);
  const out = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    if (ext === '.ass') {
      if (!/^Dialogue:/i.test(t)) continue;
      const parts = t.split(',');
      const body = parts.slice(9).join(',').replace(/\{[^}]*\}/g, '').replace(/\\N/g, ' ').trim();
      if (body) out.push(body);
    } else {
      if (/^(?:WEBVTT|\d+)$/i.test(t)) continue;
      if (/-->/.test(t)) continue;
      out.push(t.replace(/<[^>]+>/g, '').trim());
    }
  }
  return out.join('\n').trim();
}

export function readCreativeDocumentSync(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.docx') return readZipEntriesText(filePath, '^word/document\\.xml$', 'docx');
  if (ext === '.pptx') return readZipEntriesText(filePath, '^ppt/slides/slide\\d+\\.xml$');
  if (ext === '.xlsx') return extractXlsxZip(filePath);
  if (ext === '.odt' || ext === '.ods' || ext === '.odp') return readZipEntriesText(filePath, '^content\\.xml$');
  if (ext === '.epub') return readZipEntriesText(filePath, '\\.(?:xhtml|html|htm)$');
  if (ext === '.xmind') return extractXmindText(filePath);
  if (/\.(?:doc|xls|ppt|wps|et|dps)$/i.test(ext)) return null;

  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    if (ext === '.rtf') return extractRtfText(raw);
    if (ext === '.opml') return extractOpmlText(raw);
    if (ext === '.fdx') return extractFdxText(raw);
    if (ext === '.html' || ext === '.htm' || ext === '.xhtml') return extractHtmlText(raw);
    if (ext === '.srt' || ext === '.vtt' || ext === '.ass') return extractSubtitleText(raw, ext);
    return raw;
  } catch {
    return null;
  }
}
