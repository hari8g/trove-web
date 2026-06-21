import type { ReactNode } from 'react';
import { KartonProvider, useKartonState } from '../hooks/use-karton';
import { ThemeProvider, useThemeModeFromKarton } from './theme-provider';

function ThemeKartonSync() {
  const themeMode = useKartonState((s) => s.ui.themeMode);
  useThemeModeFromKarton(themeMode);
  return null;
}

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <div className="flex h-full min-h-0 flex-1 flex-col">
        <KartonProvider>
          <ThemeKartonSync />
          {children}
        </KartonProvider>
      </div>
    </ThemeProvider>
  );
}
