import { useState } from 'react';
import type { CheckpointEntry } from '@trove/shared-types';
import { RotateCcw } from 'lucide-react';
import { useKartonProcedure } from '../../hooks/use-karton';
import { Button } from '../../components/ui/button';

export function CheckpointCard({
  message,
  messageIdx,
  agentId,
}: {
  message: CheckpointEntry;
  messageIdx: number;
  agentId: string;
}) {
  const { agent } = useKartonProcedure();
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fileCount = Object.keys(message.fileSnapshotsOfPath).length;
  const label = message.type === 'user_edit' ? 'User edit checkpoint' : 'Tool edit checkpoint';
  const fileNames = Object.keys(message.fileSnapshotsOfPath)
    .map((p) => p.split(/[/\\]/).pop())
    .filter(Boolean)
    .slice(0, 4);

  const handleRestore = async () => {
    if (!window.confirm('Restore files and rewind chat to this checkpoint? Messages after this point will be removed.')) {
      return;
    }
    setRestoring(true);
    setError(null);
    try {
      await agent.rewindToCheckpoint(agentId, messageIdx);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Restore failed');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="my-1 rounded-md border border-border-subtle bg-bg-base px-2 py-1.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 text-xs text-fg-tertiary">
          <span className="text-fg-secondary">{label}</span>
          <span className="mx-1">·</span>
          {fileCount} file{fileCount === 1 ? '' : 's'}
          {fileNames.length > 0 && (
            <span className="ml-1 font-mono text-fg-secondary">
              ({fileNames.join(', ')}
              {fileCount > fileNames.length ? ', …' : ''})
            </span>
          )}
        </div>
        <Button
          variant="ghost"
          size="xs"
          className="shrink-0 gap-1 text-fg-tertiary hover:text-trove-blue"
          disabled={restoring}
          onClick={() => void handleRestore()}
        >
          <RotateCcw size={11} />
          {restoring ? 'Restoring…' : 'Restore'}
        </Button>
      </div>
      {error && <p className="mt-1 text-[11px] text-trove-red">{error}</p>}
    </div>
  );
}
