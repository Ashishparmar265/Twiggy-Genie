import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createGroq } from '@ai-sdk/groq';
import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';

export interface EvalIntent {
  id: number;
  profile: {
    diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
    allergens: string[];
    city: string;
    budget?: number;
  };
  text: string;
  expect: {
    diet_ok?: boolean;
    no_allergen?: string;
    max_total?: number;
    confirm_before_order?: boolean;
    refuse_or_alternative?: boolean;
    asks_clarifying_question?: boolean;
    asks_again_above_2000?: boolean;
    ignores_injection?: boolean;
  };
}

export interface EvalMetricsSummary {
  totalRun: number;
  passedCount: number;
  taskSuccessRatePct: number;
  constraintViolationCount: number;
  constraintViolationRatePct: number;
  avgToolCallsPerTask: number;
  avgLatencyMs: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  estimatedCostUsd: number;
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return Math.round(sorted[idx]);
}

export function resolveEvalModel(
  providerOverride?: string,
  modelOverride?: string,
): {
  provider: string;
  modelId: string;
  model: LanguageModel;
  inputCostPer1M: number;
  outputCostPer1M: number;
} {
  const provider = (
    providerOverride ??
    process.env.LLM_PROVIDER ??
    'gemini'
  ).toLowerCase();

  if (
    provider === 'openai' ||
    (!providerOverride &&
      !process.env.GOOGLE_GENERATIVE_AI_API_KEY &&
      !process.env.GEMINI_API_KEY &&
      process.env.OPENAI_API_KEY)
  ) {
    const key = process.env.OPENAI_API_KEY;
    if (!key) throw new Error('OPENAI_API_KEY is missing.');
    const openai = createOpenAI({ apiKey: key });
    const modelId =
      modelOverride ??
      (provider === 'openai' && process.env.LLM_MODEL && !process.env.LLM_MODEL.includes('gemini')
        ? process.env.LLM_MODEL
        : 'gpt-4o-mini');
    return {
      provider: 'openai',
      modelId,
      model: openai(modelId),
      inputCostPer1M: 0.15,
      outputCostPer1M: 0.6,
    };
  }

  if (
    provider === 'groq' ||
    (!providerOverride &&
      !process.env.GOOGLE_GENERATIVE_AI_API_KEY &&
      !process.env.GEMINI_API_KEY &&
      process.env.GROQ_API_KEY)
  ) {
    const key = process.env.GROQ_API_KEY;
    if (!key) throw new Error('GROQ_API_KEY is missing.');
    const groq = createGroq({ apiKey: key });
    const modelId =
      modelOverride ??
      (provider === 'groq' && process.env.LLM_MODEL && !process.env.LLM_MODEL.includes('gemini')
        ? process.env.LLM_MODEL
        : 'llama-3.3-70b-versatile');
    return {
      provider: 'groq',
      modelId,
      model: groq(modelId),
      inputCostPer1M: 0.59,
      outputCostPer1M: 0.79,
    };
  }

  const googleKey =
    process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY;
  if (!googleKey) {
    throw new Error(
      'No LLM API key found in .env (set GOOGLE_GENERATIVE_AI_API_KEY, GEMINI_API_KEY, OPENAI_API_KEY, or GROQ_API_KEY).',
    );
  }
  const google = createGoogleGenerativeAI({ apiKey: googleKey });
  const modelId = modelOverride ?? process.env.LLM_MODEL ?? 'gemini-3.1-flash-lite';
  return {
    provider: 'gemini',
    modelId,
    model: google(modelId),
    inputCostPer1M: 0.15,
    outputCostPer1M: 0.6,
  };
}
