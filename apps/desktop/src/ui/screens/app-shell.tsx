import { useEffect, useState } from 'react';
import { useKartonState } from '../hooks/use-karton';
import {
  isOnboardingComplete,
  markOnboardingComplete,
} from '../lib/onboarding-storage';
import { FileTreePanel } from './file-tree/file-tree-panel';
import { EditorProvider } from './main-content/editor-context';
import { MainContent } from './main-content/main-content';
import { SettingsScreen } from './settings/settings-screen';
import { Onboarding } from './onboarding/onboarding';
import { Sidebar } from './sidebar/sidebar';
import { TerminalPanel } from './terminal/terminal-panel';
import { TitleBar } from './title-bar';

export function AppShell() {
  const settings = useKartonState((s) => s.settings);
  const ui = useKartonState((s) => s.ui);

  const [sidebarWidth, setSidebarWidth] = useState(280);
  const [fileTreeWidth, setFileTreeWidth] = useState(240);
  const [terminalHeight, setTerminalHeight] = useState(220);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [onboardingDone, setOnboardingDone] = useState(isOnboardingComplete);

  useEffect(() => {
    const unsubscribe = window.electron?.onMenuAction?.((action) => {
      if (action === 'open-settings') {
        setSettingsOpen(true);
      }
      if (action === 'save-file') {
        window.dispatchEvent(new CustomEvent('trove:save-file'));
      }
    });
    return () => unsubscribe?.();
  }, []);

  const hasAnyProvider = Object.values(settings.settingsOfProvider).some(
    (p) => p?._didFillInProviderSettings === true,
  );

  if (!onboardingDone) {
    return (
      <Onboarding
        initialStep={hasAnyProvider ? 'workspace' : 'welcome'}
        onComplete={() => {
          markOnboardingComplete();
          setOnboardingDone(true);
        }}
      />
    );
  }

  if (!hasAnyProvider) {
    return (
      <Onboarding
        onComplete={() => {
          markOnboardingComplete();
          setOnboardingDone(true);
        }}
      />
    );
  }

  return (
    <EditorProvider>
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-bg-base">
        <TitleBar />

        <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
          {ui.sidebarOpen && (
          <>
            <div
              className="flex flex-col overflow-hidden border-r border-border-subtle"
              style={{ width: sidebarWidth, minWidth: 200, maxWidth: 480 }}
            >
              <Sidebar />
            </div>
            <ResizeHandle axis="horizontal" onResize={setSidebarWidth} min={200} />
          </>
        )}

        <div className="flex min-h-0 min-w-0 flex-1 basis-0 flex-col overflow-hidden">
          <div className="flex min-h-0 min-w-0 flex-1 basis-0 overflow-hidden">
            {ui.fileTreeOpen && (
              <>
                <div
                  className="flex h-full min-h-0 shrink-0 flex-col overflow-hidden border-r border-border-subtle bg-bg-base"
                  style={{ width: fileTreeWidth, minWidth: 160, maxWidth: 480 }}
                >
                  <FileTreePanel />
                </div>
                <ResizeHandle axis="horizontal" onResize={setFileTreeWidth} min={160} />
              </>
            )}

            <div className="relative min-h-0 min-w-0 flex-1 basis-0 overflow-hidden">
              {settingsOpen ? (
                <SettingsScreen onClose={() => setSettingsOpen(false)} />
              ) : (
                <MainContent />
              )}
            </div>
          </div>

          {terminalOpen && (
            <>
              <ResizeHandle
                axis="vertical"
                onResize={setTerminalHeight}
                min={120}
                max={480}
              />
              <div className="min-h-0 shrink-0 overflow-hidden" style={{ height: terminalHeight, minHeight: 120, maxHeight: 480 }}>
                <TerminalPanel onClose={() => setTerminalOpen(false)} />
              </div>
            </>
          )}
        </div>
      </div>

      <StatusBar
        onToggleTerminal={() => setTerminalOpen((open) => !open)}
        onOpenSettings={() => setSettingsOpen(true)}
        terminalOpen={terminalOpen}
        settingsOpen={settingsOpen}
      />
    </div>
    </EditorProvider>
  );
}

function ResizeHandle({
  axis,
  onResize,
  min,
  max,
}: {
  axis: 'horizontal' | 'vertical';
  onResize: (size: number) => void;
  min: number;
  max?: number;
}) {
  const isHorizontal = axis === 'horizontal';

  return (
    <div
      className={
        isHorizontal
          ? 'w-1 cursor-col-resize transition-colors hover:bg-trove-blue/30 active:bg-trove-blue/50'
          : 'h-1 cursor-row-resize border-t border-border-subtle transition-colors hover:bg-trove-blue/30 active:bg-trove-blue/50'
      }
      onMouseDown={(startE) => {
        startE.preventDefault();
        const sizeEl = isHorizontal
          ? (startE.currentTarget.previousElementSibling as HTMLElement | null)
          : (startE.currentTarget.nextElementSibling as HTMLElement | null);
        const startSize = isHorizontal
          ? (sizeEl?.getBoundingClientRect().width ?? min)
          : (sizeEl?.getBoundingClientRect().height ?? min);
        const startPos = isHorizontal ? startE.clientX : startE.clientY;

        const onMove = (e: MouseEvent) => {
          const delta = (isHorizontal ? e.clientX : startPos - e.clientY) - (isHorizontal ? startPos : 0);
          const next = isHorizontal ? startSize + delta : startSize + delta;
          onResize(max ? Math.min(max, Math.max(min, next)) : Math.max(min, next));
        };

        const onUp = () => {
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup', onUp);
        };

        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
      }}
    />
  );
}

function StatusBar({
  onToggleTerminal,
  onOpenSettings,
  terminalOpen,
  settingsOpen,
}: {
  onToggleTerminal: () => void;
  onOpenSettings: () => void;
  terminalOpen: boolean;
  settingsOpen: boolean;
}) {
  const agents = useKartonState((s) => s.agents);
  const activeAgents = Object.values(agents).filter((a) => a.streamState.type !== 'idle').length;

  return (
    <div className="flex h-6 items-center gap-3 border-t border-border-subtle bg-bg-surface px-3 text-xs text-fg-tertiary titlebar-no-drag">
      {activeAgents > 0 && (
        <span className="flex items-center gap-1 text-trove-blue">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-trove-blue" />
          {activeAgents} agent{activeAgents > 1 ? 's' : ''} running
        </span>
      )}
      <div className="flex-1" />
      <button
        type="button"
        onClick={onOpenSettings}
        className={`transition-colors hover:text-fg-primary ${settingsOpen ? 'text-fg-primary' : ''}`}
      >
        Settings
      </button>
      <button
        type="button"
        onClick={onToggleTerminal}
        className={`transition-colors hover:text-fg-primary ${terminalOpen ? 'text-fg-primary' : ''}`}
      >
        Terminal
      </button>
    </div>
  );
}
