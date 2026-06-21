import type { PlanItemStatus, PlanMessage } from '@trove/shared-types';
import { Check, Circle, SkipForward } from 'lucide-react';

export function PlanView({ message }: { message: PlanMessage }) {
  return (
    <div className="mb-1 rounded-md border border-border-subtle bg-bg-surface px-3 py-2">
      <div className="mb-1.5 text-xs font-medium text-fg-tertiary">Plan</div>
      <div className="space-y-0.5">
        {message.items.map((item, i) => (
          <PlanItem key={i} text={item.text} status={item.status} />
        ))}
      </div>
    </div>
  );
}

function PlanItem({ text, status }: { text: string; status: PlanItemStatus }) {
  return (
    <div className={`flex items-start gap-1.5 py-0.5 ${status === 'done' ? 'opacity-50' : ''}`}>
      {status === 'done' ? (
        <Check size={11} className="mt-0.5 flex-none text-trove-green" />
      ) : status === 'skipped' ? (
        <SkipForward size={11} className="mt-0.5 flex-none text-fg-tertiary" />
      ) : (
        <Circle size={11} className="mt-0.5 flex-none text-fg-tertiary" />
      )}
      <span
        className={`text-xs ${status === 'done' ? 'text-fg-tertiary line-through' : 'text-fg-secondary'}`}
      >
        {text}
      </span>
    </div>
  );
}
