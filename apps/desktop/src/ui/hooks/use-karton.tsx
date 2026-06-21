import {
  createKartonReactClient,
  useComparingSelector,
} from '@trove/karton/react/client';
import { ElectronClientTransport, type MessagePortProxy } from '@trove/karton/client';
import {
  defaultTroveWebState,
  type TroveWebContract,
  type TroveWebServerProcedures,
} from '@trove/shared-types';
import type { ReactNode } from 'react';
import type { ProcedureSelector } from '@trove/karton/react/client';
import { TROVE_EVENTS } from '../lib/trove-events';

type ServerProcedures = TroveWebServerProcedures;
type ProcedureSelectorFn = <R>(
  selector?: ProcedureSelector<TroveWebContract, R>,
) => R;

declare global {
  interface Window {
    electron: {
      karton: { portProxy: MessagePortProxy };
      platform: string;
      getAppVersion: () => string;
      onMenuAction?: (handler: (action: string) => void) => () => void;
    };
  }
}

export function isElectron(): boolean {
  return typeof window !== 'undefined' && Boolean(window.electron?.karton?.portProxy);
}

type KartonReact = ReturnType<typeof createKartonReactClient<TroveWebContract>>;

let kartonReact: KartonReact | null = null;

if (import.meta.hot) {
  const hotData = import.meta.hot.data as { kartonReact?: KartonReact };
  if (hotData.kartonReact) {
    kartonReact = hotData.kartonReact;
  }
  import.meta.hot.dispose((data) => {
    if (kartonReact) {
      (data as { kartonReact?: KartonReact }).kartonReact = kartonReact;
    }
  });
}

function getKartonReact(): KartonReact {
  if (!isElectron()) {
    throw new Error('Karton is only available inside the Electron shell');
  }
  if (!kartonReact) {
    kartonReact = createKartonReactClient<TroveWebContract>({
      transport: new ElectronClientTransport({
        messagePort: window.electron.karton.portProxy,
      }),
      procedures: {
        llm: {
          onText: async (agentId, requestId, text) => {
            window.dispatchEvent(
              new CustomEvent(TROVE_EVENTS.llmText, {
                detail: { agentId, requestId, text },
              }),
            );
          },
          onToolCall: async (agentId, requestId, toolName, toolId, params) => {
            window.dispatchEvent(
              new CustomEvent(TROVE_EVENTS.toolCall, {
                detail: { agentId, requestId, toolName, toolId, params },
              }),
            );
          },
          onFinalMessage: async (agentId, requestId) => {
            window.dispatchEvent(
              new CustomEvent(TROVE_EVENTS.llmFinal, { detail: { agentId, requestId } }),
            );
          },
          onError: async (agentId, requestId, error) => {
            window.dispatchEvent(
              new CustomEvent(TROVE_EVENTS.llmError, { detail: { agentId, requestId, error } }),
            );
          },
        },
        terminal: {
          onData: async (terminalId, data) => {
            window.dispatchEvent(
              new CustomEvent(TROVE_EVENTS.terminalData, { detail: { terminalId, data } }),
            );
          },
          onExit: async (terminalId, code) => {
            window.dispatchEvent(
              new CustomEvent(TROVE_EVENTS.terminalExit, { detail: { terminalId, code } }),
            );
          },
        },
        fileSystem: {
          onFileChanged: async (filePath, changeType) => {
            window.dispatchEvent(
              new CustomEvent(TROVE_EVENTS.fileChanged, {
                detail: { filePath, changeType },
              }),
            );
          },
        },
        preview: {
          onOpen: async (url) => {
            window.dispatchEvent(
              new CustomEvent(TROVE_EVENTS.previewOpen, { detail: { url } }),
            );
          },
          onReload: async () => {
            window.dispatchEvent(new CustomEvent(TROVE_EVENTS.previewReload));
          },
        },
      },
      fallbackState: defaultTroveWebState,
    });
  }
  return kartonReact;
}

const KartonProviderInner = ({ children }: { children: ReactNode }) => {
  const Provider = getKartonReact()[0];
  return <Provider>{children}</Provider>;
};

export function KartonProvider({ children }: { children: ReactNode }) {
  return <KartonProviderInner>{children}</KartonProviderInner>;
}

export function useKartonState<R>(selector: (state: TroveWebContract['state']) => R): R {
  return getKartonReact()[1](selector);
}

export function useKartonProcedure<R = ServerProcedures>(
  selector?: ProcedureSelector<TroveWebContract, R>,
): R {
  const hook = getKartonReact()[2] as ProcedureSelectorFn;
  return hook(selector);
}

export function useKartonConnected(): boolean {
  return getKartonReact()[3]();
}

export { useComparingSelector };
