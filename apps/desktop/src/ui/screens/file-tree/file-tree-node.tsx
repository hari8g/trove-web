import { useCallback, useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  File,
  Folder,
  FolderOpen,
} from 'lucide-react';
import type { FileTreeNode as FileTreeNodeType } from '@trove/shared-types';
import { useKartonProcedure } from '../../hooks/use-karton';
import { useEditor } from '../main-content/editor-context';

const gitStatusColors: Record<string, string> = {
  modified: 'text-trove-amber',
  added: 'text-trove-green',
  deleted: 'text-trove-red',
  untracked: 'text-trove-green',
};

export function FileTreeNode({
  node,
  depth,
}: {
  node: FileTreeNodeType;
  depth: number;
}) {
  const { fileSystem } = useKartonProcedure();
  const { openFile } = useEditor();
  const [expanded, setExpanded] = useState(false);
  const [children, setChildren] = useState<FileTreeNodeType[] | undefined>(node.children);
  const [loading, setLoading] = useState(false);

  const gitColor = node.gitStatus ? gitStatusColors[node.gitStatus] : '';

  const loadChildren = useCallback(async () => {
    if (children !== undefined) return;
    setLoading(true);
    try {
      const loaded = await fileSystem.listDirectory(node.path);
      setChildren(loaded);
    } finally {
      setLoading(false);
    }
  }, [children, fileSystem, node.path]);

  const toggleDirectory = useCallback(async () => {
    if (!expanded) {
      await loadChildren();
      setExpanded(true);
    } else {
      setExpanded(false);
    }
  }, [expanded, loadChildren]);

  // Pre-load root-level folder children when parent workspace is expanded.
  useEffect(() => {
    if (depth === 0 && node.isDirectory && children === undefined) {
      void loadChildren();
    }
  }, [children, depth, loadChildren, node.isDirectory]);

  if (node.isDirectory) {
    const showChildren = expanded && children !== undefined;

    return (
      <div>
        <button
          type="button"
          onClick={() => void toggleDirectory()}
          className="flex w-full items-center gap-1 px-2 py-0.5 text-left hover:bg-bg-overlay titlebar-no-drag"
          style={{ paddingLeft: `${8 + depth * 12}px` }}
        >
          {expanded ? (
            <ChevronDown size={10} className="flex-none text-fg-tertiary" />
          ) : (
            <ChevronRight size={10} className="flex-none text-fg-tertiary" />
          )}
          {expanded ? (
            <FolderOpen size={12} className="flex-none text-trove-blue/70" />
          ) : (
            <Folder size={12} className="flex-none text-trove-blue/70" />
          )}
          <span className={`truncate text-xs ${gitColor || 'text-fg-secondary'}`}>
            {node.name}
            {loading ? ' …' : ''}
          </span>
        </button>
        {showChildren &&
          children.map((child) => (
            <FileTreeNode key={child.path} node={child} depth={depth + 1} />
          ))}
        {expanded && !loading && children?.length === 0 && (
          <p
            className="py-0.5 text-[10px] text-fg-tertiary"
            style={{ paddingLeft: `${20 + depth * 12}px` }}
          >
            Empty
          </p>
        )}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => void openFile(node.path)}
      className="flex w-full items-center gap-1 px-2 py-0.5 text-left hover:bg-bg-overlay titlebar-no-drag"
      style={{ paddingLeft: `${8 + depth * 12}px` }}
      title={node.path}
    >
      <span className="w-2.5 flex-none" />
      <File size={11} className="flex-none text-fg-tertiary" />
      <span className={`truncate text-xs ${gitColor || 'text-fg-secondary'}`}>{node.name}</span>
    </button>
  );
}
