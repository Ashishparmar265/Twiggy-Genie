import crypto from 'node:crypto';
import path from 'node:path';
import dotenv from 'dotenv';
import type { LlmProviderName } from '@/lib/llm';
import { checkSlidingWindowLimit } from '@/lib/rate-limit';
import {
  normalizeAudioMimeType,
  transcribeAudioWithProviders,
  type VoiceLanguageHint,
} from '@/lib/voice-providers';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

export const maxDuration = 30;
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;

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
  const rate = checkSlidingWindowLimit('voice-stt', tokenHashKey, 60, 60_000);
  if (!rate.allowed) {
    return Response.json(
      {
        error: 'RATE_LIMIT_EXCEEDED',
        message: `Too many voice transcription requests. Retry after ${rate.resetSeconds}s.`,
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
    contentLengthHeader > MAX_AUDIO_BYTES + 128 * 1024
  ) {
    return Response.json(
      {
        error: 'PAYLOAD_TOO_LARGE',
        message: 'Audio payload exceeds 10 MB limit.',
      },
      { status: 413 },
    );
  }

  const formData = await req.formData();
  const audioFile = formData.get('audio');
  if (!(audioFile instanceof Blob)) {
    return Response.json(
      { error: 'VALIDATION_ERROR', message: 'audio file field is required.' },
      { status: 400 },
    );
  }
  if (audioFile.size === 0) {
    return Response.json(
      {
        error: 'VALIDATION_ERROR',
        message: 'Audio recording is empty.',
      },
      { status: 400 },
    );
  }
  if (audioFile.size > MAX_AUDIO_BYTES) {
    return Response.json(
      {
        error: 'PAYLOAD_TOO_LARGE',
        message: 'Audio recording exceeds 10 MB limit.',
      },
      { status: 413 },
    );
  }

  const rawProvider = formData.get('provider');
  const requestedProvider =
    rawProvider === 'gemini' ||
    rawProvider === 'openai' ||
    rawProvider === 'groq' ||
    rawProvider === 'auto'
      ? (rawProvider as LlmProviderName | 'auto')
      : 'auto';

  const rawLang = formData.get('languageHint');
  const languageHint: VoiceLanguageHint =
    rawLang === 'en' || rawLang === 'hi' || rawLang === 'hinglish'
      ? rawLang
      : 'hinglish';

  const startedAt = Date.now();
  const audioBuffer = Buffer.from(await audioFile.arrayBuffer());
  const mimeType = normalizeAudioMimeType(audioFile.type);

  try {
    const result = await transcribeAudioWithProviders({
      audioBuffer,
      mimeType,
      requestedProvider,
      languageHint,
    });

    return Response.json({
      transcript: result.transcript,
      providerUsed: result.providerUsed,
      attempted: result.attempted,
      latencyMs: Date.now() - startedAt,
    });
  } catch (err) {
    return Response.json(
      {
        error: 'STT_FAILED',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to transcribe audio with configured providers.',
      },
      { status: 502 },
    );
  }
}
