import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AuthUser, ChatMessage } from '@krikbuzz/shared';
import { ApiError, sendChatMessage } from '../lib/api';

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

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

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
            title: 'Slow down: max 5 messages per 10 seconds',
            detail: `Rate limit reached.${waitHint}`,
          });
        } else if (err.status === 422) {
          setErrorBanner({
            status: 422,
            title: 'Message blocked by AI moderation',
            detail: 'Please keep fan chat respectful — abusive language is not posted.',
          });
        } else if (err.status === 401) {
          setErrorBanner({
            status: 401,
            title: 'Session expired',
            detail: 'Please log in again to post in fan chat.',
          });
          onRequireAuth();
        } else {
          setErrorBanner({
            status: err.status,
            title: 'Could not send message',
            detail: err.message,
          });
        }
      } else {
        setErrorBanner({
          status: null,
          title: 'Network error',
          detail: 'Failed to send your message. Please try again.',
        });
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="flex flex-col rounded-2xl border border-slate-800 bg-slate-900/75 p-4 shadow-lg">
      <div className="flex items-center justify-between border-b border-slate-800 pb-3">
        <div>
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-200">
            Fan Chat
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            AI-moderated live banter · Max 5 messages / 10s
          </p>
        </div>
        <span className="rounded-full border border-slate-700 bg-slate-800/80 px-2.5 py-0.5 text-xs tabular-nums text-slate-300">
          {messages.length}
        </span>
      </div>

      <div className="mt-3 h-72 space-y-2.5 overflow-y-auto pr-1 sm:h-80">
        {messages.length === 0 ? (
          <div className="flex h-full items-center justify-center rounded-xl border border-slate-800 bg-slate-950/60 p-6 text-center text-xs text-slate-400">
            Be the first to chat about the match!
          </div>
        ) : (
          messages.map((msg) => {
            const isMe = user?.id === msg.userId;
            return (
              <div
                key={msg.id}
                className={`rounded-xl border px-3 py-2 text-sm ${
                  isMe
                    ? 'ml-6 border-emerald-500/35 bg-emerald-500/10'
                    : 'mr-6 border-slate-800 bg-slate-950/80'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span
                    className={`font-semibold ${isMe ? 'text-emerald-300' : 'text-slate-300'}`}
                  >
                    {msg.userName}
                    {isMe && <span className="ml-1 opacity-75">(You)</span>}
                  </span>
                  <span className="tabular-nums text-slate-500">{formatTime(msg.createdAt)}</span>
                </div>
                <p className="mt-1 break-words text-slate-100">{msg.text}</p>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {errorBanner && (
        <div
          role="alert"
          className={`mt-3 flex items-start justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs ${
            errorBanner.status === 429
              ? 'border-amber-500/45 bg-amber-500/10 text-amber-200'
              : 'border-rose-500/45 bg-rose-500/10 text-rose-200'
          }`}
        >
          <div>
            <p className="font-bold">{errorBanner.title}</p>
            <p className="mt-0.5 opacity-90">{errorBanner.detail}</p>
          </div>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            aria-label="Dismiss chat error"
            className="rounded px-1.5 py-0.5 font-bold opacity-75 hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-slate-400"
          >
            ×
          </button>
        </div>
      )}

      {user ? (
        <form onSubmit={(e) => void handleSubmit(e)} className="mt-3 space-y-2">
          <div className="flex gap-2">
            <label htmlFor="fan-chat-input" className="sr-only">
              Chat message
            </label>
            <input
              id="fan-chat-input"
              type="text"
              value={text}
              maxLength={MAX_LENGTH}
              onChange={(e) => setText(e.target.value)}
              placeholder="Say something about the match..."
              className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
            <button
              type="submit"
              disabled={sending || text.trim().length === 0}
              className="shrink-0 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {sending ? 'Sending...' : 'Send'}
            </button>
          </div>
          <div className="flex justify-end text-[11px] tabular-nums text-slate-500">
            {text.length}/{MAX_LENGTH}
          </div>
        </form>
      ) : (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-3 text-xs text-slate-300">
          <span>Log in or sign up to join the live fan chat.</span>
          <button
            type="button"
            onClick={onRequireAuth}
            className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-400"
          >
            Log in / Sign up
          </button>
        </div>
      )}
    </section>
  );
}
