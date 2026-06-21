import type { LLMMessageUsage } from '@trove/shared-types';

export type UsageMeteringService = {
  getBudgetLimitUSD(): number | null;
  getSession(): { totalCostUSD: number };
  recordTurn(opts: {
    usage: LLMMessageUsage;
    providerName: string;
    modelName: string;
    threadId: string;
  }): void;
};

export const createNoopUsageMetering = (): UsageMeteringService => ({
  getBudgetLimitUSD: () => null,
  getSession: () => ({ totalCostUSD: 0 }),
  recordTurn: () => {},
});
