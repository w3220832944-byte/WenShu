// @updated 2026-12-19
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { BUILTIN_PETS_DIR, USER_PETS_DIR, atomicWriteFileSync } from './config.mjs';

export const PET_POSES = [
  'idle',
  'listening',
  'reading',
  'thinking',
  'writing',
  'busy',
  'happy',
  'proud',
  'pat',
  'oops',
  'sleeping',
];

const ALL_SLOTS = ['avatar', ...PET_POSES];

const ALLOWED_EXT_MIME = {
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.apng': 'image/apng',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webm': 'video/webm',
};

const MAX_MEDIA_BYTES = 20 * 1024 * 1024;

// @mod 2026-12-19 Open-source repository credits & direct GitHub Star links for built-in & compatible pet projects
export const PET_OPEN_SOURCE_CREDITS = [
  {
    id: 'crosspet',
    repo: 'lokicorvus/crosspet',
    url: 'https://github.com/lokicorvus/crosspet',
    badge: '内置 4 位桌宠直接来源',
    primary: true,
    license: 'CC BY-NC-SA 4.0（立绘）/ MIT（代码）',
    summary: '内置 DeepSeek 蓝鲸女仆、Gemini 星辰紫猫、Claude 橙花书娘、GPT 御姐白龙全套多状态立绘与性格台词来源。鸣谢原型「溟月」上善无形、B站 ZipZipPipe 与社区画师。',
  },
  {
    id: 'dsh-pet',
    repo: 'PC2005-cloud/dsh-pet',
    url: 'https://github.com/PC2005-cloud/dsh-pet',
    badge: '兼容导入 · WebM 动画',
    primary: false,
    license: 'MIT',
    summary: 'DeepSeek 蓝鲸女仆（大肥鱼）透明 WebM 动画桌宠项目；文枢自定义角色文件夹导入原生兼容其动画包。',
  },
  {
    id: 'openpet-ai-girls',
    repo: 'AwesomeHou/openpet-ai-girls',
    url: 'https://github.com/AwesomeHou/openpet-ai-girls',
    badge: '设定致谢参考',
    primary: false,
    license: 'Open Source',
    summary: 'CrossPet 角色设定致谢的 AI 拟人桌宠开源参考项目。',
  },
  {
    id: 'ai-school-op',
    repo: 'lshhhhhhh/ai-school-op',
    url: 'https://github.com/lshhhhhhh/ai-school-op',
    badge: '设定致谢参考',
    primary: false,
    license: 'Open Source',
    summary: 'CrossPet 角色设定致谢的 AI 拟人二创参考仓库。',
  },
];

const CROSSPET_SOURCE_REPO = {
  repo: 'lokicorvus/crosspet',
  url: 'https://github.com/lokicorvus/crosspet',
  license: 'CC BY-NC-SA 4.0',
};

const BUILTIN_DEFAULTS = {
  deepseek: {
    name: 'DeepSeek 蓝鲸女仆',
    outfit: '大肥鱼 · 女仆装',
    accent: '#3b5bb5',
    greeting: 'DeepSeek 蓝鲸女仆报到！选中文字让我来改吧~',
    providerHints: ['deepseek'],
    credit: 'CrossPet (CC BY-NC-SA 4.0) · 原型「溟月」上善无形 / 设定 B站 ZipZipPipe',
    sourceRepo: CROSSPET_SOURCE_REPO,
  },
  gemini: {
    name: 'Gemini 星辰紫猫',
    outfit: '星辰猫耳娘',
    accent: '#8b5cf6',
    greeting: '喵呜~ Gemini 紫猫已就位，要润色哪一段？',
    providerHints: ['agy', 'gemini'],
    credit: 'CrossPet (CC BY-NC-SA 4.0) · 社区 Gemini 猫耳娘设定',
    sourceRepo: CROSSPET_SOURCE_REPO,
  },
  claude: {
    name: 'Claude 橙花书娘',
    outfit: '书卷少女',
    accent: '#d97706',
    greeting: '你好呀，把草稿递给我，我们慢慢打磨。',
    providerHints: ['claude', 'claude-code'],
    credit: 'CrossPet (CC BY-NC-SA 4.0) · 社区 Claude 书娘设定',
    sourceRepo: CROSSPET_SOURCE_REPO,
  },
  gpt: {
    name: 'GPT 御姐白龙',
    outfit: '白龙御姐',
    accent: '#10b981',
    greeting: '说吧，今天想改哪段稿子？',
    providerHints: ['openai', 'codex', 'gpt'],
    credit: 'CrossPet (CC BY-NC-SA 4.0) · 设定 B站 ZipZipPipe',
    sourceRepo: CROSSPET_SOURCE_REPO,
  },
};

const DEFAULT_LINES = {
  idle: ['随时待命中~', '选一段字试试看吧！', '点我可以打开改稿气泡哦'],
  listening: ['收到！告诉我你想怎么改~', '我听着呢，说说要求吧！', '这段文字交给我啦'],
  reading: ['正在认真通读全文和设定…', '让我先记住上下文脉络~'],
  thinking: ['让我想想怎么改更出彩…', '大脑飞速运转中…'],
  writing: ['正在疯狂打字改稿中！', '刷刷刷——马上写好！'],
  busy: ['全力赶工中，马上就好！', '火力全开润色中~'],
  happy: ['改好啦！快看看满意吗~', '大功告成！点下面一键写回文档吧！'],
  proud: ['已经帮你稳稳替换回文档啦！', '搞定！需要的话随时叫我~'],
  pat: ['嘿嘿，别光摸头呀，快去写稿~', '被摸头充电成功！', '再摸一下灵感加倍！'],
  oops: ['哎呀出了点小状况…', '别急，我们再试一次！'],
  sleeping: ['呼噜呼噜… Zzz', '好安静呀，先打个小盹…'],
};

const POSE_MATCHERS = [
  { slot: 'avatar', re: /(?:^|[-_\s])(avatar|icon|head|logo|portrait[-_]?card)(?:$|[-_\s\d])|头像/i },
  { slot: 'idle', re: /(?:^|[-_\s])(idle|stand|normal|default|main|breath)(?:$|[-_\s\d])|待机|呼吸|眨眼|站立|默认/i },
  { slot: 'listening', re: /(?:^|[-_\s])(listen|listening|asking|ask|wait|ready)(?:$|[-_\s\d])|倾听|询问|等待|抬头/i },
  { slot: 'reading', re: /(?:^|[-_\s])(read|reading|book|search|searching|study)(?:$|[-_\s\d])|看书|通读|查资料|阅读/i },
  { slot: 'thinking', re: /(?:^|[-_\s])(think|thinking|deepthink|ponder|wonder)(?:$|[-_\s\d])|思考|发呆|托腮|冥想/i },
  { slot: 'writing', re: /(?:^|[-_\s])(writ|writing|type|typing|code|coding|work|working|draw|drawing)(?:$|[-_\s\d])|写字|打字|敲键盘|改稿|工作|画画/i },
  { slot: 'busy', re: /(?:^|[-_\s])(busy|swamped|running|run|hurry|redhot)(?:$|[-_\s\d])|忙碌|加速|赶工|飞奔/i },
  { slot: 'happy', re: /(?:^|[-_\s])(happy|joy|celebrate|cheer|dance|done|feast|hum)(?:$|[-_\s\d])|开心|欢呼|撒花|庆祝|女仆舞|完成/i },
  { slot: 'proud', re: /(?:^|[-_\s])(proud|victory|wink|forgiven)(?:$|[-_\s\d])|得意|骄傲|胜利|点赞/i },
  { slot: 'pat', re: /(?:^|[-_\s])(pat|pet|coaxed|coax|shy|blush|love)(?:$|[-_\s\d])|摸头|害羞|贴贴|撒娇/i },
  { slot: 'oops', re: /(?:^|[-_\s])(oops|error|dizzy|annoyed|sulk|puffed|sorry|cry|sweat)(?:$|[-_\s\d])|出错|报错|晕|冒汗|委屈|哭/i },
  { slot: 'sleeping', re: /(?:^|[-_\s])(sleep|sleeping|nap|yawn|tired|zzz)(?:$|[-_\s\d])|睡觉|打瞌睡|打哈欠|犯困/i },
];

function isSafeSegment(s) {
  return typeof s === 'string' && /^[a-zA-Z0-9._-]{1,120}$/.test(s) && !s.includes('..');
}

function normalizeAccent(color, fallback = '#6366f1') {
  const c = String(color || '').trim();
  return /^#[0-9a-fA-F]{3,8}$/.test(c) ? c : fallback;
}

function safeReadJson(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch {}
  return null;
}

function pickLines(rawLines) {
  const out = {};
  for (const pose of PET_POSES) {
    const src = rawLines && Array.isArray(rawLines[pose])
      ? rawLines[pose].filter((x) => typeof x === 'string' && x.trim()).slice(0, 8)
      : [];
    out[pose] = src.length ? src : DEFAULT_LINES[pose];
  }
  return out;
}

function buildPoseEntry(scope, petId, fileName) {
  const ext = path.extname(fileName).toLowerCase();
  return {
    file: fileName,
    url: `/api/pets/asset/${scope}/${encodeURIComponent(petId)}/${encodeURIComponent(fileName)}`,
    mediaType: ext === '.webm' ? 'video' : 'image',
  };
}

function matchPoseFromFileName(fileName) {
  const stem = path.basename(fileName, path.extname(fileName));
  const exactMap = {
    avatar: 'avatar',
    idle: 'idle',
    listening: 'listening',
    reading: 'reading',
    thinking: 'thinking',
    writing: 'writing',
    busy: 'busy',
    busy_right: 'busy',
    busy_left: 'busy',
    happy: 'happy',
    proud: 'proud',
    pat: 'pat',
    oops: 'oops',
    dizzy: 'oops',
    sleeping: 'sleeping',
  };
  const low = stem.toLowerCase();
  if (exactMap[low]) return exactMap[low];
  for (const { slot, re } of POSE_MATCHERS) {
    if (re.test(stem)) return slot;
  }
  return '';
}

function loadPetFromDir(dirPath, petId, scope) {
  if (!fs.existsSync(dirPath)) return null;
  let entries;
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return null;
  }
  const files = entries
    .filter((e) => e.isFile())
    .map((e) => e.name)
    .filter((n) => Boolean(ALLOWED_EXT_MIME[path.extname(n).toLowerCase()]));

  const manifest = safeReadJson(path.join(dirPath, 'pet.json')) || safeReadJson(path.join(dirPath, 'character.json')) || {};
  const builtinDef = scope === 'builtin' ? (BUILTIN_DEFAULTS[petId] || null) : null;

  const poses = {};
  let avatar = null;

  // Priority 1: explicit poses map in pet.json
  if (manifest.poses && typeof manifest.poses === 'object') {
    for (const slot of ALL_SLOTS) {
      const fn = manifest.poses[slot];
      if (fn && files.includes(fn)) {
        if (slot === 'avatar') avatar = buildPoseEntry(scope, petId, fn);
        else poses[slot] = buildPoseEntry(scope, petId, fn);
      }
    }
  }

  // Priority 2: auto-match files in directory
  // Sort so exact names like idle.webp beat idle-2.webp
  const sortedFiles = [...files].sort((a, b) => a.length - b.length || a.localeCompare(b));
  for (const fn of sortedFiles) {
    const slot = matchPoseFromFileName(fn);
    if (!slot) continue;
    if (slot === 'avatar' && !avatar) {
      avatar = buildPoseEntry(scope, petId, fn);
    } else if (slot !== 'avatar' && !poses[slot]) {
      poses[slot] = buildPoseEntry(scope, petId, fn);
    }
  }

  if (!poses.idle && sortedFiles.length > 0) {
    const firstNonAvatar = sortedFiles.find((f) => matchPoseFromFileName(f) !== 'avatar') || sortedFiles[0];
    poses.idle = buildPoseEntry(scope, petId, firstNonAvatar);
  }
  if (!poses.idle) return null;
  if (!avatar) avatar = poses.idle;

  return {
    id: petId,
    scope,
    builtin: scope === 'builtin',
    name: String(builtinDef?.name || manifest.name || petId).trim(),
    outfit: String(builtinDef?.outfit || manifest.outfit || (scope === 'custom' ? '自定义桌宠' : '')).trim(),
    accent: normalizeAccent(manifest.accent || builtinDef?.accent, '#6366f1'),
    greeting: String(manifest.greeting || builtinDef?.greeting || `${manifest.name || petId} 来陪你写稿啦！`).trim(),
    providerHints: Array.isArray(manifest.providerHints)
      ? manifest.providerHints
      : (builtinDef?.providerHints || []),
    credit: String(manifest.credit || builtinDef?.credit || '').trim(),
    sourceRepo: manifest.sourceRepo || builtinDef?.sourceRepo || null,
    avatar,
    poses,
    poseCount: Object.keys(poses).length,
    lines: pickLines(manifest.lines),
    createdAt: manifest.createdAt || null,
  };
}

export function listPets() {
  const result = [];
  const builtinOrder = ['deepseek', 'gemini', 'claude', 'gpt'];

  if (fs.existsSync(BUILTIN_PETS_DIR)) {
    const dirs = fs.readdirSync(BUILTIN_PETS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory() && isSafeSegment(d.name))
      .map((d) => d.name)
      .sort((a, b) => {
        const ia = builtinOrder.indexOf(a);
        const ib = builtinOrder.indexOf(b);
        if (ia !== -1 || ib !== -1) {
          return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
        }
        return a.localeCompare(b);
      });
    for (const id of dirs) {
      const pet = loadPetFromDir(path.join(BUILTIN_PETS_DIR, id), id, 'builtin');
      if (pet) result.push(pet);
    }
  }

  if (fs.existsSync(USER_PETS_DIR)) {
    const dirs = fs.readdirSync(USER_PETS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory() && isSafeSegment(d.name))
      .map((d) => d.name)
      .sort();
    for (const id of dirs) {
      const pet = loadPetFromDir(path.join(USER_PETS_DIR, id), id, 'custom');
      if (pet) result.push(pet);
    }
  }

  return result;
}

export function getPetById(petId) {
  const pets = listPets();
  return pets.find((p) => p.id === petId) || pets[0] || null;
}

function validateAndCopyMedia(srcPath, destDir, slotName) {
  const resolved = path.resolve(String(srcPath || ''));
  if (!fs.existsSync(resolved)) {
    throw new Error(`文件不存在：${srcPath}`);
  }
  const st = fs.statSync(resolved);
  if (!st.isFile()) {
    throw new Error(`不是有效文件：${srcPath}`);
  }
  if (st.size > MAX_MEDIA_BYTES) {
    throw new Error(`文件过大（上限 20MB）：${path.basename(resolved)}`);
  }
  const ext = path.extname(resolved).toLowerCase();
  if (!ALLOWED_EXT_MIME[ext]) {
    throw new Error(`不支持的素材格式 (${ext || '无后缀'})，支持 PNG / GIF / WebP / APNG / SVG / JPG / WebM`);
  }
  const destName = `${slotName}${ext}`;
  const destPath = path.join(destDir, destName);
  fs.copyFileSync(resolved, destPath);
  return destName;
}

function makeCustomPetId(name) {
  const ascii = String(name || 'pet')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  const rand = crypto.randomBytes(3).toString('hex');
  return `custom-${ascii || 'pet'}-${rand}`;
}

export function importPetFromFiles({ name, outfit = '', accent = '#6366f1', greeting = '', files = {} } = {}) {
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('请填写桌宠名称');
  if (!files || typeof files !== 'object') throw new Error('请至少选择一张桌宠图片或动画文件');

  const entries = Object.entries(files).filter(([slot, fp]) => ALL_SLOTS.includes(slot) && String(fp || '').trim());
  if (!entries.length) throw new Error('请至少选择一张待机图片（PNG / GIF / WebP / SVG / WebM）');

  const petId = makeCustomPetId(cleanName);
  const destDir = path.join(USER_PETS_DIR, petId);
  fs.mkdirSync(destDir, { recursive: true });

  const posesMap = {};
  try {
    for (const [slot, fp] of entries) {
      posesMap[slot] = validateAndCopyMedia(fp, destDir, slot);
    }
    if (!posesMap.idle) {
      const firstPose = Object.entries(posesMap).find(([k]) => k !== 'avatar') || Object.entries(posesMap)[0];
      if (firstPose) posesMap.idle = firstPose[1];
    }
    const manifest = {
      name: cleanName,
      outfit: String(outfit || '自定义桌宠').trim(),
      accent: normalizeAccent(accent, '#6366f1'),
      greeting: String(greeting || `${cleanName} 来陪你写稿啦！`).trim(),
      poses: posesMap,
      createdAt: new Date().toISOString(),
    };
    atomicWriteFileSync(path.join(destDir, 'pet.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  } catch (err) {
    try { fs.rmSync(destDir, { recursive: true, force: true }); } catch {}
    throw err;
  }

  const pet = loadPetFromDir(destDir, petId, 'custom');
  return { ok: true, pet };
}

export function importPetFromFolder({ folderPath, name = '', outfit = '', accent = '', greeting = '' } = {}) {
  const srcDir = path.resolve(String(folderPath || ''));
  if (!folderPath || !fs.existsSync(srcDir) || !fs.statSync(srcDir).isDirectory()) {
    throw new Error('请选择一个有效的本地桌宠角色文件夹');
  }

  const srcManifest = safeReadJson(path.join(srcDir, 'character.json')) || safeReadJson(path.join(srcDir, 'pet.json')) || {};
  const scanDirs = [srcDir];
  for (const sub of ['webm', 'pic', 'sprites', 'assets']) {
    const subPath = path.join(srcDir, sub);
    if (fs.existsSync(subPath) && fs.statSync(subPath).isDirectory()) {
      scanDirs.push(subPath);
    }
  }

  const candidates = [];
  for (const dir of scanDirs) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!ent.isFile()) continue;
      const ext = path.extname(ent.name).toLowerCase();
      if (!ALLOWED_EXT_MIME[ext]) continue;
      candidates.push({ fileName: ent.name, fullPath: path.join(dir, ent.name) });
    }
  }
  if (!candidates.length) {
    throw new Error('该文件夹中未找到支持的桌宠素材（PNG / GIF / WebP / APNG / SVG / WebM）');
  }

  candidates.sort((a, b) => a.fileName.length - b.fileName.length || a.fileName.localeCompare(b.fileName));
  const matched = {};
  for (const item of candidates) {
    const slot = matchPoseFromFileName(item.fileName);
    if (slot && !matched[slot]) {
      matched[slot] = item.fullPath;
    }
  }
  if (!matched.idle) {
    const first = candidates.find((c) => matchPoseFromFileName(c.fileName) !== 'avatar') || candidates[0];
    matched.idle = first.fullPath;
  }

  const cleanName = String(name || srcManifest.name || path.basename(srcDir)).trim();
  const petId = makeCustomPetId(cleanName);
  const destDir = path.join(USER_PETS_DIR, petId);
  fs.mkdirSync(destDir, { recursive: true });

  const posesMap = {};
  try {
    for (const [slot, fp] of Object.entries(matched)) {
      posesMap[slot] = validateAndCopyMedia(fp, destDir, slot);
    }
    const manifest = {
      name: cleanName,
      outfit: String(outfit || srcManifest.outfit || '导入角色包').trim(),
      accent: normalizeAccent(accent || srcManifest.accent, '#6366f1'),
      greeting: String(greeting || srcManifest.greeting || `${cleanName} 来陪你写稿啦！`).trim(),
      lines: srcManifest.lines || undefined,
      poses: posesMap,
      createdAt: new Date().toISOString(),
    };
    atomicWriteFileSync(path.join(destDir, 'pet.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  } catch (err) {
    try { fs.rmSync(destDir, { recursive: true, force: true }); } catch {}
    throw err;
  }

  const pet = loadPetFromDir(destDir, petId, 'custom');
  return { ok: true, pet, matchedPoses: Object.keys(posesMap) };
}

export function deleteCustomPet(petId) {
  if (!isSafeSegment(petId)) {
    return { ok: false, error: '无效的桌宠 ID' };
  }
  const targetDir = path.resolve(USER_PETS_DIR, petId);
  const rootResolved = path.resolve(USER_PETS_DIR);
  const rel = path.relative(rootResolved, targetDir);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return { ok: false, error: '禁止删除内置或目录外桌宠' };
  }
  if (!fs.existsSync(targetDir)) {
    return { ok: false, error: '未找到该自定义桌宠' };
  }
  fs.rmSync(targetDir, { recursive: true, force: true });
  return { ok: true };
}

export function servePetAsset(req, res, scope, petId, fileName, hdrs = {}) {
  if (scope !== 'builtin' && scope !== 'custom') {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', ...hdrs });
    res.end(JSON.stringify({ error: 'Invalid scope' }));
    return;
  }
  if (!isSafeSegment(petId) || !isSafeSegment(fileName)) {
    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', ...hdrs });
    res.end(JSON.stringify({ error: 'Invalid asset path' }));
    return;
  }
  const ext = path.extname(fileName).toLowerCase();
  const mime = ALLOWED_EXT_MIME[ext];
  if (!mime) {
    res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8', ...hdrs });
    res.end(JSON.stringify({ error: 'Unsupported media type' }));
    return;
  }

  const baseRoot = path.resolve(scope === 'builtin' ? BUILTIN_PETS_DIR : USER_PETS_DIR);
  const fullPath = path.resolve(baseRoot, petId, fileName);
  const rel = path.relative(baseRoot, fullPath);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(fullPath)) {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', ...hdrs });
    res.end(JSON.stringify({ error: 'Asset not found' }));
    return;
  }

  const stat = fs.statSync(fullPath);
  if (!stat.isFile()) {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', ...hdrs });
    res.end(JSON.stringify({ error: 'Asset not found' }));
    return;
  }

  const range = req.headers?.range;
  const commonHeaders = {
    'Content-Type': mime,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
    ...hdrs,
  };

  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(range));
    if (m) {
      const start = m[1] ? Number(m[1]) : 0;
      const end = m[2] ? Math.min(stat.size - 1, Number(m[2])) : stat.size - 1;
      if (start <= end && start < stat.size) {
        res.writeHead(206, {
          ...commonHeaders,
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Content-Length': end - start + 1,
        });
        const rs = fs.createReadStream(fullPath, { start, end });
        res.on('close', () => { if (!rs.destroyed) rs.destroy(); });
        rs.on('error', () => { if (!res.writableEnded) res.end(); });
        rs.pipe(res);
        return;
      }
    }
  }

  res.writeHead(200, {
    ...commonHeaders,
    'Content-Length': stat.size,
  });
  const rs = fs.createReadStream(fullPath);
  res.on('close', () => { if (!rs.destroyed) rs.destroy(); });
  rs.on('error', () => { if (!res.writableEnded) res.end(); });
  rs.pipe(res);
}
