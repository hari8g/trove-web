import type { ReactNode } from 'react';
import { useState } from 'react';
import type { ChatMessage, ToolName } from '@trove/shared-types';
import { ChevronRight, Edit, File, Search, Terminal, Trash2 } from 'lucide-react';
import { Badge } from '../../components/ui/badge';

import { EditToolDiffPreview } from './edit-tool-diff-preview';

type ToolMsg = Extract<ChatMessage, { role: 'tool' }>;

const toolCategoryOf = (name: ToolName): 'read' | 'edit' | 'search' | 'run' | 'delete' => {
  if (['read_file', 'get_file_outline', 'get_symbol', 'ls_dir', 'get_dir_tree'].includes(name)) {
    return 'read';
  }
  if (['edit_file', 'rewrite_file', 'create_file_or_folder'].includes(name)) {
    return 'edit';
  }
  if (
    [
      'search_codebase',
      'search_symbols',
      'search_for_files',
      'search_pathnames_only',
      'search_web',
      'search_in_file',
    ].includes(name)
  ) {
    return 'search';
  }
  if (['run_command', 'run_persistent_command', 'open_persistent_terminal'].includes(name)) {
    return 'run';
  }
  if (['delete_file_or_folder', 'kill_persistent_terminal'].includes(name)) {
    return 'delete';
  }
  return 'read';
};

export function ToolMessageCard({ message }: { message: ToolMsg; agentId: string }) {
  const [expanded, setExpanded] = useState(false);
  const category = toolCategoryOf(message.name);
  const isRunning = message.type === 'running_now';
  const isError = message.type === 'tool_error' || message.type === 'invalid_params';
  const isRejected = message.type === 'rejected';
  const isSuccess = message.type === 'success';
  const isEditTool = ['edit_file', 'rewrite_file', 'create_file_or_folder'].includes(message.name);
  const showDetails = expanded && (isSuccess || isError);
  const showDiffPreview = expanded && isSuccess && isEditTool;

  return (
    <div
      className={`mb-0.5 overflow-hidden rounded-md border ${
        isError
          ? 'border-red-500/20 bg-red-500/5'
          : isRejected
            ? 'border-border-subtle bg-bg-base'
            : 'border-border-subtle bg-bg-surface'
      }`}
    >
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        className="flex w-full items-center gap-2 px-2 py-1.5 text-left transition-colors hover:bg-bg-overlay/50"
      >
        <Badge variant={category}>{categoryIcon(category)}</Badge>
        <span className="flex-1 truncate font-mono text-xs text-fg-secondary">
          {toolSummaryLabel(message)}
        </span>
        {isRunning && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-trove-blue" />}
        {isError && <span className="text-xs text-red-400">error</span>}
        {isRejected && <span className="text-xs text-fg-tertiary">rejected</span>}
        <ChevronRight
          size={12}
          className={`text-fg-tertiary transition-transform ${expanded ? 'rotate-90' : ''}`}
        />
      </button>

      {showDiffPreview && <EditToolDiffPreview message={message} />}

      {showDetails && (
        <div className="border-t border-border-subtle px-2 py-1.5">
          <pre
            className={`max-h-48 overflow-y-auto whitespace-pre-wrap break-words font-mono text-xs ${
              isError ? 'text-red-300' : 'text-fg-secondary'
            }`}
          >
            {message.content}
          </pre>
        </div>
      )}
    </div>
  );
}

function toolSummaryLabel(msg: ToolMsg): string {
  const p = msg.rawParams as Record<string, unknown>;
  const rawPath = typeof p.path === 'string' ? p.path : typeof p.uri === 'string' ? p.uri : undefined;
  const path = rawPath?.split('/').pop();
  switch (msg.name) {
    case 'read_file':
      return `Read ${path ?? 'file'}`;
    case 'edit_file':
      return `Edit ${path ?? 'file'}`;
    case 'rewrite_file':
      return `Rewrite ${path ?? 'file'}`;
    case 'create_file_or_folder':
      return `Create ${path ?? 'path'}`;
    case 'delete_file_or_folder':
      return `Delete ${path ?? 'path'}`;
    case 'run_command':
    case 'run_persistent_command':
      return `$ ${String(p.command ?? '')}`;
    case 'search_codebase':
      return `Search codebase: "${String(p.query ?? '')}"`;
    case 'search_web':
      return `Web: "${String(p.query ?? '')}"`;
    default:
      return msg.name.replace(/_/g, ' ');
  }
}

function categoryIcon(cat: string): ReactNode {
  const icons: Record<string, ReactNode> = {
    read: <File size={10} />,
    edit: <Edit size={10} />,
    search: <Search size={10} />,
    run: <Terminal size={10} />,
    delete: <Trash2 size={10} />,
  };
  return icons[cat] ?? null;
}
