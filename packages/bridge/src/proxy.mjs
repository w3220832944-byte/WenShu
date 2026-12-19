// @updated 2026-12-19
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import tls from 'node:tls';
import { execFileSync } from 'node:child_process';

function normalizeProxyUrl(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /^(none|direct|off|false)$/i.test(trimmed)) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

function probeTcp(host, port, timeoutMs = 200) {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port });
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(timeoutMs, () => finish(false));
    sock.once('connect', () => finish(true));
    sock.once('error', () => finish(false));
  });
}

function readAgyProxyPort() {
  const yamlPath = path.join(os.homedir(), '.gemini', 'antigravity', 'sidecar_data', 'agy-proxy', 'mihomo_agy.yaml');
  try {
    if (fs.existsSync(yamlPath)) {
      const content = fs.readFileSync(yamlPath, 'utf8');
      const m = content.match(/^\s*mixed-port\s*:\s*(\d+)/m);
      if (m) return Number(m[1]);
    }
  } catch {
    // Ignore unreadable config
  }
  return 17890;
}

function readWindowsSystemProxy() {
  if (process.platform !== 'win32') return null;
  try {
    const out = execFileSync(
      'reg.exe',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
      { encoding: 'utf8', windowsHide: true, timeout: 1500 }
    );
    const enabled = /ProxyEnable\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(out);
    if (!enabled || parseInt(enabled[1], 16) === 0) return null;
    const srv = /ProxyServer\s+REG_SZ\s+([^\r\n]+)/i.exec(out);
    if (!srv) return null;
    let val = srv[1].trim();
    if (val.includes('=')) {
      const httpsPart = val.split(';').find((p) => /^https=/i.test(p.trim()));
      const httpPart = val.split(';').find((p) => /^http=/i.test(p.trim()));
      const picked = httpsPart || httpPart || val.split(';')[0];
      val = picked.replace(/^[a-z]+=/i, '').trim();
    }
    return normalizeProxyUrl(val);
  } catch {
    return null;
  }
}

async function isProxyReachable(proxyUrl) {
  try {
    const u = new URL(proxyUrl);
    const port = Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
    return await probeTcp(u.hostname, port, 200);
  } catch {
    return false;
  }
}

export async function resolveProxy({ cfg, providerCfg } = {}) {
  const explicit = providerCfg?.proxy ?? cfg?.proxy;
  if (typeof explicit === 'string' && explicit.trim()) {
    const url = normalizeProxyUrl(explicit);
    return { url, source: url ? 'config' : 'disabled' };
  }

  const envProxy = normalizeProxyUrl(
    process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy
  );
  if (envProxy && (await isProxyReachable(envProxy))) {
    return { url: envProxy, source: 'env' };
  }

  const agyPort = readAgyProxyPort();
  if (agyPort && (await probeTcp('127.0.0.1', agyPort, 200))) {
    return { url: `http://127.0.0.1:${agyPort}`, source: 'agy-proxy' };
  }

  const winProxy = readWindowsSystemProxy();
  if (winProxy && (await isProxyReachable(winProxy))) {
    return { url: winProxy, source: 'windows-system' };
  }

  return { url: null, source: 'none' };
}

export function buildChildProxyEnv(baseEnv, proxyUrl) {
  const env = { ...baseEnv };
  if (!proxyUrl) return env;
  env.HTTP_PROXY = proxyUrl;
  env.HTTPS_PROXY = proxyUrl;
  env.ALL_PROXY = proxyUrl;
  env.http_proxy = proxyUrl;
  env.https_proxy = proxyUrl;
  env.NO_PROXY = env.NO_PROXY || '127.0.0.1,localhost,::1';
  env.no_proxy = env.no_proxy || env.NO_PROXY;
  return env;
}

// @mod 2026-12-19 Zero-dependency HTTP/HTTPS proxy-aware fetch for OpenAI-compatible APIs
function isLoopbackHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
}

function wrapNodeIncomingMessage(res, signal) {
  if (signal) {
    const onStreamAbort = () => { try { res.destroy(); } catch {} };
    if (signal.aborted) onStreamAbort();
    else {
      signal.addEventListener('abort', onStreamAbort, { once: true });
      res.once('close', () => signal.removeEventListener('abort', onStreamAbort));
    }
  }
  const webBody = Readable.toWeb(res);
  const status = res.statusCode || 0;
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: res.headers,
    body: webBody,
    async text() {
      const chunks = [];
      for await (const chunk of res) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return Buffer.concat(chunks).toString('utf8');
    },
    async json() {
      return JSON.parse(await this.text());
    },
  };
}

export async function fetchWithProxy(targetUrl, options = {}, proxyUrl = null) {
  const u = new URL(targetUrl);
  if (!proxyUrl || isLoopbackHost(u.hostname) || !/^https?:\/\//i.test(proxyUrl)) {
    return fetch(targetUrl, options);
  }
  const p = new URL(proxyUrl);
  const proxyPort = Number(p.port) || (p.protocol === 'https:' ? 443 : 80);
  const proxyAuth = p.username
    ? `Basic ${Buffer.from(`${decodeURIComponent(p.username)}:${decodeURIComponent(p.password)}`).toString('base64')}`
    : '';
  const { method = 'GET', headers = {}, body = null, signal } = options;
  if (signal?.aborted) {
    throw signal.reason || Object.assign(new Error('Aborted'), { name: 'AbortError' });
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let activeReq = null;
    let activeSock = null;
    const done = (fn, val) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      fn(val);
    };
    const onAbort = () => {
      try { activeReq?.destroy(); } catch {}
      try { activeSock?.destroy(); } catch {}
      done(reject, signal.reason || Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const reqHeaders = { ...headers };
    if (body !== null && body !== undefined && !reqHeaders['Content-Length'] && !reqHeaders['content-length']) {
      reqHeaders['Content-Length'] = Buffer.byteLength(typeof body === 'string' ? body : String(body));
    }

    const sendThroughSocket = (socket) => {
      activeSock = socket;
      const transport = u.protocol === 'https:' ? https : http;
      const reqOpts = {
        hostname: u.hostname,
        port: Number(u.port) || (u.protocol === 'https:' ? 443 : 80),
        path: `${u.pathname}${u.search}`,
        method,
        headers: { Host: u.host, ...reqHeaders },
        createConnection: () => socket,
      };
      activeReq = transport.request(reqOpts, (res) => {
        res.on('error', () => {});
        done(resolve, wrapNodeIncomingMessage(res, signal));
      });
      activeReq.on('error', (err) => done(reject, err));
      if (body !== null && body !== undefined) activeReq.write(body);
      activeReq.end();
    };

    if (u.protocol === 'http:') {
      const httpHeaders = { Host: u.host, ...reqHeaders };
      if (proxyAuth) httpHeaders['Proxy-Authorization'] = proxyAuth;
      activeReq = http.request(
        {
          hostname: p.hostname,
          port: proxyPort,
          path: u.href,
          method,
          headers: httpHeaders,
        },
        (res) => done(resolve, wrapNodeIncomingMessage(res, signal))
      );
      activeReq.on('error', (err) => done(reject, err));
      if (body !== null && body !== undefined) activeReq.write(body);
      activeReq.end();
      return;
    }

    const targetPort = Number(u.port) || 443;
    const connectHeaders = { Host: `${u.hostname}:${targetPort}` };
    if (proxyAuth) connectHeaders['Proxy-Authorization'] = proxyAuth;
    const connectReq = http.request({
      hostname: p.hostname,
      port: proxyPort,
      method: 'CONNECT',
      path: `${u.hostname}:${targetPort}`,
      headers: connectHeaders,
    });
    activeReq = connectReq;
    connectReq.on('connect', (connectRes, socket) => {
      if (connectRes.statusCode !== 200) {
        socket.destroy();
        done(reject, new Error(`Proxy CONNECT failed (${connectRes.statusCode})`));
        return;
      }
      const tlsSock = tls.connect({ socket, servername: u.hostname });
      tlsSock.once('error', (err) => done(reject, err));
      sendThroughSocket(tlsSock);
    });
    connectReq.on('error', (err) => done(reject, err));
    connectReq.end();
  });
}
