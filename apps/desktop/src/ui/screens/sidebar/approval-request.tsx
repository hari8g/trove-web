import type { ToolName } from '@trove/shared-types';
import { Button } from '../../components/ui/button';

export function ApprovalRequest({
  type,
  toolName,
  description,
  onApprove,
  onReject,
}: {
  type: 'edits' | 'terminal' | 'MCP tools';
  toolName: ToolName;
  description: string;
  onApprove: () => void;
  onReject: () => void;
}) {
  return (
    <div className="my-2 rounded-lg border border-trove-amber/30 bg-trove-amber/5 p-3">
      <p className="text-xs font-medium text-trove-amber">Approval required ({type})</p>
      <p className="mt-1 font-mono text-xs text-fg-secondary">{toolName}</p>
      <p className="mt-1 text-sm text-fg-primary">{description}</p>
      <div className="mt-2 flex gap-2">
        <Button variant="accept" size="sm" onClick={onApprove}>
          Approve
        </Button>
        <Button variant="reject" size="sm" onClick={onReject}>
          Reject
        </Button>
      </div>
    </div>
  );
}
