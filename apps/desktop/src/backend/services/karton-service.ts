import {
  createKartonServer,
  ElectronServerTransport,
  type MessagePortMain,
  type KartonServer,
} from '@trove/karton/server';
import { defaultTroveWebState, type TroveWebContract } from '@trove/shared-types';
import type { Draft } from 'immer';

export class KartonService {
  public readonly server: KartonServer<TroveWebContract>;
  private transport: ElectronServerTransport;
  private currentPort?: MessagePortMain;

  constructor() {
    this.transport = new ElectronServerTransport();
    this.server = createKartonServer<TroveWebContract>({
      initialState: defaultTroveWebState,
      transport: this.transport,
    });
  }

  setTransportPort(port: MessagePortMain): string {
    if (this.currentPort) {
      try {
        this.currentPort.close();
      } catch {
        // ignore
      }
    }
    this.currentPort = port;
    return this.transport.setPort(port, 'ui-main');
  }

  get state() {
    return this.server.state;
  }

  setState(recipe: (draft: Draft<TroveWebContract['state']>) => void) {
    return this.server.setState(recipe);
  }

  registerProcedureHandler(path: string, handler: (...args: unknown[]) => Promise<unknown>) {
    this.server.registerServerProcedureHandler(path as never, handler as never);
  }

  get clientProcedures() {
    return this.server.clientProcedures;
  }

  async teardown() {
    if (this.currentPort) {
      try {
        this.currentPort.close();
      } catch {
        // ignore
      }
    }
    await this.transport.close();
  }
}
