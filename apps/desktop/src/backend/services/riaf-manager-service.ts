import { RiafService } from '@trove/riaf';
import type { KartonService } from './karton-service.js';

export class RiafManagerService {
  readonly service: RiafService;

  constructor(opts: { dbPath: string; kartonService: KartonService }) {
    this.service = new RiafService(
      opts.dbPath,
      (workspacePath, progress) => {
        opts.kartonService.setState((draft) => {
          const existing = draft.riaf[workspacePath] ?? {
            status: 'indexing' as const,
            profile: null,
            lastIndexedAt: null,
          };
          draft.riaf[workspacePath] = {
            ...existing,
            status: 'indexing',
            progress: {
              phase: progress.phase,
              percent:
                progress.totalFiles > 0
                  ? Math.round((progress.filesIndexed / progress.totalFiles) * 100)
                  : 0,
            },
          };
        });
      },
      { memoryFilePath: undefined },
    );
  }

  async indexWorkspace(rootPath: string): Promise<void> {
    await this.service.indexWorkspace(rootPath);
  }

  async searchCodebase(workspacePath: string, query: string, maxResults: number) {
    return this.service.searchCodebase(workspacePath, query, maxResults);
  }

  async searchSymbols(workspacePath: string, query: string, maxResults: number) {
    return this.service.searchSymbols(workspacePath, query, maxResults);
  }

  async getFileOutline(workspacePath: string, filePath: string) {
    return this.service.getFileOutline(workspacePath, filePath);
  }

  async getWorkspaceProfile(rootPath: string) {
    return this.service.getWorkspaceProfile(rootPath);
  }

  teardown(): void {
    this.service.teardown();
  }
}
