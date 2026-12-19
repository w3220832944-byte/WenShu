// @updated 2026-12-19
import fs from 'node:fs';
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
function unwrapCmdShim(resolvedPath, args) {
  if (process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(resolvedPath)) {
    try {
      const cmdDir = path.dirname(resolvedPath);
      const text = fs.readFileSync(resolvedPath, 'utf8');
      const mJs = text.match(/"%dp0%\\([^"]+\.(?:js|mjs|cjs))"/i) || text.match(/%~dp0\\([^\s"]+\.(?:js|mjs|cjs))/i);
      if (mJs) {
        const script = path.resolve(cmdDir, mJs[1]);
        if (fs.existsSync(script)) return { exe: process.execPath, spawnArgs: [script, ...args], useShell: false };
      }
      const mExe = text.match(/"%dp0%\\([^"]+\.exe)"/i) || text.match(/%~dp0\\([^\s"]+\.exe)/i);
      if (mExe) {
        const bin = path.resolve(cmdDir, mExe[1]);
        if (fs.existsSync(bin)) return { exe: bin, spawnArgs: args, useShell: false };
      }
    } catch {}
    return { exe: resolvedPath, spawnArgs: args, useShell: true };
  }
  return { exe: resolvedPath, spawnArgs: args, useShell: false };
}

function resolveCmd(cmdName) {
  if (!cmdName) return null;
  if (path.isAbsolute(cmdName) && fs.existsSync(cmdName)) return cmdName;
  const isWin = process.platform === 'win32';
  const exts = isWin ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const dir of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const candidate = path.join(dir, cmdName.endsWith(ext) ? cmdName : cmdName + ext);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

export function probeGenericCli(providerCfg) {
  const resolved = resolveCmd(providerCfg.command);
  return {
    available: Boolean(resolved),
    resolvedPath: resolved,
    hint: resolved ? `已就绪 (${resolved})` : `未在 PATH 中找到命令：${providerCfg.command}`,
  };
}

function extractGenericJsonDelta(obj) {
  if (!obj || typeof obj !== 'object') return '';
  if (typeof obj.delta === 'string') return obj.delta;
  if (obj.delta && typeof obj.delta.text === 'string') return obj.delta.text;
  if (obj.event === 'content_block_delta' && obj.delta?.text) return obj.delta.text;
  if (obj.type === 'assistant' && Array.isArray(obj.message?.content)) {
    return obj.message.content.map((c) => c.text || '').join('');
  }
  if (typeof obj.text_delta === 'string') return obj.text_delta;
  if (typeof obj.result === 'string') return obj.result;
  return '';
}

// @mod 2026-12-18
export async function runGenericCli({
  cfg,
  providerCfg,
  prompts,
  workspaceDir,
  signal,
  onDelta,
  onStatus,
}) {
  const probe = probeGenericCli(providerCfg);
  if (!probe.available) throw new Error(probe.hint);

  const proxy = await resolveProxy({ cfg, providerCfg });
  if (signal?.aborted) {
    throw new Error('已取消本次改写');
  }
  const childEnv = buildChildProxyEnv(process.env, proxy.url);

// @mod 2026-12-19 Fallback combinedPrompt, pre-abort check, shell length guard, safe replacement fn
  let promptStr = String(
    prompts?.combinedPrompt || [prompts?.systemPrompt, prompts?.userPrompt].filter(Boolean).join('\n\n---\n\n')
  );
  const probeSpawn = unwrapCmdShim(probe.resolvedPath, []);
  const winLimit = probeSpawn.useShell ? 7000 : 27500;
  if (process.platform === 'win32' && promptStr.length > winLimit) {
    const headLen = Math.floor(winLimit * 0.75);
    const tailLen = Math.floor(winLimit * 0.22);
    promptStr = `${promptStr.slice(0, headLen)}\n\n...(已自动压缩中间部分)...\n\n${promptStr.slice(-tailLen)}`;
  }
  if (probeSpawn.useShell) {
    promptStr = promptStr.replace(/\r?\n/g, ' ').replace(/[&|<>^%]/g, ' ');
  }

  const templateArgs = Array.isArray(providerCfg.args) ? providerCfg.args : ['{prompt}'];
  const args = templateArgs.map((a) =>
    a === '{prompt}' ? promptStr : String(a).replace('{prompt}', () => promptStr)
  );
  const streamFormat = providerCfg.streamFormat || 'text';
  const cwd = workspaceDir && fs.existsSync(workspaceDir) ? workspaceDir : process.cwd();
  const { exe, spawnArgs, useShell } = unwrapCmdShim(probe.resolvedPath, args);
  if (exe !== process.execPath) delete childEnv.ELECTRON_RUN_AS_NODE;

  onStatus?.(`正在调用 ${providerCfg.label || providerCfg.command}…`);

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
        reject(new Error(`${providerCfg.command} 执行超时`));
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

    const consumeJsonLine = (line) => {
      const t = line.trim();
      if (!t) return;
      try {
        const delta = extractGenericJsonDelta(JSON.parse(t));
        if (delta) {
          accumulated += delta;
          onDelta(delta);
        }
      } catch {}
    };

    child.stdout.on('data', (chunk) => {
      const text = outDec.write(chunk);
      if (streamFormat === 'stream-json') {
        stdoutBuf += text;
        const lines = stdoutBuf.split(/\r?\n/);
        stdoutBuf = lines.pop() || '';
        for (const line of lines) consumeJsonLine(line);
      } else {
        accumulated += text;
        onDelta(text);
      }
    });

    child.stderr.on('data', (c) => { stderrBuf += errDec.write(c); });
    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(err);
      }
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      const tailOut = outDec.end();
      stderrBuf += errDec.end();
      if (streamFormat === 'stream-json') {
        stdoutBuf += tailOut;
        if (stdoutBuf.trim()) consumeJsonLine(stdoutBuf);
      } else if (tailOut) {
        accumulated += tailOut;
        onDelta(tailOut);
      }
      if (code !== 0) {
        reject(new Error(stderrBuf.trim() || `${providerCfg.command} 异常中断（退出码 ${code}）`));
        return;
      }
      resolve(accumulated.trim());
    });
  });
}
