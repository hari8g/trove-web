import { LLMGateway } from '@trove/llm-gateway';
import type { ProviderName, SettingsOfProvider } from '@trove/shared-types';
import { v4 as uuidv4 } from 'uuid';

export class LLMGatewayService {
  readonly gateway = new LLMGateway();

  async listModels(
    providerName: ProviderName,
    settingsOfProvider: SettingsOfProvider,
  ): Promise<string[]> {
    return new Promise((resolve) => {
      void this.gateway.listModels(
        uuidv4(),
        providerName as Parameters<LLMGateway['listModels']>[1],
        settingsOfProvider,
        (models) => resolve(models),
        () => resolve([]),
      );
    });
  }
}
