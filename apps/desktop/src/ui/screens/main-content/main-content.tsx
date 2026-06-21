import { Check, RotateCcw, Save } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '../../components/ui/button';
import { Spinner } from '../../components/ui/spinner';
import { computeUnifiedDiff } from '../../lib/compute-unified-diff';
import { diffStats } from '../../lib/diff-stats';
import { useEditor } from './editor-context';
import { InlineDiffView } from './inline-diff-view';
import { MonacoDiffEditor } from './monaco-diff-editor';
import { MonacoEditor } from './monaco-editor';
import { PreviewPanel } from './preview-panel';
import { TabBar } from './tab-bar';
import { WelcomePlaceholder } from './welcome-placeholder';

export function MainContent() {
  const {
    tabs,
    activeTabId,
    activeTab,
    closeTab,
    selectTab,
    updateTabContent,
    saveActiveTab,
    acceptAgentDiff,
    rejectAgentDiff,
    reloadPreview,
  } = useEditor();

  const [diffViewMode, setDiffViewMode] = useState<'inline' | 'monaco'>('inline');

  const diffStatsLabel = useMemo(() => {
    if (!activeTab?.agentDiff) return null;
    const { before, after } = activeTab.agentDiff;
    const stats = diffStats(computeUnifiedDiff(before, after, Number.MAX_SAFE_INTEGER));
    return `+${stats.additions} −${stats.deletions} lines`;
  }, [activeTab?.agentDiff]);

  if (tabs.length === 0) return <WelcomePlaceholder />;

  return (
    <div className="absolute inset-0 flex min-h-0 w-full min-w-0 flex-col overflow-hidden bg-bg-base">
      <TabBar
        tabs={tabs}
        activeTabId={activeTabId}
        onSelectTab={selectTab}
        onCloseTab={closeTab}
      />

      {activeTab && (
        <div className="flex min-h-0 min-w-0 flex-1 basis-0 flex-col overflow-hidden">
          {activeTab.kind === 'preview' && activeTab.previewUrl ? (
            <PreviewPanel
              url={activeTab.previewUrl}
              reloadToken={activeTab.previewReloadToken}
              onReload={() => reloadPreview(activeTab.id)}
            />
          ) : (
            <>
          {activeTab.agentDiff && (
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-trove-blue/30 bg-trove-blue/5 px-2 py-1.5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="text-[11px] text-fg-secondary">
                  Agent updated this file — review changes
                </span>
                {diffStatsLabel && (
                  <span className="font-mono text-[11px] text-fg-tertiary">{diffStatsLabel}</span>
                )}
                <div className="flex rounded border border-border-subtle text-[10px]">
                  <button
                    type="button"
                    onClick={() => setDiffViewMode('inline')}
                    className={`px-2 py-0.5 ${
                      diffViewMode === 'inline'
                        ? 'bg-bg-overlay text-fg-primary'
                        : 'text-fg-tertiary hover:text-fg-secondary'
                    }`}
                  >
                    Line diff
                  </button>
                  <button
                    type="button"
                    onClick={() => setDiffViewMode('monaco')}
                    className={`px-2 py-0.5 ${
                      diffViewMode === 'monaco'
                        ? 'bg-bg-overlay text-fg-primary'
                        : 'text-fg-tertiary hover:text-fg-secondary'
                    }`}
                  >
                    Editor
                  </button>
                </div>
              </div>
              <div className="flex shrink-0 gap-1.5">
                <Button
                  variant="accept"
                  size="xs"
                  className="gap-1"
                  onClick={() => acceptAgentDiff(activeTab.id)}
                >
                  <Check size={12} />
                  Accept
                </Button>
                <Button
                  variant="reject"
                  size="xs"
                  className="gap-1"
                  onClick={() => void rejectAgentDiff(activeTab.id)}
                >
                  <RotateCcw size={12} />
                  Reject
                </Button>
              </div>
            </div>
          )}

          {activeTab.isDirty && !activeTab.isReadOnly && !activeTab.agentDiff && (
            <div className="flex shrink-0 items-center justify-end gap-2 border-b border-border-subtle bg-bg-surface px-2 py-1">
              <span className="text-[11px] text-fg-tertiary">Unsaved changes</span>
              <Button
                variant="secondary"
                size="xs"
                onClick={() => void saveActiveTab()}
                className="gap-1"
              >
                <Save size={12} />
                Save
              </Button>
            </div>
          )}

          <div className="relative min-h-0 min-w-0 flex-1 basis-0 overflow-hidden">
            {activeTab.content === null ? (
              <div className="flex h-full w-full items-center justify-center bg-bg-base">
                <Spinner size={24} />
              </div>
            ) : activeTab.agentDiff ? (
              diffViewMode === 'monaco' ? (
                <MonacoDiffEditor
                  key={`diff-${activeTab.id}-${activeTab.contentRevision}`}
                  filePath={activeTab.filePath}
                  original={activeTab.agentDiff.before}
                  modified={activeTab.agentDiff.after}
                />
              ) : (
                <InlineDiffView
                  key={`inline-diff-${activeTab.id}-${activeTab.contentRevision}`}
                  filePath={activeTab.filePath}
                  before={activeTab.agentDiff.before}
                  after={activeTab.agentDiff.after}
                />
              )
            ) : (
              <MonacoEditor
                key={activeTab.id}
                filePath={activeTab.filePath}
                value={activeTab.content}
                contentRevision={activeTab.contentRevision}
                readOnly={activeTab.isReadOnly}
                onChange={(value) => updateTabContent(activeTab.id, value)}
              />
            )}
          </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
