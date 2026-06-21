import { useMemo } from 'react';
import { computeUnifiedDiff } from '../../lib/compute-unified-diff';
import { diffStats } from '../../lib/diff-stats';

type DiffRow = {
  key: string;
  type: 'add' | 'remove' | 'context';
  text: string;
  oldLine: number | null;
  newLine: number | null;
};

function buildDiffRows(before: string, after: string): DiffRow[] {
  const diffLines = computeUnifiedDiff(before, after, Number.MAX_SAFE_INTEGER);
  const rows: DiffRow[] = [];
  let oldLine = 1;
  let newLine = 1;

  for (let i = 0; i < diffLines.length; i += 1) {
    const line = diffLines[i]!;
    if (line.type === 'context') {
      rows.push({
        key: `c-${i}`,
        type: 'context',
        text: line.text,
        oldLine,
        newLine,
      });
      oldLine += 1;
      newLine += 1;
    } else if (line.type === 'remove') {
      rows.push({
        key: `r-${i}`,
        type: 'remove',
        text: line.text,
        oldLine,
        newLine: null,
      });
      oldLine += 1;
    } else {
      rows.push({
        key: `a-${i}`,
        type: 'add',
        text: line.text,
        oldLine: null,
        newLine,
      });
      newLine += 1;
    }
  }

  return rows;
}

export function InlineDiffView({
  before,
  after,
  filePath,
}: {
  before: string;
  after: string;
  filePath: string;
}) {
  const rows = useMemo(() => buildDiffRows(before, after), [before, after]);
  const stats = useMemo(() => diffStats(computeUnifiedDiff(before, after, Number.MAX_SAFE_INTEGER)), [before, after]);

  if (before === after) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-fg-tertiary">
        No changes detected in {filePath.split(/[/\\]/).pop()}.
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-fg-tertiary">
        Unable to compute diff.
      </div>
    );
  }

  return (
    <div className="absolute inset-0 flex min-h-0 flex-col overflow-hidden bg-bg-base">
      <div className="flex shrink-0 items-center gap-3 border-b border-border-subtle bg-bg-surface px-3 py-1.5 text-[11px] text-fg-tertiary">
        <span className="font-mono text-fg-secondary">{filePath.split(/[/\\]/).pop()}</span>
        <span className="text-trove-green">+{stats.additions}</span>
        <span className="text-trove-red">−{stats.deletions}</span>
        <span className="text-fg-tertiary">Green = added · Red = removed · Gray = unchanged</span>
      </div>

      <div className="min-h-0 flex-1 overflow-auto font-mono text-[13px] leading-5">
        <table className="w-full border-collapse">
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.key}
                className={
                  row.type === 'add'
                    ? 'bg-trove-green/15'
                    : row.type === 'remove'
                      ? 'bg-trove-red/15'
                      : 'hover:bg-bg-overlay/40'
                }
              >
                <td className="w-12 select-none border-r border-border-subtle/50 px-2 py-0 text-right text-[11px] text-fg-tertiary">
                  {row.oldLine ?? ''}
                </td>
                <td className="w-12 select-none border-r border-border-subtle/50 px-2 py-0 text-right text-[11px] text-fg-tertiary">
                  {row.newLine ?? ''}
                </td>
                <td
                  className={`w-6 select-none px-1 py-0 text-center text-[11px] font-semibold ${
                    row.type === 'add'
                      ? 'text-trove-green'
                      : row.type === 'remove'
                        ? 'text-trove-red'
                        : 'text-fg-tertiary'
                  }`}
                >
                  {row.type === 'add' ? '+' : row.type === 'remove' ? '−' : ' '}
                </td>
                <td
                  className={`whitespace-pre px-2 py-0 ${
                    row.type === 'add'
                      ? 'text-trove-green'
                      : row.type === 'remove'
                        ? 'text-trove-red line-through decoration-trove-red/60'
                        : 'text-fg-primary'
                  }`}
                >
                  {row.text || ' '}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
