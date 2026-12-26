import type { AiProviderName } from '../config.js';

export interface AiGenerateOptions {
  systemPrompt: string;
  userPrompt: string;
  timeoutMs?: number;
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
}

export interface AiProvider {
  generate(options: AiGenerateOptions): Promise<string | null>;
}

export interface AiProviderConfig {
  aiPrimaryProvider: AiProviderName;
  geminiApiKey: string;
  geminiModel: string;
  groqApiKey: string;
  groqModel: string;
}

const DEFAULT_TIMEOUT_MS = 4000;
const DEFAULT_RATE_LIMIT_COOLDOWN_MS = 60_000;
const MIN_RATE_LIMIT_COOLDOWN_MS = 15_000;
const MAX_RATE_LIMIT_COOLDOWN_MS = 120_000;

interface ProviderCallResult {
  text: string | null;
  retryAfterMs?: number;
}

function parseRetryAfterMs(headerValue: string | null): number {
  if (!headerValue) return DEFAULT_RATE_LIMIT_COOLDOWN_MS;
  const seconds = Number.parseFloat(headerValue.trim());
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(
      MAX_RATE_LIMIT_COOLDOWN_MS,
      Math.max(MIN_RATE_LIMIT_COOLDOWN_MS, Math.round(seconds * 1000)),
    );
  }
  const dateMs = Date.parse(headerValue);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    if (delta > 0) {
      return Math.min(
        MAX_RATE_LIMIT_COOLDOWN_MS,
        Math.max(MIN_RATE_LIMIT_COOLDOWN_MS, delta),
      );
    }
  }
  return DEFAULT_RATE_LIMIT_COOLDOWN_MS;
}

interface GeminiResponse {
  candidates?: Array<{
    finishReason?: string;
    content?: {
      parts?: Array<{ text?: string; thought?: boolean }>;
    };
  }>;
}

interface GroqResponse {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function callGemini(
  apiKey: string,
  model: string,
  options: AiGenerateOptions,
  timeoutMs: number,
): Promise<ProviderCallResult> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const generationConfig: Record<string, unknown> = {
    temperature: options.temperature ?? 0.3,
    maxOutputTokens: options.maxTokens ?? 256,
  };
  if (options.jsonMode) {
    generationConfig.responseMimeType = 'application/json';
  }

  const res = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: options.systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: options.userPrompt }] }],
        generationConfig,
      }),
    },
    timeoutMs,
  );

  if (res.status === 429 || res.status >= 500 || !res.ok) {
    let detail = '';
    try {
      const raw = (await res.text()).replace(/\s+/g, ' ').trim();
      detail = raw ? `: ${raw.slice(0, 200)}` : '';
    } catch {
      // Ignore body read failures
    }
    const retryAfterMs =
      res.status === 429 ? parseRetryAfterMs(res.headers.get('retry-after')) : undefined;
    console.warn(
      `[ai] Gemini returned HTTP ${res.status}${retryAfterMs ? ` (cooling down ${Math.round(retryAfterMs / 1000)}s)` : ''}${detail}`,
    );
    return { text: null, retryAfterMs };
  }

  const data = (await res.json()) as GeminiResponse;
  const candidate = data.candidates?.[0];
  const text = candidate?.content?.parts
    ?.filter((part) => !part.thought)
    .map((part) => part.text ?? '')
    .join('')
    .trim();

  if (!text) {
    console.warn(
      `[ai] Gemini returned empty text (finishReason=${candidate?.finishReason ?? 'none'})`,
    );
    return { text: null };
  }

  return { text };
}

async function callGroq(
  apiKey: string,
  model: string,
  options: AiGenerateOptions,
  timeoutMs: number,
): Promise<ProviderCallResult> {
  const body: Record<string, unknown> = {
    model,
    messages: [
      { role: 'system', content: options.systemPrompt },
      { role: 'user', content: options.userPrompt },
    ],
    temperature: options.temperature ?? 0.3,
    max_tokens: options.maxTokens ?? 256,
  };
  if (options.jsonMode) {
    body.response_format = { type: 'json_object' };
  }

  const res = await fetchWithTimeout(
    'https://api.groq.com/openai/v1/chat/completions',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    },
    timeoutMs,
  );

  if (res.status === 429 || res.status >= 500 || !res.ok) {
    const retryAfterMs =
      res.status === 429 ? parseRetryAfterMs(res.headers.get('retry-after')) : undefined;
    console.warn(
      `[ai] Groq returned HTTP ${res.status}${retryAfterMs ? ` (cooling down ${Math.round(retryAfterMs / 1000)}s)` : ''}`,
    );
    return { text: null, retryAfterMs };
  }

  const data = (await res.json()) as GroqResponse;
  const text = data.choices?.[0]?.message?.content?.trim();
  return { text: text && text.length > 0 ? text : null };
}

export function createAiProvider(config: AiProviderConfig): AiProvider {
  const ordered: AiProviderName[] =
    config.aiPrimaryProvider === 'groq' ? ['groq', 'gemini'] : ['gemini', 'groq'];
  const cooldownUntil = new Map<AiProviderName, number>();

  return {
    async generate(options: AiGenerateOptions): Promise<string | null> {
      const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      const now = Date.now();

      for (const provider of ordered) {
        const until = cooldownUntil.get(provider) ?? 0;
        if (now < until) {
          continue;
        }

        if (provider === 'gemini') {
          if (!config.geminiApiKey) continue;
          try {
            const result = await callGemini(
              config.geminiApiKey,
              config.geminiModel,
              options,
              timeoutMs,
            );
            if (result.retryAfterMs) {
              cooldownUntil.set('gemini', Date.now() + result.retryAfterMs);
            }
            if (result.text !== null) return result.text;
          } catch (err) {
            const reason = err instanceof Error ? err.message : String(err);
            console.warn(`[ai] Gemini request failed (${reason}); failing over if available`);
          }
        } else {
          if (!config.groqApiKey) continue;
          try {
            const result = await callGroq(
              config.groqApiKey,
              config.groqModel,
              options,
              timeoutMs,
            );
            if (result.retryAfterMs) {
              cooldownUntil.set('groq', Date.now() + result.retryAfterMs);
            }
            if (result.text !== null) return result.text;
          } catch (err) {
            const reason = err instanceof Error ? err.message : String(err);
            console.warn(`[ai] Groq request failed (${reason}); failing over if available`);
          }
        }
      }

      return null;
    },
  };
}
