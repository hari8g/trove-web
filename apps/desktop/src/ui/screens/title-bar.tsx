import { useKartonState } from '../hooks/use-karton';

export function TitleBar() {
  const activeAgent = useKartonState((s) =>
    s.activeAgentId ? s.agents[s.activeAgentId] : null,
  );

  return (
    <div className="flex h-[44px] items-center border-b border-border-subtle bg-bg-surface titlebar-drag-region">
      <div className="traffic-light-gutter titlebar-no-drag" />

      <div className="pointer-events-none flex flex-1 items-center justify-center gap-2 titlebar-no-drag">
        <span className="text-sm font-medium text-fg-tertiary">Trove</span>
        {activeAgent?.displayName && (
          <>
            <span className="text-fg-tertiary">·</span>
            <span className="max-w-[300px] truncate text-sm text-fg-secondary">
              {activeAgent.displayName}
            </span>
          </>
        )}
      </div>

      <div className="w-[80px]" />
    </div>
  );
}
