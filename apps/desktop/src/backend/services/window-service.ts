import { BrowserWindow, dialog, ipcMain } from 'electron';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import type { KartonService } from './karton-service.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const isDev = process.env.NODE_ENV === 'development';

/** Register once — preload posts the port as soon as the page loads. */
function ensureKartonConnectHandler(kartonService: KartonService): void {
  if (ipcMain.listenerCount('karton-connect') > 0) return;

  ipcMain.on('karton-connect', (event, connectionId: string) => {
    if (connectionId === 'ui-main' && event.ports[0]) {
      kartonService.setTransportPort(event.ports[0]);
    }
  });
}

export class WindowService {
  private window: BrowserWindow;
  private kartonService: KartonService;

  private constructor(window: BrowserWindow, kartonService: KartonService) {
    this.window = window;
    this.kartonService = kartonService;
  }

  static async create(opts: { kartonService: KartonService }): Promise<WindowService> {
    // Must be registered before loadURL — preload sends the port on first paint.
    ensureKartonConnectHandler(opts.kartonService);

    const preloadPath = path.join(__dirname, '../../preload/index.js');

    const window = new BrowserWindow({
      width: 1600,
      height: 1000,
      minWidth: 900,
      minHeight: 600,
      titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
      trafficLightPosition: { x: 14, y: 14 },
      backgroundColor: '#0f0f0f',
      // In dev, show immediately — `ready-to-show` is unreliable with Vite HMR.
      show: isDev,
      webPreferences: {
        preload: preloadPath,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: false,
      },
    });

    const revealWindow = () => {
      if (!window.isDestroyed() && !window.isVisible()) {
        window.show();
        window.focus();
      }
    };

    window.webContents.on('console-message', (_event, level, message, _line, sourceId) => {
      if (level >= 2) {
        console.error(`[renderer] ${message} (${sourceId})`);
      }
    });

    window.webContents.on('did-fail-load', (_event, errorCode, errorDescription, url) => {
      console.error(
        `[WindowService] Failed to load ${url}: ${errorDescription} (${errorCode}). ` +
          'Start the UI dev server first: pnpm dev:desktop',
      );
      revealWindow();
    });

    if (isDev) {
      try {
        await window.loadURL('http://localhost:5173');
      } catch {
        console.error(
          '[WindowService] Vite is not running at http://localhost:5173. ' +
            'Use `pnpm dev` (starts everything) or run `pnpm dev:desktop` in another terminal, then reload the window.',
        );
        revealWindow();
      }

      if (process.env.TROVE_OPEN_DEVTOOLS === '1') {
        window.webContents.openDevTools({ mode: 'right' });
      }
    } else {
      await window.loadFile(path.join(__dirname, '../../renderer/index.html'));
    }

    window.once('ready-to-show', revealWindow);
    window.webContents.once('did-finish-load', revealWindow);

    const service = new WindowService(window, opts.kartonService);
    service.setupAppIPC();
    return service;
  }

  private setupAppIPC(): void {
    if (ipcMain.listenerCount('app-version') > 0) return;

    ipcMain.on('app-version', (event) => {
      const pkg = require('../../../package.json') as { version: string };
      event.returnValue = pkg.version;
    });
  }

  sendMenuAction(action: string): void {
    if (this.window.isDestroyed()) return;
    this.window.webContents.send('app:menu-action', action);
  }

  async openFolderPicker(): Promise<string | null> {
    const result = await dialog.showOpenDialog(this.window, {
      properties: ['openDirectory'],
      title: 'Select Workspace Folder',
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0] ?? null;
  }

  getBrowserWindow(): BrowserWindow {
    return this.window;
  }
}
