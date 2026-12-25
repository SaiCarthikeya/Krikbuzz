import type { AiProvider } from './provider.js';

export interface ModerationResult {
  allowed: boolean;
  reason?: string;
}

const MODERATION_TIMEOUT_MS = 2000;

const MODERATION_SYSTEM_PROMPT =
  "Classify this sports fan chat message as SAFE or UNSAFE. Mild sports banter like 'bad bowling' or 'what a choke' is SAFE. Hate speech, slurs, profanity, personal abuse, or threats are UNSAFE. Reply with only one word: SAFE or UNSAFE.";

const BLOCKED_PATTERNS: readonly RegExp[] = [
  /\bf+u+c+k+(?:ing|ed|er|ers|s)?\b/i,
  /\bmotherf+u+c+k+(?:er|ers|ing)?\b/i,
  /\bsh+i+t+(?:ty|head|heads|s)?\b/i,
  /\bbullshit\b/i,
  /\bb+i+t+c+h+(?:es|y|ing)?\b/i,
  /\basshole(?:s)?\b/i,
  /\bbastard(?:s)?\b/i,
  /\bcunt(?:s)?\b/i,
  /\bdick(?:head|heads|s)?\b/i,
  /\bwanker(?:s)?\b/i,
  /\bprick(?:s)?\b/i,
  /\bpiss\s+off\b/i,
  /\bstfu\b/i,
  /\bfag(?:got)?s?\b/i,
  /\bnigg(?:er|ers|a|as)\b/i,
  /\bretard(?:ed|s)?\b/i,
  /\bslut(?:s)?\b/i,
  /\bwhore(?:s)?\b/i,
  /\bchink(?:s)?\b/i,
  /\bkike(?:s)?\b/i,
  /\bspic(?:s)?\b/i,
  /\bkill\s+(?:yourself|you|him|her|them)\b/i,
  /\bgo\s+die\b/i,
  /\bkys\b/i,
  /\b(?:i'll|i\s+will)\s+(?:hurt|beat|kill)\s+you\b/i,
  /\byou(?:'re|\s+are)\s+(?:trash|scum|worthless)\b/i,
];

export function matchesLocalProfanityFilter(text: string): boolean {
  return BLOCKED_PATTERNS.some((pattern) => pattern.test(text));
}

export async function moderateChatMessage(
  text: string,
  aiProvider: AiProvider,
): Promise<ModerationResult> {
  // Step 1: fast local regex check (0ms)
  if (matchesLocalProfanityFilter(text)) {
    return { allowed: false, reason: 'Abusive language detected' };
  }

  // Step 2: fast LLM SAFE/UNSAFE classification (2000ms timeout)
  try {
    const verdict = await aiProvider.generate({
      systemPrompt: MODERATION_SYSTEM_PROMPT,
      userPrompt: text,
      timeoutMs: MODERATION_TIMEOUT_MS,
      temperature: 0,
      maxTokens: 16,
    });

    if (verdict && /\bUNSAFE\b/i.test(verdict)) {
      return { allowed: false, reason: 'Message blocked by moderation' };
    }
  } catch (err) {
    console.warn('[ai:moderation] LLM moderation failed, allowing after local check:', err);
  }

  return { allowed: true };
}
