import { ExternalLink, RotateCcw } from 'lucide-react';
import { Button } from '../../components/ui/button';

export function PreviewPanel({
  url,
  reloadToken,
  onReload,
}: {
  url: string;
  reloadToken: number;
  onReload: () => void;
}) {
  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-bg-base">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-subtle bg-bg-surface px-2 py-1">
        <span className="truncate font-mono text-[11px] text-fg-secondary">{url}</span>
        <div className="flex shrink-0 gap-1">
          <Button variant="secondary" size="xs" className="gap-1" onClick={onReload}>
            <RotateCcw size={12} />
            Reload
          </Button>
          <Button
            variant="secondary"
            size="xs"
            className="gap-1"
            onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}
          >
            <ExternalLink size={12} />
            External
          </Button>
        </div>
      </div>
      <iframe
        key={`${url}-${reloadToken}`}
        src={url}
        title={`Preview: ${url}`}
        className="min-h-0 flex-1 border-0 bg-white"
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
      />
    </div>
  );
}
