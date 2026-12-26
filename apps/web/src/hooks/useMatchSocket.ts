import { useEffect, useRef, useState } from 'react';
import type {
  Ball,
  ChatMessage,
  InningsSummary,
  LeaderboardEntry,
  Scorecard,
  WsInningsSummaryEvent,
  WsServerEvent,
} from '@krikbuzz/shared';
import { getWsBaseUrl } from '../lib/api';

export type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

interface UseMatchSocketOptions {
  matchId: string;
  initialBalls: Ball[];
  initialScorecard: Scorecard | null;
  initialLeaderboard: LeaderboardEntry[];
  initialChatMessages: ChatMessage[];
  initialInningsSummaries?: InningsSummary[];
  onLiveBall?: (ball: Ball) => void;
  enabled: boolean;
}

interface UseMatchSocketResult {
  balls: Ball[];
  scorecard: Scorecard | null;
  leaderboard: LeaderboardEntry[];
  chatMessages: ChatMessage[];
  inningsSummaries: WsInningsSummaryEvent[];
  updatedCommentarySeq: number | null;
  connectionState: ConnectionState;
}

function toSummaryEvent(item: InningsSummary): WsInningsSummaryEvent {
  return {
    type: 'innings_summary',
    innings: item.innings,
    cycleId: item.cycleId,
    summary: item.summary,
    highlights: [...item.highlights],
    createdAt: item.createdAt,
  };
}

export function useMatchSocket({
  matchId,
  initialBalls,
  initialScorecard,
  initialLeaderboard,
  initialChatMessages,
  initialInningsSummaries = [],
  onLiveBall,
  enabled,
}: UseMatchSocketOptions): UseMatchSocketResult {
  const [balls, setBalls] = useState<Ball[]>(initialBalls);
  const [scorecard, setScorecard] = useState<Scorecard | null>(initialScorecard);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>(initialLeaderboard);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>(initialChatMessages);
  const [inningsSummaries, setInningsSummaries] = useState<WsInningsSummaryEvent[]>(() =>
    initialInningsSummaries.map(toSummaryEvent),
  );
  const [updatedCommentarySeq, setUpdatedCommentarySeq] = useState<number | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting');

  const seenSeqsRef = useRef<Set<number>>(new Set(initialBalls.map((b) => b.seq)));
  const seenChatIdsRef = useRef<Set<string>>(new Set(initialChatMessages.map((m) => m.id)));
  const activeCycleRef = useRef<number | null>(
    initialBalls.length > 0 ? initialBalls[initialBalls.length - 1].cycleId : null,
  );
  const commentaryHighlightTimerRef = useRef<number | null>(null);
  const onLiveBallRef = useRef<((ball: Ball) => void) | undefined>(onLiveBall);
  const lastSeqRef = useRef<number>(
    initialBalls.reduce((max, b) => Math.max(max, b.seq), 0),
  );

  useEffect(() => {
    onLiveBallRef.current = onLiveBall;
  }, [onLiveBall]);

  useEffect(() => {
    setBalls(initialBalls);
    setScorecard(initialScorecard);
    seenSeqsRef.current = new Set(initialBalls.map((b) => b.seq));
    activeCycleRef.current =
      initialBalls.length > 0 ? initialBalls[initialBalls.length - 1].cycleId : null;
    lastSeqRef.current = initialBalls.reduce((max, b) => Math.max(max, b.seq), 0);
  }, [matchId, initialBalls, initialScorecard]);

  useEffect(() => {
    setLeaderboard(initialLeaderboard);
  }, [initialLeaderboard]);

  useEffect(() => {
    setChatMessages(initialChatMessages);
    seenChatIdsRef.current = new Set(initialChatMessages.map((m) => m.id));
  }, [matchId, initialChatMessages]);

  useEffect(() => {
    setInningsSummaries(initialInningsSummaries.map(toSummaryEvent));
  }, [matchId, initialInningsSummaries]);

  useEffect(() => {
    if (!enabled || !matchId) return;

    let cancelled = false;
    let socket: WebSocket | null = null;
    let retryTimer: number | null = null;
    let attempt = 0;

    const connect = (): void => {
      if (cancelled) return;
      setConnectionState(attempt === 0 ? 'connecting' : 'reconnecting');

      const wsUrl = `${getWsBaseUrl()}/ws?matchId=${encodeURIComponent(matchId)}&since=${lastSeqRef.current}`;
      socket = new WebSocket(wsUrl);

      socket.onopen = () => {
        if (cancelled) return;
        attempt = 0;
        setConnectionState('connected');
      };

      socket.onmessage = (event) => {
        if (cancelled || typeof event.data !== 'string') return;
        try {
          const msg = JSON.parse(event.data) as WsServerEvent;
          if (msg.type === 'ball') {
            if (seenSeqsRef.current.has(msg.seq)) return;
            seenSeqsRef.current.add(msg.seq);
            if (msg.seq > lastSeqRef.current) {
              lastSeqRef.current = msg.seq;
            }
            if (activeCycleRef.current !== null && msg.ball.cycleId > activeCycleRef.current) {
              setInningsSummaries((prev) =>
                prev.filter((item) => item.cycleId !== undefined && item.cycleId >= msg.ball.cycleId),
              );
            }
            activeCycleRef.current = msg.ball.cycleId;
            setBalls((prev) => [...prev, msg.ball].sort((a, b) => a.seq - b.seq));
            setScorecard(msg.scorecard);
            onLiveBallRef.current?.(msg.ball);
          } else if (msg.type === 'commentary') {
            setBalls((prev) =>
              prev.map((b) =>
                b.seq === msg.seq ? { ...b, commentary: msg.commentary } : b,
              ),
            );
            setUpdatedCommentarySeq(msg.seq);
            if (commentaryHighlightTimerRef.current !== null) {
              window.clearTimeout(commentaryHighlightTimerRef.current);
            }
            commentaryHighlightTimerRef.current = window.setTimeout(() => {
              setUpdatedCommentarySeq(null);
            }, 1800);
          } else if (msg.type === 'chat') {
            if (seenChatIdsRef.current.has(msg.message.id)) return;
            seenChatIdsRef.current.add(msg.message.id);
            setChatMessages((prev) => [...prev, msg.message]);
          } else if (msg.type === 'leaderboard') {
            setLeaderboard(msg.leaderboard);
          } else if (msg.type === 'innings_summary') {
            if (
              msg.cycleId !== undefined &&
              activeCycleRef.current !== null &&
              msg.cycleId < activeCycleRef.current
            ) {
              return;
            }
            setInningsSummaries((prev) => {
              const targetCycle = msg.cycleId;
              const filtered = prev.filter((item) => {
                if (targetCycle !== undefined && item.cycleId !== undefined && item.cycleId < targetCycle) {
                  return false;
                }
                return item.innings !== msg.innings;
              });
              return [...filtered, msg].sort((a, b) => a.innings - b.innings);
            });
          }
        } catch {
          // Ignore malformed WS frames
        }
      };

      socket.onclose = () => {
        if (cancelled) return;
        setConnectionState('reconnecting');
        const jitter = Math.floor(Math.random() * 500);
        const delayMs = Math.min(15_000, 1000 * 2 ** Math.min(attempt, 4) + jitter);
        attempt += 1;
        retryTimer = window.setTimeout(connect, delayMs);
      };

      socket.onerror = () => {
        socket?.close();
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
      if (commentaryHighlightTimerRef.current !== null) {
        window.clearTimeout(commentaryHighlightTimerRef.current);
      }
      if (socket) {
        socket.close();
      }
      setConnectionState('disconnected');
    };
  }, [enabled, matchId]);

  return {
    balls,
    scorecard,
    leaderboard,
    chatMessages,
    inningsSummaries,
    updatedCommentarySeq,
    connectionState,
  };
}
