import { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';
import { Plus, X } from 'lucide-react';
import { useKartonProcedure, useKartonState } from '../../hooks/use-karton';
import { useElementSize } from '../../hooks/use-element-size';
import { TROVE_EVENTS } from '../../lib/trove-events';
import { Button } from '../../components/ui/button';
import '@xterm/xterm/css/xterm.css';

const xtermTheme = {
  background: '#0F0F0F',
  foreground: '#F0F0F0',
  cursor: '#4A90E2',
  black: '#1A1A1A',
  red: '#E74C3C',
  green: '#2ECC71',
  yellow: '#F39C12',
  blue: '#4A90E2',
  magenta: '#9B59B6',
  cyan: '#1ABC9C',
  white: '#ECF0F1',
  brightBlack: '#444444',
  brightRed: '#E74C3C',
  brightGreen: '#27AE60',
  brightYellow: '#F1C40F',
  brightBlue: '#3498DB',
  brightMagenta: '#8E44AD',
  brightCyan: '#16A085',
  brightWhite: '#F0F0F0',
};

export function TerminalPanel({ onClose }: { onClose: () => void }) {
  const [terminalIds, setTerminalIds] = useState<string[]>([]);
  const [activeTerminalId, setActiveTerminalId] = useState<string | null>(null);
  const { terminal } = useKartonProcedure();
  const workspaceRoot = useKartonState((s) => s.workspaceMounts[0]?.rootPath);
  const terminalStates = useKartonState((s) => s.terminals);
  const createdRef = useRef(false);

  const openNewTerminal = useCallback(async () => {
    const { terminalId } = await terminal.create({
      cwd: workspaceRoot,
    });
    setTerminalIds((ids) => [...ids, terminalId]);
    setActiveTerminalId(terminalId);
  }, [terminal, workspaceRoot]);

  const closeTerminal = useCallback(
    async (id: string) => {
      await terminal.kill(id);
      setTerminalIds((ids) => {
        const next = ids.filter((tid) => tid !== id);
        setActiveTerminalId((current) => {
          if (current !== id) return current;
          const closedIdx = ids.indexOf(id);
          return next[Math.min(closedIdx, next.length - 1)] ?? null;
        });
        return next;
      });
    },
    [terminal],
  );

  const handlePanelClose = useCallback(async () => {
    for (const id of terminalIds) {
      await terminal.kill(id);
    }
    setTerminalIds([]);
    setActiveTerminalId(null);
    onClose();
  }, [onClose, terminal, terminalIds]);

  useEffect(() => {
    if (createdRef.current) return;
    createdRef.current = true;
    void openNewTerminal();
  }, [openNewTerminal]);

  useEffect(() => {
    const onExit = (event: Event) => {
      const { terminalId } = (event as CustomEvent<{ terminalId: string }>).detail;
      setTerminalIds((ids) => {
        const next = ids.filter((id) => id !== terminalId);
        setActiveTerminalId((current) => {
          if (current !== terminalId) return current;
          return next[next.length - 1] ?? null;
        });
        return next;
      });
    };
    window.addEventListener(TROVE_EVENTS.terminalExit, onExit);
    return () => window.removeEventListener(TROVE_EVENTS.terminalExit, onExit);
  }, []);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-bg-base">
      <div className="flex h-8 shrink-0 items-center gap-1 border-b border-border-subtle bg-bg-surface px-2">
        {terminalIds.map((id) => {
          const title = terminalStates[id]?.title ?? 'Terminal';
          return (
            <div
              key={id}
              className={`group flex max-w-[160px] items-center gap-0.5 rounded px-1 ${
                activeTerminalId === id
                  ? 'border border-border-default bg-bg-overlay text-fg-primary'
                  : 'text-fg-tertiary hover:bg-bg-highlight hover:text-fg-secondary'
              }`}
            >
              <button
                type="button"
                onClick={() => setActiveTerminalId(id)}
                className="truncate px-1 py-0.5 text-xs titlebar-no-drag"
              >
                {title}
              </button>
              <button
                type="button"
                onClick={() => void closeTerminal(id)}
                className="rounded p-0.5 opacity-0 transition-opacity hover:bg-bg-highlight group-hover:opacity-100 titlebar-no-drag"
                title="Close terminal"
              >
                <X size={10} />
              </button>
            </div>
          );
        })}
        <Button variant="ghost" size="icon" onClick={() => void openNewTerminal()} title="New Terminal">
          <Plus size={11} />
        </Button>
        <div className="flex-1" />
        <Button variant="ghost" size="icon" onClick={() => void handlePanelClose()} title="Close Terminal Panel">
          <X size={11} />
        </Button>
      </div>

      <div className="relative min-h-0 flex-1 basis-0 overflow-hidden">
        {activeTerminalId && (
          <TerminalInstance key={activeTerminalId} terminalId={activeTerminalId} />
        )}
      </div>
    </div>
  );
}

function TerminalInstance({ terminalId }: { terminalId: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const xtermRef = useRef<XTerm | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const { terminal } = useKartonProcedure();
  const size = useElementSize(containerRef);
  const canMount = size.width > 0 && size.height > 0;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !canMount) return;

    const xterm = new XTerm({
      theme: xtermTheme,
      fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
      fontSize: 13,
      lineHeight: 1.4,
      cursorBlink: true,
      cursorStyle: 'bar',
      scrollback: 5000,
      allowProposedApi: true,
      convertEol: true,
    });

    const fitAddon = new FitAddon();
    xterm.loadAddon(fitAddon);

    try {
      const webglAddon = new WebglAddon();
      xterm.loadAddon(webglAddon);
    } catch {
      // WebGL not available — canvas renderer is fine
    }

    xterm.open(container);
    fitAddon.fit();
    xtermRef.current = xterm;
    fitAddonRef.current = fitAddon;

    void terminal.resize(terminalId, xterm.cols, xterm.rows);

    const writeDisposer = xterm.onData((data) => {
      void terminal.write(terminalId, data);
    });

    const handleData = (event: Event) => {
      const { terminalId: id, data } = (
        event as CustomEvent<{ terminalId: string; data: string }>
      ).detail;
      if (id === terminalId) xterm.write(data);
    };

    window.addEventListener(TROVE_EVENTS.terminalData, handleData);

    return () => {
      writeDisposer.dispose();
      window.removeEventListener(TROVE_EVENTS.terminalData, handleData);
      xterm.dispose();
      xtermRef.current = null;
      fitAddonRef.current = null;
    };
  }, [canMount, terminal, terminalId]);

  useEffect(() => {
    const xterm = xtermRef.current;
    const fitAddon = fitAddonRef.current;
    if (!xterm || !fitAddon || !canMount) return;

    fitAddon.fit();
    void terminal.resize(terminalId, xterm.cols, xterm.rows);
  }, [canMount, size.width, size.height, terminal, terminalId]);

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 overflow-hidden px-2 py-1"
    />
  );
}
