import type { ChatMessage } from '@trove/shared-types';

/** Compact summary of file edits in a completed agent turn. */
export function AgentTurnSummaryCard({
  messages,
  endIdx,
}: {
  messages: ChatMessage[];
  endIdx: number;
}) {
  const editedFiles: string[] = [];
  for (let i = endIdx; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg?.role === 'user') break;
    if (msg?.role === 'tool' && msg.type === 'success') {
      if (['edit_file', 'rewrite_file', 'create_file_or_folder'].includes(msg.name)) {
        const p = msg.params as { path?: string };
        if (p.path) editedFiles.unshift(p.path.split(/[/\\]/).pop() ?? p.path);
      }
    }
  }

  if (editedFiles.length === 0) return null;

  return (
    <div className="mb-1 rounded border border-border-subtle bg-bg-surface px-2 py-1 text-[11px] text-fg-tertiary">
      <span className="text-fg-secondary">Files changed:</span>{' '}
      {editedFiles.join(', ')}
    </div>
  );
}
