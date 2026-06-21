import type { LLMGateway, SendChatParams } from '@trove/llm-gateway';
import type {
  ChatMode,
  LLMChatMessage,
  ModelSelection,
  ModelSelectionOptions,
  OnError,
  OnFinalMessage,
  OnText,
  OverridesOfModel,
} from '@trove/shared-types';
import { v4 as uuidv4 } from 'uuid';

export type SendLlmMessageParams = {
  messagesType: 'chatMessages';
  chatMode: ChatMode | null;
  messages: LLMChatMessage[];
  modelSelection: ModelSelection | null;
  modelSelectionOptions?: ModelSelectionOptions;
  overridesOfModel?: OverridesOfModel;
  separateSystemMessage?: string;
  volatileSystemMessage?: string;
  threadId?: string;
  logging?: { loggingName: string; loggingExtras?: Record<string, unknown> };
  onText: OnText;
  onFinalMessage: OnFinalMessage;
  onError: OnError;
  onAbort?: () => void;
};

export type LlmMessageAdapter = {
  sendLLMMessage(params: SendLlmMessageParams): string | null;
  abort(requestId: string): void;
};

export const createLlmMessageAdapter = (
  gateway: LLMGateway,
  getSettingsOfProvider: () => SendChatParams['settingsOfProvider'],
): LlmMessageAdapter => {
  return {
    sendLLMMessage(params) {
      if (!params.modelSelection) return null;
      const requestId = uuidv4();
      const { providerName, modelName } = params.modelSelection;

      void gateway.sendChat(requestId, {
        messages: params.messages,
        separateSystemMessage: params.separateSystemMessage,
        volatileSystemMessage: params.volatileSystemMessage,
        threadId: params.threadId,
        chatMode: params.chatMode,
        providerName,
        modelName,
        settingsOfProvider: getSettingsOfProvider(),
        modelSelectionOptions: params.modelSelectionOptions,
        overridesOfModel: params.overridesOfModel,
        onText: (text) => params.onText({ fullText: text, fullReasoning: '', toolCall: undefined }),
        onFinalMessage: (p) =>
          params.onFinalMessage({
            fullText: p.fullText,
            fullReasoning: p.fullReasoning,
            toolCall: p.toolCall,
            anthropicReasoning: null,
            usage: p.usage,
          }),
        onError: params.onError,
      });

      return requestId;
    },
    abort(requestId) {
      gateway.abort(requestId);
    },
  };
};
