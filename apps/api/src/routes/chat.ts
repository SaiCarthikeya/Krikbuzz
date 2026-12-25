import { Router } from 'express';
import type {
  ChatMessage,
  ChatMessagesResponse,
  CreateChatMessageResponse,
} from '@krikbuzz/shared';
import type { EventBus } from '../bus/index.js';
import type { DbPool } from '../db/pool.js';
import { createRequireAuth } from '../middleware/auth.js';
import { moderateChatMessage } from '../ai/moderation.js';
import type { AiProvider } from '../ai/provider.js';

const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 10_000;
const MAX_CHAT_LENGTH = 300;
const HISTORY_LIMIT = 50;

interface ChatMessageRow {
  id: string;
  user_id: string;
  user_name: string;
  text: string;
  created_at: Date | string;
}

function mapChatRow(row: ChatMessageRow): ChatMessage {
  return {
    id: row.id,
    userId: row.user_id,
    userName: row.user_name,
    text: row.text,
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : new Date(row.created_at).toISOString(),
  };
}

export function createChatRouter(
  pool: DbPool,
  eventBus: EventBus,
  aiProvider: AiProvider,
  jwtSecret: string,
): Router {
  const router = Router();
  const requireAuth = createRequireAuth(jwtSecret);
  const rateWindows = new Map<string, number[]>();

  function checkRateLimit(userId: string, matchId: string): { allowed: boolean; retryAfterSec: number } {
    const key = `${userId}:${matchId}`;
    const now = Date.now();
    const cutoff = now - RATE_LIMIT_WINDOW_MS;
    const recent = (rateWindows.get(key) ?? []).filter((ts) => ts > cutoff);

    if (recent.length >= RATE_LIMIT_MAX) {
      rateWindows.set(key, recent);
      const oldest = recent[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000));
      return { allowed: false, retryAfterSec };
    }

    recent.push(now);
    rateWindows.set(key, recent);

    // Opportunistic cleanup to keep map bounded
    if (rateWindows.size > 1000) {
      for (const [entryKey, timestamps] of rateWindows.entries()) {
        if (timestamps.length === 0 || timestamps[timestamps.length - 1] <= cutoff) {
          rateWindows.delete(entryKey);
        }
      }
    }

    return { allowed: true, retryAfterSec: 0 };
  }

  router.get('/:id/chat', async (req, res, next) => {
    try {
      const matchId = req.params.id;
      const matchRes = await pool.query<{ id: string }>(
        'SELECT id FROM matches WHERE id = $1',
        [matchId],
      );
      if (matchRes.rowCount === 0) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }

      const messagesRes = await pool.query<ChatMessageRow>(
        `
        SELECT id, user_id, user_name, text, created_at
        FROM (
          SELECT id, user_id, user_name, text, created_at
          FROM chat_messages
          WHERE match_id = $1
          ORDER BY created_at DESC, id DESC
          LIMIT $2
        ) recent
        ORDER BY created_at ASC, id ASC
        `,
        [matchId, HISTORY_LIMIT],
      );

      const body: ChatMessagesResponse = {
        messages: messagesRes.rows.map(mapChatRow),
      };
      res.status(200).json(body);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/chat', requireAuth, async (req, res, next) => {
    try {
      const matchId = req.params.id;
      const user = req.user;
      if (!user) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }

      const rawText = req.body?.text;
      const text = typeof rawText === 'string' ? rawText.trim() : '';
      if (!text || text.length > MAX_CHAT_LENGTH) {
        res.status(400).json({
          error: `Message text must be between 1 and ${MAX_CHAT_LENGTH} characters`,
        });
        return;
      }

      const matchRes = await pool.query<{ id: string }>(
        'SELECT id FROM matches WHERE id = $1',
        [matchId],
      );
      if (matchRes.rowCount === 0) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }

      // Step 1: Rate limit (5 messages per 10 seconds per userId + matchId) BEFORE moderation
      const limit = checkRateLimit(user.id, matchId);
      if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfterSec));
        res.status(429).json({
          error: 'Rate limit exceeded: max 5 messages per 10 seconds',
        });
        return;
      }

      // Step 2: Local profanity/slur filter + fast LLM moderation (2000ms timeout)
      const moderation = await moderateChatMessage(text, aiProvider);
      if (!moderation.allowed) {
        res.status(422).json({ error: 'Message blocked by moderation' });
        return;
      }

      // Step 3: Persist and broadcast
      const insertRes = await pool.query<ChatMessageRow>(
        `
        INSERT INTO chat_messages (match_id, user_id, user_name, text)
        VALUES ($1, $2, $3, $4)
        RETURNING id, user_id, user_name, text, created_at
        `,
        [matchId, user.id, user.name, text],
      );

      const message = mapChatRow(insertRes.rows[0]);
      await eventBus.publish(matchId, {
        type: 'chat',
        message,
      });

      const body: CreateChatMessageResponse = { message };
      res.status(201).json(body);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
