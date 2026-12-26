import type { Ball } from '@krikbuzz/shared';
import type { EventBus } from '../bus/index.js';
import type { DbPool } from '../db/pool.js';
import { buildCommentaryTemplate } from '../engine/cricket.js';
import type { AiProvider } from './provider.js';

const COMMENTARY_SYSTEM_PROMPT =
  'Write exactly one punchy, broadcast-style cricket commentary sentence (max 22 words) using ONLY the provided delivery JSON. Do not invent fielders, shot locations not implied, or historical stats.';

const COMMENTARY_LLM_COOLDOWN_MS = 15_000;
const lastCommentaryLlmCallAt = new Map<string, number>();

export function isHighlightDelivery(ball: Pick<Ball, 'isWicket' | 'runs'>): boolean {
  return ball.isWicket || ball.runs >= 4;
}

export function resetCommentaryThrottle(): void {
  lastCommentaryLlmCallAt.clear();
}

export interface CommentaryJobParams {
  pool: DbPool;
  eventBus: EventBus;
  aiProvider: AiProvider;
  getSubscriberCount: (matchId: string) => number;
  ball: Ball;
  forceLlm?: boolean;
}

function sanitizeCommentary(text: string): string {
  return text
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function generateAndPublishCommentary(
  params: CommentaryJobParams,
): Promise<string> {
  const { pool, eventBus, aiProvider, getSubscriberCount, ball, forceLlm = false } = params;
  const fallback = buildCommentaryTemplate({
    batter: ball.batter,
    bowler: ball.bowler,
    runs: ball.runs,
    extraRuns: ball.extraRuns,
    extraType: ball.extraType,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
  });

  const hasViewers = getSubscriberCount(ball.matchId) > 0;
  const now = Date.now();
  const lastCallAt = lastCommentaryLlmCallAt.get(ball.matchId) ?? 0;
  const withinCooldown = now - lastCallAt < COMMENTARY_LLM_COOLDOWN_MS;
  const shouldCallLlm =
    forceLlm || (hasViewers && isHighlightDelivery(ball) && !withinCooldown);
  let commentary = fallback;

  if (shouldCallLlm) {
    if (!forceLlm) {
      lastCommentaryLlmCallAt.set(ball.matchId, now);
    }
    const deliveryPayload = {
      batter: ball.batter,
      bowler: ball.bowler,
      runs: ball.runs,
      extraRuns: ball.extraRuns,
      extraType: ball.extraType,
      isWicket: ball.isWicket,
      wicketType: ball.wicketType,
      over: ball.over,
      ballInOver: ball.ballInOver,
      scoreRuns: ball.scoreAfter.runs,
      scoreWickets: ball.scoreAfter.wickets,
      scoreOvers: ball.scoreAfter.overs,
    };

    try {
      const llmText = await aiProvider.generate({
        systemPrompt: COMMENTARY_SYSTEM_PROMPT,
        userPrompt: JSON.stringify(deliveryPayload),
        timeoutMs: 4000,
        temperature: 0.6,
        maxTokens: 80,
      });
      if (llmText) {
        const cleaned = sanitizeCommentary(llmText);
        if (cleaned.length > 0) {
          commentary = cleaned;
        }
      }
    } catch (err) {
      console.warn('[ai:commentary] Falling back to template:', err);
    }
  }

  await pool.query(
    'UPDATE balls SET commentary = $1 WHERE match_id = $2 AND seq = $3',
    [commentary, ball.matchId, ball.seq],
  );

  await eventBus.publish(ball.matchId, {
    type: 'commentary',
    seq: ball.seq,
    commentary,
  });

  return commentary;
}
