function audit(text) {
  const issues = [];
  const em = (text.match(/——/g) || []).length;
  if (em) issues.push({ severity: "high", category: "禁用破折号", excerpt: `全文共 ${em} 处 ——`, problem: "违反网文禁用破折号规范", suggestion: "运行本插件一键净化或改用逗号断句" });
  const sq = (text.match(/"[^"\n]{1,60}"/g) || []).length;
  if (sq) issues.push({ severity: "medium", category: "英文直引号", excerpt: `共 ${sq} 组英文直引号`, problem: "中文正文建议使用全角弯引号“”", suggestion: "运行本插件自动转换" });
  return { score: Math.max(50, 100 - em * 10 - sq * 3), summary: `检出 ${em} 处破折号、${sq} 组直引号`, issues };
}
function transform(text) {
  const masks = [];
  const stash = (m) => { masks.push(m); return `\x00M${masks.length - 1}\x00`; };
  let masked = text.replace(/^(?:\uFEFF)?---[ \t]*\r?\n[\s\S]*?\r?\n---(?=[ \t]*(?:\r?\n|$))/, stash);
  masked = masked.replace(/```[\s\S]*?```|`[^`\n]+`|<[^>]+>/g, stash);
  let out = masked.replace(/——+/g, "，").replace(/"([^"\n]+)"/g, "“$1”").replace(/\n{4,}/g, "\n\n\n");
  out = out.replace(/\x00M(\d+)\x00/g, (_, i) => masks[Number(i)]);
  return { text: out, summary: "已清除破折号、规范中文弯引号并收紧多余空行（自动跳过 Frontmatter、代码块与 HTML 标签）" };
}
