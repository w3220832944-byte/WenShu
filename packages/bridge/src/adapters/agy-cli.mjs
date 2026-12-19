// @updated 2026-12-19
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
// @mod 2026-12-19
import { resolveProxy, buildChildProxyEnv } from '../proxy.mjs';

function killChildTree(child) {
  if (!child || !child.pid) return;
  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
  }
  try { child.kill(); } catch {}
}

// @mod 2026-12-19 Unwrap both JS and EXE .cmd shims to avoid cmd.exe shell injection
function resolveSafeSpawn(resolvedPath, args) {
  if (process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(resolvedPath)) {
    try {
      const cmdDir = path.dirname(resolvedPath);
      const text = fs.readFileSync(resolvedPath, 'utf8');
      const mJs = text.match(/"%dp0%\\([^"]+\.(?:js|mjs|cjs))"/i) || text.match(/%~dp0\\([^\s"]+\.(?:js|mjs|cjs))/i);
      if (mJs) {
        const script = path.resolve(cmdDir, mJs[1]);
        if (fs.existsSync(script)) {
          return { exe: process.execPath, spawnArgs: [script, ...args], useShell: false };
        }
      }
      const mExe = text.match(/"%dp0%\\([^"]+\.exe)"/i) || text.match(/%~dp0\\([^\s"]+\.exe)/i);
      if (mExe) {
        const bin = path.resolve(cmdDir, mExe[1]);
        if (fs.existsSync(bin)) {
          return { exe: bin, spawnArgs: args, useShell: false };
        }
      }
    } catch {}
    return { exe: resolvedPath, spawnArgs: args, useShell: true };
  }
  return { exe: resolvedPath, spawnArgs: args, useShell: false };
}

function findExecutable(cmdName) {
  if (!cmdName) return null;
  if (path.isAbsolute(cmdName) && fs.existsSync(cmdName)) return cmdName;

  const isWin = process.platform === 'win32';
  const exts = isWin ? ['.exe', '.cmd', '.bat', ''] : [''];
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const home = os.homedir();
// @mod 2026-12-18
  const extraDirs = isWin
    ? [
        path.join(process.env.LOCALAPPDATA || '', 'agy', 'bin'),
        path.join(home, '.local', 'bin'),
        path.join(home, '.antigravity', 'bin'),
        path.join(process.env.LOCALAPPDATA || '', 'antigravity', 'bin'),
        path.join(process.env.LOCALAPPDATA || '', 'Programs', 'antigravity', 'bin'),
        path.join(process.env.APPDATA || '', 'npm'),
      ]
    : [path.join(home, '.local', 'bin'), '/usr/local/bin'];

  for (const dir of [...pathDirs, ...extraDirs]) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, cmdName.endsWith(ext) ? cmdName : cmdName + ext);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

export function probeAgyCli(providerCfg) {
  const cmd = providerCfg.command || 'agy';
  const resolved = findExecutable(cmd);
  return {
    available: Boolean(resolved),
    resolvedPath: resolved,
// @mod 2026-12-18
    hint: resolved
      ? `已就绪 (${resolved})`
      : '未检测到 agy CLI。请在 PowerShell 运行：curl.exe -fsSL https://antigravity.google/cli/install.ps1 -o "$env:TEMP\\agy-install.ps1"; powershell -ExecutionPolicy Bypass -File "$env:TEMP\\agy-install.ps1"',
  };
}

// @mod 2026-12-18
function extractStreamEvent(obj) {
  if (!obj || typeof obj !== 'object') return null;

  const cid = obj.conversation_id || obj.step_update?.conversation_id || obj.result?.conversation_id || '';
  if (obj.event === 'init') {
    return { type: 'meta', conversationId: cid };
  }
  // Antigravity CLI stream-json: step_update.text_delta / thought_delta
  if (obj.event === 'step_update' && obj.step_update) {
    const su = obj.step_update;
    if (typeof su.text_delta === 'string' && su.text_delta) {
      return { type: 'delta', text: su.text_delta, conversationId: cid };
    }
    if (typeof su.thought_delta === 'string' && su.thought_delta) {
      return { type: 'status', text: 'Antigravity 正在思考与核对上下文…', conversationId: cid };
    }
  }
  if (obj.event === 'result' && obj.result) {
    return {
      type: 'result',
      conversationId: cid,
      text: typeof obj.result.response === 'string' ? obj.result.response : '',
      error: obj.result.status === 'ERROR' ? obj.result.error || 'Antigravity 执行失败' : '',
      usage: obj.result.usage || null,
    };
  }
  if (typeof obj.text_delta === 'string' && obj.text_delta) {
    return { type: 'delta', text: obj.text_delta, conversationId: cid };
  }
  if (typeof obj.delta === 'string' && obj.delta) {
    return { type: 'delta', text: obj.delta, conversationId: cid };
  }
  if (obj.delta && typeof obj.delta.text === 'string') {
    return { type: 'delta', text: obj.delta.text, conversationId: cid };
  }
  if (typeof obj.response === 'string' && obj.response) {
    return { type: 'final_fallback', text: obj.response, conversationId: cid };
  }
  return null;
}

// @mod 2026-12-18
export async function runAgyCli({
  cfg,
  providerCfg,
  prompts,
  workspaceDir,
  conversationId = '',
  signal,
  onDelta,
  onStatus,
  onMeta,
}) {
  const probe = probeAgyCli(providerCfg);
  if (!probe.available) {
    throw new Error(probe.hint);
  }

  const proxy = await resolveProxy({ cfg, providerCfg });
  if (signal?.aborted) {
    throw new Error('已取消本次改写');
  }
  const childEnv = buildChildProxyEnv(process.env, proxy.url);

// @mod 2026-12-19 Fallback combinedPrompt + safe spawn + pre-abort check + shell length guard
  let promptStr = String(
    prompts?.combinedPrompt || [prompts?.systemPrompt, prompts?.userPrompt].filter(Boolean).join('\n\n---\n\n')
  );
  const probeSpawn = resolveSafeSpawn(probe.resolvedPath, []);
  const winLimit = probeSpawn.useShell ? 7000 : 27500;
  if (process.platform === 'win32' && promptStr.length > winLimit) {
    const headLen = Math.floor(winLimit * 0.75);
    const tailLen = Math.floor(winLimit * 0.22);
    promptStr = `${promptStr.slice(0, headLen)}\n\n...(为适配 Windows 命令行长度已自动压缩中间部分)...\n\n${promptStr.slice(-tailLen)}`;
  }
  if (probeSpawn.useShell) {
    promptStr = promptStr.replace(/\r?\n/g, ' ').replace(/[&|<>^%]/g, ' ');
  }

  const args = ['-p', promptStr, '--output-format', 'stream-json', '--disable-slash-commands'];
  if (conversationId) {
    args.push('--conversation', conversationId);
  }
  if (providerCfg.model) {
    args.push('--model', providerCfg.model);
  }
  if (Array.isArray(providerCfg.extraArgs) && providerCfg.extraArgs.length) {
    args.push(...providerCfg.extraArgs);
  }

  const cwd = workspaceDir && fs.existsSync(workspaceDir) ? workspaceDir : process.cwd();
  onStatus?.(
    conversationId
      ? '正在复用已缓存的 Antigravity 记忆会话…'
      : proxy.url
        ? `正在连接 Antigravity (经代理 ${proxy.url})…`
        : '正在连接 Antigravity (agy CLI)…'
  );

  const { exe, spawnArgs, useShell } = resolveSafeSpawn(probe.resolvedPath, args);
  if (exe !== process.execPath) delete childEnv.ELECTRON_RUN_AS_NODE;

  return new Promise((resolve, reject) => {
    const child = spawn(exe, spawnArgs, {
      cwd,
      env: childEnv,
      windowsHide: true,
      shell: useShell,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const outDec = new StringDecoder('utf8');
    const errDec = new StringDecoder('utf8');
    let stdoutBuf = '';
    let stderrBuf = '';
    let accumulated = '';
    let fallbackFinal = '';
    let resultError = '';
    let resolvedConversationId = conversationId || '';
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };

    const timeoutMs = Number(providerCfg.timeoutMs) || 120000;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        cleanup();
        killChildTree(child);
        reject(new Error(`Antigravity (agy) 执行超时（>${timeoutMs / 1000}s）`));
      }
    }, timeoutMs);

    const onAbort = () => {
      if (!settled) {
        settled = true;
        cleanup();
        killChildTree(child);
        reject(new Error('已取消本次改写'));
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const processLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const parsed = JSON.parse(trimmed);
        const ev = extractStreamEvent(parsed);
        if (ev?.conversationId && ev.conversationId !== resolvedConversationId) {
          resolvedConversationId = ev.conversationId;
          onMeta?.({ conversationId: resolvedConversationId });
        }
        if (ev?.type === 'delta') {
          accumulated += ev.text;
          onDelta(ev.text);
        } else if (ev?.type === 'status') {
          onStatus?.(ev.text);
        } else if (ev?.type === 'result') {
          if (ev.text) fallbackFinal = ev.text;
          if (ev.error) resultError = ev.error;
          onMeta?.({ conversationId: resolvedConversationId, usage: ev.usage });
        } else if (ev?.type === 'final_fallback') {
          fallbackFinal = ev.text;
        }
      } catch {
        if (/^(?:error:|AGY_ERROR:|warning:|20\d\d\/)/i.test(trimmed)) {
          stderrBuf += trimmed + '\n';
          return;
        }
        accumulated += line + '\n';
        onDelta(line + '\n');
      }
    };

    child.stdout.on('data', (chunk) => {
      stdoutBuf += outDec.write(chunk);
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() || '';
      for (const line of lines) processLine(line);
    });

    child.stderr.on('data', (chunk) => {
      stderrBuf += errDec.write(chunk);
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`启动 agy 失败：${err.message}`));
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      stdoutBuf += outDec.end();
      stderrBuf += errDec.end();
      if (stdoutBuf.trim()) processLine(stdoutBuf);

      if (!accumulated && fallbackFinal) {
        accumulated = fallbackFinal;
        onDelta(fallbackFinal);
      }

      if (code !== 0 || resultError) {
        const errMsg = resultError || stderrBuf.trim() || `agy 异常中断（退出码 ${code}）`;
        reject(new Error(errMsg));
        return;
      }
      resolve(accumulated.trim());
    });
  });
}
