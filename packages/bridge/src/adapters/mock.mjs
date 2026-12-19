// @updated 2026-12-19

// @mod 2026-12-19 Check pre-aborted signal upfront
function sleep(ms, signal) {
  if (signal?.aborted) return Promise.reject(new Error('已取消本次改写'));
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(t);
      reject(new Error('已取消本次改写'));
    };
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

// @mod 2026-12-19
function buildMockRevision(selectedText, instruction, prompts) {
  if (prompts?.systemPrompt?.includes('资深 Prompt 工程师')) {
    const desc = String(instruction || '通用创作项目').trim();
    return `你是一位精通「${desc}」的资深主编与写作顾问。行文注重逻辑紧凑、节奏鲜明、表达地道自然，严格贴合目标受众的阅读习惯。改写与创作时：1）优先保留核心事实与独特观点；2）杜绝空话套话、翻译腔与机械总结；3）句式长短错落，结尾留有余味或明确行动指引。`;
  }
  if (!String(selectedText || '').trim()) {
    const cleanIns = String(instruction || '续写一段').replace(/[。！!？?]+$/, '');
    return `灯光在潮湿的管壁上晃了一下，远处的回声像被什么吞了进去。按要求（${cleanIns}）新续写的这一段衔接自然，节奏干脆利落。`;
  }
  let out = selectedText
    .replace(/非常|极其|十分|有些|慢慢地|缓缓地|开始变得|心里觉得/g, '')
    .replace(/。。+/g, '。')
    .replace(/，，+/g, '，')
    .trim();

  if (!out || out === selectedText) {
    out = `${selectedText.replace(/[。！!？?]*$/, '')}，空气骤然凝固。`;
  }
  if (/压迫|紧张|狠|短促/.test(instruction)) {
    out = out.replace(/，/g, '。');
  }
  return out;
}

export function probeMock() {
  return { available: true, hint: '离线演示模式（不消耗额度，随时测试悬浮窗与替换）' };
}

export async function runMock({ providerCfg, selectedText, instruction, prompts, signal, onDelta, onStatus }) {
  onStatus?.('离线演示引擎模拟流式生成中…');
  const revised = buildMockRevision(selectedText, instruction, prompts);
  const delay = providerCfg.delayMs != null ? Number(providerCfg.delayMs) : 35;

  let acc = '';
  for (let i = 0; i < revised.length; i += 2) {
    const chunk = revised.slice(i, i + 2);
    acc += chunk;
    onDelta(chunk);
    await sleep(delay, signal);
  }
  return acc;
}
