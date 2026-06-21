import { describe, expect, it, vi } from 'vitest';
import { AgentDeliveryService } from '../agent-delivery.js';

function mockPreview(overrides?: Partial<{
  probePreviewUrl: ReturnType<typeof vi.fn>;
  openPreview: ReturnType<typeof vi.fn>;
  tryOpenFromTerminalOutput: ReturnType<typeof vi.fn>;
  getActivePreviewUrl: ReturnType<typeof vi.fn>;
}>) {
  return {
    probePreviewUrl: vi.fn().mockResolvedValue(true),
    openPreview: vi.fn().mockResolvedValue(true),
    tryOpenFromTerminalOutput: vi.fn().mockResolvedValue(false),
    getActivePreviewUrl: vi.fn().mockReturnValue(undefined),
    ...overrides,
  };
}

describe('AgentDeliveryService', () => {
  it('detects dev server URL from live terminal output', () => {
    const onChange = vi.fn();
    const service = new AgentDeliveryService({ onChange });

    service.handleLiveTerminalOutput(
      'thread-1',
      'npm run dev',
      'Server running at http://localhost:5173\n',
    );

    const delivery = service.getDelivery('thread-1');
    expect(delivery?.status).toBe('server_running');
    expect(delivery?.previewUrl).toBe('http://localhost:5173');
    expect(onChange).toHaveBeenCalled();
  });

  it('records build success after npm install', async () => {
    const service = new AgentDeliveryService();

    await service.handleTerminalToolResult(
      'thread-2',
      'run_command',
      { command: 'npm install', cwd: null, terminalId: 't1' },
      {
        result: 'added 42 packages\n',
        resolveReason: { type: 'done', exitCode: 0 },
      },
    );

    expect(service.getDelivery('thread-2')?.status).toBe('build_succeeded');
    expect(service.getDelivery('thread-2')?.buildLabel).toContain('npm install');
  });

  it('attaches pending diffs and next steps at end of run', () => {
    const service = new AgentDeliveryService();
    service.setPendingDiffs('thread-3', 2, ['/proj/a.ts', '/proj/b.ts']);
    service.finalizeDelivery('thread-3');

    const next = service.getNextStepsMessage('thread-3');
    expect(next).toContain('Review edits');
    expect(next).toContain('2 pending');
  });

  it('opens preview when URL is reachable via ensurePreviewLive', async () => {
    const openPreview = vi.fn().mockResolvedValue(true);
    const probePreviewUrl = vi.fn().mockResolvedValue(true);
    const service = new AgentDeliveryService({
      preview: mockPreview({ openPreview, probePreviewUrl }),
    });

    service.handleLiveTerminalOutput(
      'thread-4',
      'npm run dev',
      'Server running at http://localhost:3000\n',
    );

    const result = await service.ensurePreviewLive('thread-4');
    expect(result.opened).toBe(true);
    expect(openPreview).toHaveBeenCalledWith('http://localhost:3000');
    expect(service.getDelivery('thread-4')?.previewOpenedInEditor).toBe(true);
  });

  it('restarts dev server when preview URL is unreachable', async () => {
    const probePreviewUrl = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const runPersistentCommand = vi.fn().mockResolvedValue(undefined);
    const openPreview = vi.fn().mockResolvedValue(true);

    const service = new AgentDeliveryService({
      preview: mockPreview({ probePreviewUrl, openPreview }),
      terminal: {
        persistentTerminalExists: vi.fn().mockReturnValue(true),
        listPersistentTerminalIds: vi.fn().mockReturnValue(['term-1']),
        createPersistentTerminal: vi.fn().mockResolvedValue('term-new'),
        runPersistentCommand,
      },
    });

    await service.handleTerminalToolResult(
      'thread-5',
      'run_persistent_command',
      { command: 'npm run dev', cwd: null, persistentTerminalId: 'term-1' },
      {
        result: 'compiling...\n',
        resolveReason: { type: 'timeout', reason: 'snapshot' },
        autoPersistentTerminalId: 'term-1',
      },
    );
    service.handleLiveTerminalOutput(
      'thread-5',
      'npm run dev',
      'Server running at http://localhost:4000\n',
    );

    const result = await service.ensurePreviewLive('thread-5');
    expect(result.restartedServer).toBe(true);
    expect(runPersistentCommand).toHaveBeenCalledWith('term-1', 'npm run dev');
    expect(result.opened).toBe(true);
  });
});
