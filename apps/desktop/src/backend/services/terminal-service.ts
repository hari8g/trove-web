import path from 'path';
import pty from 'node-pty';
import { v4 as uuidv4 } from 'uuid';
import type { KartonService } from './karton-service.js';

type PtySession = {
  id: string;
  process: pty.IPty;
  agentId: string | null;
  cwd: string;
  outputBuffer: string;
  outputListeners: Set<(data: string) => void>;
};

const MAX_OUTPUT_BUFFER = 500_000;

export class TerminalService {
  private sessions = new Map<string, PtySession>();
  private kartonService: KartonService;

  constructor(opts: { kartonService: KartonService }) {
    this.kartonService = opts.kartonService;
  }

  create(opts: { cwd?: string; agentId?: string }): { terminalId: string } {
    const terminalId = uuidv4();
    const cwd = opts.cwd ?? process.env.HOME ?? '/tmp';
    const shell = process.env.SHELL ?? '/bin/zsh';

    const proc = pty.spawn(shell, [], {
      name: 'xterm-256color',
      cols: 80,
      rows: 24,
      cwd,
      env: { ...process.env } as Record<string, string>,
    });

    const session: PtySession = {
      id: terminalId,
      process: proc,
      agentId: opts.agentId ?? null,
      cwd,
      outputBuffer: '',
      outputListeners: new Set(),
    };

    proc.onData((data: string) => {
      session.outputBuffer =
        (session.outputBuffer + data).slice(-MAX_OUTPUT_BUFFER);
      for (const listener of session.outputListeners) {
        listener(data);
      }
      void this.kartonService.clientProcedures.terminal
        .onData('ui-main', terminalId, data)
        .catch(() => {});
    });

    proc.onExit(({ exitCode }: { exitCode: number }) => {
      void this.kartonService.clientProcedures.terminal
        .onExit('ui-main', terminalId, exitCode)
        .catch(() => {});
      this.sessions.delete(terminalId);
      this.kartonService.setState((draft) => {
        if (draft.terminals[terminalId]) {
          draft.terminals[terminalId].isAlive = false;
        }
      });
    });

    this.sessions.set(terminalId, session);

    this.kartonService.setState((draft) => {
      draft.terminals[terminalId] = {
        id: terminalId,
        agentId: opts.agentId ?? null,
        title: path.basename(shell),
        cwd,
        isAlive: true,
      };
    });

    return { terminalId };
  }

  write(terminalId: string, data: string): void {
    this.sessions.get(terminalId)?.process.write(data);
  }

  resize(terminalId: string, cols: number, rows: number): void {
    this.sessions.get(terminalId)?.process.resize(cols, rows);
  }

  kill(terminalId: string): void {
    const session = this.sessions.get(terminalId);
    if (session) {
      session.process.kill();
      this.sessions.delete(terminalId);
    }
  }

  hasSession(terminalId: string): boolean {
    return this.sessions.has(terminalId);
  }

  /** Run a one-shot command in a new PTY and wait for exit or timeout. */
  async runCommand(
    command: string,
    cwd: string | null,
    onOutput?: (data: string) => void,
    timeoutMs = 120_000,
  ): Promise<{ exitCode: number; output: string }> {
    const { terminalId } = this.create({ cwd: cwd ?? undefined });
    const session = this.sessions.get(terminalId);
    if (!session) {
      return { exitCode: 1, output: 'Failed to create terminal session' };
    }

    if (onOutput) {
      session.outputListeners.add(onOutput);
    }

    return new Promise((resolve) => {
      let settled = false;
      const finish = (exitCode: number) => {
        if (settled) return;
        settled = true;
        if (onOutput) session.outputListeners.delete(onOutput);
        this.kill(terminalId);
        resolve({ exitCode, output: session.outputBuffer });
      };

      session.process.onExit(({ exitCode }: { exitCode: number }) => finish(exitCode));

      session.process.write(`${command}\n`);

      setTimeout(() => finish(124), timeoutMs);
    });
  }

  listPersistentTerminalIds(): string[] {
    return [...this.sessions.keys()];
  }

  async teardown(): Promise<void> {
    for (const session of this.sessions.values()) {
      try {
        session.process.kill();
      } catch {
        // ignore
      }
    }
    this.sessions.clear();
  }
}
