import { useEffect, useState } from 'react';

export type KartonReconnectState = {
  isReconnecting: boolean;
  attempt: number;
  failed: boolean;
};

/** Tracks Karton MessagePort reconnection (dispatched from preload). */
export function useKartonReconnectState(): KartonReconnectState {
  const [reconnectState, setReconnectState] = useState<KartonReconnectState>({
    isReconnecting: false,
    attempt: 0,
    failed: false,
  });

  useEffect(() => {
    const handleReconnectEvent = (event: Event) => {
      const { type, attempt = 0 } = (event as CustomEvent<{
        type: 'reconnecting' | 'reconnected' | 'failed';
        attempt?: number;
      }>).detail;

      switch (type) {
        case 'reconnecting':
          setReconnectState({ isReconnecting: true, attempt, failed: false });
          break;
        case 'reconnected':
          setReconnectState({ isReconnecting: false, attempt: 0, failed: false });
          break;
        case 'failed':
          setReconnectState({ isReconnecting: false, attempt, failed: true });
          break;
      }
    };

    window.addEventListener('karton-reconnect', handleReconnectEvent);
    return () => window.removeEventListener('karton-reconnect', handleReconnectEvent);
  }, []);

  return reconnectState;
}
