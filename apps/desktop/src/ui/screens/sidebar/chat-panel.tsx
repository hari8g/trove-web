import { useEffect, useRef } from 'react';
import { Plus } from 'lucide-react';
import { useKartonProcedure, useKartonState } from '../../hooks/use-karton';
import { Button } from '../../components/ui/button';
import { AgentList } from './agent-list';
import { AgentDeliverySummaryCard, AgentIdleStatusBanner } from './agent-delivery-summary';
import { ApprovalRequest } from './approval-request';
import { BackgroundActivityPanel } from './background-activity-panel';
import { ChatInput } from './chat-input';
import { ChatMessageRenderer } from './chat-message-renderer';

export function ChatPanel({ agentId }: { agentId: string }) {
  const agentState = useKartonState((s) => s.agents[agentId]);
  const { agent } = useKartonProcedure();
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [agentState?.thread.messages.length]);

  if (!agentState) return null;

  const { thread, streamState, idleStatus, pendingApproval, delivery } = agentState;
  const isStreaming = streamState.type !== 'idle';
  let streamingAssistantIdx = -1;
  if (isStreaming && streamState.type === 'llm') {
    for (let i = thread.messages.length - 1; i >= 0; i -= 1) {
      if (thread.messages[i]?.role === 'assistant') {
        streamingAssistantIdx = i;
        break;
      }
    }
  }

  const handleApprove = () => {
    if (pendingApproval) void agent.approveAction(agentId, pendingApproval.toolId);
  };
  const handleReject = () => {
    if (pendingApproval) void agent.rejectAction(agentId, pendingApproval.toolId);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex-1 space-y-1 overflow-y-auto overscroll-contain px-3 py-2">
        {thread.messages.length === 0 && (
          <p className="py-8 text-center text-xs text-fg-tertiary">
            Send a message to start the conversation.
          </p>
        )}
        {thread.messages.map((msg, idx) => (
          <ChatMessageRenderer
            key={idx}
            message={msg}
            agentId={agentId}
            messageIdx={idx}
            allMessages={thread.messages}
            isStreamingMessage={idx === streamingAssistantIdx}
          />
        ))}

        {isStreaming && (
          <BackgroundActivityPanel streamState={streamState} idleStatus={idleStatus} />
        )}

        {pendingApproval && (
          <ApprovalRequest
            type={pendingApproval.type}
            toolName={pendingApproval.toolName}
            description={pendingApproval.description}
            onApprove={handleApprove}
            onReject={handleReject}
          />
        )}

        {delivery && !isStreaming && (
          <AgentDeliverySummaryCard agentId={agentId} delivery={delivery} />
        )}

        {!delivery && !isStreaming && idleStatus && (
          <AgentIdleStatusBanner idleStatus={idleStatus} />
        )}

        <div ref={messagesEndRef} />
      </div>

      <div className="flex-none border-t border-border-subtle">
        <ChatInput
          agentId={agentId}
          disabled={isStreaming}
          onCancel={() => void agent.cancelRun(agentId)}
          isStreaming={isStreaming}
        />
      </div>
    </div>
  );
}
