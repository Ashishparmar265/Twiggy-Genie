import path from 'node:path';
import dotenv from 'dotenv';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createGroq } from '@ai-sdk/groq';
import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

export type LlmProviderName = 'gemini' | 'openai' | 'groq';

const ALLOWED_PROVIDERS: ReadonlySet<LlmProviderName> = new Set([
  'gemini',
  'openai',
  'groq',
]);

/**
 * The browser may pick a provider, but never an arbitrary model id (cost/abuse);
 * a client model id is honoured only if listed in LLM_MODEL_ALLOWLIST.
 */
export function resolveClientModelChoice(body: {
  provider?: unknown;
  modelId?: unknown;
}): { provider?: LlmProviderName; modelId?: string } {
  const provider =
    typeof body.provider === 'string' &&
    ALLOWED_PROVIDERS.has(body.provider as LlmProviderName)
      ? (body.provider as LlmProviderName)
      : undefined;
  const allowlist = (process.env.LLM_MODEL_ALLOWLIST ?? '')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  const modelId =
    typeof body.modelId === 'string' && allowlist.includes(body.modelId)
      ? body.modelId
      : undefined;
  return { provider, modelId };
}

export interface ResolvedModel {
  provider: LlmProviderName;
  modelId: string;
  model: LanguageModel;
}

export function resolveLanguageModel(override?: {
  provider?: LlmProviderName;
  modelId?: string;
}): ResolvedModel {
  const providerEnv = (
    override?.provider ??
    process.env.LLM_PROVIDER ??
    'gemini'
  ).toLowerCase() as LlmProviderName;

  if (providerEnv === 'openai' || (!process.env.GOOGLE_GENERATIVE_AI_API_KEY && !process.env.GEMINI_API_KEY && process.env.OPENAI_API_KEY && !override?.provider)) {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      throw new Error('OPENAI_API_KEY is not configured.');
    }
    const openai = createOpenAI({ apiKey });
    const modelId = override?.modelId ?? (process.env.LLM_MODEL && providerEnv === 'openai' ? process.env.LLM_MODEL : 'gpt-4o-mini');
    return { provider: 'openai', modelId, model: openai(modelId) };
  }

  if (providerEnv === 'groq' || (!process.env.GOOGLE_GENERATIVE_AI_API_KEY && !process.env.GEMINI_API_KEY && process.env.GROQ_API_KEY && !override?.provider)) {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) {
      throw new Error('GROQ_API_KEY is not configured.');
    }
    const groq = createGroq({ apiKey });
    const modelId = override?.modelId ?? (process.env.LLM_MODEL && providerEnv === 'groq' ? process.env.LLM_MODEL : 'llama-3.3-70b-versatile');
    return { provider: 'groq', modelId, model: groq(modelId) };
  }

  const googleKey =
    process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY;
  if (!googleKey) {
    throw new Error(
      'No LLM API key configured. Set GOOGLE_GENERATIVE_AI_API_KEY (or GEMINI_API_KEY), OPENAI_API_KEY, or GROQ_API_KEY in .env.',
    );
  }
  const google = createGoogleGenerativeAI({ apiKey: googleKey });
  const modelId = override?.modelId ?? process.env.LLM_MODEL ?? 'gemini-3.5-flash-lite';
  return { provider: 'gemini', modelId, model: google(modelId) };
}
