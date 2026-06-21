import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '@trove/shared-types';
import {
  estimateChatHistoryTokens,
  estimateTokens,
  getProtectedTailStartIndex,
  sanitizeToolMessagePairing,
  trimChatMessagesForContextWindow,
} from '../context-window-trim.js';
import {
  buildRepeatFileReadHint,
  formatReadFileRange,
  shouldSkipDuplicateFileRead,
  trackFileRead,
} from '../file-read-dedup.js';
import {
  getEffectiveMaxReadOnlyCalls,
  getEffectiveRepoProfileMode,
  isLightAgentEnabled,
  shouldGenerateAgentPlan,
  shouldUseParallelReadBatching,
} from '../light-agent.js';
import { compactStaleToolResults, isCompactableToolName } from '../tool-result-compaction.js';
import {
  CHARS_PER_TOKEN,
  computeEffectiveOutputReserve,
  elideOldestToolResultsFirst,
  TOOL_OUTPUT_OMISSION,
} from '../wire-message-trim.js';
import { createReadOnlyCallCounts, trackReadOnlyCall } from '../agent-read-hints.js';
import { defaultGlobalSettings } from '@trove/shared-types';

const userMessage = (content: string): ChatMessage => ({
  role: 'user',
  content,
  displayContent: content,
  selections: null,
  state: { stagingSelections: [], isBeingEdited: false },
});

describe('wireMessageTrim', () => {
  it('computeEffectiveOutputReserve adds safety margin', () => {
    expect(computeEffectiveOutputReserve(4_096)).toBe(4_096 + 2_000);
    expect(computeEffectiveOutputReserve(null)).toBe(4_096 + 2_000);
  });

  it('elideOldestToolResultsFirst omits oldest tool bodies first', () => {
    const messages = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'older user turn' },
      { role: 'tool', content: 'old tool output '.repeat(100) },
      { role: 'assistant', content: 'a0' },
      { role: 'user', content: 'u1' },
      { role: 'tool', content: 'mid tool 1' },
      { role: 'tool', content: 'mid tool 2' },
      { role: 'user', content: 'u2' },
      { role: 'tool', content: 'recent tool' },
    ];
    const totalBefore = messages.reduce((sum, m) => sum + m.content.length, 0);
    const budget = totalBefore - 500;
    elideOldestToolResultsFirst(messages, budget);
    expect(messages[2]?.content).toBe(TOOL_OUTPUT_OMISSION);
    expect(messages[8]?.content).toBe('recent tool');
  });

  it('CHARS_PER_TOKEN is 4', () => {
    expect(CHARS_PER_TOKEN).toBe(4);
  });
});

describe('toolResultCompaction', () => {
  it('isCompactableToolName identifies read and search tools', () => {
    expect(isCompactableToolName('read_file')).toBe(true);
    expect(isCompactableToolName('search_codebase')).toBe(true);
    expect(isCompactableToolName('edit_file')).toBe(false);
  });

  it('compactStaleToolResults compacts old read_file results', () => {
    const messages: ChatMessage[] = [
      userMessage('first'),
      {
        role: 'tool',
        type: 'success',
        name: 'read_file',
        content: 'line1\nline2\nline3',
        id: 't1',
        rawParams: {},
        mcpServerName: undefined,
        compactable: true,
        params: { path: '/proj/foo.ts', startLine: 1, endLine: 3, pageNumber: 1 },
        result: {
          fileContents: 'line1\nline2\nline3',
          totalFileLen: 18,
          totalNumLines: 3,
          hasNextPage: false,
        },
      },
      userMessage('second'),
      userMessage('third'),
    ];

    const compacted = compactStaleToolResults(messages);
    const tool = compacted[1];
    expect(tool.role).toBe('tool');
    if (tool.role === 'tool') {
      expect(tool.content).toContain('read_file(');
      expect(tool.content).toContain('re-read if needed');
      expect(tool.content).not.toContain('line1');
    }
  });

  it('compactStaleToolResults compacts older read_file results within a single agent turn', () => {
    const filePath = '/proj/style.css';
    const bigContent = 'line\n'.repeat(200);
    const readTool = (id: string): ChatMessage => ({
      role: 'tool',
      type: 'success',
      name: 'read_file',
      content: bigContent,
      id,
      rawParams: {},
      mcpServerName: undefined,
      compactable: true,
      params: { path: filePath, startLine: 1, endLine: 200, pageNumber: 1 },
      result: {
        fileContents: bigContent,
        totalFileLen: bigContent.length,
        totalNumLines: 200,
        hasNextPage: false,
      },
    });

    const messages: ChatMessage[] = [userMessage('theme it'), readTool('t1'), readTool('t2'), readTool('t3')];
    const compacted = compactStaleToolResults(messages);
    const firstRead = compacted[1];
    const lastRead = compacted[3];
    expect(firstRead.role).toBe('tool');
    expect(lastRead.role).toBe('tool');
    if (firstRead.role === 'tool' && lastRead.role === 'tool') {
      expect(firstRead.content).not.toContain('line\nline');
      expect(lastRead.content).toContain('line\nline');
    }
  });

  it('compactStaleToolResults keeps only latest read per file in agent turn', () => {
    const contentA = 'a\n'.repeat(50);
    const contentB = 'b\n'.repeat(50);
    const messages: ChatMessage[] = [
      userMessage('fix clock'),
      {
        role: 'tool',
        type: 'success',
        name: 'read_file',
        content: contentA,
        id: 't1',
        rawParams: {},
        mcpServerName: undefined,
        compactable: true,
        params: { path: '/proj/clock.js', startLine: 1, endLine: 120, pageNumber: 1 },
        result: {
          fileContents: contentA,
          totalFileLen: contentA.length,
          totalNumLines: 50,
          hasNextPage: false,
        },
      },
      {
        role: 'tool',
        type: 'success',
        name: 'read_file',
        content: contentB,
        id: 't2',
        rawParams: {},
        mcpServerName: undefined,
        compactable: true,
        params: { path: '/proj/clock.js', startLine: 270, endLine: 380, pageNumber: 1 },
        result: {
          fileContents: contentB,
          totalFileLen: contentB.length,
          totalNumLines: 50,
          hasNextPage: false,
        },
      },
      {
        role: 'tool',
        type: 'success',
        name: 'read_file',
        content: 'export const x = 1;\n',
        id: 't3',
        rawParams: {},
        mcpServerName: undefined,
        compactable: true,
        params: { path: '/proj/other.ts', startLine: 1, endLine: 1, pageNumber: 1 },
        result: {
          fileContents: 'export const x = 1;\n',
          totalFileLen: 18,
          totalNumLines: 1,
          hasNextPage: false,
        },
      },
    ];

    const compacted = compactStaleToolResults(messages);
    const firstClock = compacted[1];
    const secondClock = compacted[2];
    expect(firstClock.role).toBe('tool');
    expect(secondClock.role).toBe('tool');
    if (firstClock.role === 'tool' && secondClock.role === 'tool') {
      expect(firstClock.content).not.toContain('a\na');
      expect(secondClock.content).toContain('b\nb');
    }
  });
});

describe('contextWindowTrim', () => {
  it('estimateTokens uses length / 4', () => {
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('abcdefgh')).toBe(2);
  });

  it('getProtectedTailStartIndex preserves last two user turns', () => {
    const messages: ChatMessage[] = [
      userMessage('a'),
      { role: 'assistant', displayContent: 'b', reasoning: '', anthropicReasoning: null },
      userMessage('c'),
      { role: 'assistant', displayContent: 'd', reasoning: '', anthropicReasoning: null },
    ];
    expect(getProtectedTailStartIndex(messages)).toBe(0);
  });

  it('trimChatMessagesForContextWindow removes oldest assistant/tool messages first', () => {
    const oldAssistant: ChatMessage = {
      role: 'assistant',
      displayContent: 'x'.repeat(4000),
      reasoning: '',
      anthropicReasoning: null,
    };
    const user1 = userMessage('first');
    const user2 = userMessage('second');
    const recentAssistant: ChatMessage = {
      role: 'assistant',
      displayContent: 'recent',
      reasoning: '',
      anthropicReasoning: null,
    };

    const chatMessages: ChatMessage[] = [oldAssistant, user1, user2, recentAssistant];
    const { messages, contextWasTrimmed } = trimChatMessagesForContextWindow({
      chatMessages,
      systemMessage: 'system',
      aiInstructions: '',
      contextWindow: 800,
    });

    expect(contextWasTrimmed).toBe(true);
    expect(messages).not.toContain(oldAssistant);
    expect(messages).toContain(user1);
    expect(messages).toContain(user2);
    expect(messages).toContain(recentAssistant);
  });

  it('trimChatMessagesForContextWindow keeps checkpoints and does not trim under budget', () => {
    const messages: ChatMessage[] = [
      {
        role: 'checkpoint',
        type: 'user_edit',
        voidFileSnapshotOfURI: {},
        userModifications: { voidFileSnapshotOfURI: {} },
      },
      userMessage('hi'),
    ];
    const result = trimChatMessagesForContextWindow({
      chatMessages: messages,
      systemMessage: 'sys',
      aiInstructions: '',
      contextWindow: 128_000,
    });
    expect(result.contextWasTrimmed).toBe(false);
    expect(result.messages).toHaveLength(2);
    expect(
      estimateChatHistoryTokens({
        chatMessages: result.messages,
        systemMessage: 'sys',
        aiInstructions: '',
      }),
    ).toBe(
      estimateChatHistoryTokens({
        chatMessages: messages,
        systemMessage: 'sys',
        aiInstructions: '',
      }),
    );
  });

  it('sanitizeToolMessagePairing removes orphaned tool messages', () => {
    const user = userMessage('hi');
    const tool: ChatMessage = {
      role: 'tool',
      type: 'success',
      name: 'read_file',
      params: { path: '/proj/a.ts', startLine: null, endLine: null, pageNumber: 1 },
      content: 'file contents',
      result: null as never,
      id: 't1',
      rawParams: {},
      mcpServerName: undefined,
    };
    const sanitized = sanitizeToolMessagePairing([user, tool]);
    expect(sanitized).toHaveLength(1);
    expect(sanitized[0]?.role).toBe('user');
  });
});

describe('fileReadDedup', () => {
  it('shouldSkipDuplicateFileRead skips only when range is fully covered', () => {
    const fileReads = new Map<string, { count: number; ranges: string[] }>();
    const filePath = '/proj/clock.js';
    trackFileRead(fileReads, filePath, 1, 120);
    const uncovered = shouldSkipDuplicateFileRead(fileReads, filePath, 270, 380);
    expect(uncovered.skip).toBe(false);

    const covered = shouldSkipDuplicateFileRead(fileReads, filePath, 50, 100);
    expect(covered.skip).toBe(true);
    expect(covered.message).toContain('range already read');
    expect(covered.message).toContain('lines 1-120');
  });

  it('trackReadOnlyCall tracks file-level reads across ranges', () => {
    const counts = createReadOnlyCallCounts();
    trackReadOnlyCall(counts, 'read_file', { path: '/proj/clock.js', startLine: '1', endLine: '120' });
    trackReadOnlyCall(counts, 'read_file', { path: '/proj/clock.js', startLine: '270', endLine: '380' });
    expect(counts.fileReads.get('/proj/clock.js')?.count).toBe(2);
    expect(counts.fileReads.get('/proj/clock.js')?.ranges).toEqual([
      formatReadFileRange(1, 120),
      formatReadFileRange(270, 380),
    ]);
    const hint = buildRepeatFileReadHint(counts.fileReads);
    expect(hint).toContain('clock.js');
  });
});

describe('lightAgent', () => {
  it('light agent disables plan and parallel batching', () => {
    const settings = {
      ...defaultGlobalSettings,
      enableLightAgent: true,
      enableAgentPlan: true,
      enableParallelReadBatching: true,
    };
    expect(isLightAgentEnabled(settings)).toBe(true);
    expect(shouldGenerateAgentPlan(settings)).toBe(false);
    expect(shouldUseParallelReadBatching(settings)).toBe(false);
  });

  it('light agent caps read-only calls and shrinks repo profile mode', () => {
    const settings = { ...defaultGlobalSettings, enableLightAgent: true, maxReadOnlyCalls: 12 };
    expect(getEffectiveMaxReadOnlyCalls(settings)).toBe(6);
    expect(getEffectiveRepoProfileMode('agent', settings)).toBe('normal');
  });
});
