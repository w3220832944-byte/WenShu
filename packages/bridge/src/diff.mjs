// @updated 2026-12-19

function tokenize(text) {
  // Split into CJK single chars, Latin words, whitespace, or Unicode symbols/emoji without splitting surrogate pairs
  return text.match(/[\u4e00-\u9fff]|[A-Za-z0-9_]+|\s+|[^\s\u4e00-\u9fffA-Za-z0-9_]/gu) || [];
}

/**
 * Compute lightweight word/char diff ops: [{ type: 'equal'|'del'|'add', text: string }]
 */
export function computeDiff(oldText, newText) {
  if (oldText === newText) {
    return oldText ? [{ type: 'equal', text: oldText }] : [];
  }
  const a = tokenize(oldText || '');
  const b = tokenize(newText || '');

  // Fallback for very long passages to keep UI responsive during streaming
  if (a.length * b.length > 350000) {
    const ops = [];
    if (oldText) ops.push({ type: 'del', text: oldText });
    if (newText) ops.push({ type: 'add', text: newText });
    return ops;
  }

  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const rawOps = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      rawOps.push({ type: 'equal', text: a[i++] });
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      rawOps.push({ type: 'del', text: a[i++] });
    } else {
      rawOps.push({ type: 'add', text: b[j++] });
    }
  }
  while (i < m) rawOps.push({ type: 'del', text: a[i++] });
  while (j < n) rawOps.push({ type: 'add', text: b[j++] });

  // Merge adjacent ops of the same type
  const merged = [];
  for (const op of rawOps) {
    const prev = merged[merged.length - 1];
    if (prev && prev.type === op.type) {
      prev.text += op.text;
    } else {
      merged.push({ ...op });
    }
  }
  return merged;
}
