// @updated 2026-12-19
import fs from 'node:fs';
import path from 'node:path';

const clients = new Set();
let watchers = [];
let watchedKey = '';
let debounceTimer = null;
let pendingChanges = new Set();

function broadcast(event, payload) {
  const chunk = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of clients) {
    try {
      if (!res.writableEnded) res.write(chunk);
    } catch {
      clients.delete(res);
    }
  }
}

function scheduleNotify(fileName) {
  if (fileName) pendingChanges.add(String(fileName));
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    const files = Array.from(pendingChanges).slice(0, 12);
    pendingChanges.clear();
    broadcast('fs-change', { files, ts: Date.now() });
  }, 400);
}

export function syncWatchedDirs(dirs = []) {
  const unique = Array.from(
    new Set(
      dirs
        .filter((d) => d && fs.existsSync(d))
        .map((d) => path.normalize(d))
    )
  ).sort();
  const nextKey = unique.join('|').toLowerCase();
  if (nextKey === watchedKey) return;

  for (const w of watchers) {
    try { w.close(); } catch {}
  }
  watchers = [];
  watchedKey = nextKey;

  for (const dir of unique) {
    try {
      const w = fs.watch(dir, { recursive: true }, (_ev, fname) => {
        if (!fname) return scheduleNotify('');
        if (/(?:^|[\\/])(?:\.git|\.obsidian|node_modules|\.cache)(?:[\\/]|$)/i.test(fname)) return;
        scheduleNotify(fname);
      });
      w.on('error', () => {});
      if (typeof w.unref === 'function') w.unref();
      watchers.push(w);
    } catch {}
  }
}

// @mod 2026-12-19 Use strict CORS headers instead of wildcard *
export function attachEventsClient(req, res, dirs = [], extraHeaders = {}) {
  syncWatchedDirs(dirs);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    ...extraHeaders,
  });
  res.write(`event: ready\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);
  clients.add(res);

  const hb = setInterval(() => {
    try {
      if (!res.writableEnded) res.write(': ping\n\n');
    } catch {
      clearInterval(hb);
      clients.delete(res);
    }
  }, 25000);
  if (typeof hb.unref === 'function') hb.unref();

  const onClose = () => {
    clearInterval(hb);
    clients.delete(res);
  };
  req.on('close', onClose);
  res.on('close', onClose);
}
