import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Mic, MicOff, Search, Volume2, VolumeX, X } from 'lucide-react';
import { ApiError, askMatch } from '../lib/api';
import { cn } from '../lib/utils';
import { Alert } from './ui/alert';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Input } from './ui/input';
import { Skeleton } from './ui/skeleton';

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
}

function getVoiceErrorMessage(code: string): string | null {
  switch (code) {
    case 'aborted':
      return null;
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone access is blocked. Allow it in your browser settings to use voice.';
    case 'no-speech':
      return "Didn't catch anything — tap the mic and try again.";
    case 'audio-capture':
      return 'No microphone found, or another app is using it.';
    case 'network':
      return "Voice isn't connecting in this browser right now. Try Chrome or Edge, or type your question.";
    case 'language-not-supported':
      return 'Voice input is not available for English here. Type your question instead.';
    default:
      return "Voice couldn't pick that up. Try typing your question.";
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
          : "Couldn't check the stats just now. Give it another shot.",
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
      setError('Voice needs HTTPS (or localhost). Open over HTTPS or type your question.');
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError('Voice needs an internet connection. Reconnect or type your question.');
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
      const message = getVoiceErrorMessage(event.error ?? 'unknown');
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
      setError("Couldn't start listening. Try again.");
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
    <Card>
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-1.5">
            <Search className="h-4 w-4 text-primary" />
            Match Q&A
          </CardTitle>
          <CardDescription>Teams, players, and live stats from this match</CardDescription>
        </div>

        {ttsSupported && (
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={handleToggleSpeaker}
            aria-pressed={autoSpeak}
            aria-label={autoSpeak ? 'Mute readout' : 'Read answers aloud'}
            title={autoSpeak ? 'Read aloud: on' : 'Read aloud: off'}
            className={cn(
              'border',
              autoSpeak
                ? 'border-primary/40 bg-primary/10 text-primary hover:bg-primary/15'
                : 'border-border bg-secondary/50 text-muted-foreground',
            )}
          >
            {autoSpeak ? (
              <Volume2 className={cn('h-4 w-4', speaking && 'animate-pulse')} />
            ) : (
              <VolumeX className="h-4 w-4" />
            )}
          </Button>
        )}
      </CardHeader>

      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {QUICK_ASKS.map((chip) => (
            <button
              key={chip}
              type="button"
              disabled={loading}
              onClick={() => void submitQuestion(chip)}
              className="rounded-full border border-primary/25 bg-primary/[0.08] px-3 py-1 text-xs font-medium text-primary transition hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              {chip}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="flex gap-2">
          <label htmlFor="ask-match-input" className="sr-only">
            Ask a question about the match
          </label>
          <Input
            id="ask-match-input"
            value={question}
            maxLength={300}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={
              listening
                ? 'Listening...'
                : 'Ask about teams, players, score, wickets...'
            }
            className={cn(
              'min-w-0 flex-1',
              listening && 'border-rose-500/70 focus-visible:ring-rose-500/40',
            )}
          />
          {voiceSupported && (
            <Button
              variant={listening ? 'destructive' : 'outline'}
              size="icon"
              onClick={handleToggleVoice}
              disabled={loading}
              aria-pressed={listening}
              aria-label={listening ? 'Stop listening' : 'Ask by voice'}
              title={listening ? 'Stop listening' : 'Speak your question'}
              className={cn('h-10 w-10 shrink-0', listening && 'animate-pulse')}
            >
              {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </Button>
          )}
          <Button
            type="submit"
            disabled={loading || question.trim().length === 0}
            className="h-10 shrink-0 px-4"
          >
            {loading ? 'Checking...' : 'Ask'}
          </Button>
        </form>

        {error && (
          <Alert role="alert" variant="destructive">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              aria-label="Dismiss ask error"
              className="rounded p-0.5 opacity-80 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </Alert>
        )}

        <div className="space-y-2.5 pt-1">
          {loading && (
            <div className="space-y-2 rounded-xl border border-border bg-muted/40 p-4">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-3/4" />
            </div>
          )}

          {latest && !loading && (
            <div className="rounded-xl border border-primary/25 bg-primary/[0.07] p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-primary">
                  Answer
                </p>
                {ttsSupported && (
                  <button
                    type="button"
                    onClick={() => (speaking ? stopSpeaking() : speakAnswer(latest.answer))}
                    aria-label={speaking ? 'Stop reading answer' : 'Read answer aloud'}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-md text-primary/80 transition hover:bg-primary/15 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{latest.question}</p>
              <p className="mt-1.5 text-sm leading-relaxed text-foreground">{latest.answer}</p>
            </div>
          )}

          {history.length > 1 && (
            <div className="space-y-2 pt-1">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Earlier
              </p>
              {history.slice(1).map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-border bg-muted/35 p-3 text-xs"
                >
                  <p className="font-semibold text-foreground">{item.question}</p>
                  <p className="mt-1 text-muted-foreground">{item.answer}</p>
                </div>
              ))}
            </div>
          )}

          {!latest && !loading && (
            <div className="rounded-xl border border-dashed border-border bg-muted/30 p-5 text-center text-xs text-muted-foreground">
              Ask anything about this match — teams, players, runs, wickets, or overs.
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
