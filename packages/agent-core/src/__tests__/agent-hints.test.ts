import { describe, expect, it } from 'vitest';
import {
  buildEditCompletionHint,
  createEditCompletionTracker,
  markFailedEditAttempt,
  needsEditCompletion,
} from '../agent-edit-completion-hints.js';
import { buildLargeFileEditHint, buildRepeatEditHint, trackFileEdit } from '../agent-edit-hints.js';
import {
  buildExplorationBudgetHint,
  buildRepeatReadHint,
  createReadOnlyCallCounts,
  trackReadOnlyCall,
} from '../agent-read-hints.js';
import { DEFAULT_MAX_READONLY_CALLS } from '../agent-loop-limits.js';
import type { WorkspaceProfile } from '@trove/shared-types';
import {
  buildSandboxVerificationHint,
  createSandboxVerificationTracker,
  isLocalhostCurlCommand,
  isSandboxVerificationCommand,
  markSandboxCodeChange,
  markSandboxVerified,
  needsSandboxVerification,
} from '../agent-verification-hints.js';

describe('agentEditCompletionHints', () => {
  it('needsEditCompletion waits for exploration before nudging', () => {
    const tracker = createEditCompletionTracker();
    const fileEditCounts = new Map<string, number>();
    const base = {
      tracker,
      fileEditCounts,
      userMessage: 'update the css styling',
      chatMode: 'agent' as const,
    };
    expect(needsEditCompletion({ ...base, readOnlyCallCount: 1 })).toBe(false);
    expect(needsEditCompletion({ ...base, readOnlyCallCount: 2 })).toBe(false);
    expect(needsEditCompletion({ ...base, readOnlyCallCount: 3 })).toBe(true);
  });

  it('needsEditCompletion stops after repeated edit failures', () => {
    const tracker = createEditCompletionTracker();
    markFailedEditAttempt(tracker);
    markFailedEditAttempt(tracker);
    expect(
      needsEditCompletion({
        tracker,
        fileEditCounts: new Map(),
        readOnlyCallCount: 5,
        userMessage: 'edit style.css',
        chatMode: 'agent',
      }),
    ).toBe(false);
  });

  it('buildEditCompletionHint mentions rewrite for truncated edits', () => {
    const hint = buildEditCompletionHint({ interruptedEditTool: false, truncatedEditTool: true });
    expect(hint).toContain('rewrite_file');
  });
});

describe('agentEditHints', () => {
  it('buildRepeatEditHint is empty until threshold', () => {
    const counts = new Map<string, number>();
    expect(buildRepeatEditHint(counts)).toBe('');
    trackFileEdit(counts, 'edit_file', { path: '/proj/style.css' });
    expect(buildRepeatEditHint(counts)).toBe('');
    trackFileEdit(counts, 'edit_file', { path: '/proj/style.css' });
    const hint = buildRepeatEditHint(counts);
    expect(hint).toContain('style.css');
    expect(hint).toContain('edit_file');
  });

  it('buildLargeFileEditHint warns on large reads', () => {
    const fileReads = new Map([['/proj/style.css', { count: 1, ranges: ['full file'], totalFileLen: 8000 }]]);
    const hint = buildLargeFileEditHint(fileReads);
    expect(hint).toContain('style.css');
    expect(hint).toContain('rewrite_file');
    expect(buildLargeFileEditHint(new Map())).toBe('');
  });
});

describe('agentReadHints', () => {
  it('buildRepeatReadHint is empty until threshold', () => {
    const counts = createReadOnlyCallCounts();
    expect(buildRepeatReadHint(counts)).toBe('');
    trackReadOnlyCall(counts, 'read_file', { path: '/proj/a.ts' });
    expect(buildRepeatReadHint(counts)).toBe('');
    trackReadOnlyCall(counts, 'read_file', { path: '/proj/a.ts' });
    const hint = buildRepeatReadHint(counts);
    expect(hint).toContain('read_file');
    expect(hint).toContain('already ran');
  });

  it('buildExplorationBudgetHint appears at budget', () => {
    const counts = createReadOnlyCallCounts();
    for (let i = 0; i < DEFAULT_MAX_READONLY_CALLS - 1; i++) {
      trackReadOnlyCall(counts, 'search_codebase', { query: `q${i}` });
    }
    expect(buildExplorationBudgetHint(counts)).toBe('');
    trackReadOnlyCall(counts, 'search_codebase', { query: 'final' });
    const hint = buildExplorationBudgetHint(counts);
    expect(hint).toContain(String(DEFAULT_MAX_READONLY_CALLS));
    expect(hint).toContain('Stop exploring');
  });
});

describe('agentVerificationHints', () => {
  it('needsSandboxVerification when edits exist but no terminal verification', () => {
    const tracker = createSandboxVerificationTracker();
    const fileEditCounts = new Map<string, number>();
    const webProfile = {
      testCommands: [{ command: 'npm test', purpose: 'test', confidence: 'high' }],
      buildCommands: [{ command: 'npm start', purpose: 'start', confidence: 'high' }],
    } as unknown as WorkspaceProfile;
    expect(needsSandboxVerification(tracker, fileEditCounts, webProfile)).toBe(false);

    markSandboxCodeChange(tracker);
    expect(needsSandboxVerification(tracker, fileEditCounts, webProfile)).toBe(true);
    expect(needsSandboxVerification(tracker, fileEditCounts, null)).toBe(false);

    markSandboxVerified(tracker, 'curl http://localhost:3000', 'ok', { type: 'done', exitCode: 0 });
    expect(needsSandboxVerification(tracker, fileEditCounts, webProfile)).toBe(false);
  });

  it('isSandboxVerificationCommand recognizes build, test, dev server, and curl', () => {
    expect(isSandboxVerificationCommand('npm test')).toBe(true);
    expect(isSandboxVerificationCommand('npm run build')).toBe(true);
    expect(isSandboxVerificationCommand('npm run start')).toBe(true);
    expect(isLocalhostCurlCommand('curl http://localhost:3000')).toBe(true);
    expect(isSandboxVerificationCommand('npm install')).toBe(false);
  });

  it('buildSandboxVerificationHint includes mandatory verification language', () => {
    const hint = buildSandboxVerificationHint(null);
    expect(hint).toContain('SANDBOX VERIFICATION REQUIRED');
    expect(hint).toContain('run_command');
  });
});
