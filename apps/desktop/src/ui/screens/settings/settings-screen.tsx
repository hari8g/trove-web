import { useState } from 'react';
import { AgentSection } from './agent-section';
import { AboutSection } from './about-section';
import { MCPSection } from './mcp-section';
import { ModelsSection } from './models-section';
import { RulesMemorySection } from './rules-memory-section';

const SECTIONS = [
  { id: 'models', label: 'Models & Providers' },
  { id: 'agent', label: 'Agent Behavior' },
  { id: 'mcp', label: 'MCP Servers' },
  { id: 'rules', label: 'Rules & Memory' },
  { id: 'about', label: 'About' },
] as const;

type SectionId = (typeof SECTIONS)[number]['id'];

export function SettingsScreen({ onClose }: { onClose: () => void }) {
  const [activeSection, setActiveSection] = useState<SectionId>('models');

  return (
    <div className="absolute inset-0 flex min-h-0 overflow-hidden bg-bg-base">
      <div className="flex w-48 shrink-0 flex-col border-r border-border-subtle bg-bg-surface py-3">
        <div className="mb-2 flex items-center justify-between px-4">
          <span className="text-xs font-semibold uppercase tracking-wider text-fg-tertiary">
            Settings
          </span>
          <button
            type="button"
            onClick={onClose}
            className="text-xs text-fg-tertiary hover:text-fg-primary titlebar-no-drag"
          >
            Close
          </button>
        </div>
        {SECTIONS.map((section) => (
          <button
            key={section.id}
            type="button"
            onClick={() => setActiveSection(section.id)}
            className={`w-full px-4 py-2 text-left text-sm transition-colors titlebar-no-drag ${
              activeSection === section.id
                ? 'bg-trove-blue/10 text-trove-blue'
                : 'text-fg-secondary hover:bg-bg-overlay hover:text-fg-primary'
            }`}
          >
            {section.label}
          </button>
        ))}
      </div>

      <div className="min-w-0 flex-1 overflow-y-auto p-6">
        {activeSection === 'models' && <ModelsSection />}
        {activeSection === 'agent' && <AgentSection />}
        {activeSection === 'mcp' && <MCPSection />}
        {activeSection === 'rules' && <RulesMemorySection />}
        {activeSection === 'about' && <AboutSection />}
      </div>
    </div>
  );
}
