import { useKartonProcedure, useKartonState } from '../../hooks/use-karton';

export function AgentList() {
  const agents = useKartonState((s) => s.agents);
  const activeAgentId = useKartonState((s) => s.activeAgentId);
  const { agent } = useKartonProcedure();

  const entries = Object.values(agents).sort(
    (a, b) => (b.thread.updatedAt ?? 0) - (a.thread.updatedAt ?? 0),
  );

  if (entries.length === 0) {
    return (
      <div className="px-3 py-2 text-xs text-fg-tertiary">No agents yet</div>
    );
  }

  return (
    <div className="py-1">
      {entries.map((entry) => {
        const isActive = entry.id === activeAgentId;
        const preview =
          entry.thread.messages
            .slice()
            .reverse()
            .find((m) => m.role === 'user' || m.role === 'assistant') ?? null;
        const subtitle =
          preview && 'displayContent' in preview
            ? preview.displayContent.slice(0, 48)
            : entry.displayName ?? 'New conversation';

        return (
          <button
            key={entry.id}
            type="button"
            onClick={() => void agent.select(entry.id)}
            className={`flex w-full flex-col gap-0.5 border-l-2 px-3 py-2 text-left transition-colors ${
              isActive
                ? 'border-trove-blue bg-bg-overlay/60'
                : 'border-transparent hover:bg-bg-overlay/40'
            }`}
          >
            <span className="truncate text-xs font-medium text-fg-primary">
              {entry.displayName ?? entry.thread.displayName ?? 'Agent'}
            </span>
            <span className="truncate text-[11px] text-fg-tertiary">{subtitle}</span>
            {entry.streamState.type !== 'idle' && (
              <span className="text-[10px] text-trove-blue">Running…</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
