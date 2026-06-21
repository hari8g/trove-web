import { createRoot } from 'react-dom/client';
import { StrictMode } from 'react';
import { App } from './app';
import { AppErrorBoundary } from './components/app-error-boundary';
import './lib/monaco-setup';
import './tailwind.css';

const container = document.getElementById('root');
if (!container) {
  throw new Error('Root element #root not found');
}

createRoot(container).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>,
);
