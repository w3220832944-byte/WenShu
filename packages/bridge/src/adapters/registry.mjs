// @updated 2026-12-18
import { probeAgyCli, runAgyCli } from './agy-cli.mjs';
import { probeOpenAiApi, runOpenAiApi } from './openai-api.mjs';
import { probeGenericCli, runGenericCli } from './cli-generic.mjs';
import { probeMock, runMock } from './mock.mjs';

const ADAPTERS = {
  'agy-cli': { probe: probeAgyCli, run: runAgyCli },
  'openai-api': { probe: probeOpenAiApi, run: runOpenAiApi },
  'cli-generic': { probe: probeGenericCli, run: runGenericCli },
  mock: { probe: probeMock, run: runMock },
};

export function probeAllProviders(cfg) {
  const result = {};
  for (const [id, pCfg] of Object.entries(cfg.providers || {})) {
    const adapter = ADAPTERS[pCfg.type];
    result[id] = adapter
      ? { id, label: pCfg.label || id, type: pCfg.type, ...adapter.probe(pCfg) }
      : { id, label: pCfg.label || id, type: pCfg.type, available: false, hint: `未知适配器类型: ${pCfg.type}` };
  }
  return result;
}

// @mod 2026-12-18
export async function executeProvider({
  providerId,
  cfg,
  model = '',
  conversationId = '',
  selectedText,
  instruction,
  prompts,
  workspaceDir,
  signal,
  onDelta,
  onStatus,
  onMeta,
}) {
  const pCfg = cfg.providers?.[providerId];
  if (!pCfg) {
    throw new Error(`未找到引擎配置：${providerId}`);
  }
  const adapter = ADAPTERS[pCfg.type];
  if (!adapter) {
    throw new Error(`不支持的引擎类型：${pCfg.type}`);
  }
  const mergedCfg = model ? { ...pCfg, model } : pCfg;
  return adapter.run({
    cfg,
    providerCfg: mergedCfg,
    conversationId,
    selectedText,
    instruction,
    prompts,
    workspaceDir: workspaceDir || cfg.workspaceDir,
    signal,
    onDelta,
    onStatus,
    onMeta,
  });
}
