import type { ChatMessage } from '@trove/shared-types';
import { computeUnifiedDiff } from '../../lib/compute-unified-diff';

type ToolMsg = Extract<ChatMessage, { role: 'tool' }>;

function pathFromParams(p: Record<string, unknown>): string | undefined {
  if (typeof p.path === 'string') return p.path;
  if (typeof p.uri === 'string') return p.uri;
  return undefined;
}

function newContentFromParams(p: Record<string, unknown>): string | undefined {
  if (typeof p.new_content === 'string') return p.new_content;
  if (typeof p.newContent === 'string') return p.newContent;
  return undefined;
}

function blocksFromParams(p: Record<string, unknown>): string | undefined {
  if (typeof p.search_replace_blocks === 'string') return p.search_replace_blocks;
  if (typeof p.searchReplaceBlocks === 'string') return p.searchReplaceBlocks;
  return undefined;
}

export function EditToolDiffPreview({ message }: { message: ToolMsg }) {
  const p = message.rawParams as Record<string, unknown>;
  const filePath = pathFromParams(p);
  const fileName = filePath?.split(/[/\\]/).pop() ?? 'file';

  let diffLabel = 'Changes preview';
  let diffLines: ReturnType<typeof computeUnifiedDiff> = [];

  if (message.name === 'rewrite_file') {
    const newContent = newContentFromParams(p) ?? '';
    diffLines = computeUnifiedDiff('', newContent);
    diffLabel = `New contents for ${fileName}`;
  } else if (message.name === 'edit_file') {
    const blocks = blocksFromParams(p) ?? '';
    return (
      <div className="border-t border-border-subtle px-2 py-1.5">
        <div className="mb-1 text-xs text-fg-tertiary">SEARCH/REPLACE blocks for {fileName}</div>
        <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words font-mono text-[11px] text-fg-secondary">
          {blocks || '(blocks not available in tool params)'}
        </pre>
      </div>
    );
  } else if (message.name === 'create_file_or_folder') {
    diffLines = [{ type: 'add', text: `Created ${fileName}` }];
  } else {
    return null;
  }

  if (diffLines.length === 0) {
    return (
      <div className="border-t border-border-subtle px-2 py-1.5 text-xs text-fg-tertiary">
        No diff preview available.
      </div>
    );
  }

  return (
    <div className="border-t border-border-subtle">
      <div className="px-2 py-1 text-xs text-fg-tertiary">{diffLabel}</div>
      <pre className="max-h-56 overflow-y-auto px-2 pb-2 font-mono text-[11px] leading-relaxed">
        {diffLines.map((line, i) => (
          <div
            key={i}
            className={
              line.type === 'add'
                ? 'bg-trove-green/10 text-trove-green'
                : line.type === 'remove'
                  ? 'bg-trove-red/10 text-trove-red line-through'
                  : 'text-fg-tertiary'
            }
          >
            {line.type === 'add' ? '+ ' : line.type === 'remove' ? '- ' : '  '}
            {line.text}
          </div>
        ))}
      </pre>
    </div>
  );
}
