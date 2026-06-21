import { AppProviders } from './components/providers';
import { isElectron } from './hooks/use-karton';
import { AppShell } from './screens/app-shell';

function BrowserDevNotice() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-bg-base p-8 text-center">
      <h1 className="text-3xl font-semibold tracking-tight text-fg-primary">Trove</h1>
      <p className="max-w-md text-fg-secondary">
        This UI runs inside the Electron desktop shell. The Vite dev server alone does not expose{' '}
        <code className="text-fg-primary">window.electron</code>.
      </p>
      <div className="glass-card px-6 py-4 text-left text-sm">
        <p className="text-fg-tertiary">In a second terminal:</p>
        <pre className="mt-2 font-mono text-trove-green">pnpm dev:app</pre>
      </div>
    </main>
  );
}

export function App() {
  if (!isElectron()) {
    return <BrowserDevNotice />;
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-bg-base">
      <AppProviders>
        <AppShell />
      </AppProviders>
    </div>
  );
}
