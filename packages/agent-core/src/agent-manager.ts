import { AgentLoop, type AgentStreamState } from './agent-loop.js';
import type { TroveSettingsState, ChatThread, AgentDeliverySummary } from '@trove/shared-types';
import type { LLMGateway } from '@trove/llm-gateway';
import type { RiafService } from '@trove/riaf';
import path from 'path';
import { ToolsService, type PtyManager } from './tools-service.js';
import { createMessageConverter } from './message-converter.js';
import { createLlmMessageAdapter } from './llm-adapter.js';
import { DirectoryStrService } from './directory-str.js';
import { createNoopUsageMetering, type UsageMeteringService } from './usage-metering.js';
import {
  AgentDeliveryService,
  type AgentDeliveryDeps,
  type PtyRestartAdapter,
  type WorkspacePreviewAdapter,
} from './agent-delivery.js';

export type AgentStateSnapshot = {
  id: string;
  thread: ChatThread;
  streamState: AgentStreamState;
  idleStatus: { title: string; detail?: string } | null;
  pendingApproval: { toolName: string; toolId: string; description: string } | null;
  workspaceRoots: string[];
  delivery: AgentDeliverySummary | null;
};

export type AgentManagerCallbacks = {
  onAgentStateChange: (agentId: string, snapshot: AgentStateSnapshot) => void;
  onAgentDeliveryChange?: (agentId: string, delivery: AgentDeliverySummary | null) => void;
  onFileChanged?: (filePath: string, changeType: 'edit' | 'create' | 'delete') => void;
};

type AgentRuntime = {
  loop: AgentLoop;
  deliveryService: AgentDeliveryService;
  workspaceRoots: string[];
  streamState: AgentStreamState;
  idleStatus: { title: string; detail?: string } | null;
  pendingApproval: AgentStateSnapshot['pendingApproval'];
  delivery: AgentDeliverySummary | null;
};

export class AgentManager {
  private agents = new Map<string, AgentRuntime>();
  private llmGateway: LLMGateway;
  private riafService: RiafService;
  private ptyManager: PtyManager;
  private callbacks: AgentManagerCallbacks;
  private settings: TroveSettingsState;
  private usageMetering: UsageMeteringService;
  private previewAdapter?: WorkspacePreviewAdapter;
  private terminalAdapter?: PtyRestartAdapter;
  private onDeliveryNotify?: AgentDeliveryDeps['onNotify'];

  constructor(opts: {
    llmGateway: LLMGateway;
    riafService: RiafService;
    ptyManager: PtyManager;
    callbacks: AgentManagerCallbacks;
    settings: TroveSettingsState;
    usageMetering?: UsageMeteringService;
    previewAdapter?: WorkspacePreviewAdapter;
    terminalAdapter?: PtyRestartAdapter;
    onDeliveryNotify?: AgentDeliveryDeps['onNotify'];
  }) {
    this.llmGateway = opts.llmGateway;
    this.riafService = opts.riafService;
    this.ptyManager = opts.ptyManager;
    this.callbacks = opts.callbacks;
    this.settings = opts.settings;
    this.usageMetering = opts.usageMetering ?? createNoopUsageMetering();
    this.previewAdapter = opts.previewAdapter;
    this.terminalAdapter = opts.terminalAdapter;
    this.onDeliveryNotify = opts.onDeliveryNotify;
  }

  createAgent(opts: { workspaceRoots: string[] }): string {
    const workspaceRoots = opts.workspaceRoots.map((p) => path.resolve(p));
    const directoryStrService = new DirectoryStrService(workspaceRoots);
    const toolsService = new ToolsService({
      ptyManager: this.ptyManager,
      riafService: this.riafService,
      workspaceRoots,
      directoryStrService,
      settings: this.settings,
      onFileChanged: this.callbacks.onFileChanged,
    });
    const messageConverter = createMessageConverter({
      getSettings: () => this.settings,
      riafService: this.riafService,
      directoryStrService,
      getWorkspaceRoots: () => workspaceRoots,
    });
    const llmAdapter = createLlmMessageAdapter(this.llmGateway, () => this.settings.settingsOfProvider);

    const runtime: Partial<AgentRuntime> = {
      workspaceRoots,
      streamState: { type: 'idle' },
      idleStatus: null,
      pendingApproval: null,
      delivery: null,
    };

    const deliveryService = new AgentDeliveryService({
      getWorkspaceProfile: async () => {
        const root = workspaceRoots[0];
        if (!root) return null;
        try {
          return await this.riafService.getWorkspaceProfile(root);
        } catch {
          return null;
        }
      },
      preview: this.previewAdapter,
      terminal: this.terminalAdapter,
      onNotify: this.onDeliveryNotify,
    });

    const agent = new AgentLoop({
      settings: this.settings,
      llmGateway: this.llmGateway,
      toolsService,
      messageConverter,
      llmAdapter,
      riafService: this.riafService,
      usageMetering: this.usageMetering,
      deliveryService,
      callbacks: {
        onStateChange: (thread) => {
          const rt = this.agents.get(agent.id);
          if (rt) this._notify(agent.id, rt, thread);
        },
        onStreamStateChange: (state) => {
          const rt = this.agents.get(agent.id);
          if (rt) {
            rt.streamState = state;
            if (state.type !== 'awaiting_user') {
              rt.pendingApproval = null;
            }
            this._notify(agent.id, rt, agent.currentThread);
          }
        },
        onIdleStatusChange: (status) => {
          const rt = this.agents.get(agent.id);
          if (rt) {
            rt.idleStatus = status;
            this._notify(agent.id, rt, agent.currentThread);
          }
        },
        onDeliveryChange: (delivery) => {
          const rt = this.agents.get(agent.id);
          if (!rt) return;
          rt.delivery = delivery;
          this.callbacks.onAgentDeliveryChange?.(agent.id, delivery);
        },
        onError: () => {
          const rt = this.agents.get(agent.id);
          if (rt) this._notify(agent.id, rt, agent.currentThread);
        },
        onApprovalRequired: async (toolName, toolId, description) => {
          const rt = this.agents.get(agent.id);
          if (rt) {
            rt.pendingApproval = { toolName, toolId, description };
            rt.streamState = { type: 'awaiting_user', approvalType: 'edits' };
            this._notify(agent.id, rt, agent.currentThread);
          }
        },
      },
    });

    runtime.loop = agent;
    runtime.deliveryService = deliveryService;
    this.agents.set(agent.id, runtime as AgentRuntime);
    return agent.id;
  }

  async ensurePreviewLive(
    agentId: string,
  ): Promise<{ opened: boolean; restartedServer: boolean }> {
    const rt = this.agents.get(agentId);
    if (!rt) return { opened: false, restartedServer: false };
    return rt.deliveryService.ensurePreviewLive(rt.loop.currentThread.id);
  }

  clearDeliveryPendingDiffs(agentId: string): void {
    const rt = this.agents.get(agentId);
    if (!rt) return;
    rt.deliveryService.setPendingDiffs(rt.loop.currentThread.id, 0, []);
  }

  getAgent(id: string): AgentLoop | undefined {
    return this.agents.get(id)?.loop;
  }

  deleteAgent(id: string): void {
    const rt = this.agents.get(id);
    if (rt) {
      rt.loop.clearDelivery();
      rt.loop.cancel();
      this.agents.delete(id);
    }
  }

  updateSettings(settings: TroveSettingsState): void {
    this.settings = settings;
    for (const rt of this.agents.values()) {
      rt.loop.updateSettings(settings);
    }
  }

  mergeAgentWorkspaceRoots(agentId: string, paths: string[]): void {
    const rt = this.agents.get(agentId);
    if (!rt || paths.length === 0) return;
    rt.loop.mergeWorkspaceRoots(paths);
    this._notify(agentId, rt, rt.loop.currentThread);
  }

  async rewindToCheckpoint(agentId: string, checkpointIdx: number): Promise<void> {
    const rt = this.agents.get(agentId);
    if (!rt) throw new Error(`Agent ${agentId} not found`);
    await rt.loop.rewindToCheckpoint(checkpointIdx);
    this._notify(agentId, rt, rt.loop.currentThread);
  }

  private _notify(agentId: string, rt: AgentRuntime, thread: ChatThread): void {
    this.callbacks.onAgentStateChange(agentId, {
      id: agentId,
      thread,
      streamState: rt.streamState,
      idleStatus: rt.idleStatus,
      pendingApproval: rt.pendingApproval,
      workspaceRoots: rt.workspaceRoots,
      delivery: rt.delivery,
    });
  }
}
