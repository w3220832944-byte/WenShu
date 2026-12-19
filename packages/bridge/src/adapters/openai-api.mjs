// @updated 2026-12-19
import { resolveProxy, fetchWithProxy } from '../proxy.mjs';

function isLocalBaseUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    const h = u.hostname.toLowerCase();
    return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
  } catch {
    return false;
  }
}

export function probeOpenAiApi(providerCfg) {
  const apiKey = providerCfg.apiKey || (providerCfg.apiKeyEnv ? process.env[providerCfg.apiKeyEnv] : '');
  const isLocal = isLocalBaseUrl(providerCfg.baseUrl);
  const available = Boolean(apiKey || isLocal);
  return {
    available,
    hint: available
      ? `已就绪 (${providerCfg.model || '未填模型'})`
      : `请配置 API Key（config.json 的 apiKey 或环境变量 ${providerCfg.apiKeyEnv || 'OPENAI_API_KEY'}）`,
  };
}

// @mod 2026-12-19 Wire resolveProxy + fetchWithProxy and check pre-aborted signal
export async function runOpenAiApi({
  cfg,
  providerCfg,
  prompts,
  signal,
  onDelta,
  onStatus,
}) {
  if (signal?.aborted) throw new Error('已取消本次改写');
  const apiKey = providerCfg.apiKey || (providerCfg.apiKeyEnv ? process.env[providerCfg.apiKeyEnv] : '');
  const baseUrl = (providerCfg.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = providerCfg.model || 'gpt-4o-mini';

  const isLocal = isLocalBaseUrl(baseUrl);
  if (!apiKey && !isLocal) {
    throw new Error(`未设置 API Key（请在设置或 config.json 中填写，或设置环境变量 ${providerCfg.apiKeyEnv || 'OPENAI_API_KEY'}）`);
  }

  const proxy = isLocal ? { url: null } : await resolveProxy({ cfg, providerCfg });
  if (signal?.aborted) throw new Error('已取消本次改写');
  onStatus?.(proxy?.url ? `正在请求 ${model} (经代理 ${proxy.url})…` : `正在请求 ${model}…`);
  const timeoutMs = Number(providerCfg.timeoutMs) || 120000;
  const timeoutSig = AbortSignal.timeout(timeoutMs);
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSig]) : timeoutSig;

  const res = await fetchWithProxy(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
    body: JSON.stringify({
      model,
      stream: true,
      temperature: 0.7,
      messages: [
        { role: 'system', content: prompts.systemPrompt },
        { role: 'user', content: prompts.userPrompt },
      ],
    }),
    signal: combinedSignal,
  }, proxy?.url);

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`API 请求失败 (${res.status}): ${errText.slice(0, 300)}`);
  }
  if (!res.body) return '';

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf8');
  let buffer = '';
  let fullText = '';

  const consumeLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    try {
      const json = JSON.parse(payload);
      const delta = json.choices?.[0]?.delta?.content;
      if (typeof delta === 'string' && delta) {
        fullText += delta;
        onDelta(delta);
      }
    } catch {}
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    for (const line of lines) consumeLine(line);
  }
  buffer += decoder.decode();
  if (buffer.trim()) consumeLine(buffer);

  return fullText.trim();
}
