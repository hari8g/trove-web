import type { LLMGateway } from '@trove/llm-gateway';
import type {
  ChatMessage,
  ChatMode,
  FeatureName,
  LLMChatMessage,
  LLMFIMMessage,
  ModelSelection,
  TroveSettingsState,
} from '@trove/shared-types';
import { getModelCapabilities, getIsReasoningEnabledState, getReservedOutputTokenSpace } from '@trove/llm-gateway';
import type { RiafService } from '@trove/riaf';
import {
  chat_systemMessage_stable,
  chat_systemMessage_volatile,
} from './prompts.js';
import { getEffectiveRepoProfileMode, isLightAgentEnabled } from './light-agent.js';
import { DirectoryStrService } from './directory-str.js';
import {
  prepareMessages,
  type RunContextBlocks,
  type SimpleLLMMessage,
} from './convert-to-llm.js';
import { trimChatMessagesForContextWindow, getAgentEffectiveContextWindow } from './context-window-trim.js';
import { compactStaleToolResults } from './tool-result-compaction.js';
import { appendAgentTailHintsToMessages } from './anthropic-conversation.js';

export type MessageConverter = {
  buildRunContext(opts: {
    chatMode: ChatMode;
    modelSelection: ModelSelection | null;
  }): Promise<RunContextBlocks>;
  prepareLLMSimpleMessages(opts: {
    simpleMessages: SimpleLLMMessage[];
    systemMessage: string;
    modelSelection: ModelSelection | null;
    featureName: FeatureName;
  }): { messages: LLMChatMessage[]; separateSystemMessage: string | undefined };
  prepareLLMChatMessages(opts: {
    chatMessages: ChatMessage[];
    chatMode: ChatMode;
    modelSelection: ModelSelection | null;
    precomputedRunContext?: RunContextBlocks;
    agentTailHints?: string;
    forceAggressiveTrim?: boolean;
  }): Promise<{
    messages: LLMChatMessage[];
    separateSystemMessage: string | undefined;
    volatileSystemMessage: string | undefined;
    contextWasTrimmed: boolean;
  }>;
  prepareFIMMessage(opts: { messages: LLMFIMMessage }): { prefix: string; suffix: string; stopTokens: string[] };
};

export type MessageConverterDeps = {
  getSettings: () => TroveSettingsState;
  riafService: RiafService;
  directoryStrService: DirectoryStrService;
  getWorkspaceRoots: () => string[];
  openedPaths?: string[];
  activeFilePath?: string | null;
  persistentTerminalIds?: string[];
  mcpTools?: unknown[];
};

const chatMessagesToSimpleMessages = (chatMessages: ChatMessage[]): SimpleLLMMessage[] => {
  const simple: SimpleLLMMessage[] = [];
  for (const m of chatMessages) {
    if (m.role === 'checkpoint' || m.role === 'interrupted_streaming_tool' || m.role === 'plan') continue;
    if (m.role === 'assistant') {
      simple.push({ role: 'assistant', content: m.displayContent, anthropicReasoning: m.anthropicReasoning });
    } else if (m.role === 'tool') {
      simple.push({
        role: 'tool',
        content: m.content,
        name: m.name,
        id: m.id,
        rawParams: m.rawParams,
      });
    } else if (m.role === 'user') {
      simple.push({ role: 'user', content: m.content });
    }
  }
  return simple;
};

export const createMessageConverter = (deps: MessageConverterDeps): MessageConverter => {
  const getGlobalAIInstructions = (): string =>
    deps.getSettings().globalSettings.aiInstructions?.trim() ?? '';

  const buildRunContext: MessageConverter['buildRunContext'] = async ({ chatMode, modelSelection }) => {
    if (modelSelection === null) {
      return { stableBlock: '', volatileBlock: '' };
    }
    const { overridesOfModel } = deps.getSettings();
    const { specialToolFormat } = getModelCapabilities(
      modelSelection.providerName,
      modelSelection.modelName,
      overridesOfModel,
    );

    const { globalSettings } = deps.getSettings();
    const lightweightDirectory = isLightAgentEnabled(globalSettings) && chatMode === 'agent';
    const repoProfileMode = getEffectiveRepoProfileMode(chatMode, globalSettings);

    const directoryStr = await deps.directoryStrService.getAllDirectoriesStr({
      openedPaths: deps.openedPaths ?? [],
      lightweight: lightweightDirectory,
      cutOffMessage:
        chatMode === 'agent' || chatMode === 'gather'
          ? '...Directories string cut off, use tools to read more...'
          : '...Directories string cut off, ask user for more if necessary...',
    });

    const includeXMLToolDefinitions = !specialToolFormat;
    const workspaceRoots = deps.getWorkspaceRoots();
    let repoProfile = null;
    if (workspaceRoots[0]) {
      repoProfile = await deps.riafService.getProfile(workspaceRoots[0]);
    }
    const workspaceRules = '';
    const userMemory = deps.riafService.getUserMemory();
    const stableBlock = chat_systemMessage_stable({
      workspaceFolders: workspaceRoots,
      chatMode,
      mcpTools: deps.mcpTools as Parameters<typeof chat_systemMessage_stable>[0]['mcpTools'],
      includeXMLToolDefinitions,
      repoProfile,
      workspaceRules,
      userMemory,
      repoProfileMode,
    });
    const volatileBlock = chat_systemMessage_volatile({
      openedURIs: deps.openedPaths ?? [],
      directoryStr,
      activeURI: deps.activeFilePath ?? undefined,
      persistentTerminalIDs: deps.persistentTerminalIds ?? [],
      chatMode,
    });

    const { disableSystemMessage } = globalSettings;
    return disableSystemMessage ? { stableBlock: '', volatileBlock: '' } : { stableBlock, volatileBlock };
  };

  const prepareLLMSimpleMessages: MessageConverter['prepareLLMSimpleMessages'] = ({
    simpleMessages,
    systemMessage,
    modelSelection,
    featureName,
  }) => {
    if (modelSelection === null) return { messages: [], separateSystemMessage: undefined };

    const { overridesOfModel } = deps.getSettings();
    const { providerName, modelName } = modelSelection;
    const { specialToolFormat, contextWindow, supportsSystemMessage } = getModelCapabilities(
      providerName,
      modelName,
      overridesOfModel,
    );
    const modelSelectionOptions =
      deps.getSettings().optionsOfModelSelection[featureName][modelSelection.providerName]?.[
        modelSelection.modelName
      ];
    const aiInstructions = getGlobalAIInstructions();
    const isReasoningEnabled = getIsReasoningEnabledState(
      featureName,
      providerName,
      modelName,
      modelSelectionOptions,
      overridesOfModel,
    );
    const reservedOutputTokenSpace = getReservedOutputTokenSpace(providerName, modelName, {
      isReasoningEnabled,
      overridesOfModel,
    });

    return prepareMessages({
      messages: simpleMessages,
      systemMessage,
      aiInstructions,
      supportsSystemMessage,
      specialToolFormat,
      supportsAnthropicReasoning: providerName === 'anthropic',
      contextWindow,
      reservedOutputTokenSpace,
      providerName,
    });
  };

  const prepareLLMChatMessages: MessageConverter['prepareLLMChatMessages'] = async ({
    chatMessages,
    chatMode,
    modelSelection,
    precomputedRunContext,
    agentTailHints,
    forceAggressiveTrim,
  }) => {
    if (modelSelection === null) {
      return {
        messages: [],
        separateSystemMessage: undefined,
        volatileSystemMessage: undefined,
        contextWasTrimmed: false,
      };
    }

    const { overridesOfModel } = deps.getSettings();
    const { providerName, modelName } = modelSelection;
    const { specialToolFormat, contextWindow, supportsSystemMessage } = getModelCapabilities(
      providerName,
      modelName,
      overridesOfModel,
    );

    const runContext =
      precomputedRunContext ?? (await buildRunContext({ chatMode, modelSelection }));
    const systemMessage = [runContext.stableBlock, runContext.volatileBlock].filter(Boolean).join('\n\n\n');
    const aiInstructions = getGlobalAIInstructions();

    const effectiveContextWindow = getAgentEffectiveContextWindow({
      chatMode,
      providerName,
      contextWindow,
      forceAggressiveTrim,
    });

    const { messages: trimmedChatMessages, contextWasTrimmed } = trimChatMessagesForContextWindow({
      chatMessages,
      systemMessage,
      aiInstructions,
      contextWindow: effectiveContextWindow,
      forceAggressiveTrim,
    });

    const modelSelectionOptions =
      deps.getSettings().optionsOfModelSelection.Chat[modelSelection.providerName]?.[modelSelection.modelName];
    const isReasoningEnabled = getIsReasoningEnabledState(
      'Chat',
      providerName,
      modelName,
      modelSelectionOptions,
      overridesOfModel,
    );
    const reservedOutputTokenSpace = getReservedOutputTokenSpace(providerName, modelName, {
      isReasoningEnabled,
      overridesOfModel,
    });

    const compactedChatMessages = compactStaleToolResults(trimmedChatMessages);
    const llmMessages = chatMessagesToSimpleMessages(compactedChatMessages);
    appendAgentTailHintsToMessages(llmMessages, agentTailHints);

    const { messages } = prepareMessages({
      messages: llmMessages,
      systemMessage,
      aiInstructions,
      supportsSystemMessage,
      specialToolFormat,
      supportsAnthropicReasoning: providerName === 'anthropic',
      contextWindow: effectiveContextWindow,
      reservedOutputTokenSpace,
      providerName,
      forceAggressiveTrim,
    });

    return {
      messages,
      separateSystemMessage: runContext.stableBlock || undefined,
      volatileSystemMessage: runContext.volatileBlock || undefined,
      contextWasTrimmed,
    };
  };

  const prepareFIMMessage: MessageConverter['prepareFIMMessage'] = ({ messages }) => {
    const combinedInstructions = getGlobalAIInstructions();
    const prefix = `${
      !combinedInstructions
        ? ''
        : `// Instructions:
// Do not output an explanation. Try to avoid outputting comments. Only output the middle code.
${combinedInstructions.split('\n').map((line) => `//${line}`).join('\n')}`
    }

${messages.prefix}`;
    return { prefix, suffix: messages.suffix, stopTokens: messages.stopTokens };
  };

  return { buildRunContext, prepareLLMSimpleMessages, prepareLLMChatMessages, prepareFIMMessage };
};

export type { LLMGateway };
