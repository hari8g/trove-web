// Port from: trove_v1/src/vs/workbench/contrib/trove/common/toolsServiceTypes.ts
// Changes: URI → string path, MCP response types inlined

export type TerminalResolveReason =
  | { type: 'timeout'; inactiveTimeoutSeconds: number; reason: 'inactivity' | 'absolute' | 'snapshot' }
  | { type: 'done'; exitCode: number }
  | { type: 'server_ready' };

export type LintErrorItem = {
  code: string;
  message: string;
  startLineNumber: number;
  endLineNumber: number;
};

export type ShallowDirectoryItem = {
  path: string;
  name: string;
  isDirectory: boolean;
  isSymbolicLink: boolean;
};

export const approvalTypeOfBuiltinToolName: Partial<{
  [T in BuiltinToolName]?: 'edits' | 'terminal' | 'MCP tools';
}> = {
  create_file_or_folder: 'edits',
  delete_file_or_folder: 'edits',
  rewrite_file: 'edits',
  edit_file: 'edits',
  run_command: 'terminal',
  run_persistent_command: 'terminal',
  open_persistent_terminal: 'terminal',
  kill_persistent_terminal: 'terminal',
};

/** @deprecated Use approvalTypeOfBuiltinToolName */
export const approvalTypeOfTool = approvalTypeOfBuiltinToolName;

export type ToolApprovalType = NonNullable<
  (typeof approvalTypeOfBuiltinToolName)[keyof typeof approvalTypeOfBuiltinToolName]
>;

export type ApprovalType = ToolApprovalType;

export const toolApprovalTypes = new Set<ToolApprovalType>([
  ...Object.values(approvalTypeOfBuiltinToolName),
  'MCP tools',
]);

export type BuiltinToolCallParams = {
  read_file: { path: string; startLine: number | null; endLine: number | null; pageNumber: number };
  ls_dir: { path: string; pageNumber: number };
  get_dir_tree: { path: string };
  search_pathnames_only: { query: string; includePattern: string | null; pageNumber: number };
  search_for_files: {
    query: string;
    isRegex: boolean;
    searchInFolder: string | null;
    pageNumber: number;
  };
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

export type BuiltinToolResultType = {
  read_file: {
    fileContents: string;
    totalFileLen: number;
    totalNumLines: number;
    hasNextPage: boolean;
  };
  ls_dir: {
    children: ShallowDirectoryItem[] | null;
    hasNextPage: boolean;
    hasPrevPage: boolean;
    itemsRemaining: number;
  };
  get_dir_tree: { str: string };
  search_pathnames_only: { paths: string[]; hasNextPage: boolean };
  search_for_files: { paths: string[]; hasNextPage: boolean };
  search_codebase: {
    results: { filePath: string; startLine: number; endLine: number; snippet: string }[];
    query: string;
  };
  get_file_outline: { outline: string };
  get_symbol: { source?: string; startLine?: number; endLine?: number; error?: string };
  search_symbols: { results: string };
  search_web: { results: { title: string; url: string; snippet: string }[]; query: string };
  search_in_file: { lines: number[] };
  read_lint_errors: { lintErrors: LintErrorItem[] | null };
  rewrite_file: { lintErrors: LintErrorItem[] | null };
  edit_file: { lintErrors: LintErrorItem[] | null };
  create_file_or_folder: {};
  delete_file_or_folder: {};
  run_command: {
    result: string;
    resolveReason: TerminalResolveReason;
    autoPersistentTerminalId?: string;
  };
  run_persistent_command: { result: string; resolveReason: TerminalResolveReason };
  open_persistent_terminal: { persistentTerminalId: string };
  kill_persistent_terminal: {};
};

type MCPToolResponseType = 'text' | 'image' | 'audio' | 'resource' | 'error';

type ResponseImageTypes =
  | 'image/png'
  | 'image/jpeg'
  | 'image/gif'
  | 'image/webp'
  | 'image/svg+xml'
  | 'image/bmp'
  | 'image/tiff'
  | 'image/vnd.microsoft.icon';

interface ImageData {
  data: string;
  mimeType: ResponseImageTypes;
}

interface MCPToolResponseBase {
  toolName: string;
  serverName?: string;
  event: MCPToolResponseType;
  text?: string;
  image?: ImageData;
}

type MCPToolResponseConstraints = {
  text: { image?: never; text: string };
  error: { image?: never; text: string };
  image: { text?: never; image: ImageData };
  audio: { text?: never; image?: never };
  resource: { text?: never; image?: never };
};

type MCPToolEventResponse<T extends MCPToolResponseType> = Omit<
  MCPToolResponseBase,
  'event' | keyof MCPToolResponseConstraints
> &
  MCPToolResponseConstraints[T] & { event: T };

export type MCPToolTextResponse = MCPToolEventResponse<'text'>;
export type MCPToolErrorResponse = MCPToolEventResponse<'error'>;
export type MCPToolImageResponse = MCPToolEventResponse<'image'>;
export type MCPToolAudioResponse = MCPToolEventResponse<'audio'>;
export type MCPToolResourceResponse = MCPToolEventResponse<'resource'>;
export type RawMCPToolCall =
  | MCPToolTextResponse
  | MCPToolErrorResponse
  | MCPToolImageResponse
  | MCPToolAudioResponse
  | MCPToolResourceResponse;

export type RawToolParamsObj = Record<string, string | undefined>;

export type ToolCallParams<T extends BuiltinToolName | string> = T extends BuiltinToolName
  ? BuiltinToolCallParams[T]
  : RawToolParamsObj;

export type ToolResult<T extends BuiltinToolName | string> = T extends BuiltinToolName
  ? BuiltinToolResultType[T]
  : RawMCPToolCall;

export type BuiltinToolName = keyof BuiltinToolResultType;

export type ToolName = BuiltinToolName | string;

export type ToolParamName<T extends ToolName> = T extends BuiltinToolName ? string : string;
