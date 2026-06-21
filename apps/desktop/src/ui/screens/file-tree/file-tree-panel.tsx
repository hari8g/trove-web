import { useState } from 'react';
import type { FileTreeNode as FileTreeNodeType, TroveWebState, WorkspaceMount } from '@trove/shared-types';
import { ChevronDown, ChevronRight, FolderOpen, RefreshCw } from 'lucide-react';
import { useKartonConnected, useKartonProcedure, useKartonState } from '../../hooks/use-karton';
import { Button } from '../../components/ui/button';
import { Spinner } from '../../components/ui/spinner';
import { FileTreeNode } from './file-tree-node';

function getMountNodes(
  fileTree: TroveWebState['fileTree'],
  key: string,
): FileTreeNodeType[] {
  const value = fileTree[key];
  if (Array.isArray(value)) return value;
  // Legacy / malformed state — treat a single node as one entry.
  if (value && typeof value === 'object' && 'path' in value) {
    return [value as FileTreeNodeType];
  }
  return [];
}

export function FileTreePanel() {
  const connected = useKartonConnected();
  const workspaceMounts = useKartonState((s) => s.workspaceMounts);
  const fileTree = useKartonState((s) => s.fileTree);
  const { fileSystem, workspace } = useKartonProcedure();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleAddWorkspace = async () => {
    if (!connected) {
      setError('Not connected to the app backend yet.');
      return;
    }
    setOpening(true);
    setError(null);
    try {
      const picked = await workspace.openPicker();
      if (!picked) {
        setError(null);
        return;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to open folder');
    } finally {
      setOpening(false);
    }
  };

  const handleRefresh = async (mountKey: string) => {
    await workspace.refreshTree(mountKey);
  };

  const handleNewFile = async (mount: WorkspaceMount) => {
    const name = window.prompt('New file name');
    if (!name) return;
    await fileSystem.createEntry(`${mount.rootPath}/${name}`, false);
    await workspace.refreshTree(mount.key);
  };

  const handleNewFolder = async (mount: WorkspaceMount) => {
    const name = window.prompt('New folder name');
    if (!name) return;
    await fileSystem.createEntry(`${mount.rootPath}/${name}`, true);
    await workspace.refreshTree(mount.key);
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-bg-base">
      <div className="shrink-0 border-b border-border-subtle px-2 py-2">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-fg-tertiary">
            Explorer
          </span>
        </div>
        <Button
          variant="secondary"
          size="sm"
          className="w-full justify-center gap-1.5"
          onClick={() => void handleAddWorkspace()}
          disabled={opening || !connected}
          title="Open a folder on disk"
        >
          {opening ? <Spinner size={14} /> : <FolderOpen size={14} />}
          Open Folder
        </Button>
        {error && <p className="mt-1.5 text-[11px] text-trove-red">{error}</p>}
        {!connected && (
          <p className="mt-1.5 text-[11px] text-trove-amber">Connecting to backend…</p>
        )}
      </div>

      {workspaceMounts.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-4 text-center">
          <p className="text-xs text-fg-tertiary">No workspace open</p>
          <p className="text-[11px] text-fg-tertiary">
            Use Open Folder above to add a project directory.
          </p>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto py-1">
          {workspaceMounts.map((mount) => {
            const nodes = getMountNodes(fileTree, mount.key);
            return (
              <WorkspaceTree
                key={mount.key}
                mount={mount}
                nodes={nodes}
                onRefresh={() => void handleRefresh(mount.key)}
                onNewFile={() => void handleNewFile(mount)}
                onNewFolder={() => void handleNewFolder(mount)}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

function WorkspaceTree({
  mount,
  nodes,
  onRefresh,
  onNewFile,
  onNewFolder,
}: {
  mount: WorkspaceMount;
  nodes: FileTreeNodeType[];
  onRefresh: () => void;
  onNewFile: () => void;
  onNewFolder: () => void;
}) {
  const [expanded, setExpanded] = useState(true);

  return (
    <div className="border-b border-border-subtle/50 last:border-b-0">
      <div className="flex items-center gap-0.5 pr-1">
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          className="flex min-w-0 flex-1 items-center gap-1 px-2 py-1.5 text-left text-xs font-semibold text-fg-secondary hover:bg-bg-overlay"
          title={mount.rootPath}
        >
          {expanded ? (
            <ChevronDown size={10} className="shrink-0 text-fg-tertiary" />
          ) : (
            <ChevronRight size={10} className="shrink-0 text-fg-tertiary" />
          )}
          <span className="truncate">{mount.displayName}</span>
        </button>
        <button
          type="button"
          onClick={onRefresh}
          className="rounded p-1 text-fg-tertiary hover:bg-bg-overlay hover:text-fg-primary"
          title="Refresh"
        >
          <RefreshCw size={12} />
        </button>
      </div>

      {expanded && (
        <>
          <div className="flex gap-1 px-2 pb-1">
            <button
              type="button"
              onClick={onNewFile}
              className="text-[10px] text-fg-tertiary hover:text-fg-secondary"
            >
              + file
            </button>
            <button
              type="button"
              onClick={onNewFolder}
              className="text-[10px] text-fg-tertiary hover:text-fg-secondary"
            >
              + folder
            </button>
          </div>
          {nodes.length === 0 ? (
            <p className="px-3 pb-2 text-[11px] text-fg-tertiary">Empty folder or load failed.</p>
          ) : (
            nodes.map((node) => <FileTreeNode key={node.path} node={node} depth={0} />)
          )}
        </>
      )}
    </div>
  );
}
