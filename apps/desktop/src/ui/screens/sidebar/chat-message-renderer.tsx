import type { ChatMessage, StagingSelection } from '@trove/shared-types';
import { Bot, User } from 'lucide-react';
import { StreamingMarkdown } from './streaming-markdown';
import { ToolMessageCard } from './tool-message-card';
import { PlanView } from './plan-view';
import { CheckpointCard } from './checkpoint-card';
import { AgentTurnSummaryCard } from './agent-turn-summary-card';

export function ChatMessageRenderer({
  message,
  agentId,
  messageIdx,
  isStreamingMessage = false,
  allMessages,
}: {
  message: ChatMessage;
  agentId: string;
  messageIdx: number;
  isStreamingMessage?: boolean;
  allMessages?: ChatMessage[];
}) {
  switch (message.role) {
    case 'user':
      return <UserMessageCard message={message} />;
    case 'assistant':
      return (
        <>
          <AssistantMessageCard message={message} isStreaming={isStreamingMessage} />
          {!isStreamingMessage && allMessages && (
            <AgentTurnSummaryCard messages={allMessages} endIdx={messageIdx} />
          )}
        </>
      );
    case 'tool':
      return <ToolMessageCard message={message} agentId={agentId} />;
    case 'plan':
      return <PlanView message={message} />;
    case 'checkpoint':
      return <CheckpointCard message={message} messageIdx={messageIdx} agentId={agentId} />;
    case 'interrupted_streaming_tool':
      return <div className="py-1 text-xs text-fg-tertiary">— interrupted —</div>;
    default:
      return null;
  }
}

function UserMessageCard({ message }: { message: Extract<ChatMessage, { role: 'user' }> }) {
  return (
    <div className="flex gap-2 py-2">
      <div className="mt-0.5 flex h-6 w-6 flex-none items-center justify-center rounded-full border border-trove-blue/30 bg-trove-blue/20">
        <User size={11} className="text-trove-blue" />
      </div>
      <div className="flex-1 min-w-0">
        {message.stagingSelections && message.stagingSelections.length > 0 && (
          <div className="mb-1 flex flex-wrap gap-1">
            {message.stagingSelections.map((sel, i) => (
              <StagingSelectionPill key={i} selection={sel} />
            ))}
          </div>
        )}
        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-fg-primary">
          {message.displayContent || message.content}
        </p>
      </div>
    </div>
  );
}

function AssistantMessageCard({
  message,
  isStreaming = false,
}: {
  message: Extract<ChatMessage, { role: 'assistant' }>;
  isStreaming?: boolean;
}) {
  return (
    <div className="flex gap-2 py-2">
      <div className="mt-0.5 flex h-6 w-6 flex-none items-center justify-center rounded-full border border-border-subtle bg-fg-tertiary/10">
        <Bot size={11} className="text-fg-secondary" />
      </div>
      <div className="min-w-0 flex-1">
        {message.reasoning && <ReasoningBlock reasoning={message.reasoning} />}
        <StreamingMarkdown content={message.displayContent} isStreaming={isStreaming} />
      </div>
    </div>
  );
}

function ReasoningBlock({ reasoning }: { reasoning: string }) {
  return (
    <details className="mb-2 overflow-hidden rounded-md border border-border-subtle">
      <summary className="cursor-pointer bg-bg-surface px-2 py-1 text-xs text-fg-tertiary hover:text-fg-secondary">
        Reasoning
      </summary>
      <div className="whitespace-pre-wrap bg-bg-base px-2 py-2 font-mono text-xs text-fg-tertiary">
        {reasoning}
      </div>
    </details>
  );
}

function StagingSelectionPill({ selection }: { selection: StagingSelection }) {
  const label =
    selection.type === 'File'
      ? selection.path.split('/').pop()
      : selection.type === 'Folder'
        ? `${selection.path.split('/').pop()}/`
        : `${selection.path.split('/').pop()} L${selection.range[0]}`;

  return (
    <span className="inline-flex items-center gap-1 rounded border border-border-subtle bg-bg-overlay px-1.5 py-0.5 text-xs text-fg-secondary">
      {label}
    </span>
  );
}
