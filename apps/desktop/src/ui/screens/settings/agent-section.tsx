import type { TroveWebSettingsState } from '@trove/shared-types';
import { useKartonProcedure, useKartonState } from '../../hooks/use-karton';
import { NumberSetting, SettingToggle } from './setting-controls';

export function AgentSection() {
  const settings = useKartonState((s) => s.settings);
  const { settings: settingsRpc } = useKartonProcedure();

  const update = (partial: Partial<TroveWebSettingsState>) => {
    void settingsRpc.update(partial);
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="mb-1 text-base font-semibold text-fg-primary">Agent Behavior</h2>
        <p className="text-sm text-fg-tertiary">
          Configure the agent loop, token limits, and approval settings.
        </p>
      </div>

      <SettingToggle
        label="Agent Plan"
        description="Generate a plan before starting each task (costs one extra LLM call)"
        value={settings.enableAgentPlan}
        onChange={(v) => update({ enableAgentPlan: v })}
      />

      <SettingToggle
        label="Prompt Caching"
        description="Cache stable system prompts for lower input token usage"
        value={settings.enablePromptCache}
        onChange={(v) => update({ enablePromptCache: v })}
      />

      <SettingToggle
        label="Parallel Read Batching"
        description="Batch read-only tool calls in parallel discovery passes"
        value={settings.enableParallelReadBatching}
        onChange={(v) => update({ enableParallelReadBatching: v })}
      />

      <div className="space-y-3">
        <h3 className="text-sm font-medium text-fg-secondary">Loop Limits</h3>
        <NumberSetting
          label="Max iterations"
          description="Max agent turns per message"
          min={1}
          max={100}
          value={settings.maxAgentIterations}
          onChange={(v) => update({ maxAgentIterations: v })}
        />
        <NumberSetting
          label="Max read-only calls"
          description="Cap on read/search tool calls per run"
          min={1}
          max={50}
          value={settings.maxReadOnlyCalls}
          onChange={(v) => update({ maxReadOnlyCalls: v })}
        />
        <NumberSetting
          label="Max consecutive tool fails"
          description="Stop after N repeated tool errors"
          min={1}
          max={10}
          value={settings.maxConsecutiveToolFails}
          onChange={(v) => update({ maxConsecutiveToolFails: v })}
        />
      </div>

      <div className="space-y-3">
        <h3 className="text-sm font-medium text-fg-secondary">Auto-Approval</h3>
        <SettingToggle
          label="Auto-approve file edits"
          description="Skip confirmation for edit_file, rewrite_file, create, delete"
          value={settings.autoApproveEdits}
          onChange={(v) => update({ autoApproveEdits: v })}
        />
        <SettingToggle
          label="Auto-approve terminal commands"
          description="Skip confirmation for run_command and persistent terminals"
          value={settings.autoApproveTerminal}
          onChange={(v) => update({ autoApproveTerminal: v })}
        />
        <SettingToggle
          label="Auto-approve MCP tools"
          value={settings.autoApproveMCP}
          onChange={(v) => update({ autoApproveMCP: v })}
        />
      </div>

      <div>
        <label className="mb-1 block text-sm font-medium text-fg-secondary">
          Tavily API Key (web search)
        </label>
        <input
          type="password"
          value={settings.webSearchApiKey}
          onChange={(e) => update({ webSearchApiKey: e.target.value })}
          placeholder="tvly-..."
          className="w-full rounded-md border border-border-default bg-bg-base px-3 py-1.5 font-mono text-sm text-fg-primary placeholder-fg-tertiary outline-none focus:border-trove-blue/50 titlebar-no-drag"
        />
      </div>
    </div>
  );
}
