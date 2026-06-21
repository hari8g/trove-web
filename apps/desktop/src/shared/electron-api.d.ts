import type { MessagePortProxy } from '@trove/karton/client';

declare global {
  interface Window {
    electron: {
      karton: { portProxy: MessagePortProxy };
      platform: string;
      getAppVersion: () => string;
      onMenuAction: (handler: (action: string) => void) => () => void;
    };
  }
}

export {};
