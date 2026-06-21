import { useState } from 'react';
import {
  defaultSettingsOfProvider,
  displayInfoOfProviderName,
  localProviderNames,
  providerNames,
  type ModelSelection,
  type ProviderName,
  type SettingsOfProvider,
} from '@trove/shared-types';
import { Check, ChevronDown, Eye, EyeOff } from 'lucide-react';
import { useKartonProcedure, useKartonState } from '../../hooks/use-karton';

export function ModelsSection() {
  const settings = useKartonState((s) => s.settings);
  const { settings: settingsRpc } = useKartonProcedure();

  const updateProvider = async (provider: ProviderName, updates: Record<string, unknown>) => {
    const current =
      settings.settingsOfProvider[provider] ?? defaultSettingsOfProvider[provider];
    await settingsRpc.update({
      settingsOfProvider: {
        [provider]: {
          ...current,
          ...updates,
        },
      } as SettingsOfProvider,
    });
  };

  const configuredProviders = providerNames.filter(
    (p) => settings.settingsOfProvider[p]?._didFillInProviderSettings,
  );

  const chatModelOptions: ModelSelection[] = configuredProviders.flatMap((providerName) =>
    (settings.settingsOfProvider[providerName]?.models ?? [])
      .filter((m) => !m.isHidden)
      .map((m) => ({ providerName, modelName: m.modelName })),
  );

  return (
    <div className="space-y-6">
      <div>
        <h2 className="mb-1 text-base font-semibold text-fg-primary">Models & Providers</h2>
        <p className="text-sm text-fg-tertiary">
          Configure API keys and endpoints for each provider.
        </p>
      </div>

      <div className="rounded-lg border border-border-default bg-bg-surface p-4">
        <label className="mb-1 block text-sm font-medium text-fg-secondary">Chat model</label>
        <p className="mb-2 text-xs text-fg-tertiary">
          Used for agent conversations. Required before sending messages.
        </p>
        {chatModelOptions.length === 0 ? (
          <p className="text-xs text-amber-400/90">
            Configure a provider below to enable chat.
          </p>
        ) : (
          <select
            value={
              settings.chatModelSelection
                ? `${settings.chatModelSelection.providerName}:${settings.chatModelSelection.modelName}`
                : ''
            }
            onChange={(e) => {
              const [providerName, modelName] = e.target.value.split(':');
              if (!providerName || !modelName) return;
              void settingsRpc.update({
                chatModelSelection: { providerName, modelName } as ModelSelection,
              });
            }}
            className="w-full rounded-md border border-border-default bg-bg-base px-3 py-1.5 text-sm text-fg-primary outline-none focus:border-trove-blue/50 titlebar-no-drag"
          >
            {!settings.chatModelSelection && <option value="">Select a model…</option>}
            {chatModelOptions.map((opt) => (
              <option
                key={`${opt.providerName}:${opt.modelName}`}
                value={`${opt.providerName}:${opt.modelName}`}
              >
                {displayInfoOfProviderName(opt.providerName).title} — {opt.modelName}
              </option>
            ))}
          </select>
        )}
      </div>

      {providerNames.map((provider) => (
        <ProviderCard
          key={provider}
          provider={provider}
          providerSettings={
            settings.settingsOfProvider[provider] ?? defaultSettingsOfProvider[provider]
          }
          onUpdate={(updates) => updateProvider(provider, updates)}
          onTest={() => settingsRpc.testProviderConnection(provider)}
          onRefreshModels={async () => {
            const modelNames = await settingsRpc.getAvailableModels(provider);
            const current =
              settings.settingsOfProvider[provider] ?? defaultSettingsOfProvider[provider];
            await settingsRpc.update({
              settingsOfProvider: {
                [provider]: {
                  ...current,
                  models: modelNames.map((modelName, i) => ({
                    modelName,
                    type: 'autodetected' as const,
                    isHidden: modelNames.length >= 10 && i > 0,
                  })),
                },
              } as SettingsOfProvider,
            });
          }}
        />
      ))}
    </div>
  );
}

function ProviderCard({
  provider,
  providerSettings,
  onUpdate,
  onTest,
  onRefreshModels,
}: {
  provider: ProviderName;
  providerSettings: SettingsOfProvider[ProviderName];
  onUpdate: (updates: Record<string, unknown>) => Promise<void>;
  onTest: () => Promise<{ ok: boolean; error?: string }>;
  onRefreshModels: () => Promise<void>;
}) {
  const display = displayInfoOfProviderName(provider);
  const isLocal = (localProviderNames as readonly string[]).includes(provider);
  const [expanded, setExpanded] = useState(
    providerSettings?._didFillInProviderSettings === true,
  );
  const [showApiKey, setShowApiKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; error?: string } | null>(null);

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await onTest();
      setTestResult(result);
      if (result.ok) {
        await onRefreshModels();
      }
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="rounded-lg border border-border-default bg-bg-surface">
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        className="flex w-full items-center justify-between px-4 py-3 text-left titlebar-no-drag"
      >
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-fg-primary">{display.title}</span>
          {providerSettings?._didFillInProviderSettings && (
            <span className="flex items-center gap-0.5 text-xs text-trove-green">
              <Check size={10} /> configured
            </span>
          )}
        </div>
        <ChevronDown
          size={14}
          className={`text-fg-tertiary transition-transform ${expanded ? 'rotate-180' : ''}`}
        />
      </button>

      {expanded && (
        <div className="space-y-3 border-t border-border-subtle px-4 py-3">
          {!isLocal && (
            <div>
              <label className="mb-1 block text-xs text-fg-tertiary">API Key</label>
              <div className="flex gap-2">
                <input
                  type={showApiKey ? 'text' : 'password'}
                  value={'apiKey' in providerSettings ? (providerSettings.apiKey ?? '') : ''}
                  onChange={(e) =>
                    void onUpdate({
                      apiKey: e.target.value,
                      _didFillInProviderSettings: e.target.value.length > 0,
                    })
                  }
                  placeholder="sk-..."
                  className="flex-1 rounded-md border border-border-default bg-bg-base px-3 py-1.5 font-mono text-sm text-fg-primary placeholder-fg-tertiary outline-none transition-colors focus:border-trove-blue/50 titlebar-no-drag"
                />
                <button
                  type="button"
                  onClick={() => setShowApiKey((s) => !s)}
                  className="p-1.5 text-fg-tertiary hover:text-fg-secondary titlebar-no-drag"
                >
                  {showApiKey ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>
          )}

          {isLocal && (
            <div>
              <label className="mb-1 block text-xs text-fg-tertiary">Endpoint</label>
              <input
                type="text"
                value={'endpoint' in providerSettings ? (providerSettings.endpoint ?? '') : ''}
                onChange={(e) =>
                  void onUpdate({
                    endpoint: e.target.value,
                    _didFillInProviderSettings: e.target.value.length > 0,
                  })
                }
                placeholder="http://localhost:11434"
                className="w-full rounded-md border border-border-default bg-bg-base px-3 py-1.5 font-mono text-sm text-fg-primary placeholder-fg-tertiary outline-none transition-colors focus:border-trove-blue/50 titlebar-no-drag"
              />
            </div>
          )}

          {isLocal && (
            <button
              type="button"
              onClick={() => void onUpdate({ _didFillInProviderSettings: true })}
              className="text-xs text-trove-blue hover:underline titlebar-no-drag"
            >
              Mark as configured (no API key required)
            </button>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleTest()}
              disabled={testing}
              className="rounded border border-border-default bg-bg-overlay px-3 py-1 text-xs text-fg-secondary transition-colors hover:bg-bg-highlight hover:text-fg-primary disabled:opacity-50 titlebar-no-drag"
            >
              {testing ? 'Testing…' : 'Test Connection'}
            </button>
            {testResult && (
              <span className={`text-xs ${testResult.ok ? 'text-trove-green' : 'text-trove-red'}`}>
                {testResult.ok ? 'Connected' : testResult.error ?? 'Failed'}
              </span>
            )}
          </div>

          {providerSettings.models && providerSettings.models.length > 0 && (
            <div>
              <div className="mb-1.5 text-xs text-fg-tertiary">Models ({providerSettings.models.filter((m) => !m.isHidden).length} visible)</div>
              <div className="max-h-40 space-y-1 overflow-y-auto">
                {providerSettings.models.map((model) => (
                  <label
                    key={model.modelName}
                    className="flex items-center justify-between gap-2 rounded px-1 py-0.5 text-xs hover:bg-bg-overlay"
                  >
                    <span className="truncate font-mono text-fg-secondary">{model.modelName}</span>
                    <input
                      type="checkbox"
                      checked={!model.isHidden}
                      onChange={(e) => {
                        const models = providerSettings.models.map((m) =>
                          m.modelName === model.modelName
                            ? { ...m, isHidden: !e.target.checked }
                            : m,
                        );
                        void onUpdate({ models });
                      }}
                      className="titlebar-no-drag"
                    />
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
