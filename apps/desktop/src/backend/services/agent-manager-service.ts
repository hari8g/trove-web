import { AgentManager } from '@trove/agent-core';
import path from 'path';
import { randomUUID } from 'node:crypto';
import type {
  ChatMode,
  ModelSelection,
  StagingSelection,
  TroveSettingsState,
} from '@trove/shared-types';
import type { KartonService } from './karton-service.js';
import type { LLMGatewayService } from './llm-gateway-service.js';
import type { RiafManagerService } from './riaf-manager-service.js';
import type { SettingsService } from './settings-service.js';
import type { TerminalService } from './terminal-service.js';
import type { WorkspacePreviewService } from './workspace-preview-service.js';

export class AgentManagerService {
  private manager: AgentManager;
  private kartonService: KartonService;
  private settingsService: SettingsService;

  constructor(opts: {
    llmGatewayService: LLMGatewayService;
    riafManagerService: RiafManagerService;
    terminalService: TerminalService;
    settingsService: SettingsService;
    kartonService: KartonService;
    previewService: WorkspacePreviewService;
  }) {
    this.kartonService = opts.kartonService;
    this.settingsService = opts.settingsService;

    const previewService = opts.previewService;
    const terminalService = opts.terminalService;

    this.manager = new AgentManager({
      llmGateway: opts.llmGatewayService.gateway,
      riafService: opts.riafManagerService.service,
      ptyManager: {
        runCommand: async (command, cwd, _terminalId, onOutput) => {
          return terminalService.runCommand(command, cwd, onOutput);
        },
        openPersistentTerminal: (cwd) => {
          const { terminalId } = terminalService.create({ cwd });
          return terminalId;
        },
        runPersistentCommand: async (id, command, _onOutput) => {
          terminalService.write(id, `${command}\n`);
        },
        killTerminal: (id) => terminalService.kill(id),
      },
      settings: opts.settingsService.agentSettings,
      previewAdapter: {
        probePreviewUrl: (url, timeoutMs) => previewService.probePreviewUrl(url, timeoutMs),
        openPreview: (url) => previewService.openPreview(url),
        tryOpenFromTerminalOutput: (output, command) =>
          previewService.tryOpenFromTerminalOutput(output, command),
        getActivePreviewUrl: () => previewService.getActivePreviewUrl(),
      },
      terminalAdapter: {
        persistentTerminalExists: (id) => terminalService.hasSession(id),
        listPersistentTerminalIds: () => terminalService.listPersistentTerminalIds(),
        createPersistentTerminal: async (cwd) => {
          const { terminalId } = terminalService.create({ cwd: cwd ?? undefined });
          return terminalId;
        },
        runPersistentCommand: async (id, command) => {
          terminalService.write(id, `${command}\n`);
        },
      },
      onDeliveryNotify: (message, level) => {
        this.kartonService.setState((draft) => {
          draft.notifications.push({
            id: randomUUID(),
            type: level === 'warning' ? 'warning' : 'info',
            title: message,
          });
        });
      },
      callbacks: {
        onAgentStateChange: (agentId, snapshot) => {
          this.kartonService.setState((draft) => {
            const existing = draft.agents[agentId];
            const pendingApproval = snapshot.pendingApproval
              ? {
                  type: 'edits' as const,
                  toolId: snapshot.pendingApproval.toolId,
                  toolName: snapshot.pendingApproval.toolName,
                  description: snapshot.pendingApproval.description,
                }
              : null;

            if (!existing) {
              draft.agents[agentId] = {
                id: agentId,
                displayName: null,
                thread: snapshot.thread,
                streamState: snapshot.streamState,
                idleStatus: snapshot.idleStatus,
                pendingApproval,
                mountedWorkspacePaths: snapshot.workspaceRoots,
                chatMode: draft.settings.chatMode,
                modelSelection: draft.settings.chatModelSelection,
                delivery: snapshot.delivery,
              };
            } else {
              existing.thread = snapshot.thread;
              existing.streamState = snapshot.streamState;
              existing.idleStatus = snapshot.idleStatus;
              existing.pendingApproval = pendingApproval;
              existing.mountedWorkspacePaths = snapshot.workspaceRoots;
              if (snapshot.delivery !== undefined) {
                existing.delivery = snapshot.delivery;
              }
            }
          });
        },
        onAgentDeliveryChange: (agentId, delivery) => {
          this.kartonService.setState((draft) => {
            const agent = draft.agents[agentId];
            if (agent) {
              agent.delivery = delivery;
            }
          });
        },
        onFileChanged: (filePath, changeType) => {
          previewService.scheduleReloadAfterWebChange(filePath);
          void this.kartonService.clientProcedures.fileSystem
            .onFileChanged('ui-main', filePath, changeType)
            .catch(() => {});
        },
      },
    });
  }

  ensureAgentForWorkspace(workspacePaths: string[]): string {
    const activeId = this.kartonService.state.activeAgentId;
    if (activeId && this.manager.getAgent(activeId)) {
      this.mergeWorkspacePaths(activeId, workspacePaths);
      return activeId;
    }
    return this.createAgent({ workspacePaths });
  }

  mountWorkspaceOnAgent(agentId: string, rootPath: string): void {
    this.mergeWorkspacePaths(agentId, [rootPath]);
  }

  private mergeWorkspacePaths(agentId: string, workspacePaths: string[]): void {
    if (workspacePaths.length === 0) return;
    this.manager.mergeAgentWorkspaceRoots(agentId, workspacePaths);
    this.kartonService.setState((draft) => {
      const agent = draft.agents[agentId];
      if (!agent) return;
      for (const p of workspacePaths) {
        const normalized = path.resolve(p);
        if (!agent.mountedWorkspacePaths.includes(normalized)) {
          agent.mountedWorkspacePaths.push(normalized);
        }
      }
    });
  }

  createAgent(opts: { workspacePaths: string[]; chatMode?: ChatMode }): string {
    const chatMode = opts.chatMode ?? this.kartonService.state.settings.chatMode;
    const id = this.manager.createAgent({ workspaceRoots: opts.workspacePaths });
    const loop = this.manager.getAgent(id);
    if (loop) {
      loop.updateSettings(this.settingsForAgent(chatMode));
    }

    this.kartonService.setState((draft) => {
      draft.agents[id] = {
        id,
        displayName: null,
        thread: {
          id,
          displayName: null,
          messages: [],
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
        streamState: { type: 'idle' },
        idleStatus: null,
        pendingApproval: null,
        mountedWorkspacePaths: opts.workspacePaths,
        chatMode,
        modelSelection: draft.settings.chatModelSelection,
        delivery: null,
      };
      draft.activeAgentId = id;
    });
    return id;
  }

  deleteAgent(agentId: string): void {
    this.manager.deleteAgent(agentId);
    this.kartonService.setState((draft) => {
      delete draft.agents[agentId];
      if (draft.activeAgentId === agentId) {
        draft.activeAgentId = Object.keys(draft.agents)[0] ?? null;
      }
    });
  }

  selectAgent(agentId: string): void {
    this.kartonService.setState((draft) => {
      if (draft.agents[agentId]) {
        draft.activeAgentId = agentId;
      }
    });
  }

  setAgentMode(agentId: string, mode: ChatMode): void {
    const loop = this.manager.getAgent(agentId);
    if (loop) {
      loop.updateSettings(this.settingsForAgent(mode));
    }
    this.kartonService.setState((draft) => {
      const agent = draft.agents[agentId];
      if (agent) {
        agent.chatMode = mode;
      }
    });
  }

  setAgentModel(agentId: string, selection: ModelSelection): void {
    const loop = this.manager.getAgent(agentId);
    const agentState = this.kartonService.state.agents[agentId];
    const chatMode = agentState?.chatMode ?? this.kartonService.state.settings.chatMode;
    if (loop) {
      const base = this.settingsService.agentSettings;
      loop.updateSettings({
        ...base,
        modelSelectionOfFeature: {
          ...base.modelSelectionOfFeature,
          Chat: selection,
        },
        globalSettings: {
          ...base.globalSettings,
          chatMode,
        },
      });
    }
    this.kartonService.setState((draft) => {
      const agent = draft.agents[agentId];
      if (agent) {
        agent.modelSelection = selection;
      }
    });
  }

  async sendMessage(
    agentId: string,
    content: string,
    stagingSelections?: StagingSelection[],
  ): Promise<void> {
    const agent = this.manager.getAgent(agentId);
    if (!agent) throw new Error(`Agent ${agentId} not found`);
    const agentState = this.kartonService.state.agents[agentId];
    if (agentState?.mountedWorkspacePaths.length) {
      this.manager.mergeAgentWorkspaceRoots(agentId, agentState.mountedWorkspacePaths);
    } else {
      const mountPaths = this.kartonService.state.workspaceMounts.map((m) => m.rootPath);
      if (mountPaths.length > 0) {
        this.mergeWorkspacePaths(agentId, mountPaths);
      }
    }
    agent.updateSettings(this.settingsForAgent(agentState?.chatMode));
    await agent.sendMessage(content, stagingSelections);
  }

  cancelAgent(agentId: string): void {
    this.manager.getAgent(agentId)?.cancel();
  }

  resolveApproval(agentId: string, _toolId: string, result: 'approved' | 'rejected'): void {
    const loop = this.manager.getAgent(agentId);
    if (!loop) return;
    if (result === 'approved') {
      void loop.approvePendingTool();
    } else {
      loop.rejectPendingTool();
    }
    this.kartonService.setState((draft) => {
      const agent = draft.agents[agentId];
      if (agent) {
        agent.pendingApproval = null;
      }
    });
  }

  async rewindToCheckpoint(agentId: string, checkpointIdx: number): Promise<void> {
    await this.manager.rewindToCheckpoint(agentId, checkpointIdx);
  }

  async ensurePreviewLive(
    agentId: string,
  ): Promise<{ opened: boolean; restartedServer: boolean }> {
    return this.manager.ensurePreviewLive(agentId);
  }

  clearDeliveryPendingDiffs(agentId: string): void {
    this.manager.clearDeliveryPendingDiffs(agentId);
  }

  onSettingsUpdated(settings: TroveSettingsState): void {
    this.manager.updateSettings(settings);
    for (const [agentId, agentState] of Object.entries(this.kartonService.state.agents)) {
      const loop = this.manager.getAgent(agentId);
      if (loop) {
        loop.updateSettings(this.settingsForAgent(agentState.chatMode, settings));
      }
    }
    this.kartonService.setState((draft) => {
      for (const agent of Object.values(draft.agents)) {
        agent.modelSelection = draft.settings.chatModelSelection;
      }
    });
  }

  private settingsForAgent(
    chatMode?: ChatMode,
    base: TroveSettingsState = this.settingsService.agentSettings,
  ): TroveSettingsState {
    const mode = chatMode ?? base.globalSettings.chatMode;
    if (mode === base.globalSettings.chatMode) {
      return base;
    }
    return {
      ...base,
      globalSettings: {
        ...base.globalSettings,
        chatMode: mode,
      },
    };
  }
}
