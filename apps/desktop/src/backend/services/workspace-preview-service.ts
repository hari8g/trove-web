import http from 'node:http';
import https from 'node:https';
import { extractPreviewUrl } from '@trove/agent-core';
import type { KartonService } from './karton-service.js';

const PROBE_TIMEOUT_MS = 4_000;

const WEB_ASSET_PATTERN =
  /\.(html?|css|scss|sass|less|jsx?|tsx?|vue|svelte|json|svg|png|jpe?g|gif|webp|woff2?|ttf|eot|ico|map)$/i;

export async function probePreviewUrl(url: string, timeoutMs = PROBE_TIMEOUT_MS): Promise<boolean> {
  const normalized = url.trim();
  if (!normalized) return false;

  try {
    const parsed = new URL(normalized);
    const lib = parsed.protocol === 'https:' ? https : http;

    return await new Promise((resolve) => {
      const req = lib.get(normalized, { timeout: timeoutMs }, (res) => {
        res.resume();
        resolve(res.statusCode !== undefined && res.statusCode < 500);
      });
      req.on('error', () => resolve(false));
      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });
    });
  } catch {
    return false;
  }
}

export class WorkspacePreviewService {
  private kartonService: KartonService;
  private activePreviewUrl: string | undefined;
  private lastOpenedUrl: string | undefined;
  private reloadTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(opts: { kartonService: KartonService }) {
    this.kartonService = opts.kartonService;
  }

  getActivePreviewUrl(): string | undefined {
    return this.activePreviewUrl;
  }

  async openPreview(url: string): Promise<boolean> {
    const normalized = url.trim();
    if (!normalized) return false;

    try {
      await this.kartonService.clientProcedures.preview.onOpen('ui-main', normalized);
      this.activePreviewUrl = normalized;
      this.lastOpenedUrl = normalized;
      return true;
    } catch {
      return false;
    }
  }

  async reloadPreview(): Promise<boolean> {
    const url = this.activePreviewUrl ?? this.lastOpenedUrl;
    if (!url) return false;

    try {
      await this.kartonService.clientProcedures.preview.onReload('ui-main');
      this.activePreviewUrl = url;
      return true;
    } catch {
      return false;
    }
  }

  async probePreviewUrl(url: string, timeoutMs?: number): Promise<boolean> {
    return probePreviewUrl(url, timeoutMs);
  }

  async tryOpenFromTerminalOutput(output: string, command?: string): Promise<boolean> {
    const url = extractPreviewUrl(output, command);
    if (!url) return false;

    if (this.activePreviewUrl === url || this.lastOpenedUrl === url) {
      return this.reloadPreview();
    }
    return this.openPreview(url);
  }

  scheduleReloadAfterWebChange(filePath: string): void {
    if (!this.activePreviewUrl) return;
    if (!WEB_ASSET_PATTERN.test(filePath)) return;

    if (this.reloadTimer) clearTimeout(this.reloadTimer);
    this.reloadTimer = setTimeout(() => {
      this.reloadTimer = null;
      void this.reloadPreview();
    }, 250);
  }
}
