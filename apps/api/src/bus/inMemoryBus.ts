import { EventEmitter } from 'node:events';
import type { WsServerEvent } from '@krikbuzz/shared';
import type { EventBus, EventHandler } from './index.js';

export class InMemoryBus implements EventBus {
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(0);
  }

  private channelFor(matchId: string): string {
    return `krikbuzz:match:${matchId}`;
  }

  async publish(matchId: string, event: WsServerEvent): Promise<void> {
    this.emitter.emit(this.channelFor(matchId), event);
  }

  async subscribe(matchId: string, handler: EventHandler): Promise<void> {
    this.emitter.on(this.channelFor(matchId), handler);
  }

  async unsubscribe(matchId: string, handler: EventHandler): Promise<void> {
    this.emitter.off(this.channelFor(matchId), handler);
  }

  async close(): Promise<void> {
    this.emitter.removeAllListeners();
  }
}
