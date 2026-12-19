// @updated 2026-12-19
import fs from 'node:fs';

// @mod 2026-12-19 Escape XML quotes + pure Node.js ZIP builder (eliminates synchronous powershell.exe blocking on DOCX create)
function escXml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function buildStoreZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const { name, content } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const crc = crc32(dataBuf);
    const len = dataBuf.length;

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);      // version needed
    lh.writeUInt16LE(0x0800, 6);  // UTF-8 flag
    lh.writeUInt16LE(0, 8);       // method STORE
    lh.writeUInt16LE(0, 10);      // time
    lh.writeUInt16LE(0x5421, 12); // date
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(len, 18);
    lh.writeUInt32LE(len, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, nameBuf, dataBuf);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(0, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0x5421, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(len, 20);
    ch.writeUInt32LE(len, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);
    centralParts.push(ch, nameBuf);

    offset += lh.length + nameBuf.length + dataBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralBuf, eocd]);
}

export function writeMinimalDocxFile(targetPath, heading, bodyText = '') {
  const nsRels = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const nsDoc = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument';
  const nsTypes = 'http://schemas.openxmlformats.org/package/2006/content-types';
  const nsWord = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const docxMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';

  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="${nsTypes}">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/word/document.xml" ContentType="${docxMime}"/></Types>`;

  const relsXml =
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${nsRels}">` +
    `<Relationship Id="rId1" Type="${nsDoc}" Target="word/document.xml"/></Relationships>`;

  const paras = [heading, ...String(bodyText || '').split(/\r?\n/)].filter((l) => l.trim());
  const pXml = paras.map((p) => `<w:p><w:r><w:t>${escXml(p)}</w:t></w:r></w:p>`).join('');
  const docXml = `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${nsWord}"><w:body>${pXml}</w:body></w:document>`;

  const zipBuf = buildStoreZip([
    { name: '[Content_Types].xml', content: contentTypesXml },
    { name: '_rels/.rels', content: relsXml },
    { name: 'word/document.xml', content: docXml },
  ]);
  fs.writeFileSync(targetPath, zipBuf);
}

const PAPER_MD_SKELETON = (title) => [
  `# ${title}`,
  '',
  '## 摘要',
  '（200~400 字：依次说明研究目的、采用方法、关键结果与主要结论。）',
  '',
  '**关键词**：关键词一；关键词二；关键词三；关键词四',
  '',
  '## Abstract',
  '(English abstract corresponding to the Chinese abstract.)',
  '',
  '**Keywords**: Keyword 1; Keyword 2; Keyword 3',
  '',
  '## 1 引言',
  '阐述研究背景、问题提出与本文贡献[1]。',
  '',
  '## 2 相关工作',
  '### 2.1 研究现状',
  '',
  '## 3 研究方法',
  '### 3.1 模型与设计',
  '',
  '## 4 实验与结果分析',
  '',
  '## 5 结论',
  '',
  '## 参考文献',
  '[1] 作者. 论文题名[J]. 期刊名, 2025, 10(1): 1-10.',
  '',
].join('\n');

export function writeCreativeDocFile(targetPath, heading, ext, projectType = '') {
  const e = String(ext || '.md').toLowerCase();
  if (projectType === 'paper') {
    const body = PAPER_MD_SKELETON(heading);
    if (e === '.docx') {
      writeMinimalDocxFile(targetPath, heading, body.replace(/^# .*\n/, '').replace(/^#{2,3}\s+/gm, ''));
      return;
    }
    if (e === '.md' || e === '.markdown' || e === '.txt') {
      fs.writeFileSync(targetPath, body, 'utf8');
      return;
    }
  }
  if (e === '.docx') {
    writeMinimalDocxFile(targetPath, heading, '');
    return;
  }
  let content = `# ${heading}\n\n`;
  if (e === '.txt') content = `${heading}\n\n`;
  else if (e === '.fountain') content = `Title: ${heading}\nAuthor: \n\nINT. 场景一 - 日\n\n`;
  else if (e === '.tex') content = `\\documentclass{ctexart}\n\\title{${heading}}\n\\begin{document}\n\\maketitle\n\n\\end{document}\n`;
  else if (e === '.org') content = `#+TITLE: ${heading}\n\n* 正文\n\n`;
  else if (e === '.html') content = `<!DOCTYPE html>\n<html lang="zh-CN"><head><meta charset="UTF-8"><title>${escXml(heading)}</title></head><body><h1>${escXml(heading)}</h1><p></p></body></html>\n`;
  else if (e === '.opml') content = `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0"><head><title>${escXml(heading)}</title></head><body><outline text="${escXml(heading)}"/></body></opml>\n`;
  fs.writeFileSync(targetPath, content, 'utf8');
}
