import crypto from 'node:crypto';
import path from 'node:path';
import dotenv from 'dotenv';
import { sanitizeForSpeech } from '@twiggy/shared';
import type { LlmProviderName } from '@/lib/llm';
import { checkSlidingWindowLimit } from '@/lib/rate-limit';
import {
  synthesizeSpeechWithProviders,
  type VoiceLanguageHint,
} from '@/lib/voice-providers';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

export const runtime = 'nodejs';
export const maxDuration = 30;
const MAX_SPEAK_TEXT_CHARS = 4000;
const MAX_SPEAK_PAYLOAD_CHARS = 20_000;
const MAX_SPEAK_BODY_BYTES = 64 * 1024;

export async function POST(req: Request) {
  const authHeader = req.headers.get('authorization');
  if (!authHeader?.toLowerCase().startsWith('bearer ')) {
    return Response.json(
      { error: 'UNAUTHORIZED', message: 'Missing Authorization Bearer token.' },
      { status: 401 },
    );
  }

  const tokenHashKey = crypto
    .createHash('sha256')
    .update(authHeader)
    .digest('hex')
    .slice(0, 16);
  const rate = checkSlidingWindowLimit('voice-tts', tokenHashKey, 60, 60_000);
  if (!rate.allowed) {
    return Response.json(
      {
        error: 'RATE_LIMIT_EXCEEDED',
        message: `Too many speech requests. Retry after ${rate.resetSeconds}s.`,
      },
      { status: 429 },
    );
  }

  const apiBase =
    process.env.TWIGGY_API_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    'http://localhost:4000';

  const profileRes = await fetch(`${apiBase}/api/profile`, {
    headers: { Authorization: authHeader },
    cache: 'no-store',
  });
  if (!profileRes.ok) {
    return Response.json(
      { error: 'UNAUTHORIZED', message: 'Invalid or expired Bearer token.' },
      { status: 401 },
    );
  }

  const contentLengthHeader = Number(req.headers.get('content-length') || '0');
  if (
    Number.isFinite(contentLengthHeader) &&
    contentLengthHeader > MAX_SPEAK_BODY_BYTES
  ) {
    return Response.json(
      {
        error: 'PAYLOAD_TOO_LARGE',
        message: 'Speech request body exceeds 64 KB limit.',
      },
      { status: 413 },
    );
  }

  const body = (await req.json()) as {
    text?: string;
    provider?: LlmProviderName | 'edge' | 'auto';
    languageHint?: VoiceLanguageHint;
  };

  if (typeof body.text !== 'string' || !body.text.trim()) {
    return Response.json(
      { error: 'VALIDATION_ERROR', message: 'text is required.' },
      { status: 400 },
    );
  }
  if (body.text.length > MAX_SPEAK_PAYLOAD_CHARS) {
    return Response.json(
      {
        error: 'PAYLOAD_TOO_LARGE',
        message: 'Speech text exceeds maximum payload limit (20,000 characters).',
      },
      { status: 413 },
    );
  }
  if (body.text.length > MAX_SPEAK_TEXT_CHARS) {
    return Response.json(
      {
        error: 'VALIDATION_ERROR',
        message: `Speech text exceeds ${MAX_SPEAK_TEXT_CHARS} characters limit.`,
      },
      { status: 400 },
    );
  }

  const spokenText = sanitizeForSpeech(body.text);
  if (!spokenText) {
    return Response.json({ mode: 'silent', spokenText: '' });
  }

  const requestedProvider =
    body.provider === 'edge' ||
    body.provider === 'gemini' ||
    body.provider === 'openai' ||
    body.provider === 'groq' ||
    body.provider === 'auto'
      ? body.provider
      : 'auto';

  const languageHint: VoiceLanguageHint =
    body.languageHint === 'en' || body.languageHint === 'hi'
      ? body.languageHint
      : 'hinglish';

  const result = await synthesizeSpeechWithProviders({
    spokenText,
    requestedProvider,
    languageHint,
  });

  if (result.kind === 'audio') {
    return new Response(new Uint8Array(result.audioBuffer), {
      status: 200,
      headers: {
        'Content-Type': result.contentType,
        'Cache-Control': 'no-store',
        'X-Voice-Provider': result.providerUsed,
        'X-Spoken-Text': encodeURIComponent(spokenText.slice(0, 240)),
      },
    });
  }

  return Response.json({
    mode: 'browser_tts',
    spokenText: result.spokenText,
    lang: result.lang,
    providerUsed: result.providerUsed,
  });
}
