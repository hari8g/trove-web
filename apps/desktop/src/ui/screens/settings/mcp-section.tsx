import { useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import type { MCPServerConfig } from '@trove/shared-types';
import { Plus, Trash2 } from 'lucide-react';
import { useKartonProcedure, useKartonState } from '../../hooks/use-karton';
import { Button } from '../../components/ui/button';

export function MCPSection() {
  const mcpServers = useKartonState((s) => s.settings.mcpServers);
  const { settings: settingsRpc } = useKartonProcedure();
  const [editingId, setEditingId] = useState<string | null>(null);

  const updateServers = async (servers: MCPServerConfig[]) => {
    await settingsRpc.update({ mcpServers: servers });
  };

  const handleAdd = () => {
    const id = uuidv4();
    const next: MCPServerConfig = {
      id,
      name: 'New MCP Server',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-filesystem', '.'],
      env: {},
      enabled: true,
    };
    void updateServers([...mcpServers, next]);
    setEditingId(id);
  };

  const handleDelete = (id: string) => {
    if (!window.confirm('Remove this MCP server?')) return;
    void updateServers(mcpServers.filter((s) => s.id !== id));
    if (editingId === id) setEditingId(null);
  };

  const handleUpdate = (id: string, patch: Partial<MCPServerConfig>) => {
    void updateServers(mcpServers.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="mb-1 text-base font-semibold text-fg-primary">MCP Servers</h2>
          <p className="text-sm text-fg-tertiary">
            Model Context Protocol servers extend the agent with external tools.
          </p>
        </div>
        <Button variant="secondary" size="sm" className="gap-1" onClick={handleAdd}>
          <Plus size={14} />
          Add server
        </Button>
      </div>

      {mcpServers.length === 0 ? (
        <p className="text-sm text-fg-tertiary">No MCP servers configured yet.</p>
      ) : (
        <ul className="space-y-3">
          {mcpServers.map((server) => (
            <li
              key={server.id}
              className="rounded-lg border border-border-default bg-bg-surface px-4 py-3"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <input
                  type="text"
                  value={server.name}
                  onChange={(e) => handleUpdate(server.id, { name: e.target.value })}
                  className="flex-1 rounded border border-border-subtle bg-bg-base px-2 py-1 text-sm text-fg-primary outline-none focus:border-trove-blue/50 titlebar-no-drag"
                />
                <label className="flex items-center gap-1.5 text-xs text-fg-secondary">
                  <input
                    type="checkbox"
                    checked={server.enabled}
                    onChange={(e) => handleUpdate(server.id, { enabled: e.target.checked })}
                    className="titlebar-no-drag"
                  />
                  Enabled
                </label>
                <button
                  type="button"
                  onClick={() => handleDelete(server.id)}
                  className="rounded p-1 text-fg-tertiary hover:bg-bg-overlay hover:text-trove-red titlebar-no-drag"
                  title="Delete server"
                >
                  <Trash2 size={14} />
                </button>
              </div>

              <div className="space-y-2">
                <div>
                  <label className="mb-1 block text-xs text-fg-tertiary">Command</label>
                  <input
                    type="text"
                    value={server.command}
                    onChange={(e) => handleUpdate(server.id, { command: e.target.value })}
                    className="w-full rounded border border-border-subtle bg-bg-base px-2 py-1 font-mono text-xs text-fg-primary outline-none focus:border-trove-blue/50 titlebar-no-drag"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-fg-tertiary">Args (space-separated)</label>
                  <input
                    type="text"
                    value={server.args.join(' ')}
                    onChange={(e) =>
                      handleUpdate(server.id, {
                        args: e.target.value.trim() ? e.target.value.trim().split(/\s+/) : [],
                      })
                    }
                    className="w-full rounded border border-border-subtle bg-bg-base px-2 py-1 font-mono text-xs text-fg-primary outline-none focus:border-trove-blue/50 titlebar-no-drag"
                  />
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
