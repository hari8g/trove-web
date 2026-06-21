import * as RadixTooltip from '@radix-ui/react-tooltip';
import type { ReactNode } from 'react';

export function Tooltip({
  children,
  content,
  side = 'top',
}: {
  children: ReactNode;
  content: string;
  side?: 'top' | 'bottom' | 'left' | 'right';
}) {
  return (
    <RadixTooltip.Provider delayDuration={600}>
      <RadixTooltip.Root>
        <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
        <RadixTooltip.Portal>
          <RadixTooltip.Content
            side={side}
            className="glass-card z-50 px-2 py-1 text-xs text-fg-primary transition-opacity data-[state=closed]:opacity-0 data-[state=delayed-open]:opacity-100"
            sideOffset={4}
          >
            {content}
            <RadixTooltip.Arrow className="fill-bg-surface" />
          </RadixTooltip.Content>
        </RadixTooltip.Portal>
      </RadixTooltip.Root>
    </RadixTooltip.Provider>
  );
}
