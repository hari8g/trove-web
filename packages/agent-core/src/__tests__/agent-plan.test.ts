import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '@trove/shared-types';
import {
  completeRemainingPlanItems,
  generateAgentPlan,
  markPlanItemDoneForTool,
  parsePlanBulletItems,
} from '../agent-plan.js';
import type { UsageMeteringService } from '../usage-metering.js';

describe('agentPlan', () => {
  it('parsePlanBulletItems parses dash and numbered lists', () => {
    const text = ['- Read Sidebar.tsx', '* Create Spinner component', '1. Wire into Sidebar.tsx'].join(
      '\n',
    );
    const items = parsePlanBulletItems(text);
    expect(items).toHaveLength(3);
    expect(items[0]?.text).toBe('Read Sidebar.tsx');
    expect(items[0]?.status).toBe('pending');
  });

  it('markPlanItemDoneForTool marks locate then read steps', () => {
    const plan = {
      role: 'plan' as const,
      items: [
        { text: 'Locate the index.html file', status: 'pending' as const },
        { text: 'Open index.html to inspect its current structure', status: 'pending' as const },
        { text: 'Add a small comment at the top of index.html', status: 'pending' as const },
      ],
    };

    const afterSearch = markPlanItemDoneForTool(plan, 'search_for_files', {
      query: 'index.html',
      includePattern: null,
      pageNumber: 1,
    });
    expect(afterSearch.items[0]?.status).toBe('done');
    expect(afterSearch.items[1]?.status).toBe('pending');

    const afterRead = markPlanItemDoneForTool(afterSearch, 'read_file', {
      path: '/workspace/index.html',
      startLine: 1,
      endLine: 50,
      pageNumber: 1,
    });
    expect(afterRead.items[1]?.status).toBe('done');
    expect(afterRead.items[2]?.status).toBe('pending');
  });

  it('markPlanItemDoneForTool marks add and save steps on edit', () => {
    const plan = {
      role: 'plan' as const,
      items: [
        { text: 'Open index.html to inspect its current structure', status: 'done' as const },
        { text: 'Add a small comment at the top of index.html', status: 'pending' as const },
        { text: 'Save the updated index.html', status: 'pending' as const },
        { text: 'Verify the comment appears correctly at the top', status: 'pending' as const },
      ],
    };

    const afterEdit = markPlanItemDoneForTool(plan, 'edit_file', {
      path: '/workspace/index.html',
      search_replace_blocks: '...',
    });
    expect(afterEdit.items[1]?.status).toBe('done');
    expect(afterEdit.items[2]?.status).toBe('done');
    expect(afterEdit.items[3]?.status).toBe('pending');
  });

  it('completeRemainingPlanItems marks all pending steps done', () => {
    const plan = {
      role: 'plan' as const,
      items: [
        { text: 'Read file', status: 'done' as const },
        { text: 'Verify output', status: 'pending' as const },
      ],
    };
    const completed = completeRemainingPlanItems(plan);
    expect(completed.items[0]?.status).toBe('done');
    expect(completed.items[1]?.status).toBe('done');
  });

  it('generateAgentPlan records usage via metering service', async () => {
    const recorded: Array<{ threadId: string; inputTokens: number }> = [];
    const usageMeteringService: UsageMeteringService = {
      getBudgetLimitUSD: () => null,
      getSession: () => ({ totalCostUSD: 0 }),
      recordTurn: (opts) => {
        recorded.push({ threadId: opts.threadId, inputTokens: opts.usage.inputTokens });
      },
    };

    const chatMessages: ChatMessage[] = [
      {
        role: 'user',
        displayContent: 'fix the tests',
        content: 'fix the tests',
        selections: null,
        state: { stagingSelections: [], isBeingEdited: false },
      },
    ];

    const plan = await generateAgentPlan({
      llmMessageService: {
        sendLLMMessage: (params) => {
          params.onFinalMessage({
            fullText: '- Read package.json\n- Run tests',
            fullReasoning: '',
            anthropicReasoning: null,
            usage: { inputTokens: 250, outputTokens: 40, cacheReadTokens: 0 },
          });
          return 'plan-req-1';
        },
      },
      convertToLLMMessageService: {
        prepareLLMSimpleMessages: () => ({
          messages: [{ role: 'user', content: 'task' }],
          separateSystemMessage: 'plan system',
        }),
      },
      modelSelection: { providerName: 'anthropic', modelName: 'claude-sonnet-4-6' },
      modelSelectionOptions: undefined,
      overridesOfModel: undefined,
      chatMode: 'agent',
      chatMessages,
      threadId: 'thread-plan-1',
      usageMeteringService,
    });

    expect(plan).toBeTruthy();
    expect(plan!.items).toHaveLength(2);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.threadId).toBe('thread-plan-1');
    expect(recorded[0]?.inputTokens).toBe(250);
  });
});
