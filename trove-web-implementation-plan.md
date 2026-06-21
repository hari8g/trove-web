# Trove-web: Complete Implementation Plan for Cursor AI

**Version:** 1.0 | **Target:** macOS Desktop App | **Stack:** Electron + React 19 + Karton IPC + Tailwind 4

> **How to use this document with Cursor:** Work through each Phase sequentially. Each step gives you the exact files to create, code to write, and cross-references to source code in `trove_v1` (your VS Code fork) and `stagewise` (the UI/IPC reference). Never skip phases — later phases depend on earlier ones.

---

## Architecture Overview

Trove-web is a standalone Electron desktop app that separates the agent engine from the VS Code codebase while preserving all your backend intelligence:

```
trove-web/
├── apps/
│   └── desktop/           ← Electron shell + React UI (replaces VS Code workbench)
├── packages/
│   ├── karton/            ← Copy of @stagewise/karton (MIT) — MessagePort IPC
│   ├── agent-core/        ← Ported from trove_v1 browser/ services
│   ├── llm-gateway/       ← Ported from trove_v1 electron-main/llmMessage/
│   ├── riaf/              ← Ported from trove_v1 electron-main/repoIntelligence/
│   └── shared-types/      ← Ported from trove_v1 common/ types
└── pnpm-workspace.yaml
```

**IPC pattern (from stagewise):** Main process ↔ React UI via `@stagewise/karton` over `MessagePort`. No direct Node API calls from renderer. No DOM manipulation from main.

**Agent logic (from trove_v1):** `chatThreadService` → `toolsService` → `convertToLLMMessageService` → `sendLLMMessage.impl` — all ported as plain TypeScript classes without VS Code DI.

---

## Phase 1: Monorepo Bootstrap

### Step 1.1 — Initialize workspace root

Create `trove-web/` and run:

```bash
mkdir trove-web && cd trove-web
pnpm init
```

Create `pnpm-workspace.yaml`:
```yaml
packages:
  - 'apps/*'
  - 'packages/*'
```

Create `package.json` (root):
```json
{
  "name": "trove-web-monorepo",
  "private": true,
  "scripts": {
    "dev": "turbo dev",
    "build": "turbo build",
    "typecheck": "turbo typecheck",
    "test": "turbo test",
    "clean": "turbo clean"
  },
  "devDependencies": {
    "turbo": "^2.5.0",
    "typescript": "^5.9.0",
    "@biomejs/biome": "^1.9.0"
  },
  "engines": { "node": ">=20", "pnpm": ">=10" }
}
```

Create `turbo.json`:
```json
{
  "$schema": "https://turbo.build/schema.json",
  "tasks": {
    "build": { "dependsOn": ["^build"], "outputs": ["dist/**"] },
    "dev": { "cache": false, "persistent": true },
    "typecheck": { "dependsOn": ["^build"] },
    "test": { "dependsOn": ["^build"] },
    "clean": { "cache": false }
  }
}
```

Create `tsconfig.base.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "exactOptionalPropertyTypes": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true
  }
}
```

Create `biome.jsonc`:
```jsonc
{
  "$schema": "https://biomejs.dev/schemas/1.9.0/schema.json",
  "organizeImports": { "enabled": true },
  "linter": {
    "enabled": true,
    "rules": { "recommended": true }
  },
  "formatter": {
    "enabled": true,
    "indentStyle": "space",
    "indentWidth": 2,
    "lineWidth": 100
  },
  "javascript": {
    "formatter": {
      "quoteStyle": "single",
      "semicolons": "always",
      "trailingCommas": "all"
    }
  }
}
```

---

### Step 1.2 — Create package directory structure

```bash
mkdir -p apps/desktop/src/{backend,ui,shared,preload}
mkdir -p packages/{karton,agent-core,llm-gateway,riaf,shared-types}/src
```

Each package needs a minimal `package.json`. Use `workspace:*` for inter-package deps.

`packages/shared-types/package.json`:
```json
{
  "name": "@trove/shared-types",
  "version": "0.1.0",
  "type": "module",
  "main": "dist/index.js",
  "types": "dist/index.d.ts",
  "exports": { ".": { "import": "./dist/index.js", "types": "./dist/index.d.ts" } },
  "scripts": {
    "build": "tsc --project tsconfig.json",
    "dev": "tsc --project tsconfig.json --watch",
    "typecheck": "tsc --noEmit"
  }
}
```

Repeat the same pattern for `packages/karton`, `packages/agent-core`, `packages/llm-gateway`, `packages/riaf`.

---

## Phase 2: The Karton IPC Library

**Source reference:** `stagewise/packages/karton/src/` (MIT licensed)

Karton is the bidirectional RPC + state-sync layer. Copy the entire `stagewise/packages/karton/src/` directory into `packages/karton/src/`. The library is already well-structured and requires zero modification.

### Step 2.1 — Copy karton source

```bash
cp -r /path/to/stagewise/packages/karton/src/ packages/karton/src/
```

Verify these files exist after copy:
- `src/shared/types.ts` — `AppType`, `KartonServer`, `KartonClient`, message types
- `src/shared/rpc.ts` — `RPCManager` with 30s timeout
- `src/shared/state-sync.ts` — `StateManager` (Immer patches) + `ClientStateManager`
- `src/shared/messages.ts` — message factory functions
- `src/shared/procedure-proxy.ts` — typed proxy for RPC calls
- `src/server/karton-server.ts` — `createKartonServer()`
- `src/client/karton-client.ts` — `createKartonClient()`
- `src/transports/electron/server.ts` — `ElectronServerTransport` (MessagePort)
- `src/transports/electron/client.ts` — `ElectronClientTransport`
- `src/react/client/karton-react-client.tsx` — `createKartonReactClient()`
- `src/transports/websocket/` — WebSocket transport (keep for future web support)

### Step 2.2 — Configure karton package

`packages/karton/package.json`:
```json
{
  "name": "@trove/karton",
  "version": "0.1.0",
  "type": "module",
  "exports": {
    "./shared": { "types": "./dist/shared/index.d.ts", "import": "./dist/shared/index.js" },
    "./server": { "types": "./dist/server/index.d.ts", "import": "./dist/server/index.js" },
    "./client": { "types": "./dist/client/index.d.ts", "import": "./dist/client/index.js" },
    "./react/client": { "types": "./dist/react/client/index.d.ts", "import": "./dist/react/client/index.js" }
  },
  "scripts": {
    "build": "node build.js",
    "dev": "node build.js --watch"
  },
  "dependencies": { "superjson": "^2.2.2", "uuid": "^11.0.4", "ws": "^8.20.0" },
  "peerDependencies": { "immer": "^10.1.1", "react": "^19.0.0" }
}
```

Copy `stagewise/packages/karton/build.js` into `packages/karton/build.js` (it uses esbuild for the transpilation).

---

## Phase 3: Shared Type Definitions

**Source reference:** `trove_v1/src/vs/workbench/contrib/trove/common/`

This package is a direct port of trove_v1's `common/` layer — types, prompt helpers, and service interfaces — stripped of all VS Code DI decorators. No I/O, no Node.js, no DOM.

### Step 3.1 — Port core type files

Create `packages/shared-types/src/` with these files, porting from trove_v1:

**`packages/shared-types/src/chat-types.ts`** — Port `common/chatThreadServiceTypes.ts`

Remove all VS Code URI imports and replace with plain `string` paths. The `ChatMessage` union type (user/assistant/tool/checkpoint/plan) is the exact same shape:

```typescript
// Port from: trove_v1/src/vs/workbench/contrib/trove/common/chatThreadServiceTypes.ts
// Changes: URI → string, remove VS Code lifecycle imports

export type ToolMessage<T extends ToolName> = {
  role: 'tool';
  content: string;
  id: string;
  rawParams: Record<string, unknown>;
  mcpServerName: string | undefined;
  compactable?: boolean;
} & (
  | { type: 'invalid_params'; result: null; name: T }
  | { type: 'tool_request'; result: null; name: T; params: ToolCallParams<T> }
  | { type: 'running_now'; result: null; name: T; params: ToolCallParams<T> }
  | { type: 'tool_error'; result: string; name: T; params: ToolCallParams<T> }
  | { type: 'success'; result: Awaited<ToolResult<T>>; name: T; params: ToolCallParams<T> }
  | { type: 'rejected'; result: null; name: T; params: ToolCallParams<T> }
);

export type PlanItemStatus = 'pending' | 'done' | 'skipped';

export type PlanMessage = {
  role: 'plan';
  items: { text: string; status: PlanItemStatus }[];
};

export type CheckpointEntry = {
  role: 'checkpoint';
  type: 'user_edit' | 'tool_edit';
  fileSnapshotsOfPath: Record<string, string | undefined>;
};

export type ChatMessage =
  | { role: 'user'; content: string; displayContent: string; stagingSelections: StagingSelection[] | null }
  | { role: 'assistant'; displayContent: string; reasoning: string; anthropicReasoning: unknown[] | null }
  | ToolMessage<ToolName>
  | { role: 'interrupted_streaming_tool'; name: ToolName; mcpServerName: string | undefined }
  | CheckpointEntry
  | PlanMessage;

export type StagingSelection =
  | { type: 'File'; path: string; language: string }
  | { type: 'CodeSelection'; range: [number, number]; path: string; language: string }
  | { type: 'Folder'; path: string };

export type ChatThread = {
  id: string;
  displayName: string | null;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
};
```

**`packages/shared-types/src/tools-types.ts`** — Port `common/toolsServiceTypes.ts`

Replace `URI` with `string` paths throughout:

```typescript
// Port from: trove_v1/src/vs/workbench/contrib/trove/common/toolsServiceTypes.ts
// Changes: URI → string, remove VS Code-specific types

export type BuiltinToolName =
  | 'read_file' | 'ls_dir' | 'get_dir_tree'
  | 'search_pathnames_only' | 'search_for_files' | 'search_codebase'
  | 'get_file_outline' | 'get_symbol' | 'search_symbols' | 'search_web'
  | 'search_in_file' | 'read_lint_errors'
  | 'rewrite_file' | 'edit_file' | 'create_file_or_folder' | 'delete_file_or_folder'
  | 'run_command' | 'open_persistent_terminal' | 'run_persistent_command' | 'kill_persistent_terminal';

export type ToolCallParams = {
  read_file: { path: string; startLine: number | null; endLine: number | null; pageNumber: number };
  ls_dir: { path: string; pageNumber: number };
  get_dir_tree: { path: string };
  search_pathnames_only: { query: string; includePattern: string | null; pageNumber: number };
  search_for_files: { query: string; isRegex: boolean; searchInFolder: string | null; pageNumber: number };
  search_codebase: { query: string; maxResults: number };
  get_file_outline: { path: string };
  get_symbol: { path: string; symbolName: string };
  search_symbols: { query: string; maxResults: number };
  search_web: { query: string; maxResults: number };
  search_in_file: { path: string; query: string; isRegex: boolean };
  read_lint_errors: { path: string };
  rewrite_file: { path: string; newContent: string };
  edit_file: { path: string; searchReplaceBlocks: string };
  create_file_or_folder: { path: string; isFolder: boolean };
  delete_file_or_folder: { path: string; isRecursive: boolean; isFolder: boolean };
  run_command: { command: string; cwd: string | null; terminalId: string };
  open_persistent_terminal: { cwd: string | null };
  run_persistent_command: { command: string; persistentTerminalId: string };
  kill_persistent_terminal: { persistentTerminalId: string };
};

export type ToolName = BuiltinToolName | string; // string for MCP tools

export type ApprovalType = 'edits' | 'terminal' | 'MCP tools';

export const approvalTypeOfTool: Partial<Record<BuiltinToolName, ApprovalType>> = {
  create_file_or_folder: 'edits',
  delete_file_or_folder: 'edits',
  rewrite_file: 'edits',
  edit_file: 'edits',
  run_command: 'terminal',
  run_persistent_command: 'terminal',
  open_persistent_terminal: 'terminal',
  kill_persistent_terminal: 'terminal',
};
```

**`packages/shared-types/src/settings-types.ts`** — Port `common/troveSettingsTypes.ts`

This is a direct copy — already free of VS Code dependencies:

```typescript
// Port from: trove_v1/src/vs/workbench/contrib/trove/common/troveSettingsTypes.ts
// No changes needed — already pure TypeScript

export type ProviderName =
  | 'anthropic' | 'openAI' | 'deepseek' | 'ollama' | 'vLLM' | 'lmStudio'
  | 'openRouter' | 'openAICompatible' | 'gemini' | 'groq' | 'xAI' | 'mistral'
  | 'googleVertex' | 'microsoftAzure' | 'awsBedrock' | 'liteLLM';

export type ChatMode = 'agent' | 'gather' | 'normal';

export type ModelSelection = { providerName: ProviderName; modelName: string };

export type FeatureName = 'chat' | 'autocomplete' | 'quickEdit' | 'applyCode';

export type TroveStatefulModelInfo = {
  modelName: string;
  type: 'default' | 'autodetected' | 'custom';
  isHidden: boolean;
};

export type CommonProviderSettings = {
  _didFillInProviderSettings: boolean | undefined;
  models: TroveStatefulModelInfo[];
};

// ... copy the full SettingsOfProvider type and all defaults from trove_v1
```

**`packages/shared-types/src/llm-types.ts`** — Port `common/sendLLMMessageTypes.ts`

Copy the full `AnthropicLLMChatMessage`, `OpenAILLMChatMessage`, `GeminiLLMChatMessage` union types and all callback types exactly.

**`packages/shared-types/src/riaf-types.ts`** — Port `common/repoIntelligenceTypes.ts`

Copy the `WorkspaceProfile`, `CodeChunk`, `ExtractedSymbol`, `CodebaseSearchResult` types exactly.

**`packages/shared-types/src/index.ts`** — Barrel export:

```typescript
export * from './chat-types.js';
export * from './tools-types.js';
export * from './settings-types.js';
export * from './llm-types.js';
export * from './riaf-types.js';
```

---

## Phase 4: Karton Contract (The App State Schema)

This is the single most important architectural decision. The `TroveWebContract` defines everything the frontend can see and everything the frontend can call.

### Step 4.1 — Create the contract

Create `packages/shared-types/src/karton-contract.ts`:

```typescript
import type { AppType } from '@trove/karton/shared';
import type {
  ChatThread, ChatMessage, ToolName, ChatMode, ProviderName,
  ModelSelection, SettingsOfProvider, WorkspaceProfile,
  TroveStatefulModelInfo,
} from './index.js';

// ─── App State (what the UI reads via useKartonState) ─────────────────────

export type TroveWebState = {
  // Agent instances (each chat = one agent)
  agents: Record<string, AgentInstanceState>;
  activeAgentId: string | null;

  // File tree
  workspaceMounts: WorkspaceMount[];
  fileTree: Record<string, FileTreeNode>;   // key = workspace key

  // Settings
  settings: TroveSettingsState;

  // RIAF
  riaf: Record<string, RiafWorkspaceState>; // key = workspace root path

  // Terminal sessions
  terminals: Record<string, TerminalState>;

  // UI state
  ui: {
    sidebarOpen: boolean;
    fileTreeOpen: boolean;
    activeTab: 'chat' | 'files' | 'settings';
    themeMode: 'light' | 'dark' | 'system';
  };

  // Notifications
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
  key: string;            // unique ID
  rootPath: string;       // absolute path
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
  agentId: string | null;   // null = user-created terminal
  title: string;
  cwd: string;
  isAlive: boolean;
};

export type TroveSettingsState = {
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

// ─── Server Procedures (frontend calls backend via useKartonProcedure) ───

export type TroveWebServerProcedures = {
  // Agent management
  agent: {
    create: (opts: { workspacePaths: string[]; chatMode?: ChatMode }) => Promise<{ agentId: string }>;
    delete: (agentId: string) => Promise<void>;
    sendMessage: (agentId: string, content: string, stagingSelections?: unknown[]) => Promise<void>;
    cancelRun: (agentId: string) => Promise<void>;
    rename: (agentId: string, name: string | null) => Promise<void>;
    approveAction: (agentId: string, toolId: string) => Promise<void>;
    rejectAction: (agentId: string, toolId: string) => Promise<void>;
    rewindToCheckpoint: (agentId: string, checkpointIdx: number) => Promise<void>;
    mountWorkspace: (agentId: string, rootPath: string) => Promise<{ key: string }>;
    unmountWorkspace: (agentId: string, key: string) => Promise<void>;
    setMode: (agentId: string, mode: ChatMode) => Promise<void>;
    setModel: (agentId: string, selection: ModelSelection) => Promise<void>;
  };

  // File system
  fileSystem: {
    listDirectory: (path: string) => Promise<FileTreeNode[]>;
    readFile: (path: string) => Promise<string>;
    writeFile: (path: string, content: string) => Promise<void>;
    createEntry: (path: string, isDirectory: boolean) => Promise<void>;
    deleteEntry: (path: string, recursive: boolean) => Promise<void>;
    renameEntry: (oldPath: string, newPath: string) => Promise<void>;
    searchFiles: (query: string, workspaceRoots: string[], options?: { isRegex?: boolean; includeGitignored?: boolean }) => Promise<SearchResult[]>;
    getGitStatus: (workspacePath: string) => Promise<GitStatusEntry[]>;
    openInFinder: (path: string) => Promise<void>;
  };

  // RIAF
  riaf: {
    indexWorkspace: (rootPath: string) => Promise<void>;
    searchCodebase: (workspacePath: string, query: string, maxResults: number) => Promise<CodebaseResult[]>;
    searchSymbols: (workspacePath: string, query: string, maxResults: number) => Promise<SymbolResult[]>;
    getFileOutline: (path: string) => Promise<SymbolResult[]>;
    getWorkspaceProfile: (rootPath: string) => Promise<WorkspaceProfile | null>;
  };

  // Terminal
  terminal: {
    create: (opts: { cwd?: string; agentId?: string }) => Promise<{ terminalId: string }>;
    write: (terminalId: string, data: string) => Promise<void>;
    resize: (terminalId: string, cols: number, rows: number) => Promise<void>;
    kill: (terminalId: string) => Promise<void>;
  };

  // Settings
  settings: {
    get: () => Promise<TroveSettingsState>;
    update: (partial: Partial<TroveSettingsState>) => Promise<void>;
    getAvailableModels: (providerName: ProviderName) => Promise<string[]>;
    testProviderConnection: (providerName: ProviderName) => Promise<{ ok: boolean; error?: string }>;
  };

  // Workspace picker
  workspace: {
    openPicker: () => Promise<string | null>;
    getRecentWorkspaces: () => Promise<string[]>;
  };
};

// ─── Client Procedures (backend calls frontend via Karton push) ──────────
// Used for streaming LLM output and terminal data to renderer

export type TroveWebClientProcedures = {
  // LLM streaming callbacks
  llm: {
    onText: (agentId: string, requestId: string, text: string) => Promise<void>;
    onToolCall: (agentId: string, requestId: string, toolName: string, toolId: string, params: unknown) => Promise<void>;
    onFinalMessage: (agentId: string, requestId: string) => Promise<void>;
    onError: (agentId: string, requestId: string, error: string) => Promise<void>;
  };
  // Terminal output streaming
  terminal: {
    onData: (terminalId: string, data: string) => Promise<void>;
    onExit: (terminalId: string, code: number) => Promise<void>;
  };
};

// ─── Karton Contract Type ─────────────────────────────────────────────────

export type TroveWebContract = AppType<{
  state: TroveWebState;
  serverProcedures: TroveWebServerProcedures;
  clientProcedures: TroveWebClientProcedures;
}>;

// ─── Default state ────────────────────────────────────────────────────────

export const defaultTroveWebState: TroveWebState = {
  agents: {},
  activeAgentId: null,
  workspaceMounts: [],
  fileTree: {},
  settings: {
    settingsOfProvider: {
      anthropic: { apiKey: '', models: [], _didFillInProviderSettings: undefined },
      openAI: { apiKey: '', models: [], _didFillInProviderSettings: undefined },
      // ... all providers with empty defaults (copy from trove_v1 modelCapabilities.ts)
    } as SettingsOfProvider,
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
  },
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
```

---

## Phase 5: LLM Gateway Package

**Source reference:** `trove_v1/src/vs/workbench/contrib/trove/electron-main/llmMessage/sendLLMMessage.impl.ts` (1178 lines)

This is a direct port with minimal changes — remove VS Code imports, make it a standalone class.

### Step 5.1 — Install LLM SDK dependencies

```bash
pnpm add @anthropic-ai/sdk openai @google/genai @mistralai/mistralai ollama --filter @trove/llm-gateway
```

### Step 5.2 — Create the LLM Gateway class

Create `packages/llm-gateway/src/llm-gateway.ts`:

```typescript
// FULL PORT of: trove_v1/src/vs/workbench/contrib/trove/electron-main/llmMessage/sendLLMMessage.impl.ts
// Changes:
//   1. Remove VS Code URI/path imports → use plain strings
//   2. Remove VS Code logger → use console.log
//   3. Remove VS Code IFileService → use Node.js fs
//   4. Wrap in a class instead of using VS Code DI

import Anthropic from '@anthropic-ai/sdk';
import OpenAI, { AzureOpenAI } from 'openai';
import { GoogleGenAI } from '@google/genai';
import { Ollama } from 'ollama';
import type {
  ProviderName, SettingsOfProvider, ChatMode, ModelSelectionOptions, OverridesOfModel,
  AnthropicLLMChatMessage, OpenAILLMChatMessage, GeminiLLMChatMessage, LLMChatMessage,
  LLMFIMMessage, LLMMessageUsage, RawToolCallObj,
} from '@trove/shared-types';

export type OnText = (text: string) => void;
export type OnFinalMessage = (params: { fullText: string; toolCalls: RawToolCallObj[]; usage: LLMMessageUsage }) => void;
export type OnError = (error: Error) => void;

export type SendChatParams = {
  messages: LLMChatMessage[];
  separateSystemMessage: string | undefined;
  volatileSystemMessage?: string;
  threadId?: string;
  chatMode: ChatMode | null;
  mcpTools?: unknown[];
  enablePromptCache?: boolean;
  providerName: ProviderName;
  settingsOfProvider: SettingsOfProvider;
  modelName: string;
  modelSelectionOptions?: ModelSelectionOptions;
  overridesOfModel?: OverridesOfModel;
  onText: OnText;
  onFinalMessage: OnFinalMessage;
  onError: OnError;
};

export class LLMGateway {
  private activeAbort = new Map<string, () => void>();

  async sendChat(requestId: string, params: SendChatParams): Promise<void> {
    let aborter: (() => void) | undefined;
    const setAborter = (fn: () => void) => {
      aborter = fn;
      this.activeAbort.set(requestId, fn);
    };

    try {
      // Route to the correct provider
      // This is a COPY of the routing logic in trove_v1/electron-main/llmMessage/sendLLMMessage.impl.ts
      // The structure is: switch on providerName → call provider-specific function
      await this._dispatchToProvider(params, setAborter);
    } finally {
      this.activeAbort.delete(requestId);
    }
  }

  abort(requestId: string): void {
    const fn = this.activeAbort.get(requestId);
    if (fn) { fn(); this.activeAbort.delete(requestId); }
  }

  private async _dispatchToProvider(params: SendChatParams, setAborter: (fn: () => void) => void): Promise<void> {
    const { providerName } = params;

    if (providerName === 'anthropic') {
      return this._sendAnthropic(params, setAborter);
    } else if (providerName === 'openAI') {
      return this._sendOpenAI(params, setAborter, { apiKey: params.settingsOfProvider.openAI.apiKey });
    } else if (providerName === 'deepseek') {
      return this._sendOpenAICompatible(params, setAborter, {
        apiKey: params.settingsOfProvider.deepseek.apiKey,
        baseURL: 'https://api.deepseek.com/v1',
      });
    } else if (providerName === 'ollama') {
      return this._sendOllama(params, setAborter);
    } else if (providerName === 'gemini') {
      return this._sendGemini(params, setAborter);
    }
    // ... all other providers

    throw new Error(`Unknown provider: ${providerName}`);
  }

  // ─── ANTHROPIC ──────────────────────────────────────────────────────────
  private async _sendAnthropic(params: SendChatParams, setAborter: (fn: () => void) => void): Promise<void> {
    // COPY the full _sendAnthropic implementation from trove_v1
    // sendLLMMessage.impl.ts — it's self-contained, just needs apiKey from settingsOfProvider
    const { onText, onFinalMessage, onError } = params;
    const apiKey = params.settingsOfProvider.anthropic.apiKey;

    const client = new Anthropic({ apiKey });
    const controller = new AbortController();
    setAborter(() => controller.abort());

    // Apply Anthropic beta headers, prompt cache, extended output…
    // (Copy the full implementation from trove_v1 lines 100-350)
  }

  // ─── OPENAI ─────────────────────────────────────────────────────────────
  private async _sendOpenAI(params: SendChatParams, setAborter: (fn: () => void) => void, opts: { apiKey: string; baseURL?: string }): Promise<void> {
    // COPY from trove_v1 sendLLMMessage.impl.ts lines 350-600
  }

  // ─── GEMINI ─────────────────────────────────────────────────────────────
  private async _sendGemini(params: SendChatParams, setAborter: (fn: () => void) => void): Promise<void> {
    // COPY from trove_v1 sendLLMMessage.impl.ts lines 600-800
  }

  // ─── OLLAMA ─────────────────────────────────────────────────────────────
  private async _sendOllama(params: SendChatParams, setAborter: (fn: () => void) => void): Promise<void> {
    // COPY from trove_v1 sendLLMMessage.impl.ts lines 800-900
  }

  // Add _sendOpenAICompatible, _sendMistral, etc for all remaining providers
}
```

> **Cursor instruction:** Open `trove_v1/src/vs/workbench/contrib/trove/electron-main/llmMessage/sendLLMMessage.impl.ts` in a split view. Copy each provider function body verbatim, then fix imports at the top. The logic is unchanged — only the VS Code DI wrapper is removed.

### Step 5.3 — Create FIM (autocomplete) gateway

Port the FIM section from `sendLLMMessage.impl.ts` as `packages/llm-gateway/src/fim-gateway.ts`.

### Step 5.4 — Barrel export

`packages/llm-gateway/src/index.ts`:
```typescript
export { LLMGateway } from './llm-gateway.js';
export type { SendChatParams, OnText, OnFinalMessage, OnError } from './llm-gateway.js';
export { FimGateway } from './fim-gateway.js';
```

---

## Phase 6: RIAF Package (SQLite Codebase Index)

**Source reference:** `trove_v1/src/vs/workbench/contrib/trove/electron-main/repoIntelligence/`

### Step 6.1 — Install SQLite dependency

```bash
pnpm add better-sqlite3 --filter @trove/riaf
pnpm add @types/better-sqlite3 -D --filter @trove/riaf
```

> Use `better-sqlite3` (synchronous, simpler API) instead of VS Code's `@vscode/sqlite3`. For the Electron context, rebuild it after `electron-rebuild`.

### Step 6.2 — Port the database layer

Create `packages/riaf/src/riaf-db.ts` — direct port of `repoIntelligenceDb.ts`:

```typescript
// COPY FROM: trove_v1/src/vs/workbench/contrib/trove/electron-main/repoIntelligence/repoIntelligenceDb.ts
// Changes:
//   - Replace `Database` from '@vscode/sqlite3' with `import Database from 'better-sqlite3'`
//   - Replace `join` from VS Code path helpers with Node.js `path.join`
//   - Remove VS Code logger, use console.log

import Database from 'better-sqlite3';
import path from 'path';
import { createHash } from 'crypto';
import type { WorkspaceProfile, FileMetadataEntry, CodeChunk, ExtractedSymbol, CodebaseSearchResult } from '@trove/shared-types';

const SCHEMA_VERSION = 2;

// COPY the exact SCHEMA string from trove_v1/repoIntelligenceDb.ts
// It includes: workspace_profiles, file_metadata, code_chunks + chunks_fts, symbols + symbols_fts
const SCHEMA = `
CREATE TABLE IF NOT EXISTS workspace_profiles (
  workspace_hash    TEXT PRIMARY KEY,
  workspace_root    TEXT NOT NULL,
  last_scanned_at   INTEGER NOT NULL,
  language_stack    TEXT NOT NULL,
  ...
);
-- (copy the full schema verbatim)
`;

export class RiafDatabase {
  private db: Database.Database;

  constructor(dbPath: string) {
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this._runMigrations();
  }

  // COPY all methods from repoIntelligenceDb.ts:
  // upsertWorkspaceProfile, getWorkspaceProfile, upsertFileMetadata, upsertCodeChunk,
  // searchCodebase (FTS5), upsertSymbol, searchSymbols (FTS5), getFileOutline,
  // getSymbol, deleteFileChunks, deleteFileSymbols, _migrateLegacyKnowledgeGraph

  private _runMigrations(): void {
    // Copy _migrateLegacyKnowledgeGraph + schema creation from trove_v1
  }

  searchCodebase(workspaceHash: string, query: string, maxResults: number): CodebaseSearchResult[] {
    // Copy the FTS5 BM25 query from trove_v1 repoIntelligenceDb.ts
    const stmt = this.db.prepare(`
      SELECT c.file_path, c.start_line, c.end_line, c.chunk_text as snippet
      FROM chunks_fts fts
      JOIN code_chunks c ON c.id = fts.rowid
      WHERE fts.chunk_text MATCH ? AND c.workspace_hash = ?
      ORDER BY rank
      LIMIT ?
    `);
    return stmt.all(query, workspaceHash, maxResults) as CodebaseSearchResult[];
  }

  close(): void {
    this.db.close();
  }
}
```

### Step 6.3 — Port the workspace scanner

Create `packages/riaf/src/workspace-scanner.ts` — direct port of `workspaceScanner.ts`:

```typescript
// COPY FROM: trove_v1/src/vs/workbench/contrib/trove/electron-main/repoIntelligence/workspaceScanner.ts
// Changes:
//   - Replace VS Code IFileService with Node.js fs/promises
//   - Replace VS Code URI with string paths

import fs from 'fs/promises';
import path from 'path';
import { glob } from 'glob';
import type { WorkspaceProfile } from '@trove/shared-types';

export type ScanResult = {
  files: string[];
  languageStack: string[];
  frameworks: string[];
  packageManagers: string[];
  buildCommands: string[];
  testCommands: string[];
  lintCommands: string[];
  typecheckCommands: string[];
  fileCount: number;
  totalLoc: number;
};

export async function scanWorkspace(rootPath: string): Promise<ScanResult> {
  // Copy the detection logic from trove_v1 workspaceScanner.ts
  // It reads package.json, Cargo.toml, pyproject.toml etc. to detect the stack
}
```

### Step 6.4 — Port the code chunker

Create `packages/riaf/src/code-chunker.ts` — direct port of `codeChunker.ts`:

```typescript
// COPY FROM: trove_v1/src/vs/workbench/contrib/trove/electron-main/repoIntelligence/codeChunker.ts
// Changes: Replace VS Code URI with string paths

export type CodeChunkWithSymbols = {
  chunks: { text: string; startLine: number; endLine: number; type: string }[];
  symbols: { name: string; kind: string; startLine: number; endLine: number; signature: string; docstring: string; isExported: boolean }[];
};

export function chunkFile(filePath: string, content: string, language: string): CodeChunkWithSymbols {
  // Copy the chunking and symbol extraction logic from trove_v1
  // ~80-line chunks, extract functions/classes/interfaces/types
}
```

### Step 6.5 — Create the RIAF service

Create `packages/riaf/src/riaf-service.ts`:

```typescript
// Port of: trove_v1/src/vs/workbench/contrib/trove/electron-main/repoIntelligence/repoIntelligenceService.impl.ts
// Simplified: drop VS Code IPC channel wrapper, expose as a plain class

import { createHash } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { RiafDatabase } from './riaf-db.js';
import { scanWorkspace } from './workspace-scanner.js';
import { chunkFile } from './code-chunker.js';
import type { WorkspaceProfile, CodebaseSearchResult } from '@trove/shared-types';

export type RiafProgress = { phase: string; filesIndexed: number; totalFiles: number };
export type OnRiafProgress = (workspacePath: string, progress: RiafProgress) => void;

export class RiafService {
  private db: RiafDatabase;
  private onProgress: OnRiafProgress;

  constructor(dbPath: string, onProgress: OnRiafProgress) {
    this.db = new RiafDatabase(dbPath);
    this.onProgress = onProgress;
  }

  async indexWorkspace(rootPath: string): Promise<void> {
    // 1. scan workspace
    // 2. compute SHA-256 hash of rootPath
    // 3. for each file: check content_hash; skip if unchanged
    // 4. chunk changed files + extract symbols
    // 5. upsert into DB
    // 6. generate LLM summaries (projectPurpose, architectureSummary) if missing
    // Copy the full implementation from trove_v1 repoIntelligenceService.impl.ts
  }

  async searchCodebase(rootPath: string, query: string, maxResults: number): Promise<CodebaseSearchResult[]> {
    const hash = this._hashPath(rootPath);
    return this.db.searchCodebase(hash, query, maxResults);
  }

  async searchSymbols(rootPath: string, query: string, maxResults: number) {
    const hash = this._hashPath(rootPath);
    return this.db.searchSymbols(hash, query, maxResults);
  }

  async getFileOutline(filePath: string) {
    // ... copy from trove_v1
  }

  async getWorkspaceProfile(rootPath: string): Promise<WorkspaceProfile | null> {
    const hash = this._hashPath(rootPath);
    return this.db.getWorkspaceProfile(hash);
  }

  private _hashPath(p: string): string {
    return createHash('sha256').update(p).digest('hex').slice(0, 16);
  }

  teardown(): void {
    this.db.close();
  }
}
```

### Step 6.6 — Barrel export

`packages/riaf/src/index.ts`:
```typescript
export { RiafService } from './riaf-service.js';
export type { RiafProgress, OnRiafProgress } from './riaf-service.js';
```

---

## Phase 7: Agent Core Package

**Source reference:** `trove_v1/src/vs/workbench/contrib/trove/browser/` (the most complex port)

This package contains the agent loop, tool execution, context management, and all the "intelligence" of Trove.

### Step 7.1 — Port the prompt system

Create `packages/agent-core/src/prompts.ts` — direct copy of `common/prompt/prompts.ts`:

```typescript
// COPY FROM: trove_v1/src/vs/workbench/contrib/trove/common/prompt/prompts.ts
// Changes: Replace VS Code URI with string paths in tool param descriptions

export const builtinTools = [ /* exact copy of the tools array */ ];

export const chat_systemMessage_stable = (params: {
  osInfo: string;
  workspacePaths: string[];
  chatMode: ChatMode;
  repoProfile: string;
  troveRules: string;
  userMemory: string;
  fileReadingPolicy: string;
}): string => {
  // Copy the exact template string from trove_v1
};

export const chat_systemMessage_volatile = (params: {
  activeFilePath: string | null;
  openFilePaths: string[];
  directoryTree: string;
  persistentTerminalIds: string[];
}): string => {
  // Copy from trove_v1
};
```

### Step 7.2 — Port context management utilities

Port these files directly (minimal VS Code dependencies, mostly pure TypeScript):

- `common/promptCache.ts` → `packages/agent-core/src/prompt-cache.ts`
- `common/agentOutputTokenLimits.ts` → `packages/agent-core/src/agent-output-limits.ts`
- `common/llmMessageUsage.ts` → `packages/agent-core/src/llm-usage.ts`
- `common/directoryStrService.ts` → `packages/agent-core/src/directory-str.ts`
- `browser/contextWindowTrim.ts` → `packages/agent-core/src/context-window-trim.ts`
- `browser/toolResultCompaction.ts` → `packages/agent-core/src/tool-result-compaction.ts`
- `browser/wireMessageTrim.ts` → `packages/agent-core/src/wire-message-trim.ts`
- `browser/fileReadDedup.ts` → `packages/agent-core/src/file-read-dedup.ts`
- `browser/llmRateLimit.ts` → `packages/agent-core/src/llm-rate-limit.ts`
- `browser/parallelReadToolBatch.ts` → `packages/agent-core/src/parallel-read-batch.ts`
- `browser/agentPlan.ts` → `packages/agent-core/src/agent-plan.ts`
- `browser/chatMemoryIntent.ts` → `packages/agent-core/src/memory-intent.ts`
- `browser/anthropicConversationWire.ts` → `packages/agent-core/src/anthropic-conversation.ts`
- `browser/agentReadHints.ts` → `packages/agent-core/src/agent-read-hints.ts`
- `browser/agentEditHints.ts` → `packages/agent-core/src/agent-edit-hints.ts`
- `browser/agentVerificationHints.ts` → `packages/agent-core/src/agent-verification-hints.ts`
- `browser/agentEditCompletionHints.ts` → `packages/agent-core/src/agent-edit-completion-hints.ts`
- `browser/agentLoopLimits.ts` → `packages/agent-core/src/agent-loop-limits.ts`
- `browser/agentLoopSettings.ts` → `packages/agent-core/src/agent-loop-settings.ts`
- `browser/agentDeliveryService.ts` → `packages/agent-core/src/agent-delivery.ts`

**For each file:**
1. Remove `import { ... } from 'vs/...'` VS Code internal imports
2. Replace `URI` with `string`
3. Replace VS Code `IFileService` with Node.js `fs` calls
4. Remove `@injectable()` and `registerSingleton()` decorators
5. Keep all logic verbatim

### Step 7.3 — Port the message conversion service

Create `packages/agent-core/src/convert-to-llm.ts` — port of `convertToLLMMessageService.ts`:

```typescript
// PORT FROM: trove_v1/src/vs/workbench/contrib/trove/browser/convertToLLMMessageService.ts
// This is the system prompt builder + message formatter

import type { ChatMessage, ChatMode, ModelSelection, LLMChatMessage } from '@trove/shared-types';
import { chat_systemMessage_stable, chat_systemMessage_volatile } from './prompts.js';
import { trimContextWindow } from './context-window-trim.js';
import { compactToolResults } from './tool-result-compaction.js';
import { trimWireMessages } from './wire-message-trim.js';
import { applyPromptCache } from './prompt-cache.js';

export type RunContext = {
  stableSystemMessage: string;
};

export type ConvertParams = {
  messages: ChatMessage[];
  runContext: RunContext;
  modelSelection: ModelSelection;
  enablePromptCache: boolean;
  volatileContext: {
    activeFilePath: string | null;
    openFilePaths: string[];
    directoryTree: string;
    persistentTerminalIds: string[];
  };
};

export function buildRunContext(params: {
  chatMode: ChatMode;
  workspacePaths: string[];
  osInfo: string;
  repoProfile: string;
  troveRules: string;
  userMemory: string;
}): RunContext {
  return {
    stableSystemMessage: chat_systemMessage_stable(params),
  };
}

export function prepareMessages(params: ConvertParams): {
  separateSystemMessage: string;
  volatileSystemMessage: string;
  messages: LLMChatMessage[];
} {
  // Copy the full implementation from convertToLLMMessageService.ts
  // 1. Build volatile system message
  // 2. Compact stale tool results
  // 3. Trim context window
  // 4. Apply wire-level elision
  // 5. Apply prompt cache markers
}
```

### Step 7.4 — Port the tools service

Create `packages/agent-core/src/tools-service.ts` — port of `toolsService.ts` (811 lines):

```typescript
// PORT FROM: trove_v1/src/vs/workbench/contrib/trove/browser/toolsService.ts
// Changes:
//   - Remove VS Code IFileService, use Node.js fs + glob
//   - Remove VS Code terminal service, use ToolsService.ptyManager
//   - Remove VS Code IWorkspaceContextService, accept rootPaths array
//   - Keep ALL tool logic verbatim

import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import { glob } from 'glob';
import { RiafService } from '@trove/riaf';
import type {
  BuiltinToolName, ToolCallParams, BuiltinToolResultType,
} from '@trove/shared-types';

export type PtyManager = {
  runCommand: (command: string, cwd: string, terminalId: string, onOutput: (data: string) => void) => Promise<{ exitCode: number; output: string }>;
  openPersistentTerminal: (cwd: string) => string;
  runPersistentCommand: (id: string, command: string, onOutput: (data: string) => void) => Promise<void>;
  killTerminal: (id: string) => void;
};

export class ToolsService {
  private ptyManager: PtyManager;
  private riafService: RiafService;
  private workspaceRoots: string[];
  private onApprovalRequired?: (toolName: BuiltinToolName, params: unknown) => Promise<boolean>;

  constructor(opts: {
    ptyManager: PtyManager;
    riafService: RiafService;
    workspaceRoots: string[];
    onApprovalRequired?: (toolName: BuiltinToolName, params: unknown) => Promise<boolean>;
  }) {
    this.ptyManager = opts.ptyManager;
    this.riafService = opts.riafService;
    this.workspaceRoots = opts.workspaceRoots;
    this.onApprovalRequired = opts.onApprovalRequired;
  }

  async callTool<T extends BuiltinToolName>(
    name: T,
    params: ToolCallParams[T],
  ): Promise<BuiltinToolResultType[T]> {
    // Copy the full switch/case from trove_v1 toolsService.ts
    // Each tool case is mostly Node.js fs calls, already familiar
  }

  validateParams<T extends BuiltinToolName>(
    name: T,
    rawParams: Record<string, unknown>,
  ): ToolCallParams[T] | null {
    // Copy from trove_v1 toolsService.ts
  }

  stringOfResult<T extends BuiltinToolName>(
    name: T,
    result: BuiltinToolResultType[T],
  ): string {
    // Copy from trove_v1 toolsService.ts
  }

  // Individual tool implementations (copy verbatim, replacing URI with path strings):
  private async _readFile(params: ToolCallParams['read_file']) { /* copy */ }
  private async _lsDir(params: ToolCallParams['ls_dir']) { /* copy */ }
  private async _searchForFiles(params: ToolCallParams['search_for_files']) { /* use glob */ }
  private async _searchCodebase(params: ToolCallParams['search_codebase']) { /* use riafService */ }
  private async _editFile(params: ToolCallParams['edit_file']) { /* copy search/replace logic */ }
  private async _rewriteFile(params: ToolCallParams['rewrite_file']) { /* fs.writeFile */ }
  private async _runCommand(params: ToolCallParams['run_command']) { /* use ptyManager */ }
  // ... all 25 tools
}
```

### Step 7.5 — Port the agent loop (the main brain)

Create `packages/agent-core/src/agent-loop.ts` — port of `chatThreadService.ts` (2791 lines):

This is the most substantial porting task. The key is that all the complex logic (hints, rate limits, plan generation, parallel reads) lives in the helper files already ported in Step 7.2 — the main loop in `chatThreadService.ts` is "just" the orchestrator that calls them.

```typescript
// PORT FROM: trove_v1/src/vs/workbench/contrib/trove/browser/chatThreadService.ts
// This is the core agent loop — the main "brain" of Trove
// Changes:
//   - Remove VS Code storage → accept external persistenceAdapter
//   - Remove VS Code Emitter → use plain callbacks
//   - Remove VS Code ILanguageFeaturesService (not needed)
//   - Keep ALL loop logic, hints, rate limiting, plan generation verbatim

import { v4 as uuidv4 } from 'uuid';
import type {
  ChatMessage, ChatThread, ToolName, ModelSelection, ChatMode,
  TroveSettingsState, LLMMessageUsage,
} from '@trove/shared-types';
import { LLMGateway } from '@trove/llm-gateway';
import { ToolsService } from './tools-service.js';
import { buildRunContext, prepareMessages } from './convert-to-llm.js';
import { generateAgentPlan, markPlanItemDoneForTool, completeRemainingPlanItems, skipRemainingPlanItems } from './agent-plan.js';
import { shouldSkipDuplicateFileRead, recordFileReadSize, buildRepeatFileReadHint } from './file-read-dedup.js';
import { buildRepeatEditHint, trackFileEdit } from './agent-edit-hints.js';
import { buildAgentTailHints, createReadOnlyCallCounts, trackReadOnlyCall } from './agent-read-hints.js';
import { getAgentLoopLimits } from './agent-loop-settings.js';
import { getLLMRetryDelayMs, isRateLimitLLMError, isStreamStallLLMError } from './llm-rate-limit.js';
import { discoverAdditionalReadTools, buildReadToolBatch, isReadOnlyBatchTool } from './parallel-read-batch.js';
import { isRememberOnlyMessage, extractRememberIntent } from './memory-intent.js';

export type AgentStreamState =
  | { type: 'idle' }
  | { type: 'llm'; requestId: string }
  | { type: 'tool'; toolName: ToolName; toolId: string }
  | { type: 'awaiting_user'; approvalType: 'edits' | 'terminal' | 'MCP tools' };

export type AgentCallbacks = {
  onStateChange: (thread: ChatThread) => void;
  onStreamStateChange: (state: AgentStreamState) => void;
  onIdleStatusChange: (status: { title: string; detail?: string } | null) => void;
  onError: (error: string) => void;
  onApprovalRequired: (toolName: ToolName, toolId: string, description: string) => Promise<'approved' | 'rejected'>;
};

export class AgentLoop {
  readonly id: string;
  private thread: ChatThread;
  private settings: TroveSettingsState;
  private llmGateway: LLMGateway;
  private toolsService: ToolsService;
  private callbacks: AgentCallbacks;
  private currentRequestId: string | null = null;
  private isCancelled = false;

  constructor(opts: {
    id?: string;
    thread?: ChatThread;
    settings: TroveSettingsState;
    llmGateway: LLMGateway;
    toolsService: ToolsService;
    callbacks: AgentCallbacks;
  }) {
    this.id = opts.id ?? uuidv4();
    this.thread = opts.thread ?? { id: this.id, displayName: null, messages: [], createdAt: Date.now(), updatedAt: Date.now() };
    this.settings = opts.settings;
    this.llmGateway = opts.llmGateway;
    this.toolsService = opts.toolsService;
    this.callbacks = opts.callbacks;
  }

  get currentThread(): ChatThread {
    return this.thread;
  }

  async sendMessage(content: string, stagingSelections?: unknown[]): Promise<void> {
    this.isCancelled = false;

    // ─── Memory intent shortcut (copy from trove_v1) ─────────────────────
    const rememberIntent = extractRememberIntent(content);
    if (rememberIntent && isRememberOnlyMessage(content)) {
      this._appendMessage({ role: 'assistant', displayContent: 'Memory saved.', reasoning: '', anthropicReasoning: null });
      return;
    }

    // ─── Append user message ───────────────────────────────────────────────
    this._appendMessage({ role: 'user', content, displayContent: content, stagingSelections: stagingSelections as any ?? null });

    // ─── Generate plan (optional) ─────────────────────────────────────────
    if (this.settings.enableAgentPlan && this.settings.chatMode === 'agent') {
      const plan = await generateAgentPlan({
        messages: this.thread.messages,
        modelSelection: this.settings.chatModelSelection!,
        settings: this.settings,
        llmGateway: this.llmGateway,
      });
      if (plan) {
        this._appendMessage({ role: 'plan', items: plan });
      }
    }

    // ─── Build run context (once per run) ─────────────────────────────────
    const runContext = buildRunContext({
      chatMode: this.settings.chatMode,
      workspacePaths: this.toolsService.workspaceRoots,
      osInfo: `macOS ${process.platform}`,
      repoProfile: '', // filled from RIAF
      troveRules: this.settings.troveRules,
      userMemory: this.settings.userMemory,
    });

    // ─── Agent loop (copy the FULL while loop from chatThreadService.ts) ──
    const limits = getAgentLoopLimits(this.settings);
    let iteration = 0;
    let readOnlyCounts = createReadOnlyCallCounts();
    // ... (copy the exact while loop body, iteration counter, all guards)

    this.callbacks.onStreamStateChange({ type: 'idle' });
  }

  cancel(): void {
    this.isCancelled = true;
    if (this.currentRequestId) {
      this.llmGateway.abort(this.currentRequestId);
    }
  }

  private _appendMessage(msg: ChatMessage): void {
    this.thread = {
      ...this.thread,
      messages: [...this.thread.messages, msg],
      updatedAt: Date.now(),
    };
    this.callbacks.onStateChange(this.thread);
  }
}
```

> **Critical Cursor instruction for Step 7.5:** The `while (shouldSendAnotherMessage)` loop in `chatThreadService.ts` (approximately lines 400–900) must be copied nearly verbatim. It handles: rate-limit retries, stream stall detection, tool call dispatching, parallel read batching, plan item marking, checkpoint creation, and delivery detection. Do not rewrite it — port it.

### Step 7.6 — Create the agent manager

Create `packages/agent-core/src/agent-manager.ts`:

```typescript
// New file (no direct equivalent in trove_v1 — this replaces VS Code DI registry)

import { AgentLoop } from './agent-loop.js';
import type { TroveSettingsState, ChatThread } from '@trove/shared-types';
import type { LLMGateway } from '@trove/llm-gateway';
import type { RiafService } from '@trove/riaf';
import { ToolsService, PtyManager } from './tools-service.js';

export type AgentStateSnapshot = {
  id: string;
  thread: ChatThread;
  streamState: unknown;
  idleStatus: { title: string; detail?: string } | null;
  pendingApproval: unknown | null;
  workspaceRoots: string[];
};

export type AgentManagerCallbacks = {
  onAgentStateChange: (agentId: string, snapshot: AgentStateSnapshot) => void;
};

export class AgentManager {
  private agents = new Map<string, AgentLoop>();
  private llmGateway: LLMGateway;
  private riafService: RiafService;
  private ptyManager: PtyManager;
  private callbacks: AgentManagerCallbacks;
  private settings: TroveSettingsState;

  constructor(opts: {
    llmGateway: LLMGateway;
    riafService: RiafService;
    ptyManager: PtyManager;
    callbacks: AgentManagerCallbacks;
    settings: TroveSettingsState;
  }) {
    this.llmGateway = opts.llmGateway;
    this.riafService = opts.riafService;
    this.ptyManager = opts.ptyManager;
    this.callbacks = opts.callbacks;
    this.settings = opts.settings;
  }

  createAgent(opts: { workspaceRoots: string[] }): string {
    const toolsService = new ToolsService({
      ptyManager: this.ptyManager,
      riafService: this.riafService,
      workspaceRoots: opts.workspaceRoots,
    });
    const agent = new AgentLoop({
      settings: this.settings,
      llmGateway: this.llmGateway,
      toolsService,
      callbacks: {
        onStateChange: (thread) => this._notifyStateChange(agent.id, thread, agent),
        onStreamStateChange: (state) => this._notifyStreamState(agent.id, state),
        onIdleStatusChange: (status) => this._notifyIdleStatus(agent.id, status),
        onError: (err) => this._notifyError(agent.id, err),
        onApprovalRequired: (toolName, toolId, description) =>
          this._handleApprovalRequired(agent.id, toolName, toolId, description),
      },
    });
    this.agents.set(agent.id, agent);
    return agent.id;
  }

  getAgent(id: string): AgentLoop | undefined {
    return this.agents.get(id);
  }

  deleteAgent(id: string): void {
    const agent = this.agents.get(id);
    if (agent) {
      agent.cancel();
      this.agents.delete(id);
    }
  }

  updateSettings(settings: TroveSettingsState): void {
    this.settings = settings;
    // TODO: propagate to active agents
  }

  private _notifyStateChange(agentId: string, thread: ChatThread, agent: AgentLoop): void {
    this.callbacks.onAgentStateChange(agentId, {
      id: agentId,
      thread,
      streamState: { type: 'idle' }, // simplified
      idleStatus: null,
      pendingApproval: null,
      workspaceRoots: [],
    });
  }

  private _notifyStreamState(agentId: string, state: unknown): void { /* emit via Karton */ }
  private _notifyIdleStatus(agentId: string, status: unknown): void { /* emit via Karton */ }
  private _notifyError(agentId: string, err: string): void { /* emit via Karton */ }
  private async _handleApprovalRequired(agentId: string, toolName: string, toolId: string, description: string): Promise<'approved' | 'rejected'> {
    // This will be fulfilled by the frontend via Karton RPC
    return 'approved';
  }
}
```

---

## Phase 8: Electron Desktop App Shell

**Source reference:** `stagewise/apps/browser/src/backend/` (architecture pattern) + `stagewise/apps/browser/src/ui-preload/index.ts`

### Step 8.1 — Initialize the Electron app

```bash
mkdir -p apps/desktop
cd apps/desktop
pnpm init
```

`apps/desktop/package.json`:
```json
{
  "name": "trove-web",
  "version": "0.1.0",
  "main": "dist/backend/index.js",
  "scripts": {
    "dev": "concurrently -n main,renderer -c blue,green \"pnpm dev:main\" \"pnpm dev:renderer\"",
    "dev:main": "tsc -p tsconfig.backend.json --watch",
    "dev:renderer": "vite --config vite.ui.config.ts",
    "dev:app": "NODE_ENV=development electron dist/backend/index.js",
    "build": "pnpm build:renderer && pnpm build:main",
    "build:main": "tsc -p tsconfig.backend.json",
    "build:renderer": "vite build --config vite.ui.config.ts",
    "package": "electron-forge package",
    "make": "electron-forge make",
    "typecheck": "concurrently \"tsc -p tsconfig.backend.json --noEmit\" \"tsc -p tsconfig.ui.json --noEmit\""
  },
  "dependencies": {
    "@trove/agent-core": "workspace:*",
    "@trove/karton": "workspace:*",
    "@trove/llm-gateway": "workspace:*",
    "@trove/riaf": "workspace:*",
    "@trove/shared-types": "workspace:*",
    "electron-squirrel-startup": "^1.0.1",
    "immer": "^10.1.1",
    "node-pty": "^1.1.0",
    "electron-store": "^10.0.0",
    "chokidar": "^4.0.0"
  },
  "devDependencies": {
    "@electron-forge/cli": "^7.8.0",
    "@electron-forge/maker-dmg": "^7.8.0",
    "@electron-forge/maker-zip": "^7.8.0",
    "electron": "^37.0.0",
    "vite": "^6.3.0",
    "@vitejs/plugin-react": "^4.5.0",
    "typescript": "^5.9.0",
    "concurrently": "^9.0.0",
    "react": "^19.1.1",
    "react-dom": "^19.1.1",
    "@tanstack/react-router": "^1.120.0",
    "tailwindcss": "^4.1.0",
    "@tailwindcss/vite": "^4.1.0",
    "monaco-editor": "^0.55.1",
    "@monaco-editor/react": "^4.7.0",
    "@xterm/xterm": "^6.0.0",
    "@xterm/addon-fit": "^0.11.0",
    "@xterm/addon-webgl": "^0.19.0",
    "@tiptap/react": "^2.14.0",
    "@tiptap/extension-mention": "^2.14.0",
    "@tiptap/extension-placeholder": "^2.14.0",
    "lucide-react": "^0.517.0",
    "immer": "^10.1.1",
    "date-fns": "^4.1.0"
  }
}
```

### Step 8.2 — Create the TypeScript configs

`apps/desktop/tsconfig.backend.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "rootDir": "src/backend",
    "outDir": "dist/backend",
    "module": "CommonJS",
    "target": "ES2022",
    "lib": ["ES2022"],
    "types": ["node"],
    "moduleResolution": "node"
  },
  "include": ["src/backend/**/*", "src/shared/**/*", "src/preload/**/*"]
}
```

`apps/desktop/tsconfig.ui.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "rootDir": "src",
    "outDir": "dist/renderer",
    "module": "ESNext",
    "target": "ES2022",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "jsx": "react-jsx",
    "types": ["vite/client"],
    "moduleResolution": "bundler",
    "paths": {
      "@/*": ["./src/*"],
      "@ui/*": ["./src/ui/*"],
      "@shared/*": ["./src/shared/*"]
    }
  },
  "include": ["src/ui/**/*", "src/shared/**/*", "src/preload/**/*"]
}
```

### Step 8.3 — Create the Electron main entry

Create `apps/desktop/src/backend/index.ts`:

```typescript
// Pattern from: stagewise/apps/browser/src/backend/index.ts
import { app, protocol } from 'electron';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Handle Squirrel startup events on Windows
if (require('electron-squirrel-startup')) app.quit();

app.setName('Trove');
app.setPath('userData', path.join(app.getPath('appData'), 'trove-web'));

// Register custom protocols as privileged BEFORE app.ready
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'trove',
    privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true },
  },
  {
    scheme: 'attachment',
    privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true },
  },
]);

app.on('ready', async () => {
  const { main } = await import('./main.js');
  await main();
});

app.on('window-all-closed', () => app.quit());
app.on('activate', () => {});
```

### Step 8.4 — Create the main orchestrator

Create `apps/desktop/src/backend/main.ts`:

```typescript
// Pattern from: stagewise/apps/browser/src/backend/main.ts
// This file wires ALL services together and registers ALL Karton procedure handlers

import { app } from 'electron';
import path from 'path';
import os from 'os';
import { KartonService } from './services/karton-service.js';
import { WindowService } from './services/window-service.js';
import { SettingsService } from './services/settings-service.js';
import { AgentManagerService } from './services/agent-manager-service.js';
import { RiafManagerService } from './services/riaf-manager-service.js';
import { FileSystemService } from './services/file-system-service.js';
import { TerminalService } from './services/terminal-service.js';
import { LLMGatewayService } from './services/llm-gateway-service.js';

export async function main(): Promise<void> {
  // ─── Core services (order matters for dependency injection) ───────────

  const kartonService = new KartonService();

  const settingsService = await SettingsService.create(
    path.join(app.getPath('userData'), 'settings.json'),
    kartonService,
  );

  const llmGatewayService = new LLMGatewayService();

  const riafManagerService = new RiafManagerService({
    dbPath: path.join(app.getPath('userData'), 'riaf.db'),
    kartonService,
  });

  const terminalService = new TerminalService({ kartonService });

  const agentManagerService = new AgentManagerService({
    llmGatewayService,
    riafManagerService,
    terminalService,
    settingsService,
    kartonService,
  });

  const fileSystemService = new FileSystemService({ kartonService });

  // ─── Window (creates BrowserWindow, wires Karton MessagePort) ─────────
  const windowService = await WindowService.create({ kartonService });

  // ─── Register all Karton RPC procedure handlers ───────────────────────
  // Agent procedures
  kartonService.registerProcedureHandler('agent.create', async (_cid, opts) => {
    const agentId = agentManagerService.createAgent(opts);
    return { agentId };
  });

  kartonService.registerProcedureHandler('agent.sendMessage', async (_cid, agentId, content, selections) => {
    await agentManagerService.sendMessage(agentId, content, selections);
  });

  kartonService.registerProcedureHandler('agent.cancelRun', async (_cid, agentId) => {
    agentManagerService.cancelAgent(agentId);
  });

  kartonService.registerProcedureHandler('agent.approveAction', async (_cid, agentId, toolId) => {
    agentManagerService.resolveApproval(agentId, toolId, 'approved');
  });

  kartonService.registerProcedureHandler('agent.rejectAction', async (_cid, agentId, toolId) => {
    agentManagerService.resolveApproval(agentId, toolId, 'rejected');
  });

  // File system procedures
  kartonService.registerProcedureHandler('fileSystem.listDirectory', async (_cid, dirPath) => {
    return fileSystemService.listDirectory(dirPath);
  });

  kartonService.registerProcedureHandler('fileSystem.readFile', async (_cid, filePath) => {
    return fileSystemService.readFile(filePath);
  });

  kartonService.registerProcedureHandler('fileSystem.writeFile', async (_cid, filePath, content) => {
    return fileSystemService.writeFile(filePath, content);
  });

  kartonService.registerProcedureHandler('fileSystem.searchFiles', async (_cid, query, roots, opts) => {
    return fileSystemService.searchFiles(query, roots, opts);
  });

  // RIAF procedures
  kartonService.registerProcedureHandler('riaf.indexWorkspace', async (_cid, rootPath) => {
    await riafManagerService.indexWorkspace(rootPath);
  });

  kartonService.registerProcedureHandler('riaf.searchCodebase', async (_cid, workspacePath, query, maxResults) => {
    return riafManagerService.searchCodebase(workspacePath, query, maxResults);
  });

  // Terminal procedures
  kartonService.registerProcedureHandler('terminal.create', async (_cid, opts) => {
    return terminalService.create(opts);
  });

  kartonService.registerProcedureHandler('terminal.write', async (_cid, terminalId, data) => {
    terminalService.write(terminalId, data);
  });

  kartonService.registerProcedureHandler('terminal.resize', async (_cid, terminalId, cols, rows) => {
    terminalService.resize(terminalId, cols, rows);
  });

  // Settings procedures
  kartonService.registerProcedureHandler('settings.update', async (_cid, partial) => {
    await settingsService.update(partial);
    agentManagerService.onSettingsUpdated(settingsService.current);
  });

  kartonService.registerProcedureHandler('settings.getAvailableModels', async (_cid, providerName) => {
    return llmGatewayService.listModels(providerName, settingsService.current);
  });

  kartonService.registerProcedureHandler('workspace.openPicker', async (_cid) => {
    return windowService.openFolderPicker();
  });

  // Graceful shutdown
  app.on('will-quit', async (event) => {
    event.preventDefault();
    await Promise.all([
      terminalService.teardown(),
      riafManagerService.teardown(),
    ]);
    app.exit(0);
  });
}
```

### Step 8.5 — Create the KartonService wrapper

Create `apps/desktop/src/backend/services/karton-service.ts`:

```typescript
// Pattern from: stagewise/apps/browser/src/backend/services/karton.ts
// Direct adaptation — same MessagePort pattern

import {
  createKartonServer,
  ElectronServerTransport,
  type MessagePortMain,
  type KartonServer,
} from '@trove/karton/server';
import { defaultTroveWebState, type TroveWebContract } from '@trove/shared-types';
import type { Draft } from 'immer';

export class KartonService {
  public readonly server: KartonServer<TroveWebContract>;
  private transport: ElectronServerTransport;
  private currentPort?: MessagePortMain;

  constructor() {
    this.transport = new ElectronServerTransport();
    this.server = createKartonServer<TroveWebContract>({
      initialState: defaultTroveWebState,
      transport: this.transport,
    });
  }

  setTransportPort(port: MessagePortMain): string {
    if (this.currentPort) {
      try { (this.currentPort as any).close?.(); } catch {}
    }
    this.currentPort = port;
    return this.transport.setPort(port, 'ui-main');
  }

  get state() { return this.server.state; }

  setState(recipe: (draft: Draft<TroveWebContract['state']>) => void) {
    return this.server.setState(recipe);
  }

  registerProcedureHandler(path: string, handler: (...args: unknown[]) => Promise<unknown>) {
    this.server.registerServerProcedureHandler(path as any, handler as any);
  }

  get clientProcedures() { return this.server.clientProcedures; }

  async teardown() {
    if (this.currentPort) {
      try { (this.currentPort as any).close?.(); } catch {}
    }
    await this.transport.close();
  }
}
```

### Step 8.6 — Create the WindowService

Create `apps/desktop/src/backend/services/window-service.ts`:

```typescript
// Pattern from: stagewise/apps/browser/src/backend/services/window-layout/ui-controller.ts

import { BrowserWindow, ipcMain, dialog, app } from 'electron';
import path from 'path';
import { fileURLToPath } from 'url';
import type { KartonService } from './karton-service.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isDev = process.env.NODE_ENV === 'development';

export class WindowService {
  private window: BrowserWindow;
  private kartonService: KartonService;

  private constructor(window: BrowserWindow, kartonService: KartonService) {
    this.window = window;
    this.kartonService = kartonService;
  }

  static async create(opts: { kartonService: KartonService }): Promise<WindowService> {
    const window = new BrowserWindow({
      width: 1600,
      height: 1000,
      minWidth: 900,
      minHeight: 600,
      titleBarStyle: 'hidden',            // macOS: hidden title bar with traffic lights
      trafficLightPosition: { x: 14, y: 14 },
      vibrancy: 'sidebar',                // macOS frosted glass sidebar
      backgroundMaterial: 'acrylic',      // Windows 11 acrylic
      backgroundColor: '#1a1a1a',
      show: false,
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js'),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: false,                   // needed for MessagePort
      },
    });

    // Load UI
    if (isDev) {
      await window.loadURL('http://localhost:5173');
      window.webContents.openDevTools({ mode: 'detach' });
    } else {
      await window.loadFile(path.join(__dirname, '../../renderer/index.html'));
    }

    window.once('ready-to-show', () => window.show());

    const service = new WindowService(window, opts.kartonService);
    service._setupKartonIPC();
    return service;
  }

  private _setupKartonIPC(): void {
    // This is the CRITICAL IPC wiring — mirrors stagewise exactly
    ipcMain.on('karton-connect', (event, connectionId: string) => {
      if (connectionId === 'ui-main') {
        const port = event.ports[0];
        this.kartonService.setTransportPort(port as any);
      }
    });
  }

  async openFolderPicker(): Promise<string | null> {
    const result = await dialog.showOpenDialog(this.window, {
      properties: ['openDirectory'],
      title: 'Select Workspace Folder',
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  }

  getBrowserWindow(): BrowserWindow {
    return this.window;
  }
}
```

### Step 8.7 — Create the preload script

Create `apps/desktop/src/preload/index.ts`:

```typescript
// Direct copy of: stagewise/apps/browser/src/ui-preload/index.ts
// (The preload is identical — same Karton MessagePort pattern)

import { contextBridge, ipcRenderer } from 'electron';
import type { MessagePortProxy } from '@trove/karton/client';
import type { KartonMessage } from '@trove/karton/shared';

// ─── MessagePort reconnection state ────────────────────────────────────────
const RECONNECT = { MAX: 10, BASE: 1000, MAX_DELAY: 30000 };
let attempts = 0;
let timer: NodeJS.Timeout | null = null;
let reconnecting = false;
let currentHandler: ((msg: KartonMessage) => void) | null = null;
let currentPort: MessagePort;

function setupPort(port: MessagePort) {
  port.onmessageerror = () => reconnect();
  if (currentHandler) port.onmessage = (e) => currentHandler!(e.data as KartonMessage);
}

function reconnect() {
  if (reconnecting || attempts >= RECONNECT.MAX) return;
  reconnecting = true;
  attempts++;
  const delay = Math.min(RECONNECT.BASE * 2 ** (attempts - 1), RECONNECT.MAX_DELAY);
  timer = setTimeout(() => {
    timer = null;
    try {
      const ch = new MessageChannel();
      ipcRenderer.postMessage('karton-connect', 'ui-main', [ch.port2]);
      currentPort = ch.port1;
      setupPort(currentPort);
      attempts = 0;
      reconnecting = false;
    } catch {
      reconnecting = false;
      reconnect();
    }
  }, delay);
}

// ─── Initial connection ────────────────────────────────────────────────────
const ch = new MessageChannel();
currentPort = ch.port1;
ipcRenderer.postMessage('karton-connect', 'ui-main', [ch.port2]);

const portProxy: MessagePortProxy = {
  setOnMessage: (handler) => {
    currentHandler = handler;
    currentPort.onmessage = (e) => handler(e.data as KartonMessage);
    currentPort.onmessageerror = () => reconnect();
  },
  postMessage: (msg) => {
    try { currentPort.postMessage(msg); }
    catch { reconnect(); }
  },
};

window.addEventListener('beforeunload', () => {
  if (timer) clearTimeout(timer);
  reconnecting = false;
  attempts = RECONNECT.MAX;
  try { currentPort.close(); } catch {}
});

// ─── Expose to renderer ────────────────────────────────────────────────────
contextBridge.exposeInMainWorld('electron', {
  karton: { portProxy },
  platform: process.platform,
  getAppVersion: () => ipcRenderer.sendSync('app-version'),
});
```

### Step 8.8 — Create Vite config for the renderer

Create `apps/desktop/vite.ui.config.ts`:

```typescript
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  root: 'src/ui',
  base: './',
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@ui': path.resolve(__dirname, 'src/ui'),
      '@shared': path.resolve(__dirname, 'src/shared'),
    },
  },
  build: {
    outDir: '../../dist/renderer',
    emptyOutDir: true,
    rollupOptions: {
      input: { main: path.resolve(__dirname, 'src/ui/index.html') },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  optimizeDeps: {
    exclude: ['electron'],
  },
});
```

---

## Phase 9: Design System & Global CSS

**Source reference:** `stagewise/apps/browser/` (layout, spacing, vibrancy) + `trove_v1/browser/react/src/styles.css` (glass effects, colors)

### Step 9.1 — Create Tailwind configuration

Create `apps/desktop/src/ui/tailwind.css`:

```css
@import "tailwindcss";

/* ─── Design tokens ─────────────────────────────────────────────────────── */
@theme {
  /* Trove brand palette */
  --color-trove-blue: #4A90E2;
  --color-trove-purple: #7B68EE;
  --color-trove-green: #2ECC71;
  --color-trove-amber: #F39C12;
  --color-trove-red: #E74C3C;

  /* Background layers */
  --color-bg-base: #0F0F0F;
  --color-bg-elevated: #1A1A1A;
  --color-bg-surface: #242424;
  --color-bg-overlay: #2E2E2E;
  --color-bg-highlight: rgba(255, 255, 255, 0.05);

  /* Foreground */
  --color-fg-primary: #F0F0F0;
  --color-fg-secondary: #A8A8A8;
  --color-fg-tertiary: #666666;
  --color-fg-disabled: #444444;

  /* Borders */
  --color-border-subtle: rgba(255, 255, 255, 0.06);
  --color-border-default: rgba(255, 255, 255, 0.10);
  --color-border-strong: rgba(255, 255, 255, 0.18);
  --color-border-focus: #4A90E2;

  /* Tool colors (matching trove_v1 activity chips) */
  --color-tool-read: #4A90E2;
  --color-tool-edit: #2ECC71;
  --color-tool-search: #9B59B6;
  --color-tool-run: #E67E22;
  --color-tool-delete: #E74C3C;

  /* Font */
  --font-mono: 'JetBrains Mono', 'Fira Code', 'Cascadia Code', monospace;
  --font-sans: -apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', sans-serif;

  /* Spacing */
  --spacing-sidebar: 280px;
  --spacing-filetree: 240px;
  --spacing-titlebar: 44px;

  /* Radii */
  --radius-sm: 4px;
  --radius-md: 8px;
  --radius-lg: 12px;
  --radius-xl: 16px;
}

/* ─── Global resets ─────────────────────────────────────────────────────── */
*, *::before, *::after { box-sizing: border-box; }
* { outline: none !important; }

:root { color-scheme: dark; }

body {
  margin: 0;
  padding: 0;
  background: transparent;
  font-family: var(--font-sans);
  font-size: 13px;
  color: var(--color-fg-primary);
  line-height: 1.5;
  overflow: hidden;
  user-select: none;
  -webkit-font-smoothing: antialiased;
}

/* ─── Glass morphism (from trove_v1 styles.css) ────────────────────────── */
.glass-card {
  background: rgba(36, 36, 36, 0.80);
  backdrop-filter: blur(24px) saturate(1.4);
  -webkit-backdrop-filter: blur(24px) saturate(1.4);
  border: 1px solid var(--color-border-default);
  border-radius: var(--radius-lg);
  box-shadow: 0 4px 24px rgba(0, 0, 0, 0.4);
}

.glass-panel {
  background: rgba(26, 26, 26, 0.90);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  border: 1px solid var(--color-border-subtle);
}

/* ─── Trove delivery output panel (from trove_v1) ──────────────────────── */
.trove-output-panel {
  @apply glass-card;
  border-color: rgba(74, 144, 226, 0.25);
  box-shadow: 0 0 0 1px rgba(74, 144, 226, 0.1), 0 8px 32px rgba(0, 0, 0, 0.5);
}

/* ─── Scrollbars ─────────────────────────────────────────────────────────── */
::-webkit-scrollbar { width: 6px; height: 6px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.12); border-radius: 3px; }
::-webkit-scrollbar-thumb:hover { background: rgba(255,255,255,0.2); }

/* ─── Code blocks ──────────────────────────────────────────────────────── */
code, pre {
  font-family: var(--font-mono);
  font-size: 12px;
}

/* ─── Selection ────────────────────────────────────────────────────────── */
::selection {
  background: rgba(74, 144, 226, 0.3);
}

/* ─── macOS traffic light gutter ─────────────────────────────────────────── */
.titlebar-drag-region {
  -webkit-app-region: drag;
  height: var(--spacing-titlebar);
}
.titlebar-no-drag {
  -webkit-app-region: no-drag;
}
.traffic-light-gutter {
  padding-left: 76px; /* 14px margin + 3 buttons * ~21px each */
}
```

### Step 9.2 — Create the core UI component library

Create `apps/desktop/src/ui/components/ui/` directory with these components:

**`button.tsx`:**
```tsx
import { cva, type VariantProps } from 'class-variance-authority';
import { forwardRef } from 'react';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 rounded-md font-medium text-sm transition-all duration-150 disabled:opacity-50 disabled:cursor-not-allowed titlebar-no-drag',
  {
    variants: {
      variant: {
        primary: 'bg-trove-blue text-white hover:bg-blue-500 active:bg-blue-600',
        secondary: 'bg-bg-surface text-fg-primary border border-border-default hover:bg-bg-overlay',
        ghost: 'text-fg-secondary hover:text-fg-primary hover:bg-bg-highlight',
        danger: 'bg-trove-red text-white hover:bg-red-600',
        accept: 'bg-trove-green text-white hover:bg-green-500 font-semibold',
        reject: 'bg-bg-overlay text-fg-secondary border border-border-default hover:bg-bg-highlight',
      },
      size: {
        xs: 'px-2 py-1 text-xs h-6',
        sm: 'px-3 py-1.5 h-7',
        md: 'px-4 py-2 h-8',
        lg: 'px-5 py-2.5 h-10 text-base',
        icon: 'p-1.5 h-7 w-7',
      },
    },
    defaultVariants: { variant: 'secondary', size: 'sm' },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button ref={ref} className={buttonVariants({ variant, size, className })} {...props} />
  ),
);
Button.displayName = 'Button';
```

**`badge.tsx`** — activity chips for tool calls (matching trove_v1 `AgentTurnCompleteSummaryCard`):
```tsx
import { cva, type VariantProps } from 'class-variance-authority';

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium',
  {
    variants: {
      variant: {
        read: 'bg-blue-500/10 text-tool-read border border-blue-500/20',
        edit: 'bg-green-500/10 text-tool-edit border border-green-500/20',
        search: 'bg-purple-500/10 text-tool-search border border-purple-500/20',
        run: 'bg-amber-500/10 text-tool-run border border-amber-500/20',
        delete: 'bg-red-500/10 text-tool-delete border border-red-500/20',
        neutral: 'bg-bg-overlay text-fg-secondary border border-border-subtle',
      },
    },
    defaultVariants: { variant: 'neutral' },
  },
);

export function Badge({ variant, children, className, ...props }: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={badgeVariants({ variant, className })} {...props}>{children}</span>;
}
```

**`spinner.tsx`:**
```tsx
export function Spinner({ size = 16, className = '' }: { size?: number; className?: string }) {
  return (
    <svg className={`animate-spin text-fg-tertiary ${className}`} width={size} height={size} viewBox="0 0 24 24" fill="none">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3"/>
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/>
    </svg>
  );
}
```

**`tooltip.tsx`** — Radix UI based:
```tsx
import * as RadixTooltip from '@radix-ui/react-tooltip';

export function Tooltip({ children, content, side = 'top' }: {
  children: React.ReactNode;
  content: string;
  side?: 'top' | 'bottom' | 'left' | 'right';
}) {
  return (
    <RadixTooltip.Provider delayDuration={600}>
      <RadixTooltip.Root>
        <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
        <RadixTooltip.Portal>
          <RadixTooltip.Content
            side={side}
            className="glass-card px-2 py-1 text-xs text-fg-primary z-50 animate-in fade-in-0 zoom-in-95"
            sideOffset={4}
          >
            {content}
            <RadixTooltip.Arrow className="fill-bg-surface" />
          </RadixTooltip.Content>
        </RadixTooltip.Portal>
      </RadixTooltip.Root>
    </RadixTooltip.Provider>
  );
}
```

---

## Phase 10: Karton React Client Setup

### Step 10.1 — Create the Karton React hook

Create `apps/desktop/src/ui/hooks/use-karton.tsx`:

```typescript
// Exact pattern from: stagewise/apps/browser/src/ui/hooks/use-karton.tsx

import { createKartonReactClient, useComparingSelector } from '@trove/karton/react/client';
import { ElectronClientTransport, type MessagePortProxy } from '@trove/karton/client';
import type { TroveWebContract } from '@trove/shared-types';
import { defaultTroveWebState } from '@trove/shared-types';

// Access the portProxy exposed by preload via contextBridge
declare global {
  interface Window {
    electron: {
      karton: { portProxy: MessagePortProxy };
      platform: string;
    };
  }
}

const [
  KartonProvider,
  useKartonState,
  useKartonProcedure,
  useKartonConnected,
] = createKartonReactClient<TroveWebContract>({
  transport: new ElectronClientTransport({
    messagePort: window.electron.karton.portProxy,
  }),
  procedures: {
    llm: {
      onText: async (agentId, requestId, text) => {
        // This is called FROM the backend VIA the client procedure RPC
        // Update agent stream state in local React state (not Karton state, for perf)
        window.dispatchEvent(new CustomEvent('trove:llm-text', { detail: { agentId, requestId, text } }));
      },
      onFinalMessage: async (agentId, requestId) => {
        window.dispatchEvent(new CustomEvent('trove:llm-final', { detail: { agentId, requestId } }));
      },
      onError: async (agentId, requestId, error) => {
        window.dispatchEvent(new CustomEvent('trove:llm-error', { detail: { agentId, requestId, error } }));
      },
      onToolCall: async (agentId, requestId, toolName, toolId, params) => {
        window.dispatchEvent(new CustomEvent('trove:tool-call', { detail: { agentId, toolName, toolId, params } }));
      },
    },
    terminal: {
      onData: async (terminalId, data) => {
        window.dispatchEvent(new CustomEvent('trove:terminal-data', { detail: { terminalId, data } }));
      },
      onExit: async (terminalId, code) => {
        window.dispatchEvent(new CustomEvent('trove:terminal-exit', { detail: { terminalId, code } }));
      },
    },
  },
  fallbackState: defaultTroveWebState,
});

export {
  KartonProvider,
  useKartonState,
  useKartonProcedure,
  useKartonConnected,
  useComparingSelector,
};
```

### Step 10.2 — Create the app context providers

Create `apps/desktop/src/ui/components/providers.tsx`:

```tsx
import { KartonProvider } from '@ui/hooks/use-karton';
import { ThemeProvider } from './theme-provider';
import type { ReactNode } from 'react';

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <KartonProvider>
        {children}
      </KartonProvider>
    </ThemeProvider>
  );
}
```

### Step 10.3 — Create the app root

Create `apps/desktop/src/ui/index.tsx`:

```tsx
import { createRoot } from 'react-dom/client';
import { StrictMode } from 'react';
import { App } from './app';
import './tailwind.css';

const container = document.getElementById('root')!;
createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>
);
```

Create `apps/desktop/src/ui/index.html`:
```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy"
    content="default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' blob:; font-src 'self' data:;" />
  <title>Trove</title>
</head>
<body>
  <div id="root"></div>
  <script type="module" src="/index.tsx"></script>
</body>
</html>
```

---

## Phase 11: App Layout (Three-Panel Shell)

### Step 11.1 — Create the main app shell

Create `apps/desktop/src/ui/app.tsx`:

```tsx
import { AppProviders } from './components/providers';
import { AppShell } from './screens/app-shell';

export function App() {
  return (
    <AppProviders>
      <AppShell />
    </AppProviders>
  );
}
```

### Step 11.2 — Create the three-panel shell

Create `apps/desktop/src/ui/screens/app-shell.tsx`:

```tsx
import { useKartonState } from '@ui/hooks/use-karton';
import { TitleBar } from './title-bar';
import { Sidebar } from './sidebar/sidebar';
import { MainContent } from './main-content/main-content';
import { FileTreePanel } from './file-tree/file-tree-panel';
import { TerminalPanel } from './terminal/terminal-panel';
import { Onboarding } from './onboarding/onboarding';
import { useState, useRef } from 'react';

export function AppShell() {
  const settings = useKartonState(s => s.settings);
  const agents = useKartonState(s => s.agents);
  const ui = useKartonState(s => s.ui);

  const [sidebarWidth, setSidebarWidth] = useState(280);
  const [fileTreeWidth, setFileTreeWidth] = useState(240);
  const [terminalHeight, setTerminalHeight] = useState(220);
  const [terminalOpen, setTerminalOpen] = useState(false);

  // Show onboarding if no provider is configured
  const hasAnyProvider = Object.values(settings.settingsOfProvider).some(
    p => p._didFillInProviderSettings === true
  );
  if (!hasAnyProvider) return <Onboarding />;

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-bg-base">
      {/* macOS title bar — hidden but provides drag region + traffic light space */}
      <TitleBar />

      {/* Three-column body */}
      <div className="flex flex-1 overflow-hidden" style={{ height: 'calc(100vh - var(--spacing-titlebar))' }}>

        {/* ── Left sidebar: Agent chat list + active chat ── */}
        {ui.sidebarOpen && (
          <>
            <div
              className="flex flex-col border-r border-border-subtle overflow-hidden"
              style={{ width: sidebarWidth, minWidth: 200, maxWidth: 480 }}
            >
              <Sidebar />
            </div>
            {/* Resize handle */}
            <ResizeHandle onResize={setSidebarWidth} minWidth={200} />
          </>
        )}

        {/* ── Center: File tree + main content + terminal ── */}
        <div className="flex flex-1 flex-col overflow-hidden">
          {/* File tree + content row */}
          <div className="flex flex-1 overflow-hidden">

            {/* File tree */}
            {ui.fileTreeOpen && (
              <>
                <div
                  className="flex flex-col border-r border-border-subtle overflow-hidden"
                  style={{ width: fileTreeWidth }}
                >
                  <FileTreePanel />
                </div>
                <ResizeHandle onResize={setFileTreeWidth} minWidth={160} />
              </>
            )}

            {/* Main content (editor tabs, diff views, browser preview) */}
            <div className="flex-1 overflow-hidden">
              <MainContent />
            </div>
          </div>

          {/* Terminal panel — slides up from bottom */}
          {terminalOpen && (
            <>
              <div className="border-t border-border-subtle" style={{ cursor: 'row-resize' }}
                onMouseDown={(e) => { /* terminal resize drag */ }}
              />
              <div style={{ height: terminalHeight }}>
                <TerminalPanel onClose={() => setTerminalOpen(false)} />
              </div>
            </>
          )}
        </div>
      </div>

      {/* Terminal toggle in status bar */}
      <StatusBar onToggleTerminal={() => setTerminalOpen(t => !t)} terminalOpen={terminalOpen} />
    </div>
  );
}

function ResizeHandle({ onResize, minWidth }: { onResize: (w: number) => void; minWidth: number }) {
  return (
    <div
      className="w-1 cursor-col-resize hover:bg-trove-blue/30 active:bg-trove-blue/50 transition-colors"
      onMouseDown={(startE) => {
        const startX = startE.clientX;
        const startW = (startE.target as HTMLElement).previousElementSibling?.getBoundingClientRect().width ?? 280;
        const onMove = (e: MouseEvent) => onResize(Math.max(minWidth, startW + e.clientX - startX));
        const onUp = () => { document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp); };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
      }}
    />
  );
}

function StatusBar({ onToggleTerminal, terminalOpen }: { onToggleTerminal: () => void; terminalOpen: boolean }) {
  const agents = useKartonState(s => s.agents);
  const activeAgents = Object.values(agents).filter(a => a.streamState.type !== 'idle').length;
  return (
    <div className="h-6 bg-bg-surface border-t border-border-subtle flex items-center px-3 gap-3 text-xs text-fg-tertiary titlebar-no-drag">
      {activeAgents > 0 && (
        <span className="flex items-center gap-1 text-trove-blue">
          <span className="w-1.5 h-1.5 rounded-full bg-trove-blue animate-pulse" />
          {activeAgents} agent{activeAgents > 1 ? 's' : ''} running
        </span>
      )}
      <div className="flex-1" />
      <button onClick={onToggleTerminal} className={`hover:text-fg-primary transition-colors ${terminalOpen ? 'text-fg-primary' : ''}`}>
        Terminal
      </button>
    </div>
  );
}
```

### Step 11.3 — Create the title bar

Create `apps/desktop/src/ui/screens/title-bar.tsx`:

```tsx
import { useKartonState, useKartonProcedure } from '@ui/hooks/use-karton';

export function TitleBar() {
  const ui = useKartonState(s => s.ui);
  const { agent } = useKartonProcedure();
  const activeAgent = useKartonState(s => s.activeAgentId ? s.agents[s.activeAgentId] : null);

  return (
    <div
      className="flex items-center h-[44px] bg-bg-surface border-b border-border-subtle titlebar-drag-region"
      style={{ WebkitAppRegion: 'drag' as any }}
    >
      {/* Traffic light gutter */}
      <div className="traffic-light-gutter titlebar-no-drag" />

      {/* App name + active agent name */}
      <div className="flex-1 flex items-center justify-center gap-2 titlebar-no-drag pointer-events-none">
        <span className="text-fg-tertiary font-medium text-sm">Trove</span>
        {activeAgent?.displayName && (
          <>
            <span className="text-fg-tertiary">·</span>
            <span className="text-fg-secondary text-sm truncate max-w-[300px]">
              {activeAgent.displayName}
            </span>
          </>
        )}
      </div>

      <div className="w-[80px]" /> {/* Balance right side */}
    </div>
  );
}
```

---

## Phase 12: Agent Chat Interface

This is the most complex UI screen. The design is inspired by both stagewise and trove_v1's `SidebarChat.tsx`.

### Step 12.1 — Create the sidebar (agent list + active chat)

Create `apps/desktop/src/ui/screens/sidebar/sidebar.tsx`:

```tsx
import { useKartonState, useKartonProcedure } from '@ui/hooks/use-karton';
import { AgentList } from './agent-list';
import { ChatPanel } from './chat-panel';
import { Plus } from 'lucide-react';
import { Button } from '@ui/components/ui/button';

export function Sidebar() {
  const agents = useKartonState(s => s.agents);
  const activeAgentId = useKartonState(s => s.activeAgentId);
  const { agent } = useKartonProcedure();
  const workspaceMounts = useKartonState(s => s.workspaceMounts);

  const handleNewAgent = async () => {
    const paths = workspaceMounts.map(m => m.rootPath);
    await agent.create({ workspacePaths: paths });
  };

  return (
    <div className="flex flex-col h-full">
      {/* Sidebar header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-border-subtle">
        <span className="text-xs font-semibold text-fg-tertiary uppercase tracking-wider">Trove</span>
        <Button variant="ghost" size="icon" onClick={handleNewAgent} title="New Agent">
          <Plus size={14} />
        </Button>
      </div>

      {/* Agent list (thread selector) */}
      <div className="flex-none overflow-y-auto" style={{ maxHeight: 160 }}>
        <AgentList />
      </div>

      {/* Active chat panel */}
      <div className="flex-1 overflow-hidden border-t border-border-subtle">
        {activeAgentId ? (
          <ChatPanel agentId={activeAgentId} />
        ) : (
          <EmptyChatState onNewAgent={handleNewAgent} />
        )}
      </div>
    </div>
  );
}

function EmptyChatState({ onNewAgent }: { onNewAgent: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center h-full gap-4 p-6 text-center">
      <div className="w-12 h-12 rounded-xl bg-trove-blue/10 border border-trove-blue/20 flex items-center justify-center">
        <span className="text-trove-blue text-xl">T</span>
      </div>
      <div>
        <p className="text-fg-primary font-medium mb-1">Start a new conversation</p>
        <p className="text-fg-tertiary text-xs">Trove will help you build, debug, and explore your codebase</p>
      </div>
      <Button variant="primary" onClick={onNewAgent}>New Agent</Button>
    </div>
  );
}
```

### Step 12.2 — Create the chat messages panel

Create `apps/desktop/src/ui/screens/sidebar/chat-panel.tsx`:

```tsx
// Inspired by: trove_v1/browser/react/src/sidebar-tsx/SidebarChat.tsx
// Adapted for standalone Electron (no VS Code DI, pure React + Karton state)

import { useKartonState, useKartonProcedure } from '@ui/hooks/use-karton';
import { useEffect, useRef, useCallback } from 'react';
import { ChatMessageRenderer } from './chat-message-renderer';
import { ChatInput } from './chat-input';
import { PlanView } from './plan-view';
import { BackgroundActivityPanel } from './background-activity-panel';
import { AgentDeliverySummary } from './agent-delivery-summary';
import { type ChatMessage } from '@trove/shared-types';

export function ChatPanel({ agentId }: { agentId: string }) {
  const agentState = useKartonState(s => s.agents[agentId]);
  const { agent } = useKartonProcedure();
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [agentState?.thread.messages.length]);

  if (!agentState) return null;

  const { thread, streamState, idleStatus, pendingApproval } = agentState;
  const isStreaming = streamState.type !== 'idle';

  const handleApprove = () => {
    if (pendingApproval) agent.approveAction(agentId, pendingApproval.toolId);
  };
  const handleReject = () => {
    if (pendingApproval) agent.rejectAction(agentId, pendingApproval.toolId);
  };

  return (
    <div className="flex flex-col h-full">
      {/* Messages scroll area */}
      <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-2 space-y-1">
        {thread.messages.map((msg, idx) => (
          <ChatMessageRenderer key={idx} message={msg} agentId={agentId} messageIdx={idx} />
        ))}

        {/* Streaming activity indicator */}
        {isStreaming && (
          <BackgroundActivityPanel
            streamState={streamState}
            idleStatus={idleStatus}
          />
        )}

        {/* Approval request */}
        {pendingApproval && (
          <ApprovalRequest
            type={pendingApproval.type}
            toolName={pendingApproval.toolName}
            description={pendingApproval.description}
            onApprove={handleApprove}
            onReject={handleReject}
          />
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Chat input */}
      <div className="flex-none border-t border-border-subtle">
        <ChatInput
          agentId={agentId}
          disabled={isStreaming}
          onCancel={() => agent.cancelRun(agentId)}
          isStreaming={isStreaming}
        />
      </div>
    </div>
  );
}
```

### Step 12.3 — Create the message renderer

Create `apps/desktop/src/ui/screens/sidebar/chat-message-renderer.tsx`:

```tsx
// Port of the message rendering logic from trove_v1 SidebarChat.tsx
// Each ChatMessage role gets its own renderer

import type { ChatMessage } from '@trove/shared-types';
import { StreamingMarkdown } from './streaming-markdown';
import { ToolMessageCard } from './tool-message-card';
import { PlanView } from './plan-view';
import { AgentDeliverySummary } from './agent-delivery-summary';
import { CheckpointCard } from './checkpoint-card';
import { AgentTurnSummaryCard } from './agent-turn-summary-card';
import { User, Bot } from 'lucide-react';

export function ChatMessageRenderer({
  message, agentId, messageIdx,
}: {
  message: ChatMessage;
  agentId: string;
  messageIdx: number;
}) {
  switch (message.role) {
    case 'user':
      return <UserMessageCard message={message} />;
    case 'assistant':
      return <AssistantMessageCard message={message} />;
    case 'tool':
      return <ToolMessageCard message={message} agentId={agentId} />;
    case 'plan':
      return <PlanView message={message} />;
    case 'checkpoint':
      return <CheckpointCard message={message} messageIdx={messageIdx} agentId={agentId} />;
    case 'interrupted_streaming_tool':
      return <div className="text-xs text-fg-tertiary py-1">— interrupted —</div>;
    default:
      return null;
  }
}

function UserMessageCard({ message }: { message: Extract<ChatMessage, { role: 'user' }> }) {
  return (
    <div className="flex gap-2 py-2">
      <div className="w-6 h-6 rounded-full bg-trove-blue/20 border border-trove-blue/30 flex items-center justify-center flex-none mt-0.5">
        <User size={11} className="text-trove-blue" />
      </div>
      <div className="flex-1">
        {message.stagingSelections && message.stagingSelections.length > 0 && (
          <div className="flex flex-wrap gap-1 mb-1">
            {message.stagingSelections.map((sel, i) => (
              <StagingSelectionPill key={i} selection={sel} />
            ))}
          </div>
        )}
        <p className="text-fg-primary text-sm whitespace-pre-wrap break-words leading-relaxed">
          {message.displayContent || message.content}
        </p>
      </div>
    </div>
  );
}

function AssistantMessageCard({ message }: { message: Extract<ChatMessage, { role: 'assistant' }> }) {
  return (
    <div className="flex gap-2 py-2">
      <div className="w-6 h-6 rounded-full bg-fg-tertiary/10 border border-border-subtle flex items-center justify-center flex-none mt-0.5">
        <Bot size={11} className="text-fg-secondary" />
      </div>
      <div className="flex-1 min-w-0">
        {message.reasoning && (
          <ReasoningBlock reasoning={message.reasoning} />
        )}
        <StreamingMarkdown content={message.displayContent} />
      </div>
    </div>
  );
}

function ReasoningBlock({ reasoning }: { reasoning: string }) {
  return (
    <details className="mb-2 rounded-md border border-border-subtle overflow-hidden">
      <summary className="px-2 py-1 text-xs text-fg-tertiary cursor-pointer hover:text-fg-secondary bg-bg-surface">
        Reasoning
      </summary>
      <div className="px-2 py-2 text-xs text-fg-tertiary font-mono whitespace-pre-wrap bg-bg-base">
        {reasoning}
      </div>
    </details>
  );
}

function StagingSelectionPill({ selection }: { selection: any }) {
  const label = selection.type === 'File' ? selection.path.split('/').pop()
    : selection.type === 'Folder' ? selection.path.split('/').pop() + '/'
    : `${selection.path.split('/').pop()} L${selection.range[0]}`;
  return (
    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs bg-bg-overlay border border-border-subtle text-fg-secondary">
      {label}
    </span>
  );
}
```

### Step 12.4 — Create the tool message card

Create `apps/desktop/src/ui/screens/sidebar/tool-message-card.tsx`:

```tsx
// Port of the tool rendering from trove_v1 SidebarChat.tsx
// Shows tool execution status, results, and diff previews

import type { ChatMessage, ToolName } from '@trove/shared-types';
import { useState } from 'react';
import { ChevronRight, File, Search, Terminal, Edit, Trash2, Plus, Globe } from 'lucide-react';
import { Badge } from '@ui/components/ui/badge';

type ToolMsg = Extract<ChatMessage, { role: 'tool' }>;

const toolCategoryOf = (name: ToolName): 'read' | 'edit' | 'search' | 'run' | 'delete' => {
  if (['read_file', 'get_file_outline', 'get_symbol', 'ls_dir', 'get_dir_tree'].includes(name)) return 'read';
  if (['edit_file', 'rewrite_file', 'create_file_or_folder'].includes(name)) return 'edit';
  if (['search_codebase', 'search_symbols', 'search_for_files', 'search_pathnames_only', 'search_web', 'search_in_file'].includes(name)) return 'search';
  if (['run_command', 'run_persistent_command', 'open_persistent_terminal'].includes(name)) return 'run';
  if (['delete_file_or_folder', 'kill_persistent_terminal'].includes(name)) return 'delete';
  return 'read';
};

export function ToolMessageCard({ message, agentId }: { message: ToolMsg; agentId: string }) {
  const [expanded, setExpanded] = useState(false);
  const category = toolCategoryOf(message.name);
  const isRunning = message.type === 'running_now';
  const isError = message.type === 'tool_error';
  const isRejected = message.type === 'rejected';
  const isSuccess = message.type === 'success';

  return (
    <div className={`rounded-md border overflow-hidden mb-0.5 ${
      isError ? 'border-red-500/20 bg-red-500/5'
      : isRejected ? 'border-border-subtle bg-bg-base'
      : 'border-border-subtle bg-bg-surface'
    }`}>
      {/* Header row */}
      <button
        onClick={() => setExpanded(e => !e)}
        className="flex items-center gap-2 w-full px-2 py-1.5 text-left hover:bg-bg-overlay/50 transition-colors"
      >
        <Badge variant={category}>{categoryIcon(category)}</Badge>

        <span className="text-xs text-fg-secondary font-mono flex-1 truncate">
          {toolSummaryLabel(message)}
        </span>

        {isRunning && <span className="w-1.5 h-1.5 rounded-full bg-trove-blue animate-pulse" />}
        {isError && <span className="text-xs text-red-400">error</span>}
        {isRejected && <span className="text-xs text-fg-tertiary">rejected</span>}

        <ChevronRight size={12} className={`text-fg-tertiary transition-transform ${expanded ? 'rotate-90' : ''}`} />
      </button>

      {/* Expanded content */}
      {expanded && isSuccess && message.compactable && (
        <div className="border-t border-border-subtle px-2 py-1.5">
          <pre className="text-xs text-fg-secondary font-mono whitespace-pre-wrap break-words max-h-48 overflow-y-auto">
            {message.content}
          </pre>
        </div>
      )}

      {/* Edit diff preview */}
      {expanded && isSuccess && (message.name === 'edit_file' || message.name === 'rewrite_file') && (
        <EditToolDiffPreview message={message} />
      )}
    </div>
  );
}

function toolSummaryLabel(msg: ToolMsg): string {
  const p = msg.rawParams as any;
  switch (msg.name) {
    case 'read_file': return `Read ${(p.path as string)?.split('/').pop()}`;
    case 'edit_file': return `Edit ${(p.path as string)?.split('/').pop()}`;
    case 'rewrite_file': return `Rewrite ${(p.path as string)?.split('/').pop()}`;
    case 'create_file_or_folder': return `Create ${(p.path as string)?.split('/').pop()}`;
    case 'delete_file_or_folder': return `Delete ${(p.path as string)?.split('/').pop()}`;
    case 'run_command': return `$ ${p.command}`;
    case 'run_persistent_command': return `$ ${p.command}`;
    case 'search_codebase': return `Search codebase: "${p.query}"`;
    case 'search_web': return `Web: "${p.query}"`;
    default: return msg.name.replace(/_/g, ' ');
  }
}

function categoryIcon(cat: string) {
  const icons: Record<string, React.ReactNode> = {
    read: <File size={10} />, edit: <Edit size={10} />, search: <Search size={10} />,
    run: <Terminal size={10} />, delete: <Trash2 size={10} />,
  };
  return icons[cat] ?? null;
}

function EditToolDiffPreview({ message }: { message: ToolMsg }) {
  // Render a compact unified diff view
  // Port the diff computation from trove_v1 ChatInlineDiffView.tsx
  return (
    <div className="border-t border-border-subtle">
      <div className="text-xs text-fg-tertiary px-2 py-1">Changes preview</div>
      {/* Simplified: just show the accept/reject buttons */}
      <div className="flex gap-2 px-2 pb-2">
        <button className="px-2 py-0.5 rounded text-xs bg-green-500/10 text-green-400 border border-green-500/20 hover:bg-green-500/20 transition-colors">
          Accept
        </button>
        <button className="px-2 py-0.5 rounded text-xs bg-bg-overlay text-fg-tertiary border border-border-subtle hover:bg-bg-highlight transition-colors">
          Reject
        </button>
      </div>
    </div>
  );
}
```

### Step 12.5 — Create the plan view

Create `apps/desktop/src/ui/screens/sidebar/plan-view.tsx`:

```tsx
// Port of: trove_v1/browser/react/src/sidebar-tsx/PlanView.tsx

import type { PlanMessage, PlanItemStatus } from '@trove/shared-types';
import { Check, Circle, SkipForward } from 'lucide-react';

export function PlanView({ message }: { message: PlanMessage }) {
  return (
    <div className="rounded-md border border-border-subtle bg-bg-surface px-3 py-2 mb-1">
      <div className="text-xs text-fg-tertiary mb-1.5 font-medium">Plan</div>
      <div className="space-y-0.5">
        {message.items.map((item, i) => (
          <PlanItem key={i} text={item.text} status={item.status} />
        ))}
      </div>
    </div>
  );
}

function PlanItem({ text, status }: { text: string; status: PlanItemStatus }) {
  return (
    <div className={`flex items-start gap-1.5 py-0.5 ${status === 'done' ? 'opacity-50' : ''}`}>
      {status === 'done' ? (
        <Check size={11} className="text-trove-green mt-0.5 flex-none" />
      ) : status === 'skipped' ? (
        <SkipForward size={11} className="text-fg-tertiary mt-0.5 flex-none" />
      ) : (
        <Circle size={11} className="text-fg-tertiary mt-0.5 flex-none" />
      )}
      <span className={`text-xs ${status === 'done' ? 'line-through text-fg-tertiary' : 'text-fg-secondary'}`}>
        {text}
      </span>
    </div>
  );
}
```

### Step 12.6 — Create the chat input with TipTap

Create `apps/desktop/src/ui/screens/sidebar/chat-input.tsx`:

```tsx
// Inspired by stagewise AgentChat input + trove_v1 SidebarChat input
// Uses TipTap for rich text with @file mentions and /slash commands

import { useEditor, EditorContent } from '@tiptap/react';
import { Extension } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import { Mention } from '@tiptap/extension-mention';
import { useKartonProcedure, useKartonState } from '@ui/hooks/use-karton';
import { useCallback, useState } from 'react';
import { Send, StopCircle, Paperclip, ChevronDown } from 'lucide-react';
import { Button } from '@ui/components/ui/button';

export function ChatInput({
  agentId, disabled, onCancel, isStreaming,
}: {
  agentId: string;
  disabled?: boolean;
  onCancel: () => void;
  isStreaming: boolean;
}) {
  const { agent } = useKartonProcedure();
  const [content, setContent] = useState('');

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ bold: false, italic: false, code: false }),
      Placeholder.configure({ placeholder: 'Ask Trove anything… (@file for context, / for commands)' }),
    ],
    editorProps: {
      attributes: {
        class: 'outline-none text-sm text-fg-primary leading-relaxed min-h-[36px] max-h-[200px] overflow-y-auto px-3 py-2',
      },
    },
    onUpdate: ({ editor }) => setContent(editor.getText()),
  });

  const handleSubmit = useCallback(async () => {
    const text = editor?.getText().trim();
    if (!text || disabled) return;
    editor?.commands.clearContent();
    await agent.sendMessage(agentId, text);
  }, [editor, disabled, agentId, agent]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (isStreaming) return;
      handleSubmit();
    }
  };

  return (
    <div className="flex flex-col gap-1 p-2">
      {/* Mode selector row */}
      <AgentModeSelector agentId={agentId} />

      {/* Input area */}
      <div className="rounded-lg border border-border-default bg-bg-surface focus-within:border-trove-blue/50 transition-colors">
        <div onKeyDown={handleKeyDown}>
          <EditorContent editor={editor} />
        </div>

        {/* Actions row */}
        <div className="flex items-center justify-between px-2 pb-1.5">
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon" title="Attach file">
              <Paperclip size={13} />
            </Button>
          </div>

          <div className="flex items-center gap-1">
            {isStreaming ? (
              <Button variant="ghost" size="sm" onClick={onCancel} className="text-fg-tertiary hover:text-trove-red">
                <StopCircle size={13} className="mr-1" /> Stop
              </Button>
            ) : (
              <Button
                variant="primary"
                size="icon"
                onClick={handleSubmit}
                disabled={!content.trim()}
                title="Send (Enter)"
              >
                <Send size={12} />
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function AgentModeSelector({ agentId }: { agentId: string }) {
  const agentState = useKartonState(s => s.agents[agentId]);
  const { agent } = useKartonProcedure();
  const modes = ['agent', 'gather', 'normal'] as const;
  const modeColors = { agent: 'text-trove-blue', gather: 'text-trove-green', normal: 'text-fg-tertiary' };

  return (
    <div className="flex items-center gap-1 px-1">
      {modes.map(mode => (
        <button
          key={mode}
          onClick={() => agent.setMode(agentId, mode)}
          className={`px-2 py-0.5 rounded text-xs capitalize transition-colors ${
            agentState?.chatMode === mode
              ? `${modeColors[mode]} bg-bg-overlay border border-border-default`
              : 'text-fg-tertiary hover:text-fg-secondary'
          }`}
        >
          {mode}
        </button>
      ))}
    </div>
  );
}
```

### Step 12.7 — Create the background activity panel

Create `apps/desktop/src/ui/screens/sidebar/background-activity-panel.tsx`:

```tsx
// Port of: trove_v1/browser/react/src/sidebar-tsx/ChatActivityUI.tsx → BackgroundActivityPanel

import type { AgentStreamState } from '@trove/shared-types';
import { Spinner } from '@ui/components/ui/spinner';

export function BackgroundActivityPanel({
  streamState,
  idleStatus,
}: {
  streamState: AgentStreamState;
  idleStatus: { title: string; detail?: string } | null;
}) {
  const label = getActivityLabel(streamState, idleStatus);
  return (
    <div className="flex items-center gap-2 py-2 px-1 text-xs text-fg-tertiary">
      <Spinner size={11} />
      <span>{label}</span>
    </div>
  );
}

function getActivityLabel(state: AgentStreamState, idle: { title: string } | null): string {
  if (idle?.title) return idle.title;
  switch (state.type) {
    case 'llm': return 'Thinking…';
    case 'tool': return `Running ${state.toolName.replace(/_/g, ' ')}…`;
    case 'awaiting_user': return `Waiting for approval (${state.approvalType})`;
    default: return 'Working…';
  }
}
```

---

## Phase 13: File Tree Panel

### Step 13.1 — Create the file tree

Create `apps/desktop/src/ui/screens/file-tree/file-tree-panel.tsx`:

```tsx
import { useKartonState, useKartonProcedure } from '@ui/hooks/use-karton';
import { FileTreeNode } from './file-tree-node';
import { FolderPlus, FilePlus, RefreshCw, ChevronDown } from 'lucide-react';
import { Button } from '@ui/components/ui/button';
import { useEffect } from 'react';

export function FileTreePanel() {
  const workspaceMounts = useKartonState(s => s.workspaceMounts);
  const fileTree = useKartonState(s => s.fileTree);
  const { fileSystem, workspace } = useKartonProcedure();

  const handleAddWorkspace = async () => {
    const path = await workspace.openPicker();
    if (path) {
      // Mount workspace on active agent or create new one
    }
  };

  if (workspaceMounts.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-3 p-4 text-center">
        <p className="text-xs text-fg-tertiary">No workspace open</p>
        <Button variant="ghost" size="sm" onClick={handleAddWorkspace}>
          Open Folder
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full">
      {/* File tree header */}
      <div className="flex items-center justify-between px-2 py-1.5 border-b border-border-subtle">
        <span className="text-xs font-semibold text-fg-tertiary uppercase tracking-wider">Explorer</span>
        <div className="flex gap-0.5">
          <Button variant="ghost" size="icon" title="New File" onClick={() => {}}>
            <FilePlus size={13} />
          </Button>
          <Button variant="ghost" size="icon" title="New Folder" onClick={() => {}}>
            <FolderPlus size={13} />
          </Button>
          <Button variant="ghost" size="icon" title="Open Folder" onClick={handleAddWorkspace}>
            <RefreshCw size={13} />
          </Button>
        </div>
      </div>

      {/* Tree */}
      <div className="flex-1 overflow-y-auto py-1">
        {workspaceMounts.map(mount => (
          <WorkspaceTree key={mount.key} mount={mount} nodes={fileTree[mount.key] ?? []} onRefresh={() => {}} />
        ))}
      </div>
    </div>
  );
}

function WorkspaceTree({ mount, nodes, onRefresh }: any) {
  return (
    <div>
      <div className="flex items-center gap-1 px-2 py-1 text-xs font-semibold text-fg-tertiary hover:bg-bg-overlay cursor-default">
        <ChevronDown size={10} />
        <span className="truncate">{mount.displayName}</span>
      </div>
      {nodes.map((node: any) => (
        <FileTreeNode key={node.path} node={node} depth={0} />
      ))}
    </div>
  );
}
```

### Step 13.2 — Create the file tree node

Create `apps/desktop/src/ui/screens/file-tree/file-tree-node.tsx`:

```tsx
import { useState } from 'react';
import { ChevronRight, ChevronDown, File, Folder, FolderOpen } from 'lucide-react';
import type { FileTreeNode as FileTreeNodeType } from '@trove/shared-types';

const gitStatusColors: Record<string, string> = {
  modified: 'text-trove-amber',
  added: 'text-trove-green',
  deleted: 'text-trove-red',
  untracked: 'text-trove-green',
};

export function FileTreeNode({ node, depth }: { node: FileTreeNodeType; depth: number }) {
  const [expanded, setExpanded] = useState(depth === 0);

  const gitColor = node.gitStatus ? gitStatusColors[node.gitStatus] : '';

  if (node.isDirectory) {
    return (
      <div>
        <button
          onClick={() => setExpanded(e => !e)}
          className="flex items-center gap-1 w-full px-2 py-0.5 hover:bg-bg-overlay text-left"
          style={{ paddingLeft: `${8 + depth * 12}px` }}
        >
          {expanded ? <ChevronDown size={10} className="text-fg-tertiary flex-none" /> : <ChevronRight size={10} className="text-fg-tertiary flex-none" />}
          {expanded ? <FolderOpen size={12} className="text-trove-blue/70 flex-none" /> : <Folder size={12} className="text-trove-blue/70 flex-none" />}
          <span className={`text-xs truncate ${gitColor || 'text-fg-secondary'}`}>{node.name}</span>
        </button>
        {expanded && node.children?.map(child => (
          <FileTreeNode key={child.path} node={child} depth={depth + 1} />
        ))}
      </div>
    );
  }

  return (
    <button
      className="flex items-center gap-1 w-full px-2 py-0.5 hover:bg-bg-overlay text-left"
      style={{ paddingLeft: `${8 + depth * 12}px` }}
      onDoubleClick={() => { /* open in Monaco editor */ }}
    >
      <span className="w-2.5 flex-none" />
      <File size={11} className="text-fg-tertiary flex-none" />
      <span className={`text-xs truncate ${gitColor || 'text-fg-secondary'}`}>{node.name}</span>
    </button>
  );
}
```

---

## Phase 14: Monaco Editor Integration

### Step 14.1 — Create the main content area

Create `apps/desktop/src/ui/screens/main-content/main-content.tsx`:

```tsx
import { useState } from 'react';
import { MonacoEditor } from './monaco-editor';
import { TabBar } from './tab-bar';
import { WelcomePlaceholder } from './welcome-placeholder';

export type EditorTab = {
  id: string;
  filePath: string;
  fileName: string;
  content: string | null;
  isDirty: boolean;
  isReadOnly: boolean;
};

export function MainContent() {
  const [tabs, setTabs] = useState<EditorTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const activeTab = tabs.find(t => t.id === activeTabId);

  if (tabs.length === 0) return <WelcomePlaceholder />;

  return (
    <div className="flex flex-col h-full">
      <TabBar tabs={tabs} activeTabId={activeTabId} onSelectTab={setActiveTabId}
        onCloseTab={(id) => setTabs(tabs.filter(t => t.id !== id))} />

      {activeTab && (
        <div className="flex-1">
          <MonacoEditor
            key={activeTab.id}
            filePath={activeTab.filePath}
            initialContent={activeTab.content ?? ''}
            readOnly={activeTab.isReadOnly}
            onChange={(value) => {
              setTabs(tabs.map(t => t.id === activeTab.id ? { ...t, content: value, isDirty: true } : t));
            }}
          />
        </div>
      )}
    </div>
  );
}
```

### Step 14.2 — Create the Monaco editor wrapper

Create `apps/desktop/src/ui/screens/main-content/monaco-editor.tsx`:

```tsx
import Editor, { useMonaco } from '@monaco-editor/react';
import { useEffect, useRef } from 'react';
import type * as Monaco from 'monaco-editor';
import { useKartonState } from '@ui/hooks/use-karton';

export function MonacoEditor({
  filePath, initialContent, readOnly, onChange,
}: {
  filePath: string;
  initialContent: string;
  readOnly?: boolean;
  onChange?: (value: string) => void;
}) {
  const monaco = useMonaco();
  const themeMode = useKartonState(s => s.ui.themeMode);
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);

  // Detect language from file extension
  const ext = filePath.split('.').pop() ?? '';
  const languageMap: Record<string, string> = {
    ts: 'typescript', tsx: 'typescriptreact', js: 'javascript', jsx: 'javascriptreact',
    py: 'python', rs: 'rust', go: 'go', md: 'markdown', json: 'json', css: 'css',
    html: 'html', yaml: 'yaml', yml: 'yaml', sh: 'shell', bash: 'shell',
    toml: 'toml', sql: 'sql',
  };
  const language = languageMap[ext] ?? 'plaintext';

  useEffect(() => {
    if (!monaco) return;
    monaco.editor.defineTheme('trove-dark', {
      base: 'vs-dark',
      inherit: true,
      rules: [],
      colors: {
        'editor.background': '#0F0F0F',
        'editor.foreground': '#F0F0F0',
        'editorCursor.foreground': '#4A90E2',
        'editor.lineHighlightBackground': '#1A1A1A',
        'editorLineNumber.foreground': '#444444',
        'editorLineNumber.activeForeground': '#888888',
        'editor.selectionBackground': '#4A90E240',
        'editor.inactiveSelectionBackground': '#4A90E220',
        'editorWidget.background': '#1A1A1A',
        'editorSuggestWidget.background': '#1A1A1A',
        'editorSuggestWidget.border': '#2E2E2E',
        'list.activeSelectionBackground': '#4A90E220',
        'list.hoverBackground': '#242424',
      },
    });
    monaco.editor.setTheme('trove-dark');
  }, [monaco]);

  return (
    <Editor
      height="100%"
      language={language}
      value={initialContent}
      theme="trove-dark"
      options={{
        fontSize: 13,
        fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
        fontLigatures: true,
        lineNumbers: 'on',
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        wordWrap: 'off',
        tabSize: 2,
        insertSpaces: true,
        renderWhitespace: 'selection',
        bracketPairColorization: { enabled: true },
        readOnly: readOnly ?? false,
        smoothScrolling: true,
        cursorBlinking: 'expand',
        cursorSmoothCaretAnimation: 'on',
        renderLineHighlight: 'line',
        padding: { top: 8, bottom: 8 },
        scrollbar: { verticalScrollbarSize: 6, horizontalScrollbarSize: 6 },
      }}
      onMount={(editor) => { editorRef.current = editor; }}
      onChange={(value) => onChange?.(value ?? '')}
    />
  );
}
```

---

## Phase 15: XTerm.js Terminal

### Step 15.1 — Create the terminal panel

Create `apps/desktop/src/ui/screens/terminal/terminal-panel.tsx`:

```tsx
import { useEffect, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';
import { useKartonProcedure } from '@ui/hooks/use-karton';
import '@xterm/xterm/css/xterm.css';
import { X, Plus } from 'lucide-react';
import { Button } from '@ui/components/ui/button';

export function TerminalPanel({ onClose }: { onClose: () => void }) {
  const [terminalIds, setTerminalIds] = useState<string[]>([]);
  const [activeTerminalId, setActiveTerminalId] = useState<string | null>(null);
  const { terminal } = useKartonProcedure();

  const openNewTerminal = async () => {
    const { terminalId } = await terminal.create({ cwd: process.env.HOME });
    setTerminalIds(ids => [...ids, terminalId]);
    setActiveTerminalId(terminalId);
  };

  useEffect(() => { openNewTerminal(); }, []);

  return (
    <div className="flex flex-col h-full bg-bg-base border-t border-border-subtle">
      {/* Terminal tab bar */}
      <div className="flex items-center h-8 border-b border-border-subtle bg-bg-surface px-2 gap-1">
        {terminalIds.map(id => (
          <button
            key={id}
            onClick={() => setActiveTerminalId(id)}
            className={`flex items-center gap-1 px-2 py-0.5 rounded text-xs transition-colors ${
              activeTerminalId === id
                ? 'bg-bg-overlay text-fg-primary border border-border-default'
                : 'text-fg-tertiary hover:text-fg-secondary'
            }`}
          >
            bash
          </button>
        ))}
        <Button variant="ghost" size="icon" onClick={openNewTerminal} title="New Terminal">
          <Plus size={11} />
        </Button>
        <div className="flex-1" />
        <Button variant="ghost" size="icon" onClick={onClose} title="Close Terminal">
          <X size={11} />
        </Button>
      </div>

      {/* Active terminal */}
      {activeTerminalId && (
        <TerminalInstance key={activeTerminalId} terminalId={activeTerminalId} />
      )}
    </div>
  );
}

function TerminalInstance({ terminalId }: { terminalId: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const xtermRef = useRef<XTerm | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const { terminal } = useKartonProcedure();

  useEffect(() => {
    if (!containerRef.current) return;

    const xterm = new XTerm({
      theme: {
        background: '#0F0F0F', foreground: '#F0F0F0', cursor: '#4A90E2',
        black: '#1A1A1A', red: '#E74C3C', green: '#2ECC71', yellow: '#F39C12',
        blue: '#4A90E2', magenta: '#9B59B6', cyan: '#1ABC9C', white: '#ECF0F1',
        brightBlack: '#444444', brightRed: '#E74C3C', brightGreen: '#27AE60',
        brightYellow: '#F1C40F', brightBlue: '#3498DB', brightMagenta: '#8E44AD',
        brightCyan: '#16A085', brightWhite: '#F0F0F0',
      },
      fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
      fontSize: 13,
      lineHeight: 1.4,
      cursorBlink: true,
      cursorStyle: 'bar',
      scrollback: 5000,
      allowProposedApi: true,
    });

    const fitAddon = new FitAddon();
    xterm.loadAddon(fitAddon);

    try {
      const webglAddon = new WebglAddon();
      xterm.loadAddon(webglAddon);
    } catch { /* webgl not available */ }

    xterm.open(containerRef.current);
    fitAddon.fit();
    xtermRef.current = xterm;
    fitAddonRef.current = fitAddon;

    // Wire XTerm input to backend terminal
    xterm.onData(data => { terminal.write(terminalId, data); });

    // Listen for terminal output from backend (via custom events)
    const handleData = (e: Event) => {
      const { terminalId: id, data } = (e as CustomEvent).detail;
      if (id === terminalId) xterm.write(data);
    };
    window.addEventListener('trove:terminal-data', handleData);

    // Fit on resize
    const observer = new ResizeObserver(() => {
      fitAddon.fit();
      terminal.resize(terminalId, xterm.cols, xterm.rows);
    });
    if (containerRef.current) observer.observe(containerRef.current);

    return () => {
      window.removeEventListener('trove:terminal-data', handleData);
      observer.disconnect();
      xterm.dispose();
    };
  }, [terminalId]);

  return (
    <div
      ref={containerRef}
      className="flex-1 overflow-hidden"
      style={{ padding: '4px 8px' }}
    />
  );
}
```

---

## Phase 16: Settings Panel

### Step 16.1 — Create the settings screen

Create `apps/desktop/src/ui/screens/settings/settings-screen.tsx`:

```tsx
// Inspired by: trove_v1/browser/react/src/trove-settings-tsx/Settings.tsx

import { useKartonState, useKartonProcedure } from '@ui/hooks/use-karton';
import { useState } from 'react';
import { ModelsSection } from './models-section';
import { AgentSection } from './agent-section';
import { MCPSection } from './mcp-section';
import { RulesMemorySection } from './rules-memory-section';
import { AboutSection } from './about-section';

const SECTIONS = [
  { id: 'models', label: 'Models & Providers' },
  { id: 'agent', label: 'Agent Behavior' },
  { id: 'mcp', label: 'MCP Servers' },
  { id: 'rules', label: 'Rules & Memory' },
  { id: 'about', label: 'About' },
] as const;

type SectionId = (typeof SECTIONS)[number]['id'];

export function SettingsScreen() {
  const [activeSection, setActiveSection] = useState<SectionId>('models');

  return (
    <div className="flex h-full">
      {/* Settings sidebar */}
      <div className="w-48 border-r border-border-subtle bg-bg-surface flex-none py-3">
        {SECTIONS.map(s => (
          <button
            key={s.id}
            onClick={() => setActiveSection(s.id)}
            className={`w-full text-left px-4 py-2 text-sm transition-colors ${
              activeSection === s.id
                ? 'text-trove-blue bg-trove-blue/10'
                : 'text-fg-secondary hover:text-fg-primary hover:bg-bg-overlay'
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      {/* Settings content */}
      <div className="flex-1 overflow-y-auto p-6">
        {activeSection === 'models' && <ModelsSection />}
        {activeSection === 'agent' && <AgentSection />}
        {activeSection === 'mcp' && <MCPSection />}
        {activeSection === 'rules' && <RulesMemorySection />}
        {activeSection === 'about' && <AboutSection />}
      </div>
    </div>
  );
}
```

### Step 16.2 — Create the models section

Create `apps/desktop/src/ui/screens/settings/models-section.tsx`:

```tsx
// Port of: trove_v1/browser/react/src/trove-settings-tsx/Settings.tsx model section

import { useKartonState, useKartonProcedure } from '@ui/hooks/use-karton';
import type { ProviderName } from '@trove/shared-types';
import { useState } from 'react';
import { Check, X, Eye, EyeOff, ChevronDown } from 'lucide-react';

const PROVIDER_DISPLAY: Record<ProviderName, { title: string; apiKeyLabel?: string; endpointLabel?: string }> = {
  anthropic: { title: 'Anthropic', apiKeyLabel: 'API Key' },
  openAI: { title: 'OpenAI', apiKeyLabel: 'API Key' },
  deepseek: { title: 'DeepSeek', apiKeyLabel: 'API Key' },
  gemini: { title: 'Google Gemini', apiKeyLabel: 'API Key' },
  groq: { title: 'Groq', apiKeyLabel: 'API Key' },
  xAI: { title: 'xAI (Grok)', apiKeyLabel: 'API Key' },
  mistral: { title: 'Mistral', apiKeyLabel: 'API Key' },
  openRouter: { title: 'OpenRouter', apiKeyLabel: 'API Key' },
  ollama: { title: 'Ollama', endpointLabel: 'Endpoint' },
  vLLM: { title: 'vLLM', endpointLabel: 'Endpoint' },
  lmStudio: { title: 'LM Studio', endpointLabel: 'Endpoint' },
  liteLLM: { title: 'LiteLLM', endpointLabel: 'Endpoint' },
  openAICompatible: { title: 'OpenAI-Compatible', apiKeyLabel: 'API Key', endpointLabel: 'Endpoint' },
  googleVertex: { title: 'Google Vertex AI' },
  microsoftAzure: { title: 'Microsoft Azure' },
  awsBedrock: { title: 'AWS Bedrock' },
};

export function ModelsSection() {
  const settings = useKartonState(s => s.settings);
  const { settings: settingsRpc } = useKartonProcedure();

  const updateProvider = async (provider: ProviderName, updates: Record<string, string>) => {
    await settingsRpc.update({
      settingsOfProvider: {
        ...settings.settingsOfProvider,
        [provider]: { ...settings.settingsOfProvider[provider], ...updates },
      },
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-base font-semibold text-fg-primary mb-1">Models & Providers</h2>
        <p className="text-sm text-fg-tertiary">Configure API keys and select models for each feature.</p>
      </div>

      {/* Provider list */}
      {(Object.keys(PROVIDER_DISPLAY) as ProviderName[]).map(provider => (
        <ProviderCard
          key={provider}
          provider={provider}
          display={PROVIDER_DISPLAY[provider]}
          settings={settings.settingsOfProvider[provider]}
          onUpdate={(updates) => updateProvider(provider, updates)}
          onTest={() => settingsRpc.testProviderConnection(provider)}
        />
      ))}
    </div>
  );
}

function ProviderCard({ provider, display, settings, onUpdate, onTest }: any) {
  const [expanded, setExpanded] = useState(settings._didFillInProviderSettings === true);
  const [showApiKey, setShowApiKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; error?: string } | null>(null);

  const handleTest = async () => {
    setTesting(true);
    const result = await onTest();
    setTestResult(result);
    setTesting(false);
  };

  return (
    <div className="rounded-lg border border-border-default bg-bg-surface">
      <button
        onClick={() => setExpanded(e => !e)}
        className="flex items-center justify-between w-full px-4 py-3 text-left"
      >
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-fg-primary">{display.title}</span>
          {settings._didFillInProviderSettings && (
            <span className="flex items-center gap-0.5 text-xs text-trove-green">
              <Check size={10} /> configured
            </span>
          )}
        </div>
        <ChevronDown size={14} className={`text-fg-tertiary transition-transform ${expanded ? 'rotate-180' : ''}`} />
      </button>

      {expanded && (
        <div className="border-t border-border-subtle px-4 py-3 space-y-3">
          {display.apiKeyLabel && (
            <div>
              <label className="block text-xs text-fg-tertiary mb-1">{display.apiKeyLabel}</label>
              <div className="flex gap-2">
                <input
                  type={showApiKey ? 'text' : 'password'}
                  value={settings.apiKey ?? ''}
                  onChange={e => onUpdate({ apiKey: e.target.value, _didFillInProviderSettings: e.target.value.length > 0 })}
                  placeholder="sk-..."
                  className="flex-1 bg-bg-base border border-border-default rounded-md px-3 py-1.5 text-sm text-fg-primary font-mono placeholder-fg-tertiary focus:border-trove-blue/50 outline-none transition-colors"
                />
                <button onClick={() => setShowApiKey(s => !s)} className="text-fg-tertiary hover:text-fg-secondary p-1.5">
                  {showApiKey ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>
          )}
          {display.endpointLabel && (
            <div>
              <label className="block text-xs text-fg-tertiary mb-1">{display.endpointLabel}</label>
              <input
                type="text"
                value={settings.endpoint ?? ''}
                onChange={e => onUpdate({ endpoint: e.target.value, _didFillInProviderSettings: e.target.value.length > 0 })}
                placeholder="http://localhost:11434"
                className="w-full bg-bg-base border border-border-default rounded-md px-3 py-1.5 text-sm text-fg-primary font-mono placeholder-fg-tertiary focus:border-trove-blue/50 outline-none transition-colors"
              />
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              onClick={handleTest}
              disabled={testing}
              className="px-3 py-1 rounded text-xs bg-bg-overlay border border-border-default text-fg-secondary hover:text-fg-primary hover:bg-bg-highlight transition-colors disabled:opacity-50"
            >
              {testing ? 'Testing…' : 'Test Connection'}
            </button>
            {testResult && (
              <span className={`text-xs ${testResult.ok ? 'text-trove-green' : 'text-trove-red'}`}>
                {testResult.ok ? '✓ Connected' : `✗ ${testResult.error}`}
              </span>
            )}
          </div>

          {/* Model list for this provider */}
          <ModelList provider={provider} settings={settings} />
        </div>
      )}
    </div>
  );
}

function ModelList({ provider, settings }: any) {
  if (!settings.models?.length) return null;
  return (
    <div>
      <div className="text-xs text-fg-tertiary mb-1.5">Models</div>
      <div className="space-y-1">
        {settings.models.map((model: any) => (
          <div key={model.modelName} className="flex items-center justify-between py-0.5">
            <span className="text-xs font-mono text-fg-secondary">{model.modelName}</span>
            <span className="text-xs text-fg-tertiary capitalize">{model.type}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
```

### Step 16.3 — Create the agent settings section

Create `apps/desktop/src/ui/screens/settings/agent-section.tsx`:

```tsx
// Port of trove_v1 Settings.tsx agent behavior section

import { useKartonState, useKartonProcedure } from '@ui/hooks/use-karton';

export function AgentSection() {
  const settings = useKartonState(s => s.settings);
  const { settings: settingsRpc } = useKartonProcedure();

  const update = (partial: any) => settingsRpc.update(partial);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-base font-semibold text-fg-primary mb-1">Agent Behavior</h2>
        <p className="text-sm text-fg-tertiary">Configure the agent loop, token limits, and approval settings.</p>
      </div>

      {/* Agent plan toggle */}
      <SettingToggle
        label="Agent Plan"
        description="Generate a plan before starting each task (costs one extra LLM call)"
        value={settings.enableAgentPlan}
        onChange={v => update({ enableAgentPlan: v })}
      />

      <SettingToggle
        label="Prompt Caching"
        description="Cache stable system prompts (60–80% input token savings on Anthropic)"
        value={settings.enablePromptCache}
        onChange={v => update({ enablePromptCache: v })}
      />

      <SettingToggle
        label="Parallel Read Batching"
        description="Batch read-only tool calls in parallel discovery passes"
        value={settings.enableParallelReadBatching}
        onChange={v => update({ enableParallelReadBatching: v })}
      />

      {/* Loop limits */}
      <div className="space-y-3">
        <h3 className="text-sm font-medium text-fg-secondary">Loop Limits</h3>
        <NumberSetting label="Max iterations" description="Max agent turns per message" min={1} max={100}
          value={settings.maxAgentIterations} onChange={v => update({ maxAgentIterations: v })} />
        <NumberSetting label="Max read-only calls" description="Cap on read/search tool calls per run" min={1} max={50}
          value={settings.maxReadOnlyCalls} onChange={v => update({ maxReadOnlyCalls: v })} />
        <NumberSetting label="Max consecutive tool fails" description="Stop after N repeated tool errors" min={1} max={10}
          value={settings.maxConsecutiveToolFails} onChange={v => update({ maxConsecutiveToolFails: v })} />
      </div>

      {/* Auto-approval */}
      <div className="space-y-3">
        <h3 className="text-sm font-medium text-fg-secondary">Auto-Approval</h3>
        <SettingToggle label="Auto-approve file edits" description="Skip confirmation for edit_file, rewrite_file, create, delete"
          value={settings.autoApproveEdits} onChange={v => update({ autoApproveEdits: v })} />
        <SettingToggle label="Auto-approve terminal commands" description="Skip confirmation for run_command and persistent terminals"
          value={settings.autoApproveTerminal} onChange={v => update({ autoApproveTerminal: v })} />
        <SettingToggle label="Auto-approve MCP tools"
          value={settings.autoApproveMCP} onChange={v => update({ autoApproveMCP: v })} />
      </div>

      {/* Web search */}
      <div>
        <label className="block text-sm font-medium text-fg-secondary mb-1">Tavily API Key (web search)</label>
        <input type="password" value={settings.webSearchApiKey}
          onChange={e => update({ webSearchApiKey: e.target.value })}
          placeholder="tvly-..."
          className="w-full bg-bg-base border border-border-default rounded-md px-3 py-1.5 text-sm font-mono text-fg-primary placeholder-fg-tertiary focus:border-trove-blue/50 outline-none"
        />
      </div>
    </div>
  );
}

function SettingToggle({ label, description, value, onChange }: any) {
  return (
    <label className="flex items-start justify-between gap-4 cursor-pointer">
      <div>
        <div className="text-sm text-fg-primary">{label}</div>
        {description && <div className="text-xs text-fg-tertiary mt-0.5">{description}</div>}
      </div>
      <button
        role="switch"
        aria-checked={value}
        onClick={() => onChange(!value)}
        className={`relative inline-flex w-9 h-5 rounded-full transition-colors flex-none mt-0.5 ${value ? 'bg-trove-blue' : 'bg-bg-overlay border border-border-default'}`}
      >
        <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${value ? 'translate-x-4' : ''}`} />
      </button>
    </label>
  );
}

function NumberSetting({ label, description, min, max, value, onChange }: any) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <div className="text-sm text-fg-primary">{label}</div>
        {description && <div className="text-xs text-fg-tertiary mt-0.5">{description}</div>}
      </div>
      <input
        type="number" min={min} max={max} value={value}
        onChange={e => onChange(parseInt(e.target.value))}
        className="w-16 bg-bg-base border border-border-default rounded-md px-2 py-1 text-sm text-fg-primary text-center outline-none focus:border-trove-blue/50"
      />
    </div>
  );
}
```

---

## Phase 17: Onboarding Screen

Create `apps/desktop/src/ui/screens/onboarding/onboarding.tsx`:

```tsx
import { useKartonProcedure } from '@ui/hooks/use-karton';
import { useState } from 'react';
import type { ProviderName } from '@trove/shared-types';

const QUICK_SETUP_PROVIDERS: ProviderName[] = ['anthropic', 'openAI', 'gemini', 'ollama', 'openRouter'];

export function Onboarding() {
  const { settings, workspace } = useKartonProcedure();
  const [selectedProvider, setSelectedProvider] = useState<ProviderName | null>('anthropic');
  const [apiKey, setApiKey] = useState('');
  const [workspacePath, setWorkspacePath] = useState<string | null>(null);
  const [step, setStep] = useState<'welcome' | 'provider' | 'workspace' | 'done'>('welcome');

  const handleProviderSave = async () => {
    if (!selectedProvider || !apiKey) return;
    await settings.update({
      settingsOfProvider: {
        [selectedProvider]: { apiKey, _didFillInProviderSettings: true, models: [] },
      } as any,
    });
    setStep('workspace');
  };

  const handleWorkspacePick = async () => {
    const path = await workspace.openPicker();
    if (path) { setWorkspacePath(path); }
  };

  return (
    <div className="flex items-center justify-center h-screen bg-bg-base">
      <div className="glass-card w-[480px] p-8 space-y-6">
        {/* Logo */}
        <div className="text-center mb-8">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-trove-blue to-trove-purple flex items-center justify-center mx-auto mb-4">
            <span className="text-white text-2xl font-bold">T</span>
          </div>
          <h1 className="text-xl font-semibold text-fg-primary">Welcome to Trove</h1>
          <p className="text-sm text-fg-tertiary mt-1">Your AI-powered coding workspace</p>
        </div>

        {step === 'welcome' && (
          <div className="space-y-4">
            <p className="text-sm text-fg-secondary text-center">
              Trove needs an AI provider to power the agent. Set one up to get started.
            </p>
            <button
              onClick={() => setStep('provider')}
              className="w-full py-2.5 rounded-lg bg-trove-blue text-white text-sm font-medium hover:bg-blue-500 transition-colors"
            >
              Configure Provider
            </button>
          </div>
        )}

        {step === 'provider' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2">
              {QUICK_SETUP_PROVIDERS.map(p => (
                <button key={p} onClick={() => setSelectedProvider(p)}
                  className={`py-2 px-3 rounded-lg text-sm border transition-colors ${
                    selectedProvider === p
                      ? 'border-trove-blue bg-trove-blue/10 text-trove-blue'
                      : 'border-border-default text-fg-secondary hover:border-border-strong'
                  }`}
                >
                  {p === 'anthropic' ? 'Anthropic' : p === 'openAI' ? 'OpenAI' : p === 'gemini' ? 'Gemini' : p === 'ollama' ? 'Ollama (local)' : 'OpenRouter'}
                </button>
              ))}
            </div>
            {selectedProvider && selectedProvider !== 'ollama' && (
              <input type="password" value={apiKey} onChange={e => setApiKey(e.target.value)}
                placeholder="API Key" autoFocus
                className="w-full bg-bg-base border border-border-default rounded-lg px-3 py-2 text-sm font-mono text-fg-primary placeholder-fg-tertiary focus:border-trove-blue/50 outline-none"
              />
            )}
            <button onClick={handleProviderSave}
              disabled={selectedProvider !== 'ollama' && !apiKey}
              className="w-full py-2.5 rounded-lg bg-trove-blue text-white text-sm font-medium hover:bg-blue-500 transition-colors disabled:opacity-50"
            >
              Continue
            </button>
          </div>
        )}

        {step === 'workspace' && (
          <div className="space-y-4">
            <p className="text-sm text-fg-secondary text-center">Open a project to start coding</p>
            <button onClick={handleWorkspacePick}
              className="w-full py-8 border-2 border-dashed border-border-strong rounded-lg text-sm text-fg-tertiary hover:text-fg-secondary hover:border-border-strong/80 transition-colors"
            >
              {workspacePath ? <span className="text-fg-primary font-mono text-xs">{workspacePath}</span> : 'Click to open a folder'}
            </button>
            <button onClick={() => setStep('done')}
              disabled={!workspacePath}
              className="w-full py-2.5 rounded-lg bg-trove-blue text-white text-sm font-medium hover:bg-blue-500 disabled:opacity-50"
            >
              Get Started
            </button>
            <button onClick={() => setStep('done')} className="w-full text-center text-xs text-fg-tertiary hover:text-fg-secondary">
              Skip for now
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
```

---

## Phase 18: Terminal Service (PTY)

Create `apps/desktop/src/backend/services/terminal-service.ts`:

```typescript
// Uses node-pty for macOS native PTY
import pty from 'node-pty';
import { v4 as uuidv4 } from 'uuid';
import type { KartonService } from './karton-service.js';

type PtySession = {
  id: string;
  process: pty.IPty;
  agentId: string | null;
  cwd: string;
  title: string;
};

export class TerminalService {
  private sessions = new Map<string, PtySession>();
  private kartonService: KartonService;

  constructor({ kartonService }: { kartonService: KartonService }) {
    this.kartonService = kartonService;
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
      env: { ...process.env },
    });

    proc.onData((data: string) => {
      // Push to frontend via Karton client procedures
      this.kartonService.clientProcedures.terminal
        .onData('ui-main', terminalId, data)
        .catch(() => {});
    });

    proc.onExit(({ exitCode }: { exitCode: number }) => {
      this.kartonService.clientProcedures.terminal
        .onExit('ui-main', terminalId, exitCode)
        .catch(() => {});
      this.sessions.delete(terminalId);
      this.kartonService.setState(draft => {
        delete draft.terminals[terminalId];
      });
    });

    const session: PtySession = {
      id: terminalId,
      process: proc,
      agentId: opts.agentId ?? null,
      cwd,
      title: 'bash',
    };
    this.sessions.set(terminalId, session);

    // Add to Karton state
    this.kartonService.setState(draft => {
      draft.terminals[terminalId] = {
        id: terminalId,
        agentId: opts.agentId ?? null,
        title: 'bash',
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

  async teardown(): Promise<void> {
    for (const session of this.sessions.values()) {
      try { session.process.kill(); } catch {}
    }
    this.sessions.clear();
  }
}
```

---

## Phase 19: Agent Manager Service (Wiring Agent Core → Karton)

Create `apps/desktop/src/backend/services/agent-manager-service.ts`:

```typescript
import { AgentManager } from '@trove/agent-core';
import type { KartonService } from './karton-service.js';
import type { SettingsService } from './settings-service.js';
import type { LLMGatewayService } from './llm-gateway-service.js';
import type { RiafManagerService } from './riaf-manager-service.js';
import type { TerminalService } from './terminal-service.js';
import type { TroveSettingsState } from '@trove/shared-types';

export class AgentManagerService {
  private manager: AgentManager;
  private kartonService: KartonService;
  private pendingApprovals = new Map<string, Map<string, (result: 'approved' | 'rejected') => void>>();

  constructor(opts: {
    llmGatewayService: LLMGatewayService;
    riafManagerService: RiafManagerService;
    terminalService: TerminalService;
    settingsService: SettingsService;
    kartonService: KartonService;
  }) {
    this.kartonService = opts.kartonService;

    this.manager = new AgentManager({
      llmGateway: opts.llmGatewayService.gateway,
      riafService: opts.riafManagerService.service,
      ptyManager: {
        runCommand: async (command, cwd, terminalId, onOutput) => {
          const { terminalId: tid } = opts.terminalService.create({ cwd });
          // Wire output callback... (simplified)
          return { exitCode: 0, output: '' };
        },
        openPersistentTerminal: (cwd) => {
          const { terminalId } = opts.terminalService.create({ cwd });
          return terminalId;
        },
        runPersistentCommand: async (id, command, onOutput) => {
          opts.terminalService.write(id, command + '\n');
        },
        killTerminal: (id) => opts.terminalService.kill(id),
      },
      settings: opts.settingsService.current,
      callbacks: {
        onAgentStateChange: (agentId, snapshot) => {
          // Sync agent state into Karton
          this.kartonService.setState(draft => {
            if (!draft.agents[agentId]) {
              draft.agents[agentId] = {
                id: agentId,
                displayName: null,
                thread: snapshot.thread,
                streamState: { type: 'idle' },
                idleStatus: null,
                pendingApproval: null,
                mountedWorkspacePaths: [],
                chatMode: 'agent',
                modelSelection: null,
              };
            } else {
              draft.agents[agentId].thread = snapshot.thread;
            }
          });
        },
      },
    });
  }

  createAgent(opts: { workspacePaths: string[] }): string {
    const id = this.manager.createAgent(opts);
    this.kartonService.setState(draft => {
      draft.agents[id] = {
        id,
        displayName: null,
        thread: { id, displayName: null, messages: [], createdAt: Date.now(), updatedAt: Date.now() },
        streamState: { type: 'idle' },
        idleStatus: null,
        pendingApproval: null,
        mountedWorkspacePaths: opts.workspacePaths,
        chatMode: 'agent',
        modelSelection: null,
      };
      draft.activeAgentId = id;
    });
    return id;
  }

  async sendMessage(agentId: string, content: string, stagingSelections?: unknown[]): Promise<void> {
    const agent = this.manager.getAgent(agentId);
    if (!agent) throw new Error(`Agent ${agentId} not found`);
    await agent.sendMessage(content, stagingSelections);
  }

  cancelAgent(agentId: string): void {
    this.manager.getAgent(agentId)?.cancel();
  }

  resolveApproval(agentId: string, toolId: string, result: 'approved' | 'rejected'): void {
    this.pendingApprovals.get(agentId)?.get(toolId)?.(result);
    this.pendingApprovals.get(agentId)?.delete(toolId);
  }

  onSettingsUpdated(settings: TroveSettingsState): void {
    this.manager.updateSettings(settings);
  }
}
```

---

## Phase 20: Settings Service (Persistent Storage)

Create `apps/desktop/src/backend/services/settings-service.ts`:

```typescript
import fs from 'fs/promises';
import type { TroveSettingsState } from '@trove/shared-types';
import { defaultTroveWebState } from '@trove/shared-types';
import type { KartonService } from './karton-service.js';

export class SettingsService {
  private _current: TroveSettingsState;
  private filePath: string;
  private kartonService: KartonService;

  private constructor(opts: { filePath: string; initial: TroveSettingsState; kartonService: KartonService }) {
    this._current = opts.initial;
    this.filePath = opts.filePath;
    this.kartonService = opts.kartonService;
    this._syncToKarton();
  }

  static async create(filePath: string, kartonService: KartonService): Promise<SettingsService> {
    let initial = defaultTroveWebState.settings;
    try {
      const raw = await fs.readFile(filePath, 'utf-8');
      initial = { ...initial, ...JSON.parse(raw) };
    } catch { /* first run */ }
    return new SettingsService({ filePath, initial, kartonService });
  }

  get current(): TroveSettingsState {
    return this._current;
  }

  async update(partial: Partial<TroveSettingsState>): Promise<void> {
    this._current = { ...this._current, ...partial };
    // Deep merge settingsOfProvider
    if (partial.settingsOfProvider) {
      this._current.settingsOfProvider = {
        ...this._current.settingsOfProvider,
        ...partial.settingsOfProvider,
      };
    }
    await fs.writeFile(this.filePath, JSON.stringify(this._current, null, 2));
    this._syncToKarton();
  }

  private _syncToKarton(): void {
    this.kartonService.setState(draft => {
      draft.settings = this._current;
    });
  }
}
```

---

## Phase 21: Electron Forge Packaging Config

Create `apps/desktop/forge.config.ts`:

```typescript
import type { ForgeConfig } from '@electron-forge/shared-types';
import { MakerDMG } from '@electron-forge/maker-dmg';
import { MakerZIP } from '@electron-forge/maker-zip';

const config: ForgeConfig = {
  packagerConfig: {
    asar: true,
    name: 'Trove',
    icon: 'assets/icon',
    osxSign: {
      identity: process.env.APPLE_SIGNING_IDENTITY,
    },
    osxNotarize: process.env.APPLE_ID ? {
      tool: 'notarytool',
      appleId: process.env.APPLE_ID,
      appleIdPassword: process.env.APPLE_ID_PASSWORD,
      teamId: process.env.APPLE_TEAM_ID,
    } : undefined,
    extraResource: ['assets'],
  },
  makers: [
    new MakerDMG({
      background: 'assets/dmg-background.png',
      icon: 'assets/icon.icns',
      iconSize: 80,
    }),
    new MakerZIP({}, ['darwin']),
  ],
  plugins: [],
};

export default config;
```

---

## Phase 22: Testing Setup

### Step 22.1 — Unit tests for agent core

Create `packages/agent-core/src/__tests__/agent-plan.test.ts` — port of `agentPlan.test.ts` from trove_v1.

Create `packages/agent-core/src/__tests__/token-economy.test.ts` — port of:
- `wireMessageTrim.test.ts`
- `toolResultCompaction.test.ts`
- `contextWindowTrim.test.ts`
- `fileReadDedup.test.ts`

Create `packages/agent-core/src/__tests__/agent-hints.test.ts` — port of:
- `agentEditHints.test.ts`
- `agentReadHints.test.ts`
- `agentVerificationHints.test.ts`

Create `packages/riaf/src/__tests__/riaf-db.test.ts` — port of `codeChunker.test.ts` (includes legacy KG migration test).

### Step 22.2 — Run the test suite

```bash
pnpm add vitest -D --filter @trove/agent-core --filter @trove/riaf
pnpm test
```

---

## Phase 23: macOS Native Integration

### Step 23.1 — Native macOS menu bar

Create `apps/desktop/src/backend/services/app-menu-service.ts`:

```typescript
import { Menu, app, shell } from 'electron';

export function buildNativeMacOSMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { label: 'Settings', accelerator: 'CmdOrCtrl+,', click: () => { /* navigate to settings */ } },
        { type: 'separator' },
        { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'File',
      submenu: [
        { label: 'New Agent', accelerator: 'CmdOrCtrl+N', click: () => { /* dispatch to create agent */ } },
        { label: 'Open Folder…', accelerator: 'CmdOrCtrl+O', click: () => { /* open folder picker */ } },
        { type: 'separator' },
        { label: 'Save', accelerator: 'CmdOrCtrl+S', click: () => {} },
      ],
    },
    { label: 'Edit', role: 'editMenu' },
    { label: 'View', role: 'viewMenu' },
    {
      label: 'Agent',
      submenu: [
        { label: 'Analyse Repository', accelerator: 'CmdOrCtrl+Shift+K', click: () => { /* trigger RIAF */ } },
        { label: 'Cancel Run', accelerator: 'Escape', click: () => { /* cancel active agent */ } },
      ],
    },
    {
      label: 'Window',
      role: 'windowMenu',
    },
    {
      label: 'Help',
      submenu: [
        { label: 'Documentation', click: () => shell.openExternal('https://github.com/hari8g/trove_v1') },
        { label: 'Toggle Dev Tools', accelerator: 'CmdOrCtrl+Option+I', click: (_m, w) => w?.webContents.toggleDevTools() },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
```

Call `buildNativeMacOSMenu()` in `main.ts` before creating the window.

---

## Phase 24: Streaming Markdown Renderer

Create `apps/desktop/src/ui/screens/sidebar/streaming-markdown.tsx`:

```tsx
// Lightweight markdown renderer for streaming assistant messages
// Uses react-markdown for committed messages, raw text for streaming

import ReactMarkdown from 'react-markdown';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark } from 'react-syntax-highlighter/dist/esm/styles/prism';
import remarkGfm from 'remark-gfm';
import { Copy } from 'lucide-react';
import { useState } from 'react';

export function StreamingMarkdown({ content, isStreaming = false }: { content: string; isStreaming?: boolean }) {
  if (!content) return null;

  // During streaming, render as pre-wrapped text to avoid layout thrashing
  if (isStreaming) {
    return <pre className="text-sm text-fg-primary whitespace-pre-wrap break-words leading-relaxed font-sans">{content}</pre>;
  }

  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        code({ node, inline, className, children, ...props }) {
          const match = /language-(\w+)/.exec(className ?? '');
          return !inline && match ? (
            <div className="relative group rounded-md overflow-hidden mt-2 mb-2">
              <div className="flex items-center justify-between bg-bg-overlay px-3 py-1 border-b border-border-subtle">
                <span className="text-xs text-fg-tertiary font-mono">{match[1]}</span>
                <CopyButton text={String(children)} />
              </div>
              <SyntaxHighlighter
                language={match[1]}
                style={oneDark as any}
                customStyle={{ margin: 0, borderRadius: 0, fontSize: 12, background: '#0F0F0F' }}
              >
                {String(children).replace(/\n$/, '')}
              </SyntaxHighlighter>
            </div>
          ) : (
            <code className="bg-bg-overlay px-1 py-0.5 rounded text-xs font-mono text-fg-primary">{children}</code>
          );
        },
        h3({ children }) {
          // trove_v1 normalizes **Step N — file:** to h3 headings
          return <h3 className="text-sm font-semibold text-fg-primary mt-3 mb-1">{children}</h3>;
        },
        p({ children }) { return <p className="text-sm text-fg-primary leading-relaxed mb-2">{children}</p>; },
        a({ href, children }) {
          return <a href={href} className="text-trove-blue hover:underline" target="_blank" rel="noopener noreferrer">{children}</a>;
        },
        ul({ children }) { return <ul className="text-sm text-fg-primary list-disc pl-4 mb-2 space-y-0.5">{children}</ul>; },
        ol({ children }) { return <ol className="text-sm text-fg-primary list-decimal pl-4 mb-2 space-y-0.5">{children}</ol>; },
        blockquote({ children }) {
          return <blockquote className="border-l-2 border-trove-blue/50 pl-3 text-fg-secondary italic">{children}</blockquote>;
        },
      }}
    >
      {content}
    </ReactMarkdown>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <button onClick={copy} className="text-fg-tertiary hover:text-fg-primary transition-colors">
      {copied ? <span className="text-xs text-trove-green">Copied!</span> : <Copy size={11} />}
    </button>
  );
}
```

---

## Phase 25: Final Wiring & Dev Startup

### Step 25.1 — Build sequence

Run in this exact order on first setup:

```bash
# 1. Install all deps
pnpm install

# 2. Build shared types (no deps)
pnpm --filter @trove/shared-types build

# 3. Build karton (depends on shared types)
pnpm --filter @trove/karton build

# 4. Build RIAF (depends on shared types)
pnpm --filter @trove/riaf build

# 5. Build LLM gateway (depends on shared types)
pnpm --filter @trove/llm-gateway build

# 6. Build agent core (depends on all packages)
pnpm --filter @trove/agent-core build

# 7. Rebuild native modules for Electron
cd apps/desktop
npx @electron/rebuild -f -w node-pty,better-sqlite3

# 8. Start dev mode
pnpm dev
```

### Step 25.2 — Dev startup checklist

Before first run, verify:

- [ ] `apps/desktop/src/backend/index.ts` imports from `./main.js` (ESM)
- [ ] `apps/desktop/src/preload/index.ts` is compiled to `dist/backend/preload/index.js` (CJS)
- [ ] Preload path in `window-service.ts` points to `../preload/index.js` relative to `dist/backend/services/`
- [ ] `node-pty` native module rebuilt for current Electron version
- [ ] `better-sqlite3` native module rebuilt for current Electron version
- [ ] `RIAF` db path resolves to a writable directory (userData)

### Step 25.3 — Add pnpm scripts to root

Update root `package.json`:
```json
{
  "scripts": {
    "dev": "pnpm --filter trove-web dev",
    "build": "turbo build",
    "typecheck": "turbo typecheck",
    "test": "turbo test",
    "rebuild-native": "cd apps/desktop && npx @electron/rebuild -f -w node-pty,better-sqlite3"
  }
}
```

---

## Appendix A: Key Cross-Reference Table

| Feature | trove_v1 Source File | Trove-web Target |
|---------|---------------------|-----------------|
| Agent loop | `browser/chatThreadService.ts` | `packages/agent-core/src/agent-loop.ts` |
| Tool execution | `browser/toolsService.ts` | `packages/agent-core/src/tools-service.ts` |
| Message prep | `browser/convertToLLMMessageService.ts` | `packages/agent-core/src/convert-to-llm.ts` |
| LLM HTTP calls | `electron-main/llmMessage/sendLLMMessage.impl.ts` | `packages/llm-gateway/src/llm-gateway.ts` |
| SQLite schema | `electron-main/repoIntelligence/repoIntelligenceDb.ts` | `packages/riaf/src/riaf-db.ts` |
| Workspace scanner | `electron-main/repoIntelligence/workspaceScanner.ts` | `packages/riaf/src/workspace-scanner.ts` |
| Code chunker | `electron-main/repoIntelligence/codeChunker.ts` | `packages/riaf/src/code-chunker.ts` |
| Context trim | `browser/contextWindowTrim.ts` | `packages/agent-core/src/context-window-trim.ts` |
| Tool compaction | `browser/toolResultCompaction.ts` | `packages/agent-core/src/tool-result-compaction.ts` |
| Wire elision | `browser/wireMessageTrim.ts` | `packages/agent-core/src/wire-message-trim.ts` |
| File read dedup | `browser/fileReadDedup.ts` | `packages/agent-core/src/file-read-dedup.ts` |
| Plan generation | `browser/agentPlan.ts` | `packages/agent-core/src/agent-plan.ts` |
| Memory intent | `browser/chatMemoryIntent.ts` | `packages/agent-core/src/memory-intent.ts` |
| Rate limiting | `browser/llmRateLimit.ts` | `packages/agent-core/src/llm-rate-limit.ts` |
| Parallel reads | `browser/parallelReadToolBatch.ts` | `packages/agent-core/src/parallel-read-batch.ts` |
| Agent hints | `browser/agentReadHints.ts` et al. | `packages/agent-core/src/agent-*-hints.ts` |
| Prompt cache | `common/promptCache.ts` | `packages/agent-core/src/prompt-cache.ts` |
| Token limits | `common/agentOutputTokenLimits.ts` | `packages/agent-core/src/agent-output-limits.ts` |
| Prompts | `common/prompt/prompts.ts` | `packages/agent-core/src/prompts.ts` |
| Settings types | `common/troveSettingsTypes.ts` | `packages/shared-types/src/settings-types.ts` |
| Chat types | `common/chatThreadServiceTypes.ts` | `packages/shared-types/src/chat-types.ts` |
| Tool types | `common/toolsServiceTypes.ts` | `packages/shared-types/src/tools-types.ts` |
| LLM types | `common/sendLLMMessageTypes.ts` | `packages/shared-types/src/llm-types.ts` |
| IPC layer | `electron-main/sendLLMMessageChannel.ts` | `@trove/karton` + Karton contract |
| Sidebar chat UI | `browser/react/src/sidebar-tsx/SidebarChat.tsx` | `apps/desktop/src/ui/screens/sidebar/chat-panel.tsx` |
| Plan view | `browser/react/src/sidebar-tsx/PlanView.tsx` | `apps/desktop/src/ui/screens/sidebar/plan-view.tsx` |
| Chat activity | `browser/react/src/sidebar-tsx/ChatActivityUI.tsx` | `apps/desktop/src/ui/screens/sidebar/background-activity-panel.tsx` |
| Agent delivery | `browser/react/src/sidebar-tsx/AgentDeliverySummary.tsx` | `apps/desktop/src/ui/screens/sidebar/agent-delivery-summary.tsx` |
| Settings | `browser/react/src/trove-settings-tsx/Settings.tsx` | `apps/desktop/src/ui/screens/settings/` |

---

## Appendix B: IPC Message Flow Summary

```
User types in ChatInput
  → calls agent.sendMessage(agentId, text) via useKartonProcedure()
  → Karton serializes → MessagePort → ipcMain
  → main.ts handler calls agentManagerService.sendMessage(agentId, text)
  → AgentManagerService.sendMessage → AgentLoop.sendMessage()
  → AgentLoop builds messages → LLMGateway.sendChat()
  → LLM streams text → onText(text) callback fires
  → AgentLoop (TODO: calls kartonService.clientProcedures.llm.onText())
  → Karton pushes to renderer → CustomEvent('trove:llm-text')
  → ChatPanel listens → updates streaming state
  → When tool call received: AgentLoop calls ToolsService.callTool()
  → Tool result appended to thread → AgentLoop.callbacks.onStateChange()
  → AgentManagerService writes thread to kartonService.setState()
  → Karton Immer → patches → MessagePort → renderer
  → useSyncExternalStore fires → ChatPanel re-renders with new messages
```

---

## Appendix C: Recommended Build Order for Cursor Sessions

When working with Cursor on specific phases, follow this session order to avoid broken imports:

1. **Session 1:** Phase 1 (monorepo) + Phase 2 (karton copy) + Phase 3 (shared types)
2. **Session 2:** Phase 4 (Karton contract) + Phase 5 (LLM gateway)
3. **Session 3:** Phase 6 (RIAF) + Phase 7.1–7.3 (agent core prompts + utilities)
4. **Session 4:** Phase 7.4 (tools service — most mechanical porting)
5. **Session 5:** Phase 7.5 (agent loop — most critical, copy from chatThreadService.ts)
6. **Session 6:** Phase 8 (Electron shell — main.ts, preload, window)
7. **Session 7:** Phase 9–10 (CSS + Karton React client)
8. **Session 8:** Phase 11 (AppShell layout)
9. **Session 9:** Phase 12 (Chat interface — the largest UI phase)
10. **Session 10:** Phase 13–14 (File tree + Monaco editor)
11. **Session 11:** Phase 15–16 (Terminal + Settings)
12. **Session 12:** Phase 17–19 (Onboarding + terminal service + agent manager wiring)
13. **Session 13:** Phase 20–23 (Settings service + packaging + macOS menu + streaming markdown)
14. **Session 14:** Phase 22 (Tests) + Phase 24–25 (Final wiring)

---

*End of Trove-web Implementation Plan*
