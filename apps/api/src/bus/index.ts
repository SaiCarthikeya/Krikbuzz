import type { WsServerEvent } from '@krikbuzz/shared';
import { InMemoryBus } from './inMemoryBus.js';
import { RedisBus } from './redisBus.js';

export type EventHandler = (event: WsServerEvent) => void;

export interface EventBus {
  publish(matchId: string, event: WsServerEvent): Promise<void>;
  subscribe(matchId: string, handler: EventHandler): Promise<void>;
  unsubscribe(matchId: string, handler: EventHandler): Promise<void>;
  close(): Promise<void>;
}

export function createEventBus(redisUrl?: string): EventBus {
  const trimmed = (redisUrl ?? '').trim();
  if (trimmed) {
    console.log('[bus] Using RedisBus for cross-instance pub/sub');
    return new RedisBus(trimmed);
  }
  console.log('[bus] Using InMemoryBus (REDIS_URL not set)');
  return new InMemoryBus();
}

export { InMemoryBus } from './inMemoryBus.js';
export { RedisBus } from './redisBus.js';
