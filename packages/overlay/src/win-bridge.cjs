// @updated 2026-12-19
// @mod 2026-12-19 Request-ID multiplexed WinBridge + StringDecoder + stderr drain + ready reject
const path = require('node:path');
const { spawn } = require('node:child_process');
const { StringDecoder } = require('node:string_decoder');

class WinBridge {
  constructor() {
    this.proc = null;
    this.readyPromise = null;
    this.pending = new Map();
    this.nextId = 0;
    this.buffer = '';
    this.decoder = new StringDecoder('utf8');
  }

  start() {
    if (this.proc && this.readyPromise) return this.readyPromise;
    const rawScriptPath = path.join(__dirname, 'win-bridge.ps1');
    const unpackedPath = rawScriptPath.replace('app.asar', 'app.asar.unpacked');
    const scriptPath = (unpackedPath !== rawScriptPath && require('node:fs').existsSync(unpackedPath))
      ? unpackedPath
      : rawScriptPath;

    this.readyPromise = new Promise((resolve, reject) => {
      this.decoder = new StringDecoder('utf8');
      this.buffer = '';
      this.proc = spawn(
        'powershell.exe',
        ['-NoProfile', '-NoLogo', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
      );

      let isReady = false;
      this.proc.stdout.on('data', (chunk) => {
        this.buffer += this.decoder.write(chunk);
        const lines = this.buffer.split(/\r?\n/);
        this.buffer = lines.pop() || '';
        for (const raw of lines) {
          const line = raw.trim();
          if (!line) continue;
          if (!isReady && line === 'READY') {
            isReady = true;
            resolve(true);
            continue;
          }
          const tabIdx = line.indexOf('\t');
          if (tabIdx <= 0) continue;
          const reqId = line.slice(0, tabIdx);
          const payload = line.slice(tabIdx + 1);
          const waiter = this.pending.get(reqId);
          if (waiter) {
            this.pending.delete(reqId);
            waiter.resolve(payload);
          }
        }
      });

      // Always drain stderr to prevent 64KB OS pipe deadlock
      this.proc.stderr.on('data', () => {});

      const onExit = (err) => {
        this.proc = null;
        this.readyPromise = null;
        if (!isReady) {
          reject(err || new Error('WinBridge exited before READY'));
        }
        for (const [, waiter] of this.pending.entries()) {
          waiter.reject(err || new Error('WinBridge closed'));
        }
        this.pending.clear();
      };
      this.proc.on('error', (err) => onExit(err));
      this.proc.on('close', () => onExit(null));
    });

    return this.readyPromise;
  }

  async send(cmd, timeoutMs = 2000) {
    if (process.platform !== 'win32') return '';
    await this.start();
    const reqId = String(++this.nextId);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(reqId);
        reject(new Error(`WinBridge timeout on ${cmd}`));
      }, timeoutMs);

      this.pending.set(reqId, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      try {
        this.proc.stdin.write(`${reqId}\t${cmd}\n`);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(reqId);
        reject(err);
      }
    });
  }

  async writeClipboardNoHistory(text) {
    const b64 = Buffer.from(String(text || ''), 'utf8').toString('base64');
    const res = await this.send(`CLIP_NOHIST ${b64}`, 1000);
    return res.includes('True');
  }

  async hotkeyCapture() {
    const line = await this.send('HOTKEY_CAPTURE', 1500);
    const p = line.split('\t');
    return {
      hwnd: p[1] || '0',
      rect: {
        left: Number(p[2] || 0),
        top: Number(p[3] || 0),
        right: Number(p[4] || 0),
        bottom: Number(p[5] || 0),
      },
      processName: p[6] || '',
      title: p.slice(7).join('\t') || '',
    };
  }

  async getForegroundWindow() {
    const line = await this.send('GET_FG');
    const parts = line.split('\t');
    return {
      hwnd: parts[1] || '0',
      processName: parts[2] || '',
      title: parts.slice(3).join('\t') || '',
    };
  }

// @mod 2026-12-18
  async sendCopy() {
    await this.send('COPY');
  }

  async sendPasteOnly() {
    await this.send('PASTE_ONLY');
  }

  async focusWindow(hwnd) {
    if (!hwnd || hwnd === '0') return false;
    const res = await this.send(`FOCUS ${hwnd}`);
    return res.includes('True');
  }

  async focusAndPaste(hwnd) {
    if (!hwnd || hwnd === '0') return false;
    const res = await this.send(`PASTE ${hwnd}`);
    return res.includes('True');
  }

  async focusSelectAllAndCopy(hwnd) {
    if (!hwnd || hwnd === '0') return false;
    const res = await this.send(`COPY_ALL ${hwnd}`, 3000);
    return res.includes('True');
  }

  async getWindowState(hwnd) {
    if (!hwnd || hwnd === '0') return null;
    const line = await this.send(`WIN_STATE ${hwnd}`, 1000);
    const p = line.split('\t');
    if (p[0] !== 'OK') return null;
    return {
      exists: p[1] === '1',
      visible: p[2] === '1',
      fgHwnd: p[3] || '0',
      left: Number(p[4] || 0),
      top: Number(p[5] || 0),
      right: Number(p[6] || 0),
      bottom: Number(p[7] || 0),
      fgRootHwnd: p[8] || '0',
    };
  }

// @mod 2026-12-19
  async getInputState() {
    const line = await this.send('INPUT_STATE', 800);
    const p = line.split('\t');
    if (p[0] !== 'OK') return null;
    return {
      fgHwnd: p[1] || '0',
      lbtn: p[2] === '1',
      ctrl: p[3] === '1',
      shift: p[4] === '1',
      nav: p[5] === '1',
      esc: p[6] === '1',
      keyA: p[7] === '1',
      x: Number(p[8] || 0),
      y: Number(p[9] || 0),
    };
  }

  async getUiaSelection() {
    const line = await this.send('UIA_SEL', 1000);
    const p = line.split('\t');
    if (p[0] !== 'OK') return { supported: false, text: '' };
    const supported = p[1] === 'SUPPORTED';
    const b64 = p[2] || '';
    const text = b64 ? Buffer.from(b64, 'base64').toString('utf8') : '';
    return { supported, text };
  }

  async listRunningApps() {
    const line = await this.send('LIST_APPS', 1500);
    const p = line.split('\t');
    if (p[0] !== 'OK' || !p[1]) return [];
    const raw = Buffer.from(p[1], 'base64').toString('utf8');
    return raw
      .split('\n')
      .map((row) => {
        const idx = row.indexOf('\t');
        if (idx <= 0) return null;
        return { processName: row.slice(0, idx).trim(), title: row.slice(idx + 1).trim() };
      })
      .filter(Boolean);
  }

  stop() {
    if (this.proc) {
      try { this.proc.stdin.write('0\tEXIT\n'); } catch {}
      try { this.proc.kill(); } catch {}
      this.proc = null;
    }
  }
}

module.exports = { WinBridge };
