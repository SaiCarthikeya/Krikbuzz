import { useState, type FormEvent } from 'react';
import { ApiError, askMatch } from '../lib/api';

interface AskTabProps {
  matchId: string;
  token: string | null;
}

interface QaItem {
  id: number;
  question: string;
  answer: string;
}

const QUICK_ASKS = [
  'Who is the top scorer?',
  'Who has the most wickets?',
  'What is the current run rate?',
] as const;

export function AskTab({ matchId, token }: AskTabProps) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<QaItem[]>([]);

  const submitQuestion = async (rawQuestion: string) => {
    const trimmed = rawQuestion.trim();
    if (!trimmed || loading) return;

    setQuestion(trimmed);
    setLoading(true);
    setError(null);

    try {
      const res = await askMatch(matchId, trimmed, token);
      setHistory((prev) => [
        { id: Date.now(), question: trimmed, answer: res.answer },
        ...prev.slice(0, 9),
      ]);
      setQuestion('');
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Failed to query match statistics. Please try again.',
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  const latest = history[0] ?? null;

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 shadow-lg">
      <div className="border-b border-slate-800 pb-3">
        <h2 className="text-sm font-bold uppercase tracking-wider text-slate-200">
          Ask the Match
        </h2>
        <p className="mt-0.5 text-xs text-slate-400">
          Grounded strictly in verified live Postgres stats — never invents numbers.
        </p>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        {QUICK_ASKS.map((chip) => (
          <button
            key={chip}
            type="button"
            disabled={loading}
            onClick={() => void submitQuestion(chip)}
            className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/20 focus:outline-none focus:ring-2 focus:ring-emerald-400 disabled:opacity-50"
          >
            {chip}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="mt-3 flex gap-2">
        <label htmlFor="ask-match-input" className="sr-only">
          Ask a question about the match
        </label>
        <input
          id="ask-match-input"
          type="text"
          value={question}
          maxLength={300}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about scorers, wickets, extras, run rate..."
          className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
        />
        <button
          type="submit"
          disabled={loading || question.trim().length === 0}
          className="shrink-0 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading ? 'Asking...' : 'Ask'}
        </button>
      </form>

      {error && (
        <div
          role="alert"
          className="mt-3 rounded-xl border border-rose-500/45 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
        >
          {error}
        </div>
      )}

      <div className="mt-4 space-y-3">
        {loading && (
          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-xs text-slate-400">
            Checking verified match stats...
          </div>
        )}

        {latest && !loading && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/25 p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
              Latest Answer
            </p>
            <p className="mt-1 text-xs text-slate-400">Q: {latest.question}</p>
            <p className="mt-2 text-sm leading-relaxed text-slate-100">{latest.answer}</p>
          </div>
        )}

        {history.length > 1 && (
          <div className="space-y-2 pt-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Previous Questions
            </p>
            {history.slice(1).map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs"
              >
                <p className="font-semibold text-slate-300">Q: {item.question}</p>
                <p className="mt-1 text-slate-400">{item.answer}</p>
              </div>
            ))}
          </div>
        )}

        {!latest && !loading && (
          <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-5 text-center text-xs text-slate-400">
            Pick a quick question above or type your own to get a stats-grounded answer.
          </div>
        )}
      </div>
    </section>
  );
}
