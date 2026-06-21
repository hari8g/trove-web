import fs from 'fs/promises';
import path from 'path';
import { glob } from 'glob';
import { v4 as uuidv4 } from 'uuid';
import type { FileTreeNode, GitStatusEntry, SearchResult } from '@trove/shared-types';
import type { KartonService } from './karton-service.js';

export class FileSystemService {
  private kartonService: KartonService;

  constructor(opts: { kartonService: KartonService }) {
    this.kartonService = opts.kartonService;
  }

  async mountWorkspace(rootPath: string, agentId?: string): Promise<string> {
    const normalized = path.resolve(rootPath);
    const existing = this.kartonService.state.workspaceMounts.find(
      (m) => m.rootPath === normalized,
    );
    const key = existing?.key ?? uuidv4();
    const nodes = await this.listDirectory(normalized);

    this.kartonService.setState((draft) => {
      if (!existing) {
        draft.workspaceMounts.push({
          key,
          rootPath: normalized,
          displayName: path.basename(normalized) || normalized,
        });
      }
      draft.fileTree[key] = nodes;

      if (agentId && draft.agents[agentId]) {
        const agent = draft.agents[agentId];
        if (!agent.mountedWorkspacePaths.includes(normalized)) {
          agent.mountedWorkspacePaths.push(normalized);
        }
      }
    });

    return key;
  }

  async refreshWorkspaceTree(mountKey: string): Promise<void> {
    const mount = this.kartonService.state.workspaceMounts.find((m) => m.key === mountKey);
    if (!mount) return;

    const nodes = await this.listDirectory(mount.rootPath);
    this.kartonService.setState((draft) => {
      draft.fileTree[mountKey] = nodes;
    });
  }

  unmountWorkspace(mountKey: string, agentId?: string): void {
    this.kartonService.setState((draft) => {
      const mount = draft.workspaceMounts.find((m) => m.key === mountKey);
      draft.workspaceMounts = draft.workspaceMounts.filter((m) => m.key !== mountKey);
      delete draft.fileTree[mountKey];

      if (mount && agentId && draft.agents[agentId]) {
        draft.agents[agentId].mountedWorkspacePaths = draft.agents[
          agentId
        ].mountedWorkspacePaths.filter((p) => p !== mount.rootPath);
      }
    });
  }

  async listDirectory(dirPath: string): Promise<FileTreeNode[]> {
    let entries;
    try {
      entries = await fs.readdir(dirPath, { withFileTypes: true });
    } catch {
      return [];
    }

    const nodes: FileTreeNode[] = [];
    const dirs: FileTreeNode[] = [];
    const files: FileTreeNode[] = [];

    for (const entry of entries) {
      if (entry.name.startsWith('.') && entry.name !== '.env') continue;
      const fullPath = path.join(dirPath, entry.name);
      const node: FileTreeNode = {
        name: entry.name,
        path: fullPath,
        isDirectory: entry.isDirectory(),
      };
      if (entry.isDirectory()) {
        dirs.push(node);
      } else {
        files.push(node);
      }
    }

    dirs.sort((a, b) => a.name.localeCompare(b.name));
    files.sort((a, b) => a.name.localeCompare(b.name));
    nodes.push(...dirs, ...files);
    return nodes;
  }

  async readFile(filePath: string): Promise<string> {
    return fs.readFile(filePath, 'utf-8');
  }

  async writeFile(filePath: string, content: string): Promise<void> {
    await fs.writeFile(filePath, content, 'utf-8');
  }

  async createEntry(entryPath: string, isDirectory: boolean): Promise<void> {
    if (isDirectory) {
      await fs.mkdir(entryPath, { recursive: true });
    } else {
      await fs.writeFile(entryPath, '', 'utf-8');
    }
  }

  async deleteEntry(entryPath: string, recursive: boolean): Promise<void> {
    await fs.rm(entryPath, { recursive, force: true });
  }

  async renameEntry(oldPath: string, newPath: string): Promise<void> {
    await fs.rename(oldPath, newPath);
  }

  async getGitStatus(_workspacePath: string): Promise<GitStatusEntry[]> {
    return [];
  }

  async searchFiles(
    query: string,
    workspaceRoots: string[],
    options?: { isRegex?: boolean; includeGitignored?: boolean },
  ): Promise<SearchResult[]> {
    const results: SearchResult[] = [];
    const pattern = options?.isRegex ? query : `**/*${query}*`;

    for (const root of workspaceRoots) {
      const matches = await glob(pattern, {
        cwd: root,
        nodir: true,
        ignore: options?.includeGitignored ? undefined : ['**/node_modules/**', '**/.git/**'],
        absolute: true,
      });
      for (const match of matches.slice(0, 100)) {
        results.push({ path: match });
        if (results.length >= 100) break;
      }
    }
    return results;
  }
}
