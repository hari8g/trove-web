import { useState } from 'react';
import {
  defaultSettingsOfProvider,
  inferDefaultChatModelSelection,
  type ProviderName,
  type SettingsOfProvider,
} from '@trove/shared-types';
import { useKartonConnected, useKartonProcedure } from '../../hooks/use-karton';

const QUICK_SETUP_PROVIDERS: ProviderName[] = [
  'anthropic',
  'openAI',
  'gemini',
  'ollama',
  'openRouter',
];

const PROVIDER_LABELS: Partial<Record<ProviderName, string>> = {
  anthropic: 'Anthropic',
  openAI: 'OpenAI',
  gemini: 'Gemini',
  ollama: 'Ollama (local)',
  openRouter: 'OpenRouter',
};

type OnboardingStep = 'welcome' | 'provider' | 'workspace';

export function Onboarding({
  initialStep = 'welcome',
  onComplete,
}: {
  initialStep?: OnboardingStep;
  onComplete: () => void;
}) {
  const { settings, workspace, agent } = useKartonProcedure((p) => p);
  const connected = useKartonConnected();
  const [selectedProvider, setSelectedProvider] = useState<ProviderName | null>('anthropic');
  const [apiKey, setApiKey] = useState('');
  const [workspacePath, setWorkspacePath] = useState<string | null>(null);
  const [step, setStep] = useState<OnboardingStep>(initialStep);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleProviderSave = async () => {
    if (!selectedProvider) return;
    if (selectedProvider !== 'ollama' && !apiKey) return;
    if (!connected) {
      setSaveError('Still connecting to the app backend. Try again in a moment.');
      return;
    }

    setSaveError(null);
    setSaving(true);
    try {
      const base = defaultSettingsOfProvider[selectedProvider];
      const settingsOfProvider = {
        [selectedProvider]: {
          ...base,
          ...(selectedProvider === 'ollama' ? {} : { apiKey }),
          _didFillInProviderSettings: true,
        },
      } as SettingsOfProvider;
      const chatModelSelection = inferDefaultChatModelSelection(
        { ...defaultSettingsOfProvider, ...settingsOfProvider },
        selectedProvider,
      );
      await settings.update({
        settingsOfProvider,
        ...(chatModelSelection ? { chatModelSelection } : {}),
      });
      setStep('workspace');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save provider settings');
    } finally {
      setSaving(false);
    }
  };

  const handleWorkspacePick = async () => {
    const picked = await workspace.openPicker();
    if (picked) setWorkspacePath(picked);
  };

  const finishOnboarding = async () => {
    if (workspacePath) {
      await agent.create({ workspacePaths: [workspacePath] });
    }
    onComplete();
  };

  return (
    <div className="flex h-full min-h-0 flex-1 items-center justify-center bg-bg-base">
      <div className="glass-card w-[480px] space-y-6 p-8">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-trove-blue to-trove-purple">
            <span className="text-2xl font-bold text-white">T</span>
          </div>
          <h1 className="text-xl font-semibold text-fg-primary">Welcome to Trove</h1>
          <p className="mt-1 text-sm text-fg-tertiary">Your AI-powered coding workspace</p>
        </div>

        {step === 'welcome' && (
          <div className="space-y-4">
            <p className="text-center text-sm text-fg-secondary">
              Trove needs an AI provider to power the agent. Set one up to get started.
            </p>
            <button
              type="button"
              onClick={() => setStep('provider')}
              className="w-full rounded-lg bg-trove-blue py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-500"
            >
              Configure Provider
            </button>
          </div>
        )}

        {step === 'provider' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2">
              {QUICK_SETUP_PROVIDERS.map((provider) => (
                <button
                  key={provider}
                  type="button"
                  onClick={() => setSelectedProvider(provider)}
                  className={`rounded-lg border px-3 py-2 text-sm transition-colors ${
                    selectedProvider === provider
                      ? 'border-trove-blue bg-trove-blue/10 text-trove-blue'
                      : 'border-border-default text-fg-secondary hover:border-border-strong'
                  }`}
                >
                  {PROVIDER_LABELS[provider] ?? provider}
                </button>
              ))}
            </div>
            {selectedProvider && selectedProvider !== 'ollama' && (
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="API Key"
                autoFocus
                className="w-full rounded-lg border border-border-default bg-bg-base px-3 py-2 font-mono text-sm text-fg-primary placeholder-fg-tertiary outline-none focus:border-trove-blue/50"
              />
            )}
            {saveError && (
              <p className="text-center text-xs text-red-400">{saveError}</p>
            )}
            <button
              type="button"
              onClick={() => void handleProviderSave()}
              disabled={
                saving ||
                !connected ||
                (selectedProvider !== 'ollama' && !apiKey)
              }
              className="w-full rounded-lg bg-trove-blue py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-500 disabled:opacity-50"
            >
              {!connected ? 'Connecting…' : saving ? 'Saving…' : 'Continue'}
            </button>
          </div>
        )}

        {step === 'workspace' && (
          <div className="space-y-4">
            <p className="text-center text-sm text-fg-secondary">
              Open a project to start coding
            </p>
            <button
              type="button"
              onClick={() => void handleWorkspacePick()}
              className="w-full rounded-lg border-2 border-dashed border-border-strong py-8 text-sm text-fg-tertiary transition-colors hover:border-border-strong/80 hover:text-fg-secondary"
            >
              {workspacePath ? (
                <span className="font-mono text-xs text-fg-primary">{workspacePath}</span>
              ) : (
                'Click to open a folder'
              )}
            </button>
            <button
              type="button"
              onClick={() => void finishOnboarding()}
              disabled={!workspacePath}
              className="w-full rounded-lg bg-trove-blue py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-500 disabled:opacity-50"
            >
              Get Started
            </button>
            <button
              type="button"
              onClick={() => void finishOnboarding()}
              className="w-full text-center text-xs text-fg-tertiary hover:text-fg-secondary"
            >
              Skip for now
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
