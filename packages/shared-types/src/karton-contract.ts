import type { AppType } from '@trove/karton/shared';
import type { ChatThread, StagingSelection } from './chat-types.js';
import type { CodebaseSearchResult, ExtractedSymbol, WorkspaceProfile } from './riaf-types.js';
import type { ChatMode, ModelSelection, ProviderName, SettingsOfProvider } from './settings-types.js';
import { defaultSettingsOfProvider as defaultProviderSettings } from './settings-types.js';
import type { ToolName } from './tools-types.js';

// ─── App State (what the UI reads via useKartonState) ─────────────────────

export type TroveWebState = {
  agents: Record<string, AgentInstanceState>;
  activeAgentId: string | null;
  workspaceMounts: WorkspaceMount[];
  /** Root-level entries per workspace mount key. */
  fileTree: Record<string, FileTreeNode[]>;
  settings: TroveWebSettingsState;
  riaf: Record<string, RiafWorkspaceState>;
  terminals: Record<string, TerminalState>;
  ui: {
    sidebarOpen: boolean;
    fileTreeOpen: boolean;
    activeTab: 'chat' | 'files' | 'settings';
    themeMode: 'light' | 'dark' | 'system';
  };
  notifications: AppNotification[];
};

export type AgentInstanceState = {
  id: string;
  displayName: string | null;
  thread: ChatThread;
  streamState: AgentStreamState;
  idleStatus: { title: string; detail?: string } | null;
  pendingApproval: PendingApproval | null;
  mountedWorkspacePaths: string[];
  chatMode: ChatMode;
  modelSelection: ModelSelection | null;
  delivery: AgentDeliverySummary | null;
};

export type AgentDeliveryStatus = 'build_succeeded' | 'server_running' | 'verified';

export type AgentDeliverySummary = {
  status: AgentDeliveryStatus;
  buildCommand?: string;
  serverCommand?: string;
  previewUrl?: string;
  buildLabel?: string;
  serverLabel?: string;
  previewOpenedInEditor?: boolean;
  persistentTerminalId?: string;
  pendingDiffCount?: number;
  filesChanged?: string[];
};

export type AgentStreamState =
  | { type: 'idle' }
  | { type: 'llm'; requestId: string }
  | { type: 'tool'; toolName: ToolName; toolId: string }
  | { type: 'awaiting_user'; approvalType: 'edits' | 'terminal' | 'MCP tools' };

export type PendingApproval = {
  type: 'edits' | 'terminal' | 'MCP tools';
  toolId: string;
  toolName: ToolName;
  description: string;
};

export type WorkspaceMount = {
  key: string;
  rootPath: string;
  displayName: string;
};

export type FileTreeNode = {
  name: string;
  path: string;
  isDirectory: boolean;
  children?: FileTreeNode[];
  gitStatus?: 'modified' | 'added' | 'deleted' | 'untracked' | null;
};

export type RiafWorkspaceState = {
  status: 'idle' | 'indexing' | 'ready' | 'error';
  profile: WorkspaceProfile | null;
  lastIndexedAt: number | null;
  progress?: { phase: string; percent: number };
};

export type TerminalState = {
  id: string;
  agentId: string | null;
  title: string;
  cwd: string;
  isAlive: boolean;
};

/** UI-facing settings persisted in trove-web app state (simplified from trove_v1 service state). */
export type TroveWebSettingsState = {
  settingsOfProvider: SettingsOfProvider;
  chatModelSelection: ModelSelection | null;
  autocompleteModelSelection: ModelSelection | null;
  quickEditModelSelection: ModelSelection | null;
  applyCodeModelSelection: ModelSelection | null;
  chatMode: ChatMode;
  enableAgentPlan: boolean;
  enablePromptCache: boolean;
  enableParallelReadBatching: boolean;
  maxAgentIterations: number;
  maxReadOnlyCalls: number;
  maxConsecutiveToolFails: number;
  autoApproveEdits: boolean;
  autoApproveTerminal: boolean;
  autoApproveMCP: boolean;
  webSearchApiKey: string;
  mcpServers: MCPServerConfig[];
  troveRules: string;
  userMemory: string;
};

export type MCPServerConfig = {
  id: string;
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  enabled: boolean;
};

export type AppNotification = {
  id: string;
  type: 'info' | 'success' | 'warning' | 'error';
  title: string;
  body?: string;
  dismissedAt?: number;
};

export type SearchResult = {
  path: string;
  line?: number;
  preview?: string;
};

export type GitStatusEntry = {
  path: string;
  status: 'modified' | 'added' | 'deleted' | 'untracked' | 'renamed' | 'conflict';
};

export type CodebaseResult = CodebaseSearchResult;
export type SymbolResult = ExtractedSymbol;

// ─── Server Procedures (frontend calls backend via useKartonProcedure) ───

export type TroveWebServerProcedures = {
  agent: {
    create: (opts: {
      workspacePaths: string[];
      chatMode?: ChatMode;
    }) => Promise<{ agentId: string }>;
    select: (agentId: string) => Promise<void>;
    delete: (agentId: string) => Promise<void>;
    sendMessage: (
      agentId: string,
      content: string,
      stagingSelections?: StagingSelection[],
    ) => Promise<void>;
    cancelRun: (agentId: string) => Promise<void>;
    rename: (agentId: string, name: string | null) => Promise<void>;
    approveAction: (agentId: string, toolId: string) => Promise<void>;
    rejectAction: (agentId: string, toolId: string) => Promise<void>;
    rewindToCheckpoint: (agentId: string, checkpointIdx: number) => Promise<void>;
    mountWorkspace: (agentId: string, rootPath: string) => Promise<{ key: string }>;
    unmountWorkspace: (agentId: string, key: string) => Promise<void>;
    setMode: (agentId: string, mode: ChatMode) => Promise<void>;
    setModel: (agentId: string, selection: ModelSelection) => Promise<void>;
    ensurePreviewLive: (
      agentId: string,
    ) => Promise<{ opened: boolean; restartedServer: boolean }>;
    clearDeliveryPendingDiffs: (agentId: string) => Promise<void>;
  };
  fileSystem: {
    listDirectory: (path: string) => Promise<FileTreeNode[]>;
    readFile: (path: string) => Promise<string>;
    writeFile: (path: string, content: string) => Promise<void>;
    createEntry: (path: string, isDirectory: boolean) => Promise<void>;
    deleteEntry: (path: string, recursive: boolean) => Promise<void>;
    renameEntry: (oldPath: string, newPath: string) => Promise<void>;
    searchFiles: (
      query: string,
      workspaceRoots: string[],
      options?: { isRegex?: boolean; includeGitignored?: boolean },
    ) => Promise<SearchResult[]>;
    getGitStatus: (workspacePath: string) => Promise<GitStatusEntry[]>;
    openInFinder: (path: string) => Promise<void>;
  };
  riaf: {
    indexWorkspace: (rootPath: string) => Promise<void>;
    searchCodebase: (
      workspacePath: string,
      query: string,
      maxResults: number,
    ) => Promise<CodebaseResult[]>;
    searchSymbols: (
      workspacePath: string,
      query: string,
      maxResults: number,
    ) => Promise<SymbolResult[]>;
    getFileOutline: (path: string) => Promise<SymbolResult[]>;
    getWorkspaceProfile: (rootPath: string) => Promise<WorkspaceProfile | null>;
  };
  terminal: {
    create: (opts: { cwd?: string; agentId?: string }) => Promise<{ terminalId: string }>;
    write: (terminalId: string, data: string) => Promise<void>;
    resize: (terminalId: string, cols: number, rows: number) => Promise<void>;
    kill: (terminalId: string) => Promise<void>;
  };
  settings: {
    get: () => Promise<TroveWebSettingsState>;
    update: (partial: Partial<TroveWebSettingsState>) => Promise<void>;
    getAvailableModels: (providerName: ProviderName) => Promise<string[]>;
    testProviderConnection: (
      providerName: ProviderName,
    ) => Promise<{ ok: boolean; error?: string }>;
  };
  workspace: {
    openPicker: () => Promise<string | null>;
    getRecentWorkspaces: () => Promise<string[]>;
    refreshTree: (mountKey: string) => Promise<void>;
  };
};

// ─── Client Procedures (backend calls frontend via Karton push) ──────────

export type TroveWebClientProcedures = {
  llm: {
    onText: (agentId: string, requestId: string, text: string) => Promise<void>;
    onToolCall: (
      agentId: string,
      requestId: string,
      toolName: string,
      toolId: string,
      params: unknown,
    ) => Promise<void>;
    onFinalMessage: (agentId: string, requestId: string) => Promise<void>;
    onError: (agentId: string, requestId: string, error: string) => Promise<void>;
  };
  terminal: {
    onData: (terminalId: string, data: string) => Promise<void>;
    onExit: (terminalId: string, code: number) => Promise<void>;
  };
  fileSystem: {
    onFileChanged: (
      filePath: string,
      changeType: 'edit' | 'create' | 'delete',
    ) => Promise<void>;
  };
  preview: {
    onOpen: (url: string) => Promise<void>;
    onReload: () => Promise<void>;
  };
};

// ─── Karton Contract Type ─────────────────────────────────────────────────

export type TroveWebContract = AppType<{
  state: TroveWebState;
  serverProcedures: TroveWebServerProcedures;
  clientProcedures: TroveWebClientProcedures;
}>;

// ─── Default state ────────────────────────────────────────────────────────

export const defaultTroveWebSettingsState: TroveWebSettingsState = {
  settingsOfProvider: defaultProviderSettings,
  chatModelSelection: null,
  autocompleteModelSelection: null,
  quickEditModelSelection: null,
  applyCodeModelSelection: null,
  chatMode: 'agent',
  enableAgentPlan: true,
  enablePromptCache: true,
  enableParallelReadBatching: true,
  maxAgentIterations: 25,
  maxReadOnlyCalls: 12,
  maxConsecutiveToolFails: 3,
  autoApproveEdits: false,
  autoApproveTerminal: false,
  autoApproveMCP: false,
  webSearchApiKey: '',
  mcpServers: [],
  troveRules: '',
  userMemory: '',
};

export const defaultTroveWebState: TroveWebState = {
  agents: {},
  activeAgentId: null,
  workspaceMounts: [],
  fileTree: {},
  settings: defaultTroveWebSettingsState,
  riaf: {},
  terminals: {},
  ui: {
    sidebarOpen: true,
    fileTreeOpen: true,
    activeTab: 'chat',
    themeMode: 'system',
  },
  notifications: [],
};
