import { Component, type ErrorInfo, type ReactNode } from 'react';

type Props = { children: ReactNode };
type State = { error: Error | null };

export class AppErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[Trove UI]', error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-bg-base p-8 text-center">
          <h1 className="text-xl font-semibold text-trove-red">UI failed to load</h1>
          <pre className="glass-card max-w-xl overflow-auto p-4 text-left text-xs text-fg-secondary">
            {this.state.error.message}
          </pre>
          <button
            type="button"
            className="rounded-lg bg-trove-blue px-4 py-2 text-sm text-white"
            onClick={() => window.location.reload()}
          >
            Reload
          </button>
        </main>
      );
    }

    return this.props.children;
  }
}
