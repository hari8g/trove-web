/** Custom events dispatched from Karton client procedures (backend → renderer). */

export type TroveLlmTextDetail = {
  agentId: string;
  requestId: string;
  text: string;
};

export type TroveLlmFinalDetail = {
  agentId: string;
  requestId: string;
};

export type TroveLlmErrorDetail = {
  agentId: string;
  requestId: string;
  error: string;
};

export type TroveToolCallDetail = {
  agentId: string;
  requestId: string;
  toolName: string;
  toolId: string;
  params: unknown;
};

export type TroveTerminalDataDetail = {
  terminalId: string;
  data: string;
};

export type TroveTerminalExitDetail = {
  terminalId: string;
  code: number;
};

export type TroveFileChangedDetail = {
  filePath: string;
  changeType: 'edit' | 'create' | 'delete';
};

export type TrovePreviewOpenDetail = {
  url: string;
};

export const TROVE_EVENTS = {
  llmText: 'trove:llm-text',
  llmFinal: 'trove:llm-final',
  llmError: 'trove:llm-error',
  toolCall: 'trove:tool-call',
  terminalData: 'trove:terminal-data',
  terminalExit: 'trove:terminal-exit',
  fileChanged: 'trove:file-changed',
  saveFile: 'trove:save-file',
  previewOpen: 'trove:preview-open',
  previewReload: 'trove:preview-reload',
} as const;
