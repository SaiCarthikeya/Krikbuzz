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
): Promise<string | null> {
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
    console.warn(`[ai] Gemini returned HTTP ${res.status}${detail}`);
    return null;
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
    return null;
  }

  return text;
}

async function callGroq(
  apiKey: string,
  model: string,
  options: AiGenerateOptions,
  timeoutMs: number,
): Promise<string | null> {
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
    console.warn(`[ai] Groq returned HTTP ${res.status}`);
    return null;
  }

  const data = (await res.json()) as GroqResponse;
  const text = data.choices?.[0]?.message?.content?.trim();
  return text && text.length > 0 ? text : null;
}

export function createAiProvider(config: AiProviderConfig): AiProvider {
  const ordered: AiProviderName[] =
    config.aiPrimaryProvider === 'groq' ? ['groq', 'gemini'] : ['gemini', 'groq'];

  return {
    async generate(options: AiGenerateOptions): Promise<string | null> {
      const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

      for (const provider of ordered) {
        if (provider === 'gemini') {
          if (!config.geminiApiKey) continue;
          try {
            const text = await callGemini(
              config.geminiApiKey,
              config.geminiModel,
              options,
              timeoutMs,
            );
            if (text !== null) return text;
          } catch (err) {
            const reason = err instanceof Error ? err.message : String(err);
            console.warn(`[ai] Gemini request failed (${reason}); failing over if available`);
          }
        } else {
          if (!config.groqApiKey) continue;
          try {
            const text = await callGroq(
              config.groqApiKey,
              config.groqModel,
              options,
              timeoutMs,
            );
            if (text !== null) return text;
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
