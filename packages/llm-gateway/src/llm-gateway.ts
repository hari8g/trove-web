import type {
  ChatMode,
  InternalToolInfo,
  LLMChatMessage,
  LLMFIMMessage,
  ModelSelectionOptions,
  OnError as SharedOnError,
  OnFinalMessage as SharedOnFinalMessage,
  OnText as SharedOnText,
  OverridesOfModel,
  ProviderName,
  RefreshableProviderName,
  SettingsOfProvider,
} from '@trove/shared-types';
import { displayInfoOfProviderName } from '@trove/shared-types';
import { sendLLMMessageToProviderImplementation } from './provider-impl.js';

export type OnText = (text: string) => void;
export type OnFinalMessage = (params: {
  fullText: string;
  fullReasoning: string;
  toolCall?: import('@trove/shared-types').RawToolCallObj;
  usage?: import('@trove/shared-types').LLMMessageUsage;
}) => void;
export type OnError = (error: { message: string; fullError: Error | null }) => void;

export type SendChatParams = {
  messages: LLMChatMessage[];
  separateSystemMessage: string | undefined;
  volatileSystemMessage?: string;
  threadId?: string;
  chatMode: ChatMode | null;
  mcpTools?: InternalToolInfo[];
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

export type SendFimParams = Omit<SendChatParams, 'messages' | 'chatMode' | 'mcpTools' | 'enablePromptCache' | 'volatileSystemMessage' | 'threadId'> & {
  messages: LLMFIMMessage;
  separateSystemMessage?: string;
};

export class LLMGateway {
  private activeAbort = new Map<string, () => void>();

  async sendChat(requestId: string, params: SendChatParams): Promise<void> {
    const onText: SharedOnText = ({ fullText }) => params.onText(fullText);
    const onFinalMessage: SharedOnFinalMessage = (p) => params.onFinalMessage({
      fullText: p.fullText,
      fullReasoning: p.fullReasoning,
      toolCall: p.toolCall,
      usage: p.usage,
    });
    const onError: SharedOnError = (p) => params.onError(p);

    let aborter: (() => void) | null = null;
    const _setAborter = (fn: () => void) => {
      aborter = fn;
      this.activeAbort.set(requestId, fn);
    };

    try {
      const implementation = sendLLMMessageToProviderImplementation[params.providerName];
      if (!implementation?.sendChat) {
        onError({ message: `Error: Provider "${params.providerName}" not recognized.`, fullError: null });
        return;
      }

      await implementation.sendChat({
        messages: params.messages,
        onText,
        onFinalMessage,
        onError,
        settingsOfProvider: params.settingsOfProvider,
        modelSelectionOptions: params.modelSelectionOptions,
        overridesOfModel: params.overridesOfModel,
        modelName: params.modelName,
        _setAborter,
        providerName: params.providerName,
        separateSystemMessage: params.separateSystemMessage,
        volatileSystemMessage: params.volatileSystemMessage,
        threadId: params.threadId,
        chatMode: params.chatMode,
        mcpTools: params.mcpTools,
        enablePromptCache: params.enablePromptCache ?? false,
      });
    } catch (error) {
      if (error instanceof Error) {
        onError({ message: error.message, fullError: error });
      } else {
        onError({ message: `Unexpected error in LLMGateway: ${error}`, fullError: null });
      }
    } finally {
      this.activeAbort.delete(requestId);
      void aborter;
    }
  }

  abort(requestId: string): void {
    const fn = this.activeAbort.get(requestId);
    if (fn) {
      try {
        fn();
      } catch {
        // aborter may throw on abort — swallow
      }
      this.activeAbort.delete(requestId);
    }
  }

  async listModels(
    requestId: string,
    providerName: RefreshableProviderName,
    settingsOfProvider: SettingsOfProvider,
    onSuccess: (models: string[]) => void,
    onError: (message: string) => void,
  ): Promise<void> {
    const implementation = sendLLMMessageToProviderImplementation[providerName];
    if (!implementation?.list) {
      onError(`Provider "${providerName}" does not support model listing.`);
      return;
    }

    try {
      await new Promise<void>((resolve) => {
        const listFn = implementation.list;
        if (!listFn) {
          onError(`Provider "${providerName}" does not support model listing.`);
          resolve();
          return;
        }
        listFn({
          providerName,
          settingsOfProvider,
          onSuccess: ({ models }) => {
            onSuccess(models.map((m) => ('name' in m ? m.name : m.id)));
            resolve();
          },
          onError: ({ error }) => {
            onError(typeof error === 'string' ? error : `${error}`);
            resolve();
          },
        });
      });
    } finally {
      this.activeAbort.delete(requestId);
    }
  }
}

export class FimGateway {
  private activeAbort = new Map<string, () => void>();

  async sendFim(requestId: string, params: SendFimParams): Promise<void> {
    const onText: SharedOnText = () => {};
    const onFinalMessage: SharedOnFinalMessage = (p) =>
      params.onFinalMessage({
        fullText: p.fullText,
        fullReasoning: p.fullReasoning,
        usage: p.usage,
      });
    const onError: SharedOnError = (p) => {
      let message = p.message;
      if (message === 'TypeError: fetch failed') {
        message = `Failed to fetch from ${displayInfoOfProviderName(params.providerName).title}. Check your endpoint settings or ensure the local provider is running.`;
      }
      params.onError({ message, fullError: p.fullError });
    };

    let aborter: (() => void) | null = null;
    const _setAborter = (fn: () => void) => {
      aborter = fn;
      this.activeAbort.set(requestId, fn);
    };

    try {
      const implementation = sendLLMMessageToProviderImplementation[params.providerName];
      if (!implementation?.sendFIM) {
        onError({
          message: `Error running autocomplete with ${params.providerName} - ${params.modelName}.`,
          fullError: null,
        });
        return;
      }

      await implementation.sendFIM({
        messages: params.messages,
        onText,
        onFinalMessage,
        onError,
        settingsOfProvider: params.settingsOfProvider,
        modelSelectionOptions: params.modelSelectionOptions,
        overridesOfModel: params.overridesOfModel,
        modelName: params.modelName,
        _setAborter,
        providerName: params.providerName,
        separateSystemMessage: params.separateSystemMessage,
      });
    } catch (error) {
      if (error instanceof Error) {
        onError({ message: error.message, fullError: error });
      } else {
        onError({ message: `Unexpected error in FimGateway: ${error}`, fullError: null });
      }
    } finally {
      this.activeAbort.delete(requestId);
      void aborter;
    }
  }

  abort(requestId: string): void {
    const fn = this.activeAbort.get(requestId);
    if (fn) {
      try {
        fn();
      } catch {
        // swallow
      }
      this.activeAbort.delete(requestId);
    }
  }
}
