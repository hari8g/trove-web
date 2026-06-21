import type { AgentStreamState } from '@trove/shared-types';
import { Spinner } from '../../components/ui/spinner';

export function BackgroundActivityPanel({
  streamState,
  idleStatus,
}: {
  streamState: AgentStreamState;
  idleStatus: { title: string; detail?: string } | null;
}) {
  const label = getActivityLabel(streamState, idleStatus);

  return (
    <div className="flex items-center gap-2 px-1 py-2 text-xs text-fg-tertiary">
      <Spinner size={11} />
      <span>{label}</span>
    </div>
  );
}

function getActivityLabel(
  state: AgentStreamState,
  idle: { title: string; detail?: string } | null,
): string {
  if (idle?.title) {
    return idle.detail ? `${idle.title} — ${idle.detail}` : idle.title;
  }
  switch (state.type) {
    case 'llm':
      return 'Thinking…';
    case 'tool':
      return `Running ${state.toolName.replace(/_/g, ' ')}…`;
    case 'awaiting_user':
      return `Waiting for approval (${state.approvalType})`;
    default:
      return 'Working…';
  }
}
