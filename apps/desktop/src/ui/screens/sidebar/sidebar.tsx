import { Plus } from 'lucide-react';
import { useKartonProcedure, useKartonState } from '../../hooks/use-karton';
import { Button } from '../../components/ui/button';
import { AgentList } from './agent-list';
import { ChatPanel } from './chat-panel';

export function Sidebar() {
  const activeAgentId = useKartonState((s) => s.activeAgentId);
  const { agent } = useKartonProcedure();
  const workspaceMounts = useKartonState((s) => s.workspaceMounts);

  const handleNewAgent = async () => {
    const paths = workspaceMounts.map((m) => m.rootPath);
    await agent.create({ workspacePaths: paths });
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-border-subtle px-3 py-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-fg-tertiary">
          Trove
        </span>
        <Button variant="ghost" size="icon" onClick={() => void handleNewAgent()} title="New Agent">
          <Plus size={14} />
        </Button>
      </div>

      <div className="max-h-40 flex-none overflow-y-auto">
        <AgentList />
      </div>

      <div className="flex-1 overflow-hidden border-t border-border-subtle">
        {activeAgentId ? (
          <ChatPanel agentId={activeAgentId} />
        ) : (
          <EmptyChatState onNewAgent={() => void handleNewAgent()} />
        )}
      </div>
    </div>
  );
}

function EmptyChatState({ onNewAgent }: { onNewAgent: () => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-trove-blue/20 bg-trove-blue/10">
        <span className="text-xl text-trove-blue">T</span>
      </div>
      <div>
        <p className="mb-1 font-medium text-fg-primary">Start a new conversation</p>
        <p className="text-xs text-fg-tertiary">
          Trove will help you build, debug, and explore your codebase
        </p>
      </div>
      <Button variant="primary" onClick={onNewAgent}>
        New Agent
      </Button>
    </div>
  );
}
