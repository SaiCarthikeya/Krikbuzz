import { Redis } from 'ioredis';
import type { WsServerEvent } from '@krikbuzz/shared';
import type { EventBus, EventHandler } from './index.js';

export class RedisBus implements EventBus {
  private readonly pub: Redis;
  private readonly sub: Redis;
  private readonly listeners = new Map<string, Set<EventHandler>>();
  private readonly subscribePromises = new Map<string, Promise<void>>();

  constructor(redisUrl: string) {
    this.pub = new Redis(redisUrl, {
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
    });
    this.sub = new Redis(redisUrl, {
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
    });

    this.pub.on('error', (err: Error) => {
      console.error('[bus:redis:pub] Redis error:', err.message);
    });
    this.sub.on('error', (err: Error) => {
      console.error('[bus:redis:sub] Redis error:', err.message);
    });

    this.sub.on('message', (channel: string, rawMessage: string) => {
      const handlers = this.listeners.get(channel);
      if (!handlers || handlers.size === 0) return;

      let event: WsServerEvent;
      try {
        event = JSON.parse(rawMessage) as WsServerEvent;
      } catch (err) {
        console.error('[bus:redis] Failed to parse event JSON:', err);
        return;
      }

      for (const handler of handlers) {
        try {
          handler(event);
        } catch (err) {
          console.error('[bus:redis] Handler error:', err);
        }
      }
    });
  }

  private channelFor(matchId: string): string {
    return `krikbuzz:match:${matchId}`;
  }

  async publish(matchId: string, event: WsServerEvent): Promise<void> {
    await this.pub.publish(this.channelFor(matchId), JSON.stringify(event));
  }

  async subscribe(matchId: string, handler: EventHandler): Promise<void> {
    const channel = this.channelFor(matchId);
    let set = this.listeners.get(channel);
    if (!set) {
      set = new Set<EventHandler>();
      this.listeners.set(channel, set);
    }
    set.add(handler);

    if (set.size === 1) {
      const promise = this.sub
        .subscribe(channel)
        .then(() => undefined)
        .finally(() => {
          this.subscribePromises.delete(channel);
        });
      this.subscribePromises.set(channel, promise);
      await promise;
      return;
    }

    const pending = this.subscribePromises.get(channel);
    if (pending) {
      await pending;
    }
  }

  async unsubscribe(matchId: string, handler: EventHandler): Promise<void> {
    const channel = this.channelFor(matchId);
    const set = this.listeners.get(channel);
    if (!set) return;

    set.delete(handler);
    if (set.size === 0) {
      this.listeners.delete(channel);
      await this.sub.unsubscribe(channel);
    }
  }

  async close(): Promise<void> {
    this.listeners.clear();
    await Promise.allSettled([this.pub.quit(), this.sub.quit()]);
  }
}
