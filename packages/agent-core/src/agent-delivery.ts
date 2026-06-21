import type {
  AgentDeliveryStatus,
  AgentDeliverySummary,
  BuiltinToolCallParams,
  TerminalResolveReason,
  WorkspaceProfile,
} from '@trove/shared-types';
import { removeAnsiEscapeCodes } from './string-utils.js';
import {
  DEV_SERVER_COMMAND_PATTERN,
  isDevServerCommand,
  isLongRunningTerminalCommand,
  isPackageInstallCommand,
  SERVER_READY_OUTPUT_PATTERN,
  terminalCommandLooksSuccessful,
} from './prompts.js';
import { buildDeliveryNextStepsMessage } from './agent-delivery-next-steps.js';
import { extractPreviewUrl } from './preview-url-utils.js';

export type TerminalToolParams =
  | BuiltinToolCallParams['run_command']
  | BuiltinToolCallParams['run_persistent_command'];

export type TerminalToolResult = {
  result: string;
  resolveReason: TerminalResolveReason;
  autoPersistentTerminalId?: string;
};

export type WorkspacePreviewAdapter = {
  probePreviewUrl: (url: string, timeoutMs?: number) => Promise<boolean>;
  openPreview: (url: string) => Promise<boolean>;
  tryOpenFromTerminalOutput: (output: string, command?: string) => Promise<boolean>;
  getActivePreviewUrl: () => string | undefined;
};

export type PtyRestartAdapter = {
  persistentTerminalExists: (id: string) => boolean;
  listPersistentTerminalIds: () => string[];
  createPersistentTerminal: (cwd?: string | null) => Promise<string>;
  runPersistentCommand: (terminalId: string, command: string) => Promise<void>;
};

export type AgentDeliveryDeps = {
  getWorkspaceProfile?: () => WorkspaceProfile | null | Promise<WorkspaceProfile | null>;
  preview?: WorkspacePreviewAdapter;
  terminal?: PtyRestartAdapter;
  onNotify?: (message: string, level: 'info' | 'warning') => void;
  onChange?: (delivery: AgentDeliverySummary | null) => void;
};

const isLocalhostCurlCommand = (command: string): boolean =>
  /\b(curl|wget|httpie|httpx)\b/i.test(command) &&
  /\b(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)\b/i.test(command);

const isBuildOrCompileCommand = (command: string): boolean =>
  isLongRunningTerminalCommand(command) && !isDevServerCommand(command);

const commandSucceeded = (
  command: string,
  output: string,
  resolveReason: TerminalResolveReason,
): boolean => {
  if (resolveReason.type === 'server_ready') return true;
  if (resolveReason.type === 'timeout' && resolveReason.reason === 'snapshot') return true;
  if (resolveReason.type === 'done' && resolveReason.exitCode === 0) {
    return terminalCommandLooksSuccessful(command, output, resolveReason.exitCode);
  }
  return false;
};

const shortCommandLabel = (command: string): string => {
  const trimmed = command.trim();
  if (trimmed.length <= 64) return trimmed;
  return `${trimmed.slice(0, 61)}...`;
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export class AgentDeliveryService {
  private deliveryByThread = new Map<string, AgentDeliverySummary>();
  private deps: AgentDeliveryDeps;

  constructor(deps: AgentDeliveryDeps = {}) {
    this.deps = deps;
  }

  setOnChange(handler: AgentDeliveryDeps['onChange']): void {
    this.deps.onChange = handler;
  }

  getDelivery(threadId: string): AgentDeliverySummary | null {
    return this.deliveryByThread.get(threadId) ?? null;
  }

  clearDelivery(threadId: string): void {
    if (this.deliveryByThread.delete(threadId)) {
      this.deps.onChange?.(null);
    }
  }

  private mergeDelivery(
    threadId: string,
    patch: Partial<AgentDeliverySummary> & { status: AgentDeliveryStatus },
  ): AgentDeliverySummary {
    const prev = this.deliveryByThread.get(threadId);
    const next: AgentDeliverySummary = {
      status: patch.status,
      buildCommand: patch.buildCommand ?? prev?.buildCommand,
      serverCommand: patch.serverCommand ?? prev?.serverCommand,
      previewUrl: patch.previewUrl ?? prev?.previewUrl,
      buildLabel: patch.buildLabel ?? prev?.buildLabel,
      serverLabel: patch.serverLabel ?? prev?.serverLabel,
      previewOpenedInEditor: patch.previewOpenedInEditor ?? prev?.previewOpenedInEditor ?? false,
      persistentTerminalId: patch.persistentTerminalId ?? prev?.persistentTerminalId,
      pendingDiffCount: patch.pendingDiffCount ?? prev?.pendingDiffCount,
      filesChanged: patch.filesChanged ?? prev?.filesChanged,
    };
    this.deliveryByThread.set(threadId, next);
    this.deps.onChange?.(next);
    return next;
  }

  private async suggestedServerCommand(): Promise<string | undefined> {
    const profile = await this.deps.getWorkspaceProfile?.();
    const start = profile?.buildCommands.find((c) => c.purpose === 'start');
    if (start) return start.command;
    const pm = profile?.packageManagers[0] ?? 'npm';
    for (const name of ['dev', 'start', 'serve', 'server']) {
      const candidate = `${pm} run ${name}`;
      if (DEV_SERVER_COMMAND_PATTERN.test(candidate)) return candidate;
    }
    return undefined;
  }

  private async waitForPreviewUrl(url: string, maxWaitMs: number): Promise<boolean> {
    const probe = this.deps.preview?.probePreviewUrl;
    if (!probe) return false;

    const deadline = Date.now() + maxWaitMs;
    while (Date.now() < deadline) {
      if (await probe(url, 2_000)) return true;
      await sleep(750);
    }
    return false;
  }

  private async resolvePersistentTerminalId(existingId?: string): Promise<string> {
    const terminal = this.deps.terminal;
    if (!terminal) throw new Error('Terminal adapter not configured');

    if (existingId && terminal.persistentTerminalExists(existingId)) {
      return existingId;
    }
    const ids = terminal.listPersistentTerminalIds();
    if (ids.length > 0) return ids[0]!;
    return terminal.createPersistentTerminal(null);
  }

  private async restartDevServer(
    serverCommand: string,
    persistentTerminalId?: string,
  ): Promise<string> {
    const terminal = this.deps.terminal;
    if (!terminal) throw new Error('Terminal adapter not configured');

    const terminalId = await this.resolvePersistentTerminalId(persistentTerminalId);
    this.deps.onNotify?.('Starting dev server in Trove Agent terminal…', 'info');
    await terminal.runPersistentCommand(terminalId, serverCommand);
    return terminalId;
  }

  private async openPreviewInEditor(url: string): Promise<boolean> {
    const openPreview = this.deps.preview?.openPreview;
    if (!openPreview) return false;

    const opened = await openPreview(url);
    if (!opened) {
      this.deps.onNotify?.(
        `Could not open ${url} in the workspace browser. Use "Open in editor" from the delivery card.`,
        'warning',
      );
    }
    return opened;
  }

  async ensurePreviewLive(
    threadId: string,
  ): Promise<{ opened: boolean; restartedServer: boolean }> {
    const delivery = this.deliveryByThread.get(threadId);
    if (!delivery?.previewUrl) {
      return { opened: false, restartedServer: false };
    }

    const url = delivery.previewUrl;
    let restartedServer = false;
    const probe = this.deps.preview?.probePreviewUrl;
    let reachable = probe ? await probe(url) : false;

    if (!reachable && delivery.serverCommand && this.deps.terminal) {
      const terminalId = await this.restartDevServer(
        delivery.serverCommand,
        delivery.persistentTerminalId,
      );
      restartedServer = true;
      this.mergeDelivery(threadId, {
        status: delivery.status,
        persistentTerminalId: terminalId,
        serverCommand: delivery.serverCommand,
        serverLabel: delivery.serverLabel,
        previewUrl: url,
      });
      reachable = await this.waitForPreviewUrl(url, 45_000);
    }

    if (!reachable) {
      this.deps.onNotify?.(
        `${url} is not responding yet. Check the Trove Agent terminal — the dev server runs there.`,
        'warning',
      );
      return { opened: false, restartedServer };
    }

    const opened = await this.openPreviewInEditor(url);
    if (opened) {
      this.mergeDelivery(threadId, {
        status: delivery.status === 'build_succeeded' ? 'verified' : delivery.status,
        previewUrl: url,
        previewOpenedInEditor: true,
        persistentTerminalId: delivery.persistentTerminalId,
        serverCommand: delivery.serverCommand,
        serverLabel: delivery.serverLabel,
      });
      if (restartedServer) {
        this.deps.onNotify?.(
          `Dev server restarted in Trove Agent terminal — opened ${url}.`,
          'info',
        );
      }
    }
    return { opened, restartedServer };
  }

  handleLiveTerminalOutput(threadId: string, command: string, output: string): void {
    if (!command.trim() || !output.trim()) return;

    const isDev = isDevServerCommand(command);
    const isCurl = isLocalhostCurlCommand(command);
    if (!isDev && !isCurl) return;

    if (
      isDev &&
      !SERVER_READY_OUTPUT_PATTERN.test(output) &&
      !/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0):\d{2,5}/i.test(output)
    ) {
      return;
    }

    const delivery = this.deliveryByThread.get(threadId);
    const previewUrl = extractPreviewUrl(output, command);
    if (!previewUrl) return;

    const tryOpen = this.deps.preview?.tryOpenFromTerminalOutput;

    if (delivery?.previewOpenedInEditor && tryOpen) {
      void tryOpen(output, command);
      return;
    }

    const mergeBase = {
      status: (isCurl ? 'verified' : 'server_running') as AgentDeliveryStatus,
      serverCommand: isDev ? command : delivery?.serverCommand,
      serverLabel: isDev ? shortCommandLabel(command) : delivery?.serverLabel,
      previewUrl,
      persistentTerminalId: delivery?.persistentTerminalId,
    };

    this.mergeDelivery(threadId, {
      ...mergeBase,
      previewOpenedInEditor: delivery?.previewOpenedInEditor ?? false,
    });

    if (tryOpen) {
      void tryOpen(output, command).then((opened) => {
        if (!opened) return;
        this.mergeDelivery(threadId, {
          ...mergeBase,
          previewUrl: this.deps.preview?.getActivePreviewUrl() ?? previewUrl,
          previewOpenedInEditor: true,
        });
        if (isDev) {
          this.deps.onNotify?.(`Dev server ready — opened ${previewUrl} in the editor.`, 'info');
        }
      });
    }
  }

  async handleTerminalToolResult(
    threadId: string,
    toolName: 'run_command' | 'run_persistent_command',
    params: TerminalToolParams,
    result: TerminalToolResult,
  ): Promise<void> {
    const command = 'command' in params ? params.command : '';
    const { resolveReason, result: rawOutput, autoPersistentTerminalId } = result;
    const persistentFromParams =
      toolName === 'run_persistent_command'
        ? (params as BuiltinToolCallParams['run_persistent_command']).persistentTerminalId
        : autoPersistentTerminalId;
    const plainOutput = removeAnsiEscapeCodes(rawOutput);
    if (!commandSucceeded(command, plainOutput, resolveReason)) return;

    const url = extractPreviewUrl(plainOutput, command);

    if (isLocalhostCurlCommand(command) && resolveReason.type === 'done' && resolveReason.exitCode === 0) {
      const previewUrl = url ?? extractPreviewUrl(plainOutput);
      const prev = this.deliveryByThread.get(threadId);
      const serverCommand = prev?.serverCommand ?? (await this.suggestedServerCommand());
      this.mergeDelivery(threadId, {
        status: 'verified',
        previewUrl,
        serverCommand,
        serverLabel: prev?.serverLabel,
        persistentTerminalId: prev?.persistentTerminalId ?? persistentFromParams,
      });
      if (previewUrl) {
        void this.ensurePreviewLive(threadId);
      }
      return;
    }

    if (isDevServerCommand(command) || toolName === 'run_persistent_command') {
      this.mergeDelivery(threadId, {
        status: 'server_running',
        serverCommand: command,
        serverLabel: shortCommandLabel(command),
        previewUrl: url,
        persistentTerminalId: persistentFromParams,
      });
      if (url) {
        void this.ensurePreviewLive(threadId);
      }
      return;
    }

    if (isPackageInstallCommand(command) && resolveReason.type === 'done') {
      const serverCommand = await this.suggestedServerCommand();
      this.mergeDelivery(threadId, {
        status: 'build_succeeded',
        buildCommand: command,
        buildLabel: shortCommandLabel(command),
        serverCommand,
        serverLabel: serverCommand ? shortCommandLabel(serverCommand) : undefined,
      });
      return;
    }

    if (isBuildOrCompileCommand(command) && resolveReason.type === 'done') {
      const serverCommand = await this.suggestedServerCommand();
      this.mergeDelivery(threadId, {
        status: 'build_succeeded',
        buildCommand: command,
        buildLabel: shortCommandLabel(command),
        serverCommand,
        serverLabel: serverCommand ? shortCommandLabel(serverCommand) : undefined,
        previewUrl: url,
      });
    }
  }

  finalizeDelivery(threadId: string): void {
    const delivery = this.deliveryByThread.get(threadId);
    if (!delivery?.previewUrl) return;
    void this.ensurePreviewLive(threadId);
  }

  setPendingDiffs(threadId: string, pendingDiffCount: number, filesChanged: string[]): void {
    const prev = this.deliveryByThread.get(threadId);
    const next: AgentDeliverySummary = {
      status: prev?.status ?? 'build_succeeded',
      buildCommand: prev?.buildCommand,
      serverCommand: prev?.serverCommand,
      previewUrl: prev?.previewUrl,
      buildLabel: prev?.buildLabel,
      serverLabel: prev?.serverLabel,
      previewOpenedInEditor: prev?.previewOpenedInEditor ?? false,
      persistentTerminalId: prev?.persistentTerminalId,
      pendingDiffCount,
      filesChanged,
    };
    this.deliveryByThread.set(threadId, next);
    this.deps.onChange?.(next);
  }

  getNextStepsMessage(threadId: string): string | null {
    const delivery = this.deliveryByThread.get(threadId);
    if (!delivery?.previewUrl && !delivery?.pendingDiffCount) {
      return null;
    }
    return buildDeliveryNextStepsMessage(delivery);
  }
}

export { buildDeliveryNextStepsMessage };
