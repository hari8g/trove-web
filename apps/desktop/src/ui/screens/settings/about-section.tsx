import { isElectron } from '../../hooks/use-karton';

export function AboutSection() {
  const version = isElectron() ? window.electron.getAppVersion() : 'dev';

  return (
    <div className="space-y-6">
      <div>
        <h2 className="mb-1 text-base font-semibold text-fg-primary">About Trove</h2>
        <p className="text-sm text-fg-tertiary">Your AI-powered coding workspace.</p>
      </div>

      <div className="rounded-lg border border-border-default bg-bg-surface p-6">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-xl bg-gradient-to-br from-trove-blue to-trove-purple">
          <span className="text-xl font-bold text-white">T</span>
        </div>
        <dl className="space-y-2 text-sm">
          <div className="flex gap-2">
            <dt className="text-fg-tertiary">Version</dt>
            <dd className="font-mono text-fg-primary">{version}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-fg-tertiary">Platform</dt>
            <dd className="text-fg-primary">
              {isElectron() ? window.electron.platform : 'browser'}
            </dd>
          </div>
        </dl>
      </div>
    </div>
  );
}
