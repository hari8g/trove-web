import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { ChatMode, StagingSelection } from '@trove/shared-types';
import { Paperclip, Send, Square } from 'lucide-react';
import { useKartonProcedure, useKartonState } from '../../hooks/use-karton';
import { Button } from '../../components/ui/button';
import {
  buildStagingSelectionsFromText,
  collectFilePaths,
  filterFileSuggestions,
} from '../../lib/chat-staging';

export function ChatInput({
  agentId,
  disabled,
  onCancel,
  isStreaming,
}: {
  agentId: string;
  disabled?: boolean;
  onCancel: () => void;
  isStreaming: boolean;
}) {
  const { agent } = useKartonProcedure();
  const chatModelSelection = useKartonState((s) => s.settings.chatModelSelection);
  const fileTree = useKartonState((s) => s.fileTree);
  const workspaceMounts = useKartonState((s) => s.workspaceMounts);
  const [content, setContent] = useState('');
  const [sendError, setSendError] = useState<string | null>(null);
  const [attachedFiles, setAttachedFiles] = useState<StagingSelection[]>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);

  const workspaceFilePaths = useMemo(() => {
    const paths: string[] = [];
    for (const mount of workspaceMounts) {
      const nodes = fileTree[mount.key];
      if (Array.isArray(nodes)) collectFilePaths(nodes, paths);
    }
    return paths;
  }, [fileTree, workspaceMounts]);

  const mentionSuggestions = useMemo(() => {
    if (mentionQuery === null) return [];
    return filterFileSuggestions(mentionQuery, workspaceFilePaths);
  }, [mentionQuery, workspaceFilePaths]);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ bold: false, italic: false, code: false, heading: false }),
      Placeholder.configure({
        placeholder: 'Ask Trove anything… (@file for context, Enter to send)',
      }),
    ],
    editorProps: {
      attributes: {
        class:
          'outline-none text-sm text-fg-primary leading-relaxed min-h-[36px] max-h-[200px] overflow-y-auto px-3 py-2 prose-none',
      },
      handleKeyDown: (_view, event) => {
        if (mentionSuggestions.length > 0) {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setMentionIndex((i) => Math.min(i + 1, mentionSuggestions.length - 1));
            return true;
          }
          if (event.key === 'ArrowUp') {
            event.preventDefault();
            setMentionIndex((i) => Math.max(i - 1, 0));
            return true;
          }
          if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) {
            event.preventDefault();
            const picked = mentionSuggestions[mentionIndex];
            if (picked) insertMention(picked);
            return true;
          }
          if (event.key === 'Escape') {
            setMentionQuery(null);
            return true;
          }
        }
        return false;
      },
    },
    onUpdate: ({ editor: ed }) => {
      const text = ed.getText();
      setContent(text);
      detectMention(text, ed.state.selection.from);
    },
  });

  const detectMention = useCallback((text: string, _cursorPos: number) => {
    const match = /(?:^|\s)@([\w./-]*)$/.exec(text);
    if (match) {
      setMentionQuery(match[1] ?? '');
      setMentionIndex(0);
    } else {
      setMentionQuery(null);
    }
  }, []);

  const insertMention = useCallback(
    (filePath: string) => {
      if (!editor) return;
      const fileName = filePath.split(/[/\\]/).pop() ?? filePath;
      const text = editor.getText();
      const match = /(?:^|\s)@([\w./-]*)$/.exec(text);
      if (match) {
        const before = text.slice(0, match.index! + (match[0].startsWith(' ') ? 1 : 0));
        const next = `${before}@${fileName} `;
        editor.commands.setContent(next);
        setContent(next);
      } else {
        editor.commands.insertContent(`@${fileName} `);
        setContent(editor.getText());
      }
      setMentionQuery(null);
      setAttachedFiles((prev) => {
        if (prev.some((s) => s.type === 'File' && s.path === filePath)) return prev;
        const ext = filePath.split('.').pop() ?? '';
        const language =
          ext === 'ts' || ext === 'tsx'
            ? 'typescript'
            : ext === 'js'
              ? 'javascript'
              : ext === 'css'
                ? 'css'
                : 'plaintext';
        return [...prev, { type: 'File', path: filePath, language }];
      });
    },
    [editor],
  );

  useEffect(() => {
    if (!editor || !disabled) return;
    editor.setEditable(false);
    return () => {
      editor.setEditable(true);
    };
  }, [editor, disabled]);

  const handleSubmit = useCallback(async () => {
    const text = editor?.getText().trim() ?? '';
    if (!text || disabled) return;
    if (!chatModelSelection) {
      setSendError('No chat model configured. Open Settings → Models to select one.');
      return;
    }
    setSendError(null);

    const fromMentions = buildStagingSelectionsFromText(text, workspaceFilePaths);
    const stagingMap = new Map<string, StagingSelection>();
    for (const sel of [...attachedFiles, ...fromMentions]) {
      if (sel.type === 'File') stagingMap.set(sel.path, sel);
    }
    const stagingSelections = [...stagingMap.values()];

    editor?.commands.clearContent();
    setContent('');
    setAttachedFiles([]);
    setMentionQuery(null);

    try {
      await agent.sendMessage(agentId, text, stagingSelections.length > 0 ? stagingSelections : undefined);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Failed to send message');
    }
  }, [
    agent,
    agentId,
    attachedFiles,
    chatModelSelection,
    disabled,
    editor,
    workspaceFilePaths,
  ]);

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && mentionSuggestions.length === 0) {
      e.preventDefault();
      if (!isStreaming) void handleSubmit();
    }
  };

  const handleAttachFile = async () => {
    const name = window.prompt('Attach file by name (from workspace)');
    if (!name) return;
    const match = workspaceFilePaths.find((p) => p.split(/[/\\]/).pop() === name);
    if (!match) {
      setSendError(`File "${name}" not found in workspace.`);
      return;
    }
    insertMention(match);
  };

  return (
    <div ref={containerRef} className="relative flex flex-col gap-1 p-2">
      <AgentModeSelector agentId={agentId} />

      {!chatModelSelection && (
        <p className="px-1 text-xs text-amber-400/90">
          Select a chat model in Settings → Models before sending messages.
        </p>
      )}

      {sendError && <p className="px-1 text-xs text-red-400">{sendError}</p>}

      {attachedFiles.length > 0 && (
        <div className="flex flex-wrap gap-1 px-1">
          {attachedFiles.map((sel) =>
            sel.type === 'File' ? (
              <span
                key={sel.path}
                className="inline-flex items-center gap-1 rounded border border-border-subtle bg-bg-overlay px-1.5 py-0.5 text-xs text-fg-secondary"
              >
                {sel.path.split(/[/\\]/).pop()}
                <button
                  type="button"
                  className="text-fg-tertiary hover:text-fg-primary"
                  onClick={() =>
                    setAttachedFiles((prev) => prev.filter((s) => s.type !== 'File' || s.path !== sel.path))
                  }
                >
                  ×
                </button>
              </span>
            ) : null,
          )}
        </div>
      )}

      <div className="rounded-lg border border-border-default bg-bg-surface transition-colors focus-within:border-trove-blue/50">
        <div onKeyDown={handleKeyDown}>
          <EditorContent editor={editor} />
        </div>

        {mentionQuery !== null && mentionSuggestions.length > 0 && (
          <div className="max-h-32 overflow-y-auto border-t border-border-subtle bg-bg-base py-1">
            {mentionSuggestions.map((path, i) => (
              <button
                key={path}
                type="button"
                className={`block w-full truncate px-3 py-1 text-left font-mono text-xs ${
                  i === mentionIndex ? 'bg-trove-blue/15 text-fg-primary' : 'text-fg-secondary hover:bg-bg-overlay'
                }`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  insertMention(path);
                }}
              >
                {path.split(/[/\\]/).pop()}
              </button>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between px-2 pb-1.5">
          <Button variant="ghost" size="icon" title="Attach file" onClick={() => void handleAttachFile()}>
            <Paperclip size={13} />
          </Button>

          <div className="flex items-center gap-1">
            {isStreaming ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={onCancel}
                className="text-fg-tertiary hover:text-trove-red"
              >
                <Square size={13} className="mr-1" /> Stop
              </Button>
            ) : (
              <Button
                variant="primary"
                size="icon"
                onClick={() => void handleSubmit()}
                disabled={!content.trim()}
                title="Send (Enter)"
              >
                <Send size={12} />
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function AgentModeSelector({ agentId }: { agentId: string }) {
  const agentState = useKartonState((s) => s.agents[agentId]);
  const { agent } = useKartonProcedure();
  const modes: ChatMode[] = ['agent', 'gather', 'normal'];
  const modeColors: Record<ChatMode, string> = {
    agent: 'text-trove-blue',
    gather: 'text-trove-green',
    normal: 'text-fg-tertiary',
  };

  return (
    <div className="flex items-center gap-1 px-1">
      {modes.map((mode) => (
        <button
          key={mode}
          type="button"
          onClick={() => void agent.setMode(agentId, mode)}
          className={`rounded px-2 py-0.5 text-xs capitalize transition-colors ${
            agentState?.chatMode === mode
              ? `${modeColors[mode]} border border-border-default bg-bg-overlay`
              : 'text-fg-tertiary hover:text-fg-secondary'
          }`}
        >
          {mode}
        </button>
      ))}
    </div>
  );
}
