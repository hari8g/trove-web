import { contextBridge, ipcRenderer } from 'electron';
import type { MessagePortProxy } from '@trove/karton/client';
import type { KartonMessage } from '@trove/karton/shared';

const RECONNECT = { MAX: 10, BASE: 1000, MAX_DELAY: 30000 };
let attempts = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let reconnecting = false;
let currentHandler: ((msg: KartonMessage) => void) | null = null;
let currentPort: globalThis.MessagePort;
/** Messages that arrive before the renderer calls setOnMessage (initial state sync). */
const pendingMessages: KartonMessage[] = [];
/** Last full state sync — replayed after Vite HMR recreates the Karton client. */
let lastStateSyncMessage: KartonMessage | null = null;
let serverHasSynced = false;

function rememberStateSync(message: KartonMessage) {
  if (message?.type === 'state_sync') {
    lastStateSyncMessage = message;
    serverHasSynced = true;
  }
}

function deliverMessage(message: KartonMessage) {
  if (!message) return;
  rememberStateSync(message);
  if (currentHandler) {
    currentHandler(message);
  } else {
    pendingMessages.push(message);
  }
}

function flushPendingMessages() {
  if (!currentHandler || pendingMessages.length === 0) return;
  for (const message of pendingMessages) {
    currentHandler(message);
  }
  pendingMessages.length = 0;
}

function dispatchReconnect(type: 'reconnecting' | 'reconnected' | 'failed', attempt?: number) {
  window.dispatchEvent(
    new CustomEvent('karton-reconnect', { detail: { type, attempt } }),
  );
}

function setupPort(port: globalThis.MessagePort) {
  port.onmessageerror = () => reconnect();
  port.onmessage = (e: MessageEvent) => deliverMessage(e.data as KartonMessage);
}

function reconnect() {
  if (reconnecting || attempts >= RECONNECT.MAX) {
    if (attempts >= RECONNECT.MAX) dispatchReconnect('failed', attempts);
    return;
  }
  reconnecting = true;
  attempts++;
  dispatchReconnect('reconnecting', attempts);
  const delay = Math.min(RECONNECT.BASE * 2 ** (attempts - 1), RECONNECT.MAX_DELAY);
  timer = setTimeout(() => {
    timer = null;
    try {
      const ch = new MessageChannel();
      ipcRenderer.postMessage('karton-connect', 'ui-main', [ch.port2]);
      currentPort = ch.port1;
      pendingMessages.length = 0;
      lastStateSyncMessage = null;
      serverHasSynced = false;
      setupPort(currentPort);
      attempts = 0;
      reconnecting = false;
      dispatchReconnect('reconnected');
    } catch {
      reconnecting = false;
      reconnect();
    }
  }, delay);
}

const ch = new MessageChannel();
currentPort = ch.port1;
setupPort(currentPort);
ipcRenderer.postMessage('karton-connect', 'ui-main', [ch.port2]);

const portProxy: MessagePortProxy = {
  isServerReady: () => serverHasSynced,
  setOnMessage: (handler: (message: KartonMessage) => void) => {
    currentHandler = handler;
    currentPort.onmessage = (e: MessageEvent) => deliverMessage(e.data as KartonMessage);
    currentPort.onmessageerror = () => reconnect();
    if (lastStateSyncMessage) {
      handler(lastStateSyncMessage);
    }
    flushPendingMessages();
  },
  postMessage: (msg: KartonMessage) => {
    try {
      currentPort.postMessage(msg);
    } catch {
      reconnect();
    }
  },
};

window.addEventListener('beforeunload', () => {
  if (timer) clearTimeout(timer);
  reconnecting = false;
  attempts = RECONNECT.MAX;
  try {
    currentPort.close();
  } catch {
    // ignore
  }
});

contextBridge.exposeInMainWorld('electron', {
  karton: { portProxy },
  platform: process.platform,
  getAppVersion: () => ipcRenderer.sendSync('app-version'),
  onMenuAction: (handler: (action: string) => void) => {
    const listener = (_event: unknown, action: string) => handler(action);
    ipcRenderer.on('app:menu-action', listener);
    return () => {
      ipcRenderer.removeListener('app:menu-action', listener);
    };
  },
});
