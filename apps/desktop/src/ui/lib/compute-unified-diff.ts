export type DiffLine = {
  type: 'add' | 'remove' | 'context';
  text: string;
};

/** Compact line-based diff for UI previews (not a full Myers diff). */
export function computeUnifiedDiff(before: string, after: string, maxLines = 120): DiffLine[] {
  const beforeLines = before.split('\n');
  const afterLines = after.split('\n');
  const result: DiffLine[] = [];

  const n = beforeLines.length;
  const m = afterLines.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => Array(m + 1).fill(0));

  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i]![j] =
        beforeLines[i] === afterLines[j]
          ? dp[i + 1]![j + 1]! + 1
          : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }

  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (beforeLines[i] === afterLines[j]) {
      result.push({ type: 'context', text: beforeLines[i]! });
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      result.push({ type: 'remove', text: beforeLines[i]! });
      i += 1;
    } else {
      result.push({ type: 'add', text: afterLines[j]! });
      j += 1;
    }
  }
  while (i < n) {
    result.push({ type: 'remove', text: beforeLines[i]! });
    i += 1;
  }
  while (j < m) {
    result.push({ type: 'add', text: afterLines[j]! });
    j += 1;
  }

  if (result.length <= maxLines) return result;

  const head = Math.floor(maxLines * 0.6);
  const tail = maxLines - head - 1;
  return [
    ...result.slice(0, head),
    { type: 'context', text: `… ${result.length - maxLines + 1} more lines …` },
    ...result.slice(result.length - tail),
  ];
}
