import { Globe, X } from 'lucide-react';
import type { EditorTab } from './editor-context';

export function TabBar({
  tabs,
  activeTabId,
  onSelectTab,
  onCloseTab,
}: {
  tabs: EditorTab[];
  activeTabId: string | null;
  onSelectTab: (id: string) => void;
  onCloseTab: (id: string) => void;
}) {
  return (
    <div className="flex h-9 shrink-0 items-stretch overflow-x-auto border-b border-border-subtle bg-bg-surface">
      {tabs.map((tab) => {
        const isActive = tab.id === activeTabId;
        return (
          <div
            key={tab.id}
            className={`group flex max-w-[220px] shrink-0 items-center gap-0.5 border-r border-border-subtle px-1 ${
              isActive
                ? 'bg-bg-base text-fg-primary'
                : 'bg-bg-surface text-fg-tertiary hover:bg-bg-overlay hover:text-fg-secondary'
            }`}
          >
            <button
              type="button"
              onClick={() => onSelectTab(tab.id)}
              className="flex min-w-0 flex-1 items-center gap-1 px-1.5 py-1.5 text-xs titlebar-no-drag"
              title={tab.kind === 'preview' ? tab.previewUrl ?? tab.filePath : tab.filePath}
            >
              {tab.kind === 'preview' && (
                <Globe size={10} className="shrink-0 text-trove-blue" />
              )}
              {tab.agentDiff && (
                <span className="shrink-0 text-[10px] text-trove-blue" title="Agent changes pending review">
                  ◆
                </span>
              )}
              {tab.isDirty && <span className="shrink-0 text-[10px] text-trove-amber">●</span>}
              <span className="truncate">{tab.fileName}</span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onCloseTab(tab.id);
              }}
              className="rounded p-0.5 text-fg-tertiary opacity-0 transition-opacity hover:bg-bg-highlight hover:text-fg-primary group-hover:opacity-100 titlebar-no-drag"
              title="Close"
            >
              <X size={12} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
