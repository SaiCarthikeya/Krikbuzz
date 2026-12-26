import { useEffect, useRef, useState, type FormEvent } from 'react';
import { MessageSquare, Send, X } from 'lucide-react';
import type { AuthUser, ChatMessage } from '@krikbuzz/shared';
import { ApiError, sendChatMessage } from '../lib/api';
import { cn, formatTime } from '../lib/utils';
import { UserAvatar } from './CricketAssets';
import { Alert } from './ui/alert';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Input } from './ui/input';

interface ChatTabProps {
  matchId: string;
  messages: ChatMessage[];
  user: AuthUser | null;
  token: string | null;
  onRequireAuth: () => void;
}

interface ChatErrorBanner {
  status: number | null;
  title: string;
  detail: string;
}

const MAX_LENGTH = 300;

export function ChatTab({
  matchId,
  messages,
  user,
  token,
  onRequireAuth,
}: ChatTabProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [errorBanner, setErrorBanner] = useState<ChatErrorBanner | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !token) {
      onRequireAuth();
      return;
    }

    const trimmed = text.trim();
    if (!trimmed || sending) return;

    setSending(true);
    setErrorBanner(null);

    try {
      await sendChatMessage(matchId, token, trimmed);
      setText('');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 429) {
          const waitHint = err.retryAfterSec ? ` Try again in ${err.retryAfterSec}s.` : '';
          setErrorBanner({
            status: 429,
            title: 'Easy there — max 5 messages every 10 seconds',
            detail: `Give it a breather.${waitHint}`,
          });
        } else if (err.status === 422) {
          setErrorBanner({
            status: 422,
            title: "That message wasn't posted",
            detail: 'Keep crowd chat friendly — abusive language is filtered out.',
          });
        } else if (err.status === 401) {
          setErrorBanner({
            status: 401,
            title: 'Session expired',
            detail: 'Sign in again to jump back into the chat.',
          });
          onRequireAuth();
        } else {
          setErrorBanner({
            status: err.status,
            title: "Couldn't send message",
            detail: err.message,
          });
        }
      } else {
        setErrorBanner({
          status: null,
          title: 'Connection hiccup',
          detail: "Couldn't send your message. Try again.",
        });
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <Card className="flex flex-col overflow-hidden">
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-1.5">
            <MessageSquare className="h-4 w-4 text-primary" />
            Crowd chat
          </CardTitle>
          <CardDescription>Live banter · Keep it friendly</CardDescription>
        </div>
        <Badge variant="secondary" className="tabular-nums">
          {messages.length}
        </Badge>
      </CardHeader>

      <CardContent className="space-y-3">
        <div className="scrollbar-thin h-72 space-y-2.5 overflow-y-auto pr-1 sm:h-80">
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/35 p-6 text-center">
              <MessageSquare className="h-6 w-6 text-muted-foreground/60" />
              <p className="mt-2 text-xs font-semibold text-foreground">Quiet in the stands</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Kick off the chat with your take on this match.
              </p>
            </div>
          ) : (
            messages.map((msg) => {
              const isMe = user?.id === msg.userId;
              return (
                <div
                  key={msg.id}
                  className={cn(
                    'flex items-start gap-2',
                    isMe ? 'flex-row-reverse pl-6' : 'pr-6',
                  )}
                >
                  <UserAvatar name={msg.userName} size="xs" />
                  <div
                    className={cn(
                      'min-w-0 flex-1 rounded-xl border px-3 py-2 text-sm',
                      isMe
                        ? 'border-primary/25 bg-primary/[0.08]'
                        : 'border-border bg-muted/40',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span
                        className={cn(
                          'truncate font-semibold',
                          isMe ? 'text-primary' : 'text-foreground',
                        )}
                      >
                        {isMe ? 'You' : msg.userName}
                      </span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">
                        {formatTime(msg.createdAt)}
                      </span>
                    </div>
                    <p className="mt-0.5 break-words text-foreground/90">{msg.text}</p>
                  </div>
                </div>
              );
            })
          )}
          <div ref={endRef} />
        </div>

        {errorBanner && (
          <Alert
            role="alert"
            variant={errorBanner.status === 429 ? 'warning' : 'destructive'}
          >
            <div>
              <p className="font-semibold">{errorBanner.title}</p>
              <p className="mt-0.5 opacity-90">{errorBanner.detail}</p>
            </div>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              aria-label="Dismiss chat error"
              className="rounded p-0.5 opacity-75 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </Alert>
        )}

        {user ? (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-1.5">
            <div className="flex gap-2">
              <label htmlFor="fan-chat-input" className="sr-only">
                Chat message
              </label>
              <Input
                id="fan-chat-input"
                value={text}
                maxLength={MAX_LENGTH}
                onChange={(e) => setText(e.target.value)}
                placeholder="React to that ball..."
                className="min-w-0 flex-1"
              />
              <Button
                type="submit"
                size="default"
                disabled={sending || text.trim().length === 0}
                className="h-10 shrink-0 px-3.5"
              >
                <Send className="h-3.5 w-3.5" />
                <span className="sr-only sm:not-sr-only">
                  {sending ? 'Sending...' : 'Send'}
                </span>
              </Button>
            </div>
            <div className="flex justify-end text-[11px] tabular-nums text-muted-foreground">
              {text.length}/{MAX_LENGTH}
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/45 px-3.5 py-3 text-xs text-muted-foreground">
            <span>Sign in to join the crowd chat.</span>
            <Button size="sm" onClick={onRequireAuth}>
              Sign in
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
