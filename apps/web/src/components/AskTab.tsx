import { useEffect, useRef, useState, type FormEvent } from 'react';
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

interface SpeechRecognitionResultItem {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: SpeechRecognitionResultItem;
}

interface SpeechRecognitionEventLike {
  readonly results: {
    readonly length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  readonly error?: string;
  readonly message?: string;
}

function getVoiceErrorMessage(code: string): string | null {
  switch (code) {
    case 'aborted':
      return null;
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission denied. Please allow microphone access to use Voice Ask.';
    case 'no-speech':
      return 'No speech detected. Tap the mic and try again.';
    case 'audio-capture':
      return 'No microphone was found or it is being used by another app.';
    case 'network':
      return 'Speech service could not be reached. Check your connection, or try Chrome/Edge (some browsers like Brave block the Web Speech API).';
    case 'language-not-supported':
      return 'Your browser does not support English voice recognition. Please type your question.';
    default:
      return `Voice recognition failed (${code}). Please try typing your question.`;
  }
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function isSpeechSynthesisSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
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

  const [listening, setListening] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(false);
  const [speaking, setSpeaking] = useState(false);

  const [voiceSupported] = useState<boolean>(() => getSpeechRecognitionCtor() !== null);
  const [ttsSupported] = useState<boolean>(() => isSpeechSynthesisSupported());

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const transcriptRef = useRef<string>('');
  const submittedFromVoiceRef = useRef<boolean>(false);

  const stopSpeaking = () => {
    if (!ttsSupported) return;
    window.speechSynthesis.cancel();
    setSpeaking(false);
  };

  const speakAnswer = (text: string) => {
    if (!ttsSupported || !text.trim()) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1;
    utterance.pitch = 1;
    utterance.onstart = () => setSpeaking(true);
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    window.speechSynthesis.speak(utterance);
  };

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.abort();
        recognitionRef.current = null;
      }
      if (isSpeechSynthesisSupported()) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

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
      if (autoSpeak) {
        speakAnswer(res.answer);
      }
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

  const handleToggleVoice = () => {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;

    stopSpeaking();
    setError(null);

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setError('Voice Ask requires HTTPS (or localhost). Please open the app over HTTPS or type your question.');
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError('Voice Ask needs an internet connection for speech recognition. Please reconnect or type your question.');
      return;
    }

    transcriptRef.current = '';
    submittedFromVoiceRef.current = false;

    const recognition = new Ctor();
    recognition.lang = 'en-US';
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.continuous = false;

    recognition.onresult = (event) => {
      let combined = '';
      let hasFinal = false;
      for (let i = 0; i < event.results.length; i += 1) {
        const result = event.results[i];
        combined += result[0]?.transcript ?? '';
        if (result.isFinal) hasFinal = true;
      }
      const cleaned = combined.trim();
      transcriptRef.current = cleaned;
      setQuestion(cleaned);

      if (hasFinal && cleaned && !submittedFromVoiceRef.current) {
        submittedFromVoiceRef.current = true;
        void submitQuestion(cleaned);
      }
    };

    recognition.onerror = (event) => {
      const code = event.error ?? 'unknown';
      const message = getVoiceErrorMessage(code);
      if (message) {
        setError(message);
      }
      setListening(false);
      recognitionRef.current = null;
    };

    recognition.onend = () => {
      setListening(false);
      recognitionRef.current = null;
      const pending = transcriptRef.current.trim();
      if (pending && !submittedFromVoiceRef.current) {
        submittedFromVoiceRef.current = true;
        void submitQuestion(pending);
      }
    };

    recognitionRef.current = recognition;
    try {
      setListening(true);
      recognition.start();
    } catch {
      setListening(false);
      recognitionRef.current = null;
      setError('Could not start voice recognition.');
    }
  };

  const handleToggleSpeaker = () => {
    setAutoSpeak((prev) => {
      const next = !prev;
      if (!next) {
        stopSpeaking();
      } else if (history[0]?.answer) {
        speakAnswer(history[0].answer);
      }
      return next;
    });
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  const latest = history[0] ?? null;

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 shadow-lg">
      <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-3">
        <div>
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-200">
            Ask the Match
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Grounded strictly in verified live Postgres stats — never invents numbers.
          </p>
        </div>

        {ttsSupported && (
          <button
            type="button"
            onClick={handleToggleSpeaker}
            aria-pressed={autoSpeak}
            aria-label={autoSpeak ? 'Mute spoken AI answers' : 'Read AI answers aloud'}
            title={autoSpeak ? 'Read aloud: ON' : 'Read aloud: OFF'}
            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition focus:outline-none focus:ring-2 focus:ring-emerald-400 ${
              autoSpeak
                ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-300'
                : 'border-slate-700 bg-slate-950 text-slate-400 hover:border-slate-500 hover:text-slate-200'
            }`}
          >
            {autoSpeak ? (
              <svg
                className={`h-4 w-4 ${speaking ? 'animate-pulse' : ''}`}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
              </svg>
            ) : (
              <svg
                className="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <line x1="23" y1="9" x2="17" y2="15" />
                <line x1="17" y1="9" x2="23" y2="15" />
              </svg>
            )}
          </button>
        )}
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
          placeholder={
            listening
              ? 'Listening... speak your question'
              : 'Ask about scorers, wickets, extras, run rate...'
          }
          className={`min-w-0 flex-1 rounded-xl border bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 ${
            listening
              ? 'border-rose-500/70 focus:border-rose-500 focus:ring-rose-500/40'
              : 'border-slate-700 focus:border-emerald-500 focus:ring-emerald-500/40'
          }`}
        />
        {voiceSupported && (
          <button
            type="button"
            onClick={handleToggleVoice}
            disabled={loading}
            aria-pressed={listening}
            aria-label={listening ? 'Stop voice question' : 'Ask by voice'}
            title={listening ? 'Stop listening' : 'Speak your question'}
            className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition focus:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:opacity-50 ${
              listening
                ? 'border-rose-500 bg-rose-500/20 text-rose-300 animate-pulse focus:ring-rose-400'
                : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-emerald-500 hover:text-emerald-300 focus:ring-emerald-400'
            }`}
          >
            <svg
              className="h-4 w-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
              <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
              <line x1="12" y1="19" x2="12" y2="23" />
              <line x1="8" y1="23" x2="16" y2="23" />
            </svg>
          </button>
        )}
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
          className="mt-3 flex items-start justify-between gap-2 rounded-xl border border-rose-500/45 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Dismiss ask error"
            className="rounded px-1.5 py-0.5 font-bold opacity-80 hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-rose-400"
          >
            ×
          </button>
        </div>
      )}

      <div className="mt-4 space-y-3">
        {loading && (
          <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/70 p-4">
            <div className="h-3 w-28 animate-pulse rounded bg-slate-800" />
            <div className="h-4 w-full animate-pulse rounded bg-slate-800" />
            <div className="h-4 w-3/4 animate-pulse rounded bg-slate-800" />
          </div>
        )}

        {latest && !loading && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/25 p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                Latest Answer
              </p>
              {ttsSupported && (
                <button
                  type="button"
                  onClick={() => (speaking ? stopSpeaking() : speakAnswer(latest.answer))}
                  aria-label={speaking ? 'Stop reading answer' : 'Read latest answer aloud'}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-md text-emerald-300/80 transition hover:bg-emerald-500/20 hover:text-emerald-200 focus:outline-none focus:ring-2 focus:ring-emerald-400"
                >
                  <svg
                    className="h-3.5 w-3.5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                  </svg>
                </button>
              )}
            </div>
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
            Pick a quick question above{voiceSupported ? ', tap the mic,' : ''} or type your own to
            get a stats-grounded answer.
          </div>
        )}
      </div>
    </section>
  );
}
