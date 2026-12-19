// @updated 2026-12-19
import { probeAllProviders, executeProvider } from './adapters/registry.mjs';
import { resolveProxy, fetchWithProxy } from './proxy.mjs';

// @mod 2026-12-19 Never overwrite saved apiKey with empty override + use proxy for openai-api + respect empty model
export async function testProviderConnection({ providerId, cfg, override = {} }) {
  const id = String(providerId || cfg.defaultProvider || 'agy');
  const cleanOverride = { ...(override || {}) };
  if (cleanOverride.apiKey === '' || cleanOverride.apiKey === undefined) {
    delete cleanOverride.apiKey;
  }
  const mergedCfg = {
    ...cfg,
    providers: {
      ...(cfg.providers || {}),
      [id]: { ...(cfg.providers?.[id] || {}), ...cleanOverride },
    },
  };
  const statusMap = probeAllProviders(mergedCfg);
  const probe = statusMap[id];
  if (!probe) return { ok: false, message: `未找到引擎 ${id}` };
  if (!probe.available) {
    return { ok: false, message: `未就绪：${probe.hint || '请检查命令或 API Key'}` };
  }

  const pCfg = mergedCfg.providers[id];
  const started = Date.now();
  try {
    if (pCfg.type === 'openai-api' || pCfg.type === 'openai-compatible') {
      const apiKey = pCfg.apiKey || (pCfg.apiKeyEnv ? process.env[pCfg.apiKeyEnv] : '');
      const base = String(pCfg.baseUrl || '').replace(/\/+$/, '');
      if (!base) return { ok: false, latencyMs: 0, message: '请先填写 Base URL' };
      const proxy = await resolveProxy({ cfg: mergedCfg, providerCfg: pCfg });
      const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
      const res = await fetchWithProxy(`${base}/models`, {
        headers,
        signal: AbortSignal.timeout(8000),
      }, proxy?.url);
      const ms = Date.now() - started;
      if (res.ok) return { ok: true, latencyMs: ms, message: `API 连通正常 (${ms}ms${proxy?.url ? ` · 代理 ${proxy.url}` : ''})` };
      const txt = await res.text().catch(() => '');
      return { ok: false, latencyMs: ms, message: `HTTP ${res.status}: ${txt.slice(0, 120)}` };
    }

    if (pCfg.type === 'agy-cli') {
      const proxy = await resolveProxy({ cfg: mergedCfg, providerCfg: pCfg });
      const out = await executeProvider({
        providerId: id,
        cfg: mergedCfg,
        model: cleanOverride.model || pCfg.model || '',
        selectedText: 'ping',
        instruction: 'reply OK',
        prompts: { systemPrompt: 'Reply with OK only.', userPrompt: 'OK?', combinedPrompt: 'Reply with OK only.\n\nOK?' },
        signal: AbortSignal.timeout(25000),
      });
      const ms = Date.now() - started;
      return {
        ok: Boolean(out && out.trim()),
        latencyMs: ms,
        message: `Antigravity 连通成功 (${ms}ms${proxy?.url ? ` · 代理 ${proxy.url}` : ''})`,
      };
    }

    return { ok: true, latencyMs: Date.now() - started, message: `CLI 已检测到：${probe.hint || '就绪'}` };
  } catch (err) {
    return { ok: false, latencyMs: Date.now() - started, message: err?.message || String(err) };
  }
}
