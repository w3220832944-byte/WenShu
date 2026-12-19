function audit(text) {
  const total = text.replace(/\s+/g, "").length || 1;
  const quotes = (text.match(/[“「『][^”」』]{1,200}[”」』]/g) || []).join("").length;
  const ratio = Math.round((quotes / total) * 100);
  const paras = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const longParas = paras.filter(p => p.length > 260);
  const stop = new Set(["一个","没有","自己","知道","什么","这个","那个","我们","他们","你们","不是","可以","已经","因为","所以","但是","还是","就是","这里","那里","现在","时候","东西","一样","这么","那么","起来","出来","进去","一下","看着","说道","心里","觉得","开始","突然","慢慢"]);
  const freq = {};
  for (const seg of text.match(/[\u4e00-\u9fff]{2,}/g) || []) {
    for (let i = 0; i <= seg.length - 2; i++) {
      const w2 = seg.slice(i, i + 2);
      if (!stop.has(w2)) freq[w2] = (freq[w2] || 0) + 1;
    }
  }
  const top = Object.entries(freq).filter(([,c]) => c >= 3).sort((a,b) => b[1]-a[1]).slice(0, 10).map(([w,c]) => `${w}(${c})`).join("、");
  const issues = [{ severity: "low", category: "节奏体检", excerpt: `全文 ${total} 字 · 对话占比 ${ratio}% · 共 ${paras.length} 段`, problem: `高频双字词：${top || "暂无重复≥3次的词"}`, suggestion: ratio < 15 ? "对话偏少，可适当增加互动拉快节奏" : "对话与叙述比例较均衡" }];
  if (longParas.length) issues.push({ severity: "medium", category: "超长段预警", excerpt: `发现 ${longParas.length} 段超过 260 字（首段：${longParas[0].slice(0, 26)}…）`, problem: "手机阅读大段文字容易产生压迫感", suggestion: "建议按动作或语气拆成 2~3 个短段" });
  return { score: Math.max(60, 100 - longParas.length * 8), summary: `对话占比 ${ratio}% · 超长段 ${longParas.length} 处`, issues };
}
