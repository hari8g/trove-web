// Port from: trove_v1/src/vs/workbench/contrib/trove/common/chatThreadServiceTypes.ts
// Changes: URI → string path, simplified user/checkpoint shapes for trove-web

import type { AnthropicReasoning } from './llm-types.js';
import type {
  BuiltinToolCallParams,
  BuiltinToolName,
  BuiltinToolResultType,
  RawMCPToolCall,
  RawToolParamsObj,
  ToolCallParams,
  ToolName,
} from './tools-types.js';

type ToolMessageBase = {
  role: 'tool';
  content: string;
  id: string;
  rawParams: RawToolParamsObj;
  mcpServerName: string | undefined;
  compactable?: boolean;
};

type BuiltinToolSuccessMessage = {
  [K in BuiltinToolName]: ToolMessageBase & {
    type: 'success';
    name: K;
    result: BuiltinToolResultType[K];
    params: BuiltinToolCallParams[K];
  };
}[BuiltinToolName];

/** Karton-safe tool message union (explicit success branches for builtin + MCP tools). */
export type StoredToolMessage =
  | (ToolMessageBase & { type: 'invalid_params'; result: null; name: ToolName })
  | (ToolMessageBase & {
      type: 'tool_request' | 'running_now' | 'rejected';
      result: null;
      name: ToolName;
      params: RawToolParamsObj;
    })
  | (ToolMessageBase & {
      type: 'tool_error';
      result: string;
      name: ToolName;
      params: RawToolParamsObj;
    })
  | BuiltinToolSuccessMessage
  | (ToolMessageBase & {
      type: 'success';
      name: string;
      result: RawMCPToolCall;
      params: RawToolParamsObj;
    });

/** Typed tool message for a specific tool name (agent-core). */
export type ToolMessage<T extends ToolName> = T extends BuiltinToolName
  ? ToolMessageBase &
      (
        | { type: 'invalid_params'; result: null; name: T }
        | { type: 'tool_request'; result: null; name: T; params: ToolCallParams<T> }
        | { type: 'running_now'; result: null; name: T; params: ToolCallParams<T> }
        | { type: 'tool_error'; result: string; name: T; params: ToolCallParams<T> }
        | { type: 'success'; result: BuiltinToolResultType[T]; name: T; params: ToolCallParams<T> }
        | { type: 'rejected'; result: null; name: T; params: ToolCallParams<T> }
      )
  : ToolMessageBase &
      (
        | { type: 'invalid_params'; result: null; name: T }
        | { type: 'tool_request'; result: null; name: T; params: RawToolParamsObj }
        | { type: 'running_now'; result: null; name: T; params: RawToolParamsObj }
        | { type: 'tool_error'; result: string; name: T; params: RawToolParamsObj }
        | { type: 'success'; result: RawMCPToolCall; name: T; params: RawToolParamsObj }
        | { type: 'rejected'; result: null; name: T; params: RawToolParamsObj }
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
  | {
      role: 'user';
      content: string;
      displayContent: string;
      stagingSelections: StagingSelection[] | null;
    }
  | {
      role: 'assistant';
      displayContent: string;
      reasoning: string;
      anthropicReasoning: AnthropicReasoning[] | null;
    }
  | StoredToolMessage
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
