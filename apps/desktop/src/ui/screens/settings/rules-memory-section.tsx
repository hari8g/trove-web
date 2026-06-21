import type { TroveWebSettingsState } from '@trove/shared-types';
import { useKartonProcedure, useKartonState } from '../../hooks/use-karton';

export function RulesMemorySection() {
  const settings = useKartonState((s) => s.settings);
  const { settings: settingsRpc } = useKartonProcedure();

  const update = (partial: Partial<TroveWebSettingsState>) => {
    void settingsRpc.update(partial);
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="mb-1 text-base font-semibold text-fg-primary">Rules & Memory</h2>
        <p className="text-sm text-fg-tertiary">
          Custom instructions and persistent memory injected into every agent conversation.
        </p>
      </div>

      <div>
        <label className="mb-1 block text-sm font-medium text-fg-secondary">Trove Rules</label>
        <p className="mb-2 text-xs text-fg-tertiary">
          Project-wide rules the agent should always follow (like .cursorrules).
        </p>
        <textarea
          value={settings.troveRules}
          onChange={(e) => update({ troveRules: e.target.value })}
          rows={8}
          placeholder="e.g. Always use TypeScript strict mode. Prefer functional components."
          className="w-full resize-y rounded-md border border-border-default bg-bg-base px-3 py-2 font-mono text-sm text-fg-primary placeholder-fg-tertiary outline-none focus:border-trove-blue/50 titlebar-no-drag"
        />
      </div>

      <div>
        <label className="mb-1 block text-sm font-medium text-fg-secondary">User Memory</label>
        <p className="mb-2 text-xs text-fg-tertiary">
          Facts about you or your preferences the agent should remember.
        </p>
        <textarea
          value={settings.userMemory}
          onChange={(e) => update({ userMemory: e.target.value })}
          rows={6}
          placeholder="e.g. I prefer concise answers. My main language is TypeScript."
          className="w-full resize-y rounded-md border border-border-default bg-bg-base px-3 py-2 font-mono text-sm text-fg-primary placeholder-fg-tertiary outline-none focus:border-trove-blue/50 titlebar-no-drag"
        />
      </div>
    </div>
  );
}
