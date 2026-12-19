// @updated 2026-12-19
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// @mod 2026-12-19 Isolate ALL test storage (including config.json) in os.tmpdir() BEFORE importing Bridge modules
const TEST_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'wenshu-test-'));
process.env.WENSHU_CONFIG_PATH = path.join(TEST_ROOT, 'config.json');
process.env.WENSHU_DATA_DIR = path.join(TEST_ROOT, 'data');
process.env.WENSHU_CACHE_DIR = path.join(TEST_ROOT, 'cache');
process.env.WENSHU_PROJECTS_DIR = path.join(TEST_ROOT, 'projects');
process.env.WENSHU_PLUGINS_DIR = path.join(TEST_ROOT, 'plugins');

const { syncWatchedDirs } = await import('../src/file-watcher.mjs');

after(() => {
  try { syncWatchedDirs([]); } catch {}
  try { fs.rmSync(TEST_ROOT, { recursive: true, force: true }); } catch {}
});

const { createBridgeServer } = await import('../src/index.mjs');
const { computeDiff } = await import('../src/diff.mjs');
const { countChineseWords } = await import('../src/doc-meta.mjs');
const { parseAuditIssues } = await import('../src/audit-routes.mjs');
const {
  extractOpmlText,
  extractFdxText,
  extractRtfText,
  extractSubtitleText,
  readCreativeDocumentSync,
} = await import('../src/doc-readers.mjs');
const { writeCreativeDocFile } = await import('../src/doc-creator.mjs');
const { checkPaperFormat, autoFixPaperFormat } = await import('../src/paper-format.mjs');
const { getProfile } = await import('../src/profiles.mjs');
const {
  listPlugins,
  savePlugin,
  deletePlugin,
  runPluginOnDoc,
  validatePluginCode,
  executePluginCodeSandboxed,
} = await import('../src/plugin-manager.mjs');
const { extractPluginJson } = await import('../src/plugin-ai.mjs');
const { openOrCreateMirror, commitMirror } = await import('../src/mirror-manager.mjs');
const { rollbackHistoryEntry, deleteHistoryEntry } = await import('../src/edit-history.mjs');
const { testProviderConnection } = await import('../src/provider-test.mjs');
const { resolveContextStatus, handleWarmupStream } = await import('../src/context-routes.mjs');
const { loadConfig } = await import('../src/config.mjs');
const { createProject } = await import('../src/projects.mjs');
const {
  createProjectDocument,
  renameProjectFile,
  importProjectDocs,
  batchRemoveProjectItems,
} = await import('../src/projects-actions.mjs');

test('computeDiff handles Chinese character edits cleanly', () => {
  const ops = computeDiff('他心里觉得非常害怕。', '冷汗浸透脊背，他不敢动弹。');
  assert.ok(ops.some((o) => o.type === 'del'));
  assert.ok(ops.some((o) => o.type === 'add'));
  assert.ok(ops.some((o) => o.type === 'equal' && o.text.includes('他')));
});

test('Bridge HTTP + SSE streaming edit and multi-turn refinement work end-to-end', async () => {
  const server = createBridgeServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.ok(health.providers.agy);
    assert.equal(health.providers.mock.available, true);

    const editRes = await fetch(`${base}/api/edit/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        selectedText: '他心里觉得非常害怕，脚步也开始变得有些颤抖。',
        instruction: '删掉水词',
        provider: 'mock',
        sourceApp: 'notepad',
      }),
    });
    assert.equal(editRes.status, 200);
    const sseText = await editRes.text();
    assert.ok(sseText.includes('event: meta'));
    assert.ok(sseText.includes('event: delta'));
    assert.ok(sseText.includes('event: done'));

    const doneMatch = sseText.match(/event: done\ndata: (.+)\n/);
    assert.ok(doneMatch);
    const donePayload = JSON.parse(doneMatch[1]);
    assert.ok(donePayload.sessionId);
    assert.ok(donePayload.finalText.length > 0);
    assert.notEqual(donePayload.finalText, '他心里觉得非常害怕，脚步也开始变得有些颤抖。');

    const refineRes = await fetch(`${base}/api/edit/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: donePayload.sessionId,
        selectedText: donePayload.originalText,
        instruction: '压迫感拉满',
        provider: 'mock',
        refineFromLatest: true,
      }),
    });
    assert.equal(refineRes.status, 200);
    const sse2 = await refineRes.text();
    const done2 = JSON.parse(sse2.match(/event: done\ndata: (.+)\n/)[1]);
    assert.equal(done2.turnCount, 2);
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('countChineseWords and parseAuditIssues parse accurately', () => {
  const s = countChineseWords('周明盯着水蛭黏液x2，心中已有计较。');
  assert.ok(s.cjkChars >= 14);
  assert.ok(s.wordCount >= 15);
  const md = [
    '### [严重] 标点红线',
    '- 原文：「他笑了——然后转身」',
    '- 问题：出现了禁用破折号',
    '- 建议：改为逗号断句',
  ].join('\n');
  const issues = parseAuditIssues(md);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].severity, 'high');
  assert.equal(issues[0].category, '标点红线');
});

test('Project DMS lifecycle: preview, full-text search, meta, history rollback, templates & unbind', async () => {
  const server = createBridgeServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  const post = (p, b) => fetch(`${base}${p}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b),
  }).then((r) => r.json());

  let createdProjId = '';
  let createdTplId = '';
  let histId = '';
  try {
    const pRes = await post('/api/projects', { name: '__test_dms__', type: 'novel' });
    createdProjId = pRes.project.id;

    const dRes = await post('/api/projects/docs/create', { projectId: createdProjId, title: '测试章' });
    const fp = dRes.document.filePath;
    fs.writeFileSync(fp, '# 第1章 测试章\n\n周明收起十块铁块，抬头望向隧道尽头。', 'utf8');

    const prev = await post('/api/doc/preview', { filePath: fp });
    assert.equal(prev.ok, true);
    assert.ok(prev.stats.wordCount > 10);

    const sr = await post('/api/projects/search', { projectId: createdProjId, query: '十块铁块' });
    assert.equal(sr.results.length, 1);
    assert.equal(sr.results[0].matchCount, 1);

    const metaRes = await post('/api/projects/doc-meta', {
      projectId: createdProjId, filePath: fp, starred: true, status: 'review', addTag: '爽点',
    });
    const doc = metaRes.project.documents.find((d) => d.filePath === fp);
    assert.equal(doc.starred, true);
    assert.equal(doc.status, 'review');
    assert.ok(doc.tags.includes('爽点'));

    const rep = await post('/api/doc/replace', {
      filePath: fp, originalText: '十块铁块', newText: '十二块铁块',
      projectId: createdProjId, instruction: '微调数量', provider: 'mock',
    });
    assert.equal(rep.ok, true);
    assert.ok(rep.historyId);
    histId = rep.historyId;
    assert.ok(fs.readFileSync(fp, 'utf8').includes('十二块铁块'));

    const rb = await post('/api/history/rollback', { historyId: histId });
    assert.equal(rb.ok, true);
    assert.ok(fs.readFileSync(fp, 'utf8').includes('十块铁块'));

    const ub = await post('/api/projects/settings/unbind', { projectId: createdProjId });
    assert.equal(ub.project.settingsDir, '');

    const tpl = await post('/api/templates', { icon: '⚖️', name: '测试合同模板', rolePrompt: '你是法务专家' });
    createdTplId = tpl.template.id;
    assert.ok(tpl.profiles.some((x) => x.id === createdTplId));
  } finally {
    if (createdProjId) await post('/api/projects/delete', { projectId: createdProjId });
    if (createdTplId) await post('/api/templates/delete', { id: createdTplId });
    if (histId) await post('/api/history/delete', { historyId: histId });
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Safe mirror editing keeps original untouched until confirmed commit', async () => {
  const server = createBridgeServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  const post = (p, b) => fetch(`${base}${p}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b),
  }).then((r) => r.json());

  let projId = '';
  try {
    const pRes = await post('/api/projects', { name: '__test_mirror__', type: 'novel' });
    projId = pRes.project.id;
    const dRes = await post('/api/projects/docs/create', { projectId: projId, title: '镜像测试' });
    const origPath = dRes.document.filePath;
    fs.writeFileSync(origPath, '# 第1章\n\n原稿里的第一句话。', 'utf8');

    const opened = await post('/api/mirrors/open', { projectId: projId, originPath: origPath });
    assert.ok(opened.mirror.mirrorPath.includes('[镜像]_'));

    const rep = await post('/api/doc/replace', {
      filePath: opened.mirror.mirrorPath,
      originalText: '原稿里的第一句话。',
      newText: '镜像里改好的新版句子。',
      instruction: '镜像测试改写',
      provider: 'mock',
    });
    assert.equal(rep.ok, true);
    assert.equal(rep.isMirror, true);
    assert.ok(fs.readFileSync(origPath, 'utf8').includes('原稿里的第一句话。'));
    assert.ok(fs.readFileSync(opened.mirror.mirrorPath, 'utf8').includes('镜像里改好的新版句子。'));

    const diffRes = await post('/api/mirrors/diff', { mirrorId: opened.mirror.id });
    assert.equal(diffRes.ok, true);
    assert.equal(diffRes.changed, true);

    const committed = await post('/api/mirrors/commit', { mirrorId: opened.mirror.id });
    assert.equal(committed.ok, true);
    assert.ok(fs.readFileSync(origPath, 'utf8').includes('镜像里改好的新版句子。'));
    assert.equal(fs.existsSync(opened.mirror.mirrorPath), false);
  } finally {
    if (projId) await post('/api/projects/delete', { projectId: projId });
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Universal creative document readers and pure-JS DOCX creator work cleanly', () => {
  const opml = '<opml><body><outline text="第一卷"><outline text="开端" _note="氯气伏笔"/></outline></body></opml>';
  assert.ok(extractOpmlText(opml).includes('第一卷'));
  assert.ok(extractOpmlText(opml).includes('氯气伏笔'));

  const fdx = '<FinalDraft><Content><Paragraph><Text>周明推开铁门。</Text></Paragraph></Content></FinalDraft>';
  assert.equal(extractFdxText(fdx), '周明推开铁门。');

  const rtf = '{\\rtf1\\ansi {\\u21608?\\u26126?}\\par hello}';
  assert.ok(extractRtfText(rtf).includes('周明'));

  const srt = '1\n00:00:01,000 --> 00:00:03,000\n第一句台词\n\n2\n00:00:04,000 --> 00:00:06,000\n第二句台词';
  assert.equal(extractSubtitleText(srt, '.srt'), '第一句台词\n第二句台词');

  const tmpDocx = path.join(TEST_ROOT, 'pure-js-word.docx');
  writeCreativeDocFile(tmpDocx, '第十二章 真Word测试', '.docx');
  assert.equal(fs.existsSync(tmpDocx), true);
  const extracted = readCreativeDocumentSync(tmpDocx);
  assert.ok(extracted && extracted.includes('第十二章 真Word测试'));
});

test('Paper mode presets, GB/T 7714 format check and safe mirror auto-fix work cleanly', async () => {
  const prof = getProfile('paper');
  assert.equal(prof.id, 'paper');
  assert.ok(prof.presets.some((p) => p.label.includes('降重')));
  assert.ok(prof.presets.some((p) => p.label.includes('AIGC')));

  const tmpPaper = path.join(TEST_ROOT, 'paper-sample.md');
  const sample = [
    '# 基于深度学习的城市管网监测研究',
    '## 摘要',
    '综上所述，值得注意的是本文研究了准确率提升30~50%的方法,效果显著。',
    '**关键词**：深度学习；监测',
    '## 1 引言',
    '本研究参考了已有工作[1][2]，并且我觉得结果很好。\u200B',
    '## 参考文献',
    '[1] 张三，李四。一种监测方法。计算机学报，2024。',
  ].join('\n');
  fs.writeFileSync(tmpPaper, sample, 'utf8');

  const rep = await checkPaperFormat(tmpPaper);
  assert.equal(rep.ok, true);
  assert.ok(rep.issues.some((i) => i.category.includes('引用缺失')));
  assert.ok(rep.issues.some((i) => i.category.includes('类型标识')));
  assert.ok(rep.issues.some((i) => i.category.includes('零宽字符')));
  assert.ok(rep.issues.some((i) => i.category.includes('AIGC')));

  const fixed = await autoFixPaperFormat({ projectId: '', filePath: tmpPaper });
  assert.equal(fixed.ok, true);
  assert.equal(fixed.changed, true);
  assert.ok(fs.readFileSync(tmpPaper, 'utf8').includes('\u200B'));
  const mirContent = fs.readFileSync(fixed.mirror.mirrorPath, 'utf8');
  assert.equal(mirContent.includes('\u200B'), false);
  assert.ok(mirContent.includes('30%~50%'));
  assert.ok(mirContent.includes('方法，效果'));
  assert.ok(mirContent.includes('张三, 李四. '));
});

test('Plugin system: builtins, sandbox audit/transform into mirror, preset injection & AI JSON parse', async () => {
  const builtins = listPlugins();
  assert.ok(builtins.length >= 3);
  assert.ok(builtins.some((p) => p.id === 'novel-punct-cleaner'));

  const parsed = extractPluginJson('```json\n{"id":"demo-ai-pl","name":"演示插件","code":"function audit(t){return {score:99,summary:\\"ok\\",issues:[]};}"}\n```');
  assert.equal(parsed.id, 'demo-ai-pl');

  const tmpDoc = path.join(TEST_ROOT, 'plugin-doc.md');
  fs.writeFileSync(tmpDoc, '他说"你好"——然后走了。', 'utf8');
  let customId = '';
  try {
    const saved = savePlugin({
      id: '__test_custom_plugin__',
      name: '测试自定义插件',
      icon: '🧪',
      modes: ['novel'],
      overlayPresets: [{ label: '测试注入按钮', instruction: '测试改写' }],
      code: 'function transform(t){ return { text: t.replace(/——/g, "，"), summary: "去破折号" }; }',
    });
    customId = saved.id;
    assert.ok(getProfile('novel').presets.some((x) => x.label === '测试注入按钮'));

    const runRes = await runPluginOnDoc({ pluginId: customId, filePath: tmpDoc, action: 'transform' });
    assert.equal(runRes.ok, true);
    assert.equal(runRes.changed, true);
    assert.ok(fs.readFileSync(tmpDoc, 'utf8').includes('——'));
    assert.ok(fs.readFileSync(runRes.mirror.mirrorPath, 'utf8').includes('，然后走了'));
  } finally {
    if (customId) deletePlugin(customId);
  }
});

test('Cursor Creation Mode: empty selectedText triggers create action and supports follow-up refinement', async () => {
  const srv = createBridgeServer();
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/edit/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        selectedText: '',
        instruction: '这里补一段推开书房木门的环境描写',
        provider: 'mock',
        useContext: false,
      }),
    });
    assert.equal(res.status, 200);
    const raw = await res.text();
    assert.ok(raw.includes('"action":"create"'));
    const done = JSON.parse(raw.match(/event: done\ndata: (.+)\n/)[1]);
    assert.ok(done.finalText.length > 10);
    assert.equal(done.turnCount, 1);

    const res2 = await fetch(`http://127.0.0.1:${port}/api/edit/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: done.sessionId,
        selectedText: '',
        instruction: '节奏更压迫更短促',
        provider: 'mock',
        useContext: false,
        refineFromLatest: true,
      }),
    });
    assert.equal(res2.status, 200);
    const done2 = JSON.parse((await res2.text()).match(/event: done\ndata: (.+)\n/)[1]);
    assert.equal(done2.turnCount, 2);

    const gpRes = await fetch(`http://127.0.0.1:${port}/api/prompts/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectName: '暗网推理口播',
        projectType: 'script',
        description: '悬疑推理短视频口播，短句快节奏、结尾留反转钩子',
        provider: 'mock',
      }),
    });
    assert.equal(gpRes.status, 200);
    const gpJson = JSON.parse((await gpRes.text()).match(/event: done\ndata: (.+)\n/)[1]);
    assert.ok(gpJson.prompt.includes('悬疑推理短视频口播'));
  } finally {
    await new Promise((r) => srv.close(r));
  }
});

// @mod 2026-12-19 Round-2 comprehensive security, regression & bug-fix test suite
test('Security & CORS regressions: Host block, Origin block, Token auth, CORS on all routes, VM sandbox cannot escape', async () => {
  const prevTok = process.env.WENSHU_BRIDGE_TOKEN;
  process.env.WENSHU_BRIDGE_TOKEN = 'test-secret-token-123';
  const srv = createBridgeServer();
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  try {
    // 1. External Origin blocked with 403
    const evilOrigin = await fetch(`http://127.0.0.1:${port}/api/config`, {
      headers: { Origin: 'https://evil.example.com', 'X-Wenshu-Token': 'test-secret-token-123' },
    });
    assert.equal(evilOrigin.status, 403);

    // 2. Missing/wrong BRIDGE_TOKEN blocked with 401
    const noTok = await fetch(`http://127.0.0.1:${port}/api/config`);
    assert.equal(noTok.status, 401);

    // 3. Valid token + allowed Origin returns ACAO header on ALL core routes (fixes 22-route CORS regression!)
    const okCfg = await fetch(`http://127.0.0.1:${port}/api/config`, {
      headers: { Origin: 'http://localhost:5173', 'X-Wenshu-Token': 'test-secret-token-123' },
    });
    assert.equal(okCfg.status, 200);
    assert.equal(okCfg.headers.get('access-control-allow-origin'), 'http://localhost:5173');

    const okProj = await fetch(`http://127.0.0.1:${port}/api/projects`, {
      headers: { Origin: 'null', 'User-Agent': 'Mozilla/5.0 Electron/35.7.5', 'X-Wenshu-Token': 'test-secret-token-123' },
    });
    assert.equal(okProj.status, 200);
    assert.equal(okProj.headers.get('access-control-allow-origin'), 'null');

    // 4. DNS rebinding Host header blocked with 403
    const http = await import('node:http');
    const badHostStatus = await new Promise((resolve, reject) => {
      const req = http.request({
        hostname: '127.0.0.1',
        port,
        path: '/api/health',
        headers: { Host: 'evil-rebind.example.com:18923' },
      }, (res) => { res.resume(); resolve(res.statusCode); });
      req.on('error', reject);
      req.end();
    });
    assert.equal(badHostStatus, 403);
  } finally {
    if (prevTok === undefined) delete process.env.WENSHU_BRIDGE_TOKEN;
    else process.env.WENSHU_BRIDGE_TOKEN = prevTok;
    await new Promise((r) => srv.close(r));
  }

  // 5. Plugin VM sandbox blocks BOTH static keywords AND obfuscated constructor escape!
  const badStatic = validatePluginCode('function audit(t){ return Object.constructor("return process")(); }');
  assert.equal(badStatic.ok, false);

  const obfuscatedEscape = 'function audit(text, ctx){ const c="con"+"structor"; return { summary: String(ctx[c][c]("return pro"+"cess")().pid) }; }';
  assert.throws(
    () => executePluginCodeSandboxed(obfuscatedEscape, { text: 'hi', ctx: { fileName: 'a.md', ext: '.md' }, modeToRun: 'audit' }),
    /Code generation from strings disallowed/i
  );
});

test('Round-2 bug regressions: binary rollback, Word GBK RTF, provider-test apiKey, ext traversal, dotted rename, batch remove, punct HR & mirror warmup', async () => {
  // 1. Binary file mirror commit + rollback preserves exact raw bytes
  const tmpBin = path.join(TEST_ROOT, 'bin-test.bin');
  const origBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xff, 0xfe, 0x80, 0x99, 0x00, 0x42]);
  const modBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xaa, 0xbb, 0xcc, 0xdd, 0x00, 0x99]);
  fs.writeFileSync(tmpBin, origBytes);
  const { mirror } = openOrCreateMirror({ projectId: '', originPath: tmpBin });
  fs.writeFileSync(mirror.mirrorPath, modBytes);
  const cm = commitMirror(mirror.id);
  assert.equal(cm.ok, true);
  assert.equal(fs.readFileSync(tmpBin).equals(modBytes), true);
  const rb = rollbackHistoryEntry(cm.historyId);
  assert.equal(rb.ok, true);
  assert.equal(fs.readFileSync(tmpBin).equals(origBytes), true);
  deleteHistoryEntry(cm.historyId);

  // 2. Word GBK RTF with \fonttbl and \uc2 decodes cleanly without font names or \uFFFD mojibake
  const rtfPlain = "{\\rtf1\\ansi\\ansicpg936 \\'d6\\'d0\\'ce\\'c4\\'b2\\'e2\\'ca\\'d4}";
  assert.equal(extractRtfText(rtfPlain), '中文测试');
  const wordRtf = "{\\rtf1\\ansi\\ansicpg936{\\fonttbl{\\f0 SimSun;}}\\uc2\\u21608\\'d6\\'d0\\u26126\\'c3\\'f7}";
  assert.equal(extractRtfText(wordRtf), '周明');

  // 3. provider-test does NOT wipe saved apiKey when override has empty apiKey: ''
  const fakeCfg = {
    defaultProvider: 'openai',
    providers: {
      openai: { type: 'openai-api', label: 'OpenAI', baseUrl: 'http://127.0.0.1:1', apiKey: 'sk-saved-key', model: 'gpt-4o-mini' },
    },
  };
  const ptRes = await testProviderConnection({
    providerId: 'openai',
    cfg: fakeCfg,
    override: { model: 'gpt-4o-mini', baseUrl: 'http://127.0.0.1:1', apiKey: '' },
  });
  // Must NOT fail with "未就绪：请配置 API Key"; instead it tries to connect using saved key
  assert.equal(ptRes.message.includes('未就绪'), false);

  // 4. createProjectDocument rejects ext path traversal
  const proj = createProject({ name: '安全测试项目', type: 'article' });
  assert.throws(
    () => createProjectDocument({ projectId: proj.id, title: 'test', ext: '/../../../evil.cmd' }),
    /非法|越界/
  );

  // 5. renameProjectFile preserves .md on dotted titles like "v1.2 草稿"
  const created = createProjectDocument({ projectId: proj.id, title: '初始稿', ext: '.md' });
  const renamed = renameProjectFile({ projectId: proj.id, filePath: created.document.filePath, newBaseName: 'v1.2 草稿' });
  assert.equal(path.basename(renamed.newPath), 'v1.2 草稿.md');

  // 6. batchRemoveProjectItems does NOT pollute hiddenFiles for external docs
  const extDoc = path.join(TEST_ROOT, 'external-note.md');
  fs.writeFileSync(extDoc, '# 外部笔记', 'utf8');
  importProjectDocs({ projectId: proj.id, filePaths: [extDoc] });
  const afterBatch = batchRemoveProjectItems({ projectId: proj.id, kind: 'doc', filePaths: [extDoc] });
  assert.equal((afterBatch.hiddenFiles || []).some((x) => x.toLowerCase() === extDoc.toLowerCase()), false);

  // 7. novel-punct-cleaner preserves YAML frontmatter & cleans scenes between Markdown horizontal rules ---
  const punctDoc = path.join(TEST_ROOT, 'hr-test.md');
  fs.writeFileSync(punctDoc, '---\ntitle: "keep"\n---\n\n第一段——测试。\n\n---\n\n第二段——"说话"。\n\n---\n\n第三段——收尾。', 'utf8');
  const punctRes = await runPluginOnDoc({ pluginId: 'novel-punct-cleaner', filePath: punctDoc, action: 'transform' });
  assert.equal(punctRes.ok, true);
  assert.equal(punctRes.changed, true);
  const cleaned = fs.readFileSync(punctRes.mirror.mirrorPath, 'utf8');
  assert.ok(cleaned.includes('title: "keep"'));
  assert.ok(cleaned.includes('第二段，“说话”。'));

  // 8. Mirror warmup stores mirror fingerprint and resolveContextStatus does NOT falsely mark it stale
  const mirDoc = path.join(TEST_ROOT, 'mirror-warm.md');
  fs.writeFileSync(mirDoc, '# 原稿\n\n原始正文内容。', 'utf8');
  const { mirror: m2 } = openOrCreateMirror({ projectId: proj.id, originPath: mirDoc });
  fs.writeFileSync(m2.mirrorPath, '# 原稿\n\n镜像里改写后的全新正文内容。', 'utf8');
  const fakeRes = {
    writableEnded: false,
    writeHead() {},
    write() {},
    end() { this.writableEnded = true; },
    on() {},
  };
  await handleWarmupStream({
    req: { headers: {} },
    res: fakeRes,
    body: { projectId: proj.id, mode: 'article', docPath: m2.mirrorPath, provider: 'mock' },
    cfg: loadConfig(),
    writeSse: () => {},
  });
  const st = resolveContextStatus({ projectId: proj.id, mode: 'article', docPath: m2.mirrorPath, force: true }, loadConfig());
  assert.equal(st.cached, true);
  assert.equal(st.stale, false);
});

// @mod 2026-12-19 Automated tests for AI Desktop Pet manager, built-in CrossPet assets, custom file/folder import, config & asset security
test('Desktop Pet API: built-ins, custom file/folder import, asset streaming, traversal guard & config sync', async () => {
  const server = createBridgeServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  const reqJson = (p, method = 'GET', body = null) => fetch(`${base}${p}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, data: await r.json() }));

  try {
    // 1. Built-in 4 CrossPet characters exist with multiple poses
    const listRes = await reqJson('/api/pets');
    assert.equal(listRes.status, 200);
    const ids = listRes.data.pets.map((p) => p.id);
    assert.ok(ids.includes('deepseek'));
    assert.ok(ids.includes('gemini'));
    assert.ok(ids.includes('claude'));
    assert.ok(ids.includes('gpt'));
    const ds = listRes.data.pets.find((p) => p.id === 'deepseek');
    assert.ok(ds.poseCount >= 8);
    assert.ok(ds.poses.idle?.url);
    assert.ok(ds.poses.writing?.url);
    assert.equal(ds.sourceRepo?.repo, 'lokicorvus/crosspet');
    assert.equal(ds.sourceRepo?.url, 'https://github.com/lokicorvus/crosspet');
    assert.ok(Array.isArray(listRes.data.credits));
    assert.ok(listRes.data.credits.some((c) => c.repo === 'lokicorvus/crosspet' && c.primary === true));
    assert.ok(listRes.data.credits.some((c) => c.repo === 'PC2005-cloud/dsh-pet'));

    // 2. Built-in asset serves with correct MIME & Range support
    const assetRes = await fetch(`${base}${ds.poses.idle.url}`);
    assert.equal(assetRes.status, 200);
    assert.equal(assetRes.headers.get('content-type'), 'image/webp');
    assert.ok((await assetRes.arrayBuffer()).byteLength > 100);
    const rangeRes = await fetch(`${base}${ds.poses.idle.url}`, { headers: { Range: 'bytes=0-31' } });
    assert.equal(rangeRes.status, 206);
    assert.equal((await rangeRes.arrayBuffer()).byteLength, 32);

    // 3. Traversal and non-media extensions are strictly rejected
    const badExt = await fetch(`${base}/api/pets/asset/builtin/deepseek/character.json`);
    assert.equal(badExt.status, 403);
    await badExt.text();
    const badPath = await fetch(`${base}/api/pets/asset/builtin/..%2F..%2Fconfig/idle.webp`);
    assert.equal(badPath.status, 400);
    await badPath.text();

    // 4. Import custom pet from single/multiple files
    const tmpSvgIdle = path.join(TEST_ROOT, 'cat-idle.svg');
    const tmpSvgBusy = path.join(TEST_ROOT, 'cat-busy.svg');
    fs.writeFileSync(tmpSvgIdle, '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="24" fill="#8b5cf6"/></svg>', 'utf8');
    fs.writeFileSync(tmpSvgBusy, '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#3b5bb5"/></svg>', 'utf8');
    const impFiles = await reqJson('/api/pets/import-files', 'POST', {
      name: '小紫猫测试',
      accent: '#8b5cf6',
      greeting: '喵呜！测试就绪~',
      files: { idle: tmpSvgIdle, writing: tmpSvgBusy },
    });
    assert.equal(impFiles.status, 200);
    assert.equal(impFiles.data.ok, true);
    const customId1 = impFiles.data.pet.id;
    assert.equal(impFiles.data.pet.builtin, false);
    assert.ok(impFiles.data.pet.poses.idle?.url);
    assert.ok(impFiles.data.pet.poses.writing?.url);
    const customAsset = await fetch(`${base}${impFiles.data.pet.poses.idle.url}`);
    assert.equal(customAsset.status, 200);
    assert.equal(customAsset.headers.get('content-type'), 'image/svg+xml');
    assert.ok((await customAsset.text()).includes('#8b5cf6'));

    // 5. Import custom pet from CrossPet-style / Chinese-named folder
    const folderDir = path.join(TEST_ROOT, 'custom-pack-folder');
    fs.mkdirSync(folderDir, { recursive: true });
    fs.writeFileSync(path.join(folderDir, 'character.json'), JSON.stringify({
      name: '测试蓝鲸包',
      outfit: '测试女仆装',
      accent: '#3b82f6',
      greeting: '蓝鲸包来啦！',
    }), 'utf8');
    fs.writeFileSync(path.join(folderDir, '待机呼吸.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>', 'utf8');
    fs.writeFileSync(path.join(folderDir, 'thinking.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>', 'utf8');
    fs.writeFileSync(path.join(folderDir, '忙碌写字.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>', 'utf8');
    fs.writeFileSync(path.join(folderDir, 'happy-2.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>', 'utf8');
    const impFolder = await reqJson('/api/pets/import-folder', 'POST', { folderPath: folderDir });
    assert.equal(impFolder.status, 200);
    assert.equal(impFolder.data.ok, true);
    assert.equal(impFolder.data.pet.name, '测试蓝鲸包');
    assert.ok(impFolder.data.matchedPoses.includes('idle'));
    assert.ok(impFolder.data.matchedPoses.includes('thinking'));
    assert.ok(impFolder.data.matchedPoses.includes('writing'));
    assert.ok(impFolder.data.matchedPoses.includes('happy'));
    const customId2 = impFolder.data.pet.id;

    // 6. Config saves & sanitizes overlayStyle + pet preferences including custom bubble dimensions
    const putCfg = await reqJson('/api/config', 'PUT', {
      overlayStyle: 'pet',
      activePetId: customId1,
      petSize: 168,
      petBubbleWidth: 520,
      petBubbleHeight: 610,
      petAutoSwitchByProvider: true,
    });
    assert.equal(putCfg.status, 200);
    assert.equal(putCfg.data.config.overlayStyle, 'pet');
    assert.equal(putCfg.data.config.activePetId, customId1);
    assert.equal(putCfg.data.config.petSize, 168);
    assert.equal(putCfg.data.config.petBubbleWidth, 520);
    assert.equal(putCfg.data.config.petBubbleHeight, 610);
    assert.equal(putCfg.data.config.petAutoSwitchByProvider, true);

    // 7. Built-in pet cannot be deleted; custom pets can be deleted cleanly
    const delBuiltin = await reqJson('/api/pets/delete', 'POST', { id: 'deepseek' });
    assert.equal(delBuiltin.status, 400);
    const del1 = await reqJson('/api/pets/delete', 'POST', { id: customId1 });
    assert.equal(del1.status, 200);
    assert.equal(del1.data.ok, true);
    const del2 = await reqJson('/api/pets/delete', 'POST', { id: customId2 });
    assert.equal(del2.status, 200);
    assert.equal(del2.data.ok, true);
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});
