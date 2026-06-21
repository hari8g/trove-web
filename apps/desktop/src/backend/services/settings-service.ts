import fs from 'fs/promises';
import {
  defaultGlobalSettings,
  defaultOverridesOfModel,
  defaultSettingsOfProvider,
  defaultTroveWebSettingsState,
  inferDefaultChatModelSelection,
  type ProviderName,
  type TroveSettingsState,
  type TroveWebSettingsState,
} from '@trove/shared-types';
import type { KartonService } from './karton-service.js';

export function toAgentCoreSettings(web: TroveWebSettingsState): TroveSettingsState {
  return {
    settingsOfProvider: web.settingsOfProvider,
    modelSelectionOfFeature: {
      Chat: web.chatModelSelection,
      'Ctrl+K': web.quickEditModelSelection,
      Autocomplete: web.autocompleteModelSelection,
      Apply: web.applyCodeModelSelection,
      SCM: null,
    },
    optionsOfModelSelection: {
      Chat: {},
      'Ctrl+K': {},
      Autocomplete: {},
      Apply: {},
      SCM: {},
    },
    overridesOfModel: defaultOverridesOfModel,
    globalSettings: {
      ...defaultGlobalSettings,
      chatMode: web.chatMode,
      enableAgentPlan: web.enableAgentPlan,
      enablePromptCache: web.enablePromptCache,
      enableParallelReadBatching: web.enableParallelReadBatching,
      maxAgentIterations: web.maxAgentIterations,
      maxReadOnlyCalls: web.maxReadOnlyCalls,
      maxConsecutiveToolFails: web.maxConsecutiveToolFails,
      webSearchApiKey: web.webSearchApiKey,
      autoApprove: {
        edits: web.autoApproveEdits,
        terminal: web.autoApproveTerminal,
        'MCP tools': web.autoApproveMCP,
      },
    },
    mcpUserStateOfName: {},
    _modelOptions: [],
  };
}

function ensureChatModelSelection(
  settings: TroveWebSettingsState,
  preferredProvider?: ProviderName,
): TroveWebSettingsState {
  if (settings.chatModelSelection) {
    return settings;
  }
  const selection = inferDefaultChatModelSelection(settings.settingsOfProvider, preferredProvider);
  if (!selection) {
    return settings;
  }
  return {
    ...settings,
    chatModelSelection: selection,
    quickEditModelSelection: settings.quickEditModelSelection ?? selection,
    autocompleteModelSelection: settings.autocompleteModelSelection ?? selection,
    applyCodeModelSelection: settings.applyCodeModelSelection ?? selection,
  };
}

export class SettingsService {
  private current: TroveWebSettingsState;
  private readonly filePath: string;
  private readonly kartonService: KartonService;

  private constructor(opts: {
    filePath: string;
    initial: TroveWebSettingsState;
    kartonService: KartonService;
  }) {
    this.current = opts.initial;
    this.filePath = opts.filePath;
    this.kartonService = opts.kartonService;
    this.syncToKarton();
  }

  static async create(filePath: string, kartonService: KartonService): Promise<SettingsService> {
    let initial: TroveWebSettingsState = {
      ...defaultTroveWebSettingsState,
      settingsOfProvider: structuredClone(defaultSettingsOfProvider),
    };
    try {
      const raw = await fs.readFile(filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<TroveWebSettingsState>;
      initial = {
        ...initial,
        ...parsed,
        settingsOfProvider: {
          ...structuredClone(defaultSettingsOfProvider),
          ...parsed.settingsOfProvider,
        },
      };
    } catch {
      // first run
    }

    const withModel = ensureChatModelSelection(initial);
    const service = new SettingsService({ filePath, initial: withModel, kartonService });
    if (withModel !== initial) {
      await fs.writeFile(filePath, JSON.stringify(withModel, null, 2));
    }
    return service;
  }

  get webSettings(): TroveWebSettingsState {
    return this.current;
  }

  get agentSettings(): TroveSettingsState {
    return toAgentCoreSettings(this.current);
  }

  async update(partial: Partial<TroveWebSettingsState>): Promise<void> {
    const { settingsOfProvider, ...rest } = partial;
    this.current = { ...this.current, ...rest };
    if (settingsOfProvider) {
      this.current.settingsOfProvider = {
        ...this.current.settingsOfProvider,
        ...settingsOfProvider,
      };
    }

    const preferredProvider = settingsOfProvider
      ? (Object.keys(settingsOfProvider)[0] as ProviderName | undefined)
      : undefined;
    this.current = ensureChatModelSelection(this.current, preferredProvider);

    await fs.writeFile(this.filePath, JSON.stringify(this.current, null, 2));
    this.syncToKarton();
  }

  private syncToKarton(): void {
    this.kartonService.setState((draft) => {
      draft.settings = this.current;
    });
  }
}
