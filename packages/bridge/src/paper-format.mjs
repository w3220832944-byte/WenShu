// @updated 2026-12-19
import fs from 'node:fs';
import path from 'node:path';
import { readDocumentFileTextAsync } from './context-collector.mjs';
import { openOrCreateMirror, incrementMirrorEditCount } from './mirror-manager.mjs';

// @mod 2026-12-19 Deduplicated AIGC phrases
const AIGC_PHRASES = [
  '综上所述', '值得注意的是', '不可否认', '不难发现', '由此可见',
  '总而言之', '具有重要意义', '基于上述分析', '不仅如此', '显而易见',
  '毋庸置疑', '归根结底', '在这一背景下',
];
const COLLOQUIAL_PHRASES = ['我觉得', '我们觉得', '特别好', '非常好', '很多很多', '大概有', '差不多', '蛮多的', '挺好的'];
const REF_TYPE_RE = /\[(?:J|M|C|D|R|S|P|N|G|Z|DB|CP|EB)(?:\/[A-Z]{2})?\]/;

function splitBodyAndRefs(text) {
  const m = text.match(/^(?:#{1,3}\s*)?(?:参\s*考\s*文\s*献|References)\s*$/im);
  if (!m) return { body: text, refsText: '', refStartIndex: -1 };
  const idx = m.index;
  return { body: text.slice(0, idx), refsText: text.slice(idx + m[0].length), refStartIndex: idx };
}

function expandCitationNums(str) {
  const nums = [];
  for (const part of str.split(/[,，、\s]+/)) {
    const rng = part.match(/^(\d+)\s*[-–—~]\s*(\d+)$/);
    if (rng) {
      const a = Number(rng[1]);
      const b = Number(rng[2]);
      if (b >= a && b - a <= 30) {
        for (let i = a; i <= b; i++) nums.push(i);
      }
    } else if (/^\d+$/.test(part)) {
      nums.push(Number(part));
    }
  }
  return nums;
}

function checkStructure(body, fullText, issues) {
  const absM = body.match(/(?:^|\n)(?:#{1,3}\s*)?(?:\*\*)?摘\s*要(?:\*\*)?[:：]?\s*\n?([\s\S]{10,1200}?)(?=\n(?:#{1,3}\s*|\*\*)?关\s*键\s*词|\n#{1,3}\s)/);
  if (!absM) {
    issues.push({
      severity: 'high',
      category: '结构规范（GB/T 7713.1）',
      excerpt: '未检测到「摘要」章节',
      problem: '标准学术论文应包含独立的中文摘要（建议 200~400 字，涵盖目的、方法、结果与结论）。',
      suggestion: '在正文前补充「## 摘要」与「**关键词**：…」。',
    });
  } else {
    const absLen = absM[1].replace(/\s+/g, '').length;
    if (absLen < 120 || absLen > 550) {
      issues.push({
        severity: 'medium',
        category: '摘要字数规范',
        excerpt: `当前摘要约 ${absLen} 字`,
        problem: absLen < 120 ? '摘要偏短，可能缺少研究方法或实验结论要素。' : '摘要偏长，超过常见期刊/学位论文 200~450 字建议区间。',
        suggestion: '可用悬浮窗「精简摘要」按“目的—方法—结果—结论”四要素调整至 200~400 字。',
      });
    }
  }

  const kwM = body.match(/(?:\*\*)?关\s*键\s*词(?:\*\*)?[:：]\s*(.+)/);
  if (!kwM) {
    issues.push({
      severity: 'medium',
      category: '结构规范（GB/T 7713.1）',
      excerpt: '未检测到「关键词」行',
      problem: '中文摘要后应列出 3~5 个能反映主题的规范关键词。',
      suggestion: '补充「**关键词**：词1；词2；词3」（中文分号分隔）。',
    });
  } else {
    const kws = kwM[1].split(/[;；,，、\s]+/).map((s) => s.trim()).filter(Boolean);
    if (kws.length < 3 || kws.length > 8) {
      issues.push({
        severity: 'low',
        category: '关键词数量',
        excerpt: `当前关键词（${kws.length}个）：${kwM[1].slice(0, 40)}`,
        problem: '多数高校与期刊要求关键词数量在 3~5 个（至多不超过 8 个）。',
        suggestion: '精选 3~5 个核心检索词，并以中文分号「；」分隔。',
      });
    }
  }

  // Heading hierarchy check
  const headings = [...body.matchAll(/^(?:#{1,4}\s+)?(\d+(?:\.\d+){0,3})[\s、.]+(.+)$/gm)];
  const hasCnHeading = /^(?:#{1,4}\s+)?[一二三四五六七八九十]+、/m.test(body);
  if (hasCnHeading && headings.length > 0) {
    issues.push({
      severity: 'medium',
      category: '标题编号体系混用',
      excerpt: '同时出现「一、」与「1.1」数字多级编号',
      problem: 'GB/T 7713.1 建议全文统一采用阿拉伯数字分级编号（1 / 1.1 / 1.1.1），避免混用汉字序号。',
      suggestion: '统一改为「1 引言」「1.1 研究背景」等标准多级数字编号。',
    });
  }
  let prevDepth = 0;
  for (const h of headings) {
    const depth = h[1].split('.').length;
    if (prevDepth > 0 && depth > prevDepth + 1) {
      issues.push({
        severity: 'medium',
        category: '章节编号跳级',
        excerpt: `${h[1]} ${h[2].slice(0, 30)}`,
        problem: `标题层级从 ${prevDepth} 级直接跳到 ${depth} 级。`,
        suggestion: '补齐中间层级或调整编号使其连续递进（1 → 1.1 → 1.1.1）。',
      });
      break;
    }
    prevDepth = depth;
  }
  if (!/(?:参\s*考\s*文\s*献|References)/i.test(fullText)) {
    issues.push({
      severity: 'high',
      category: '结构规范（GB/T 7714）',
      excerpt: '文末未检测到「参考文献」部分',
      problem: '学术论文文末必须列出符合 GB/T 7714-2015 的参考文献列表。',
      suggestion: '在文末补充「## 参考文献」并逐条按 `[1] 作者. 题名[J]. 期刊, 年, 卷(期): 页码.` 格式著录。',
    });
  }
}

function checkReferences(body, refsText, issues) {
  const cited = new Set();
  const cleanBody = body.replace(/```[\s\S]*?```|`[^`\n]+`/g, '');
  for (const m of cleanBody.matchAll(/(?<![A-Za-z0-9_])\[(\d+(?:\s*[-–—~,，、]\s*\d+)*)\]/g)) {
    for (const n of expandCitationNums(m[1])) {
      if (n >= 1) cited.add(n);
    }
  }
  const refEntries = [...refsText.matchAll(/^\s*\[(\d+)\]\s*(.+)$/gm)];
  const defined = new Set(refEntries.map((r) => Number(r[1])));

  const missingDefs = [...cited].filter((n) => !defined.has(n)).sort((a, b) => a - b);
  if (missingDefs.length) {
    issues.push({
      severity: 'high',
      category: 'GB/T 7714 引用缺失',
      excerpt: `正文引用了 [${missingDefs.join('], [')}]`,
      problem: '正文标注了该文献编号，但文末「参考文献」列表中未找到对应条目。',
      suggestion: '核对原始文献并补齐对应编号条目（严禁凭空编造）。',
    });
  }
  const unusedRefs = [...defined].filter((n) => !cited.has(n)).sort((a, b) => a - b);
  if (unusedRefs.length) {
    issues.push({
      severity: 'medium',
      category: 'GB/T 7714 冗余文献',
      excerpt: `参考文献 [${unusedRefs.join('], [')}] 在正文中未被引用`,
      problem: '按顺序编码制规范，文末参考文献应与正文引用一一对应。',
      suggestion: '在正文相应论据处补标引用，或删除未实际引用的文献条目。',
    });
  }

  let badType = 0;
  let badPunct = 0;
  let missingYear = 0;
  for (const r of refEntries) {
    const line = r[2].trim();
    if (!REF_TYPE_RE.test(line)) badType++;
    if (/[，。；：]/.test(line)) badPunct++;
    if (!/(?:19|20)\d{2}/.test(line)) missingYear++;
  }
  if (badType > 0) {
    issues.push({
      severity: 'high',
      category: 'GB/T 7714 文献类型标识缺失',
      excerpt: `共 ${badType} 条参考文献缺少 [J]/[M]/[C]/[D]/[EB/OL] 等类型标志`,
      problem: 'GB/T 7714-2015 强制要求题名后标注载体/文献类型标志。',
      suggestion: '期刊加 [J]、专著加 [M]、会议加 [C]、学位论文加 [D]、网络文献加 [EB/OL]。',
    });
  }
  if (badPunct > 0) {
    issues.push({
      severity: 'medium',
      category: 'GB/T 7714 文献标点不规范',
      excerpt: `共 ${badPunct} 条参考文献混用了中文全角标点（，。：）`,
      problem: 'GB/T 7714 规定参考文献各著录项之间应统一使用英文半角符号（. , :）后空一格。',
      suggestion: '可点击「✨ 一键自动修格式（进镜像）」自动规范参考文献半角标点。',
    });
  }
  if (missingYear > 0) {
    issues.push({
      severity: 'low',
      category: 'GB/T 7714 年份字段待核验',
      excerpt: `共 ${missingYear} 条参考文献未检测到四位出版年份`,
      problem: '可能遗漏出版年或发表年份。',
      suggestion: '请人工核验原文献元数据并补齐年份。',
    });
  }
}

function checkTypographyAndAigc(body, fullText, issues) {
  const zwMatches = fullText.match(/[\u200B-\u200D\uFEFF\u00A0]/g) || [];
  if (zwMatches.length > 0) {
    issues.push({
      severity: 'high',
      category: '隐形零宽字符 / AI 水印',
      excerpt: `检测到 ${zwMatches.length} 处不可见零宽字符或不间断空格`,
      problem: '部分 AI 工具复制文本会夹带隐藏 Unicode 水印，易触发 AIGC 检测或排版错位。',
      suggestion: '点击「✨ 一键自动修格式（进镜像）」即可 1 秒彻底清除。',
    });
  }

  const pctBad = body.match(/\b\d+(?:\.\d+)?\s*[~～-]\s*\d+(?:\.\d+)?%/g) || [];
  if (pctBad.length > 0) {
    issues.push({
      severity: 'medium',
      category: '数字与百分比范围规范',
      excerpt: `示例：${pctBad.slice(0, 3).join('、')}（共 ${pctBad.length} 处）`,
      problem: '国标规定百分数范围前后两数均须带 %，不能省略前一个百分号。',
      suggestion: '改为如「30%~50%」，可一键自动修复。',
    });
  }

  const cnEnPunct = body.match(/[\u4e00-\u9fff][,;?!][\u4e00-\u9fff]/g) || [];
  if (cnEnPunct.length > 0) {
    issues.push({
      severity: 'medium',
      category: '中英文标点混用',
      excerpt: `示例：${cnEnPunct.slice(0, 3).join(' / ')}（共 ${cnEnPunct.length} 处）`,
      problem: '中文句子内部误用了英文半角逗号/分号/问号/感叹号。',
      suggestion: '点击「✨ 一键自动修格式（进镜像）」自动替换为规范中文全角标点。',
    });
  }

  const aigcHits = [];
  for (const w of AIGC_PHRASES) {
    const cnt = (body.match(new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length;
    if (cnt > 0) aigcHits.push(`${w}(×${cnt})`);
  }
  if (aigcHits.length > 0) {
    issues.push({
      severity: aigcHits.length >= 4 ? 'high' : 'medium',
      category: 'AIGC 高频模板套话预警',
      excerpt: `命中：${aigcHits.slice(0, 8).join('、')}`,
      problem: '此类公式化过渡词是知网/维普/Turnitin AIGC 检测器的高权重特征。',
      suggestion: '选中对应段落按 Alt+Q，点「降 AIGC 率」一键打破模板句式。',
    });
  }

  const collHits = COLLOQUIAL_PHRASES.filter((w) => body.includes(w));
  if (collHits.length > 0) {
    issues.push({
      severity: 'low',
      category: '学术书面语规范',
      excerpt: `发现口语/主观表达：${collHits.join('、')}`,
      problem: '学术论文应保持客观第三人称叙述，避免主观口语化词汇。',
      suggestion: '选中段落按 Alt+Q 点击「学术化润色」。',
    });
  }

// @mod 2026-12-19 Boundary-safe figure/table numbering (supports 图 3-1 / 表 2.1, avoids 企图10 / 报表5)
  for (const [label, re] of [
    ['图', /(?:^|[\s（(，。；：、如见])图\s*(\d+)(?:[-.](\d+))?/g],
    ['表', /(?:^|[\s（(，。；：、如见])表\s*(\d+)(?:[-.](\d+))?/g],
  ]) {
    const groups = new Map();
    for (const m of body.matchAll(re)) {
      const chap = m[2] ? m[1] : '';
      const num = Number(m[2] || m[1]);
      if (!groups.has(chap)) groups.set(chap, new Set());
      groups.get(chap).add(num);
    }
    for (const [chap, set] of groups.entries()) {
      const nums = Array.from(set).sort((a, b) => a - b);
      if (nums.length >= 2) {
        const missing = [];
        for (let i = nums[0]; i <= nums[nums.length - 1]; i++) {
          if (!nums.includes(i)) missing.push(i);
        }
        if (missing.length) {
          const fmt = (n) => (chap ? `${label}${chap}-${n}` : `${label}${n}`);
          issues.push({
            severity: 'medium',
            category: `${label}表编号跳号`,
            excerpt: `检测到 ${nums.map(fmt).join('、')}，缺失 ${missing.map(fmt).join('、')}`,
            problem: `正文${label}表序号不连续。`,
            suggestion: `核查并补顺 ${label} 编号。`,
          });
        }
      }
    }
  }
}

export async function checkPaperFormat(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return { ok: false, error: '文件不存在' };
  const text = await readDocumentFileTextAsync(filePath);
  if (text === null) return { ok: false, error: '暂不支持提取该格式文本' };
  const issues = [];
  const { body, refsText } = splitBodyAndRefs(text);
  checkStructure(body, text, issues);
  if (refsText) checkReferences(body, refsText, issues);
  checkTypographyAndAigc(body, text, issues);

  const high = issues.filter((i) => i.severity === 'high').length;
  const med = issues.filter((i) => i.severity === 'medium').length;
  const low = issues.filter((i) => i.severity === 'low').length;
  const score = Math.max(40, 100 - high * 12 - med * 6 - low * 2);
  return {
    ok: true,
    filePath: path.normalize(filePath),
    fileName: path.basename(filePath),
    score,
    counts: { high, medium: med, low, total: issues.length },
    issues,
  };
}

export async function autoFixPaperFormat({ projectId = '', filePath }) {
  if (!filePath || !fs.existsSync(filePath)) return { ok: false, error: '文件不存在' };
  const ext = path.extname(filePath).toLowerCase();
  if (!/\.(?:md|markdown|txt|tex|org)$/i.test(ext)) {
    return { ok: false, error: '自动修格式目前支持 .md / .txt / .tex / .org 纯文本论文（Word 请通过镜像打开后配合 Alt+Q 逐段修改）' };
  }
  const { mirror } = openOrCreateMirror({ projectId, originPath: filePath });
  const raw = fs.readFileSync(mirror.mirrorPath, 'utf8');
  const changes = [];
  let out = raw;

  const zwCount = (out.match(/[\u200B-\u200D\uFEFF\u00A0]/g) || []).length;
  if (zwCount > 0) {
    out = out.replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\u00A0/g, ' ');
    changes.push(`清除 ${zwCount} 处零宽字符/隐形空格`);
  }

  const { body, refsText, refStartIndex } = splitBodyAndRefs(out);
// @mod 2026-12-19 Protect code blocks, formulas, URLs, LaTeX comments/nested macros & book titles during auto-fix
  const masks = [];
  const maskToken = (m) => { masks.push(m); return `\x00PM${masks.length - 1}\x00`; };
  const unmask = (s) => s.replace(/\x00PM(\d+)\x00/g, (_, i) => masks[Number(i)]);

  let fixedBody = ext === '.tex' ? body.replace(/(?<!\\)%[^\r\n]*/g, maskToken) : body;
  fixedBody = fixedBody.replace(/```[\s\S]*?```|`[^`\n]+`|\$\$[\s\S]*?\$\$|\$[^$\n]+\$|https?:\/\/\S+|\\[a-zA-Z]+(?:\[[^\]]*\])?\{(?:[^{}]|\{[^{}]*\})*\}/g, maskToken);
  let pctFixes = 0;
  fixedBody = fixedBody.replace(/(\b\d+(?:\.\d+)?)\s*([~～-])\s*(\d+(?:\.\d+)?%)/g, (_, a, sep, b) => {
    pctFixes++;
    return `${a}%${sep === '-' ? '~' : sep}${b}`;
  });
  if (pctFixes > 0) changes.push(`补全 ${pctFixes} 处百分比范围前 %`);

  let punctFixes = 0;
  const punctMap = { ',': '，', ';': '；', '?': '？', '!': '！' };
  fixedBody = fixedBody.replace(/([\u4e00-\u9fff])([,;?!])(?=[\u4e00-\u9fff\s])/g, (_, ch, p) => {
    punctFixes++;
    return ch + punctMap[p];
  });
  fixedBody = unmask(fixedBody);
  if (punctFixes > 0) changes.push(`修正 ${punctFixes} 处中文正文误用英文标点`);

  let fixedRefs = refsText;
  let refPunctFixes = 0;
  if (refsText) {
    fixedRefs = refsText.replace(/^(\s*\[\d+\].*)$/gm, (line) => {
      const bookMasks = [];
      const shielded = line.replace(/《[^》]+》/g, (bm) => { bookMasks.push(bm); return `\x00BM${bookMasks.length - 1}\x00`; });
      const next = shielded
        .replace(/，\s*/g, ', ')
        .replace(/。\s*/g, '. ')
        .replace(/：\s*/g, ': ')
        .replace(/；\s*/g, '; ')
        .replace(/[ \t]+$/g, '')
        .replace(/\x00BM(\d+)\x00/g, (_, i) => bookMasks[Number(i)]);
      if (next !== line) refPunctFixes++;
      return next;
    });
    if (refPunctFixes > 0) changes.push(`规范 ${refPunctFixes} 条 GB/T 7714 参考文献半角标点`);
  }

  out = refStartIndex >= 0
    ? fixedBody + out.slice(refStartIndex, refStartIndex + (out.length - body.length - refsText.length)) + fixedRefs
    : fixedBody;
  out = out.replace(/\n{4,}/g, '\n\n\n');

  if (out !== raw) {
    fs.writeFileSync(mirror.mirrorPath, out, 'utf8');
    incrementMirrorEditCount(mirror.id);
  }
  const reportAfter = await checkPaperFormat(mirror.mirrorPath);
  return {
    ok: true,
    changed: out !== raw,
    mirror,
    fixSummary: changes,
    reportAfter,
  };
}
