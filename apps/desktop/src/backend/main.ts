import { app, shell } from 'electron';
import path from 'path';
import type { ModelSelection, StagingSelection } from '@trove/shared-types';
import { buildNativeMacOSMenu } from './services/app-menu-service.js';
import { AgentManagerService } from './services/agent-manager-service.js';
import { FileSystemService } from './services/file-system-service.js';
import { KartonService } from './services/karton-service.js';
import { LLMGatewayService } from './services/llm-gateway-service.js';
import { RiafManagerService } from './services/riaf-manager-service.js';
import { SettingsService } from './services/settings-service.js';
import { TerminalService } from './services/terminal-service.js';
import { WindowService } from './services/window-service.js';
import { WorkspacePreviewService } from './services/workspace-preview-service.js';

export async function main(): Promise<void> {
  const kartonService = new KartonService();

  const settingsService = await SettingsService.create(
    path.join(app.getPath('userData'), 'settings.json'),
    kartonService,
  );

  const llmGatewayService = new LLMGatewayService();

  const riafManagerService = new RiafManagerService({
    dbPath: path.join(app.getPath('userData'), 'riaf.db'),
    kartonService,
  });

  const terminalService = new TerminalService({ kartonService });

  const previewService = new WorkspacePreviewService({ kartonService });

  const agentManagerService = new AgentManagerService({
    llmGatewayService,
    riafManagerService,
    terminalService,
    settingsService,
    kartonService,
    previewService,
  });
  agentManagerService.onSettingsUpdated(settingsService.agentSettings);

  const fileSystemService = new FileSystemService({ kartonService });

  let windowService!: WindowService;

  // Agent procedures
  kartonService.registerProcedureHandler('agent.create', async (_cid, opts) => {
    const agentId = agentManagerService.createAgent(opts as { workspacePaths: string[] });
    return { agentId };
  });

  kartonService.registerProcedureHandler('agent.delete', async (_cid, agentId) => {
    agentManagerService.deleteAgent(agentId as string);
  });

  kartonService.registerProcedureHandler('agent.select', async (_cid, agentId) => {
    agentManagerService.selectAgent(agentId as string);
  });

  kartonService.registerProcedureHandler('agent.setMode', async (_cid, agentId, mode) => {
    agentManagerService.setAgentMode(agentId as string, mode as 'agent' | 'gather' | 'normal');
  });

  kartonService.registerProcedureHandler('agent.setModel', async (_cid, agentId, selection) => {
    agentManagerService.setAgentModel(agentId as string, selection as ModelSelection);
  });

  kartonService.registerProcedureHandler(
    'agent.sendMessage',
    async (_cid, agentId, content, selections) => {
      // Return immediately — agent runs can take minutes (LLM + tools). Karton RPC
      // times out after 30s and surfaces "Connection lost" if we await here.
      void agentManagerService.sendMessage(
        agentId as string,
        content as string,
        selections as StagingSelection[] | undefined,
      ).catch((err) => {
        console.error('[agent.sendMessage]', err);
      });
    },
  );

  kartonService.registerProcedureHandler('agent.cancelRun', async (_cid, agentId) => {
    agentManagerService.cancelAgent(agentId as string);
  });

  kartonService.registerProcedureHandler('agent.ensurePreviewLive', async (_cid, agentId) => {
    return agentManagerService.ensurePreviewLive(agentId as string);
  });

  kartonService.registerProcedureHandler('agent.clearDeliveryPendingDiffs', async (_cid, agentId) => {
    agentManagerService.clearDeliveryPendingDiffs(agentId as string);
  });

  kartonService.registerProcedureHandler('agent.approveAction', async (_cid, agentId, toolId) => {
    agentManagerService.resolveApproval(agentId as string, toolId as string, 'approved');
  });

  kartonService.registerProcedureHandler('agent.rejectAction', async (_cid, agentId, toolId) => {
    agentManagerService.resolveApproval(agentId as string, toolId as string, 'rejected');
  });

  kartonService.registerProcedureHandler(
    'agent.rewindToCheckpoint',
    async (_cid, agentId, checkpointIdx) => {
      await agentManagerService.rewindToCheckpoint(agentId as string, checkpointIdx as number);
    },
  );

  // File system procedures
  kartonService.registerProcedureHandler('fileSystem.listDirectory', async (_cid, dirPath) => {
    return fileSystemService.listDirectory(dirPath as string);
  });

  kartonService.registerProcedureHandler('fileSystem.readFile', async (_cid, filePath) => {
    return fileSystemService.readFile(filePath as string);
  });

  kartonService.registerProcedureHandler(
    'fileSystem.writeFile',
    async (_cid, filePath, content) => {
      return fileSystemService.writeFile(filePath as string, content as string);
    },
  );

  kartonService.registerProcedureHandler(
    'fileSystem.searchFiles',
    async (_cid, query, roots, opts) => {
      return fileSystemService.searchFiles(
        query as string,
        roots as string[],
        opts as { isRegex?: boolean; includeGitignored?: boolean } | undefined,
      );
    },
  );

  kartonService.registerProcedureHandler(
    'fileSystem.createEntry',
    async (_cid, entryPath, isDirectory) => {
      return fileSystemService.createEntry(entryPath as string, isDirectory as boolean);
    },
  );

  kartonService.registerProcedureHandler(
    'fileSystem.deleteEntry',
    async (_cid, entryPath, recursive) => {
      return fileSystemService.deleteEntry(entryPath as string, recursive as boolean);
    },
  );

  kartonService.registerProcedureHandler(
    'fileSystem.renameEntry',
    async (_cid, oldPath, newPath) => {
      return fileSystemService.renameEntry(oldPath as string, newPath as string);
    },
  );

  kartonService.registerProcedureHandler('fileSystem.getGitStatus', async (_cid, workspacePath) => {
    return fileSystemService.getGitStatus(workspacePath as string);
  });

  kartonService.registerProcedureHandler('fileSystem.openInFinder', async (_cid, entryPath) => {
    await shell.showItemInFolder(entryPath as string);
  });

  // RIAF procedures
  kartonService.registerProcedureHandler('riaf.indexWorkspace', async (_cid, rootPath) => {
    const root = rootPath as string;
    await riafManagerService.indexWorkspace(root);
    const profile = await riafManagerService.getWorkspaceProfile(root);
    kartonService.setState((draft) => {
      draft.riaf[root] = {
        status: 'ready',
        profile,
        lastIndexedAt: Date.now(),
      };
    });
  });

  kartonService.registerProcedureHandler(
    'riaf.searchCodebase',
    async (_cid, workspacePath, query, maxResults) => {
      return riafManagerService.searchCodebase(
        workspacePath as string,
        query as string,
        maxResults as number,
      );
    },
  );

  kartonService.registerProcedureHandler(
    'riaf.searchSymbols',
    async (_cid, workspacePath, query, maxResults) => {
      return riafManagerService.searchSymbols(
        workspacePath as string,
        query as string,
        maxResults as number,
      );
    },
  );

  kartonService.registerProcedureHandler('riaf.getFileOutline', async (_cid, filePath) => {
    const workspacePath = path.dirname(filePath as string);
    return riafManagerService.getFileOutline(workspacePath, filePath as string);
  });

  kartonService.registerProcedureHandler('riaf.getWorkspaceProfile', async (_cid, rootPath) => {
    return riafManagerService.getWorkspaceProfile(rootPath as string);
  });

  // Terminal procedures
  kartonService.registerProcedureHandler('terminal.create', async (_cid, opts) => {
    return terminalService.create(opts as { cwd?: string; agentId?: string });
  });

  kartonService.registerProcedureHandler('terminal.write', async (_cid, terminalId, data) => {
    terminalService.write(terminalId as string, data as string);
  });

  kartonService.registerProcedureHandler(
    'terminal.resize',
    async (_cid, terminalId, cols, rows) => {
      terminalService.resize(terminalId as string, cols as number, rows as number);
    },
  );

  kartonService.registerProcedureHandler('terminal.kill', async (_cid, terminalId) => {
    terminalService.kill(terminalId as string);
  });

  // Settings procedures
  kartonService.registerProcedureHandler('settings.get', async () => {
    return settingsService.webSettings;
  });

  kartonService.registerProcedureHandler('settings.update', async (_cid, partial) => {
    await settingsService.update(partial as Partial<typeof settingsService.webSettings>);
    agentManagerService.onSettingsUpdated(settingsService.agentSettings);
  });

  kartonService.registerProcedureHandler(
    'settings.getAvailableModels',
    async (_cid, providerName) => {
      return llmGatewayService.listModels(
        providerName as Parameters<typeof llmGatewayService.listModels>[0],
        settingsService.webSettings.settingsOfProvider,
      );
    },
  );

  kartonService.registerProcedureHandler(
    'settings.testProviderConnection',
    async (_cid, providerName) => {
      try {
        const models = await llmGatewayService.listModels(
          providerName as Parameters<typeof llmGatewayService.listModels>[0],
          settingsService.webSettings.settingsOfProvider,
        );
        return { ok: models.length >= 0 };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
  );

  // Workspace procedures
  kartonService.registerProcedureHandler('workspace.openPicker', async () => {
    const picked = await windowService.openFolderPicker();
    if (picked) {
      const agentId = agentManagerService.ensureAgentForWorkspace([picked]);
      await fileSystemService.mountWorkspace(picked, agentId);
    }
    return picked;
  });

  kartonService.registerProcedureHandler('workspace.refreshTree', async (_cid, mountKey) => {
    await fileSystemService.refreshWorkspaceTree(mountKey as string);
  });

  kartonService.registerProcedureHandler('agent.mountWorkspace', async (_cid, agentId, rootPath) => {
    agentManagerService.mountWorkspaceOnAgent(agentId as string, rootPath as string);
    const key = await fileSystemService.mountWorkspace(rootPath as string, agentId as string);
    return { key };
  });

  kartonService.registerProcedureHandler('agent.unmountWorkspace', async (_cid, agentId, key) => {
    fileSystemService.unmountWorkspace(key as string, agentId as string);
  });

  kartonService.registerProcedureHandler('workspace.getRecentWorkspaces', async () => {
    return [];
  });

  windowService = await WindowService.create({ kartonService });

  buildNativeMacOSMenu({
    onNewAgent: () => {
      const mountPaths = kartonService.state.workspaceMounts.map((m) => m.rootPath);
      agentManagerService.createAgent({ workspacePaths: mountPaths });
    },
    onOpenFolder: () => {
      void (async () => {
        const picked = await windowService.openFolderPicker();
        if (picked) {
          const agentId = agentManagerService.ensureAgentForWorkspace([picked]);
          await fileSystemService.mountWorkspace(picked, agentId);
        }
      })();
    },
    onOpenSettings: () => windowService.sendMenuAction('open-settings'),
    onAnalyseRepository: () => {
      void (async () => {
        const root =
          kartonService.state.workspaceMounts[0]?.rootPath ??
          Object.values(kartonService.state.agents)[0]?.mountedWorkspacePaths[0];
        if (!root) return;
        await riafManagerService.indexWorkspace(root);
        const profile = await riafManagerService.getWorkspaceProfile(root);
        kartonService.setState((draft) => {
          draft.riaf[root] = {
            status: 'ready',
            profile,
            lastIndexedAt: Date.now(),
          };
        });
      })();
    },
    onCancelRun: () => {
      const activeId = kartonService.state.activeAgentId;
      if (activeId) agentManagerService.cancelAgent(activeId);
    },
    onSave: () => windowService.sendMenuAction('save-file'),
    getWindow: () => windowService.getBrowserWindow(),
  });

  app.on('will-quit', async (event) => {
    event.preventDefault();
    await Promise.all([terminalService.teardown(), riafManagerService.teardown()]);
    await kartonService.teardown();
    app.exit(0);
  });
}
