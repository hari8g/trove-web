import type { DiffLine } from './compute-unified-diff';

export function diffStats(lines: DiffLine[]): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const line of lines) {
    if (line.type === 'add') additions += 1;
    else if (line.type === 'remove') deletions += 1;
  }
  return { additions, deletions };
}
