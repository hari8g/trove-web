// Port from: trove_v1/src/vs/workbench/contrib/trove/common/sendLLMMessageTypes.ts
// Changes: removed VS Code service imports; InternalToolInfo and LLMMessageUsage inlined

import type {
  ChatMode,
  ModelSelection,
  ModelSelectionOptions,
  OverridesOfModel,
  ProviderName,
  RefreshableProviderName,
  SettingsOfProvider,
} from './settings-types.js';
import type { RawToolParamsObj, ToolName, ToolParamName } from './tools-types.js';

/** Normalized token usage from any LLM provider path. */
export type LLMMessageUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens?: number;
};

export type InternalToolInfo = {
  name: string;
  description: string;
  params: {
    [paramName: string]: { description: string };
  };
  mcpServerName?: string;
};

export const errorDetails = (fullError: Error | null): string | null => {
  if (fullError === null) {
    return null;
  }
  if (typeof fullError === 'object') {
    if (Object.keys(fullError).length === 0) return null;
    return JSON.stringify(fullError, null, 2);
  }
  if (typeof fullError === 'string') {
    return null;
  }
  return null;
};

export const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return `${error}`;
};

export type AnthropicLLMChatMessage =
  | {
      role: 'assistant';
      content:
        | string
        | (
            | AnthropicReasoning
            | { type: 'text'; text: string }
            | { type: 'tool_use'; name: string; input: Record<string, unknown>; id: string }
          )[];
    }
  | {
      role: 'user';
      content:
        | string
        | (
            | { type: 'text'; text: string }
            | { type: 'tool_result'; tool_use_id: string; content: string }
          )[];
    };

export type OpenAILLMChatMessage =
  | { role: 'system' | 'user' | 'developer'; content: string }
  | {
      role: 'assistant';
      content: string | (AnthropicReasoning | { type: 'text'; text: string })[];
      tool_calls?: {
        type: 'function';
        id: string;
        function: { name: string; arguments: string };
      }[];
    }
  | { role: 'tool'; content: string; tool_call_id: string };

export type GeminiLLMChatMessage =
  | {
      role: 'model';
      parts: (
        | { text: string }
        | { functionCall: { id: string; name: ToolName; args: Record<string, unknown> } }
      )[];
    }
  | {
      role: 'user';
      parts: (
        | { text: string }
        | { functionResponse: { id: string; name: ToolName; response: { output: string } } }
      )[];
    };

export type LLMChatMessage = AnthropicLLMChatMessage | OpenAILLMChatMessage | GeminiLLMChatMessage;

export type LLMFIMMessage = {
  prefix: string;
  suffix: string;
  stopTokens: string[];
};

export type RawToolCallObj = {
  name: ToolName;
  rawParams: RawToolParamsObj;
  doneParams: ToolParamName<ToolName>[];
  id: string;
  isDone: boolean;
};

export type AnthropicReasoning =
  | { type: 'thinking'; thinking: unknown; signature: string }
  | { type: 'redacted_thinking'; data: unknown };

export type OnText = (p: {
  fullText: string;
  fullReasoning: string;
  toolCall?: RawToolCallObj;
}) => void;

export type OnFinalMessage = (p: {
  fullText: string;
  fullReasoning: string;
  toolCall?: RawToolCallObj;
  anthropicReasoning: AnthropicReasoning[] | null;
  usage?: LLMMessageUsage;
}) => void;

export type OnError = (p: { message: string; fullError: Error | null }) => void;
export type OnAbort = () => void;
export type AbortRef = { current: (() => void) | null };

type SendLLMType =
  | {
      messagesType: 'chatMessages';
      messages: LLMChatMessage[];
      separateSystemMessage: string | undefined;
      volatileSystemMessage?: string;
      threadId?: string;
      chatMode: ChatMode | null;
    }
  | {
      messagesType: 'FIMMessage';
      messages: LLMFIMMessage;
      separateSystemMessage?: undefined;
      chatMode?: undefined;
    };

export type ServiceSendLLMMessageParams = {
  onText: OnText;
  onFinalMessage: OnFinalMessage;
  onError: OnError;
  logging: { loggingName: string; loggingExtras?: { [k: string]: unknown } };
  modelSelection: ModelSelection | null;
  modelSelectionOptions: ModelSelectionOptions | undefined;
  overridesOfModel: OverridesOfModel | undefined;
  onAbort: OnAbort;
} & SendLLMType;

export type SendLLMMessageParams = {
  onText: OnText;
  onFinalMessage: OnFinalMessage;
  onError: OnError;
  logging: { loggingName: string; loggingExtras?: { [k: string]: unknown } };
  abortRef: AbortRef;
  modelSelection: ModelSelection;
  modelSelectionOptions: ModelSelectionOptions | undefined;
  overridesOfModel: OverridesOfModel | undefined;
  enablePromptCache?: boolean;
  volatileSystemMessage?: string;
  threadId?: string;
  settingsOfProvider: SettingsOfProvider;
  mcpTools: InternalToolInfo[] | undefined;
} & SendLLMType;

export type BlockedMainLLMMessageParams = 'onText' | 'onFinalMessage' | 'onError' | 'abortRef';
export type MainSendLLMMessageParams = Omit<
  SendLLMMessageParams,
  BlockedMainLLMMessageParams
> & { requestId: string } & SendLLMType;

export type MainLLMMessageAbortParams = { requestId: string };

export type EventLLMMessageOnTextParams = Parameters<OnText>[0] & { requestId: string };
export type EventLLMMessageOnFinalMessageParams = Parameters<OnFinalMessage>[0] & {
  requestId: string;
};
export type EventLLMMessageOnErrorParams = Parameters<OnError>[0] & { requestId: string };

interface OllamaModelDetails {
  parent_model: string;
  format: string;
  family: string;
  families: string[];
  parameter_size: string;
  quantization_level: string;
}

export type OllamaModelResponse = {
  name: string;
  modified_at: Date;
  size: number;
  digest: string;
  details: OllamaModelDetails;
  expires_at: Date;
  size_vram: number;
};

export type OpenaiCompatibleModelResponse = {
  id: string;
  created: number;
  object: 'model';
  owned_by: string;
};

export type ModelListParams<ModelResponse> = {
  providerName: ProviderName;
  settingsOfProvider: SettingsOfProvider;
  onSuccess: (param: { models: ModelResponse[] }) => void;
  onError: (param: { error: string }) => void;
};

export type ServiceModelListParams<ModelResponse> = {
  providerName: RefreshableProviderName;
  onSuccess: (param: { models: ModelResponse[] }) => void;
  onError: (param: { error: unknown }) => void;
};

type BlockedMainModelListParams = 'onSuccess' | 'onError';
export type MainModelListParams<ModelResponse> = Omit<
  ModelListParams<ModelResponse>,
  BlockedMainModelListParams
> & { providerName: RefreshableProviderName; requestId: string };

export type EventModelListOnSuccessParams<ModelResponse> = Parameters<
  ModelListParams<ModelResponse>['onSuccess']
>[0] & { requestId: string };

export type EventModelListOnErrorParams<ModelResponse> = Parameters<
  ModelListParams<ModelResponse>['onError']
>[0] & { requestId: string };
