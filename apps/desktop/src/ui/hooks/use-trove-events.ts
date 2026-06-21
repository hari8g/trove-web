import { useEffect } from 'react';
import {
  TROVE_EVENTS,
  type TroveLlmErrorDetail,
  type TroveLlmFinalDetail,
  type TroveLlmTextDetail,
  type TroveFileChangedDetail,
  type TrovePreviewOpenDetail,
  type TroveTerminalDataDetail,
  type TroveTerminalExitDetail,
  type TroveToolCallDetail,
} from '../lib/trove-events';

type Handler<T> = (detail: T) => void;

/** Subscribe to backend-pushed LLM / terminal events (Phase 10+ streaming UI). */
export function useTroveEventListeners(opts: {
  onLlmText?: Handler<TroveLlmTextDetail>;
  onLlmFinal?: Handler<TroveLlmFinalDetail>;
  onLlmError?: Handler<TroveLlmErrorDetail>;
  onToolCall?: Handler<TroveToolCallDetail>;
  onFileChanged?: Handler<TroveFileChangedDetail>;
  onPreviewOpen?: Handler<TrovePreviewOpenDetail>;
  onPreviewReload?: () => void;
  onTerminalData?: Handler<TroveTerminalDataDetail>;
  onTerminalExit?: Handler<TroveTerminalExitDetail>;
}): void {
  useEffect(() => {
    const wrap =
      <T,>(handler: Handler<T> | undefined) =>
      (event: Event) => {
        if (handler) handler((event as CustomEvent<T>).detail);
      };

    const listeners: [string, (e: Event) => void][] = [];
    const add = <T,>(name: string, handler: Handler<T> | undefined) => {
      if (!handler) return;
      const fn = wrap(handler);
      window.addEventListener(name, fn);
      listeners.push([name, fn]);
    };

    add(TROVE_EVENTS.llmText, opts.onLlmText);
    add(TROVE_EVENTS.llmFinal, opts.onLlmFinal);
    add(TROVE_EVENTS.llmError, opts.onLlmError);
    add(TROVE_EVENTS.toolCall, opts.onToolCall);
    add(TROVE_EVENTS.fileChanged, opts.onFileChanged);
    add(TROVE_EVENTS.previewOpen, opts.onPreviewOpen);
    if (opts.onPreviewReload) {
      const fn = () => opts.onPreviewReload?.();
      window.addEventListener(TROVE_EVENTS.previewReload, fn);
      listeners.push([TROVE_EVENTS.previewReload, fn]);
    }
    add(TROVE_EVENTS.terminalData, opts.onTerminalData);
    add(TROVE_EVENTS.terminalExit, opts.onTerminalExit);

    return () => {
      for (const [name, fn] of listeners) {
        window.removeEventListener(name, fn);
      }
    };
  }, [
    opts.onLlmText,
    opts.onLlmFinal,
    opts.onLlmError,
    opts.onToolCall,
    opts.onFileChanged,
    opts.onPreviewOpen,
    opts.onPreviewReload,
    opts.onTerminalData,
    opts.onTerminalExit,
  ]);
}
