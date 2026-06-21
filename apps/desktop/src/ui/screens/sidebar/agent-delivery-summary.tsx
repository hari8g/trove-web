import type { AgentDeliveryStatus, AgentDeliverySummary } from '@trove/shared-types';
import {
  Check,
  ExternalLink,
  FileCode2,
  Globe,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useKartonProcedure } from '../../hooks/use-karton';
import { useEditor } from '../main-content/editor-context';

type StatusTheme = {
  title: string;
  badge: string;
  icon: LucideIcon;
  card: string;
  glowA: string;
  glowB: string;
  accentLine: string;
  iconWrap: string;
  iconColor: string;
  badgeTw: string;
  urlHover: string;
};

const STATUS_THEME: Record<AgentDeliveryStatus, StatusTheme> = {
  verified: {
    title: 'Ready to preview',
    badge: 'Verified',
    icon: Check,
    card: 'border-emerald-500/30 from-emerald-500/10 to-cyan-500/[0.06] shadow-emerald-500/10',
    glowA: 'bg-emerald-400/25',
    glowB: 'bg-cyan-400/15',
    accentLine: 'via-emerald-300/50',
    iconWrap: 'from-emerald-400/30 to-teal-500/10 ring-emerald-400/35 shadow-emerald-500/20',
    iconColor: 'text-emerald-400',
    badgeTw: 'from-emerald-500/25 to-teal-500/15 text-emerald-300 ring-emerald-400/35',
    urlHover: 'hover:border-emerald-400/40 hover:bg-emerald-500/10 hover:shadow-emerald-500/15',
  },
  server_running: {
    title: 'Dev server running',
    badge: 'Live',
    icon: Globe,
    card: 'border-sky-500/30 from-sky-500/10 to-blue-500/[0.06] shadow-sky-500/10',
    glowA: 'bg-sky-400/25',
    glowB: 'bg-blue-500/15',
    accentLine: 'via-sky-300/50',
    iconWrap: 'from-sky-400/30 to-blue-500/10 ring-sky-400/35 shadow-sky-500/20',
    iconColor: 'text-sky-400',
    badgeTw: 'from-sky-500/25 to-blue-500/15 text-sky-300 ring-sky-400/35',
    urlHover: 'hover:border-sky-400/40 hover:bg-sky-500/10 hover:shadow-sky-500/15',
  },
  build_succeeded: {
    title: 'Build succeeded',
    badge: 'Built',
    icon: Sparkles,
    card: 'border-amber-500/30 from-amber-500/10 to-orange-500/[0.06] shadow-amber-500/10',
    glowA: 'bg-amber-400/25',
    glowB: 'bg-orange-400/15',
    accentLine: 'via-amber-300/50',
    iconWrap: 'from-amber-400/30 to-orange-500/10 ring-amber-400/35 shadow-amber-500/20',
    iconColor: 'text-amber-400',
    badgeTw: 'from-amber-500/25 to-orange-500/15 text-amber-200 ring-amber-400/35',
    urlHover: 'hover:border-amber-400/40 hover:bg-amber-500/10 hover:shadow-amber-500/15',
  },
};

function FileChip({
  path,
  index,
  onClick,
}: {
  path: string;
  index: number;
  onClick?: () => void;
}) {
  const name = path.replace(/\\/g, '/').split('/').pop() ?? path;
  const colorTw =
    index % 3 === 0
      ? 'border-sky-400/25 bg-sky-500/10 ring-sky-400/10'
      : index % 3 === 1
        ? 'border-violet-400/25 bg-violet-500/10 ring-violet-400/10'
        : 'border-amber-400/25 bg-amber-500/10 ring-amber-400/10';

  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2 py-1 font-mono text-[11px] text-fg-secondary ring-1 ring-inset transition-transform hover:scale-[1.03] hover:text-fg-primary ${colorTw}`}
      title={path}
    >
      <FileCode2 size={11} className="shrink-0 opacity-75" aria-hidden="true" />
      <span className="truncate max-w-[130px]">{name}</span>
    </button>
  );
}

function OutputActionButtons({
  onApprove,
  onReject,
  approveLabel,
  rejectLabel,
  disabled,
}: {
  onApprove: () => void;
  onReject: () => void;
  approveLabel: string;
  rejectLabel: string;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-end gap-2 pt-1">
      <button
        type="button"
        onClick={onReject}
        disabled={disabled}
        className="rounded-lg border border-border-default bg-bg-surface/60 px-3 py-1.5 text-[11px] font-semibold text-fg-secondary shadow-sm transition-all hover:scale-[1.02] hover:border-trove-red/40 hover:bg-trove-red/10 hover:text-trove-red disabled:pointer-events-none disabled:opacity-50"
      >
        {rejectLabel}
      </button>
      <button
        type="button"
        onClick={onApprove}
        disabled={disabled}
        className="rounded-lg border border-emerald-600/50 bg-gradient-to-r from-emerald-600 to-teal-600 px-3.5 py-1.5 text-[11px] font-semibold text-white shadow-md shadow-emerald-600/25 transition-all hover:scale-[1.02] hover:from-emerald-500 hover:to-teal-500 hover:shadow-lg hover:shadow-emerald-500/30 disabled:pointer-events-none disabled:opacity-50"
      >
        {approveLabel}
      </button>
    </div>
  );
}

export function AgentDeliverySummaryCard({
  agentId,
  delivery,
}: {
  agentId: string;
  delivery: AgentDeliverySummary;
}) {
  const { agent } = useKartonProcedure();
  const { acceptAllAgentDiffs, rejectAllAgentDiffs, openFile } = useEditor();
  const [opening, setOpening] = useState(false);
  const [diffAction, setDiffAction] = useState<'approve' | 'reject' | null>(null);

  const pendingDiffCount = delivery.pendingDiffCount ?? 0;
  const showDiffActions = pendingDiffCount > 0;
  const theme = STATUS_THEME[delivery.status];
  const StatusIcon = theme.icon;

  const displayLine = useMemo(() => {
    if (delivery.previewUrl) return delivery.previewUrl;
    if (delivery.status === 'verified') return 'Preview available in the workspace.';
    if (delivery.status === 'server_running') {
      return delivery.serverLabel ?? 'Dev server is running.';
    }
    return delivery.buildLabel ?? 'Build completed.';
  }, [delivery]);

  const previewHint = delivery.previewOpenedInEditor
    ? 'Preview open in editor · served from Trove Agent terminal'
    : delivery.previewUrl
      ? opening
        ? 'Opening preview…'
        : 'Click to open — Trove will start the dev server if needed'
      : undefined;

  const clearPendingDiffs = () => {
    void agent.clearDeliveryPendingDiffs(agentId);
  };

  const handleOpenPreview = () => {
    if (!delivery.previewUrl || opening) return;
    setOpening(true);
    void agent.ensurePreviewLive(agentId).finally(() => setOpening(false));
  };

  const handleApproveAll = () => {
    if (diffAction) return;
    setDiffAction('approve');
    acceptAllAgentDiffs();
    clearPendingDiffs();
    setDiffAction(null);
  };

  const handleRejectAll = () => {
    if (diffAction) return;
    setDiffAction('reject');
    void rejectAllAgentDiffs()
      .then(() => clearPendingDiffs())
      .finally(() => setDiffAction(null));
  };

  if (!delivery.previewUrl && !showDiffActions && !displayLine) {
    return null;
  }

  const approveLabel =
    diffAction === 'approve'
      ? 'Approving…'
      : pendingDiffCount === 1
        ? 'Approve'
        : `Approve all ${pendingDiffCount}`;

  const rejectLabel = diffAction === 'reject' ? 'Rejecting…' : 'Reject';

  return (
    <div
      className={`relative my-2.5 overflow-hidden rounded-2xl border bg-gradient-to-br via-bg-surface/90 shadow-xl backdrop-blur-xl ${theme.card}`}
    >
      <div
        className={`pointer-events-none absolute -right-8 -top-10 h-32 w-32 rounded-full blur-3xl ${theme.glowA}`}
        aria-hidden="true"
      />
      <div
        className={`pointer-events-none absolute -bottom-12 -left-8 h-28 w-28 rounded-full blur-3xl ${theme.glowB}`}
        aria-hidden="true"
      />
      <div
        className={`pointer-events-none absolute right-1/4 top-0 h-px w-1/2 bg-gradient-to-r from-transparent to-transparent ${theme.accentLine}`}
        aria-hidden="true"
      />

      <div className="relative flex items-start justify-between gap-3 border-b border-white/5 px-4 py-3.5">
        <div className="flex min-w-0 items-start gap-3">
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ring-1 shadow-lg ${theme.iconWrap}`}
            aria-hidden="true"
          >
            <StatusIcon
              size={17}
              strokeWidth={delivery.status === 'verified' ? 2.5 : 2}
              className={theme.iconColor}
            />
          </div>
          <div className="min-w-0 pt-0.5">
            <p className="text-[14px] font-semibold tracking-tight text-fg-primary">
              {theme.title}
            </p>
            {previewHint && (
              <p className="mt-0.5 text-[11px] text-fg-tertiary">{previewHint}</p>
            )}
            {!previewHint && delivery.buildLabel && delivery.status !== 'build_succeeded' && (
              <p className="mt-0.5 text-[11px] text-fg-tertiary">{delivery.buildLabel}</p>
            )}
            {!previewHint && delivery.serverLabel && delivery.status === 'build_succeeded' && (
              <p className="mt-0.5 text-[11px] text-fg-tertiary">{delivery.serverLabel}</p>
            )}
          </div>
        </div>
        <span
          className={`shrink-0 rounded-full bg-gradient-to-r px-2.5 py-1 text-[10px] font-bold uppercase tracking-widest ring-1 ${theme.badgeTw}`}
        >
          {theme.badge}
        </span>
      </div>

      {delivery.previewUrl ? (
        <button
          type="button"
          className={`group relative mx-3 mb-3 mt-2 flex w-[calc(100%-1.5rem)] items-center justify-between gap-3 rounded-xl border border-border-subtle bg-bg-base/50 px-3 py-2.5 text-left shadow-sm transition-all hover:scale-[1.01] hover:shadow-md disabled:pointer-events-none disabled:opacity-60 ${theme.urlHover}`}
          onClick={handleOpenPreview}
          disabled={opening}
          title="Open preview in editor"
        >
          <span className="min-w-0 flex-1 truncate font-mono text-[12px] font-medium text-trove-blue">
            {delivery.previewUrl}
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-bg-overlay/60 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-fg-tertiary transition-colors group-hover:text-trove-blue">
            <ExternalLink size={11} />
            {opening ? '…' : 'Open'}
          </span>
        </button>
      ) : displayLine ? (
        <p className="mx-3 mb-3 mt-2 rounded-xl border border-border-subtle bg-bg-base/40 px-3 py-2.5 text-[12px] text-fg-secondary">
          {displayLine}
        </p>
      ) : null}

      {showDiffActions && (
        <div className="relative border-t border-white/5 bg-gradient-to-b from-violet-500/[0.04] to-transparent px-4 py-3.5">
          <div className="mb-2.5 flex items-center gap-2">
            <span className="flex h-6 min-w-[1.5rem] items-center justify-center rounded-lg bg-gradient-to-br from-violet-500/25 to-fuchsia-500/10 px-1.5 text-[11px] font-bold text-violet-200 ring-1 ring-violet-400/25">
              {pendingDiffCount}
            </span>
            <span className="text-[12px] font-semibold text-fg-secondary">
              pending change{pendingDiffCount === 1 ? '' : 's'}
            </span>
          </div>

          {delivery.filesChanged && delivery.filesChanged.length > 0 && (
            <div className="mb-3 flex flex-wrap gap-1.5">
              {delivery.filesChanged.slice(0, 5).map((file, i) => (
                <FileChip
                  key={file}
                  path={file}
                  index={i}
                  onClick={() => void openFile(file)}
                />
              ))}
              {delivery.filesChanged.length > 5 && (
                <span className="self-center px-1 text-[10px] font-semibold text-fg-tertiary">
                  +{delivery.filesChanged.length - 5} more
                </span>
              )}
            </div>
          )}

          <OutputActionButtons
            onApprove={handleApproveAll}
            onReject={handleRejectAll}
            approveLabel={approveLabel}
            rejectLabel={rejectLabel}
            disabled={diffAction !== null}
          />
        </div>
      )}
    </div>
  );
}

/** Shown when agent sets idleStatus after a run (fallback when delivery object is absent). */
export function AgentIdleStatusBanner({
  idleStatus,
}: {
  idleStatus: { title: string; detail?: string } | null;
}) {
  if (!idleStatus) return null;
  return (
    <div className="my-2 rounded-md border border-border-subtle bg-bg-surface px-3 py-2">
      <p className="text-xs font-medium text-fg-secondary">{idleStatus.title}</p>
      {idleStatus.detail && (
        <p className="mt-0.5 text-xs leading-relaxed text-fg-tertiary">{idleStatus.detail}</p>
      )}
    </div>
  );
}
