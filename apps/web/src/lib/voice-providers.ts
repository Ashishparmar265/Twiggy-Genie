import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { detectUserLanguageRegister } from '@twiggy/shared';
import { generateText } from 'ai';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import type { LlmProviderName } from './llm';

export type VoiceProviderName = LlmProviderName;
export type TtsProviderName = VoiceProviderName | 'edge' | 'browser';
export type VoiceLanguageHint = 'hinglish' | 'en' | 'hi';

export const HINGLISH_STT_HINT =
  'Hinglish Indian food ordering conversation: masala dosa, paneer butter masala, biryani, vada pav, pav bhaji, chole bhature, idli sambar, medu vada, teekha, chatpata, halka, jain, bina pyaaz lehsun, mungfali, add karo, order confirm karo, place karo, rupees.';

const WHISPER_SILENCE_ARTIFACTS = new Set([
  'thank you',
  'thank you.',
  'thank you for watching',
  'thank you for watching.',
  'thanks for watching',
  'thanks for watching.',
  'thanks for listening',
  'thanks for listening.',
  'you',
  'bye',
  'bye.',
  'subscribe',
  'subtitles by the amara org community',
]);

export function normalizeAudioMimeType(raw?: string | null): string {
  const base = (raw || 'audio/webm').split(';')[0]?.trim().toLowerCase();
  if (
    base === 'audio/webm' ||
    base === 'audio/mp4' ||
    base === 'audio/mpeg' ||
    base === 'audio/mp3' ||
    base === 'audio/ogg' ||
    base === 'audio/wav' ||
    base === 'audio/x-wav'
  ) {
    return base === 'audio/x-wav' ? 'audio/wav' : base;
  }
  return 'audio/webm';
}

export function extensionForMimeType(mimeType: string): string {
  switch (mimeType) {
    case 'audio/mp4':
      return 'm4a';
    case 'audio/mpeg':
    case 'audio/mp3':
      return 'mp3';
    case 'audio/ogg':
      return 'ogg';
    case 'audio/wav':
      return 'wav';
    default:
      return 'webm';
  }
}

export function filterWhisperHallucinations(
  transcript: string,
  audioByteLength: number,
): string {
  if (audioByteLength <= 0) return '';
  const trimmed = transcript.trim();
  if (!trimmed) return '';
  const normalized = trimmed.toLowerCase().replace(/[^\w\s.]/g, '').trim();
  if (
    WHISPER_SILENCE_ARTIFACTS.has(normalized) ||
    normalized.startsWith('subtitles by') ||
    normalized.includes('amara.org')
  ) {
    return '';
  }
  if (audioByteLength < 2500 && trimmed.split(/\s+/).length <= 1 && trimmed.length <= 4) {
    return '';
  }
  return trimmed;
}

export function hasProviderKey(
  provider: VoiceProviderName,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  switch (provider) {
    case 'groq':
      return Boolean(env.GROQ_API_KEY);
    case 'openai':
      return Boolean(env.OPENAI_API_KEY);
    case 'gemini':
      return Boolean(env.GOOGLE_GENERATIVE_AI_API_KEY || env.GEMINI_API_KEY);
  }
}

export function buildVoiceProviderOrder(
  requested: VoiceProviderName | 'auto' | undefined,
  defaultOrder: readonly VoiceProviderName[],
  env: NodeJS.ProcessEnv = process.env,
): VoiceProviderName[] {
  const candidates: VoiceProviderName[] = [];
  if (requested && requested !== 'auto' && hasProviderKey(requested, env)) {
    candidates.push(requested);
  }
  for (const p of defaultOrder) {
    if (!candidates.includes(p) && hasProviderKey(p, env)) {
      candidates.push(p);
    }
  }
  return candidates;
}

/**
 * Wraps raw 16-bit signed linear PCM mono/stereo samples with a standard 44-byte RIFF/WAVE header.
 */
export function pcm16ToWavBuffer(
  pcmData: Buffer,
  sampleRate = 24000,
  numChannels = 1,
): Buffer {
  const bitsPerSample = 16;
  const alignedPcm =
    pcmData.length % 2 === 1 ? pcmData.subarray(0, pcmData.length - 1) : pcmData;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0);
  header.writeUInt32LE(36 + alignedPcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM subchunk size
  header.writeUInt16LE(1, 20); // PCM format = 1
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(alignedPcm.length, 40);

  return Buffer.concat([header, alignedPcm]);
}

async function transcribeWithOpenAiCompatible(params: {
  url: string;
  apiKey: string;
  model: string;
  audioBuffer: Buffer;
  mimeType: string;
  languageHint: VoiceLanguageHint;
}): Promise<string> {
  const form = new FormData();
  const ext = extensionForMimeType(params.mimeType);
  const blob = new Blob([new Uint8Array(params.audioBuffer)], {
    type: params.mimeType,
  });
  form.append('file', blob, `voice-input.${ext}`);
  form.append('model', params.model);
  form.append('response_format', 'json');
  form.append('temperature', '0');
  form.append('prompt', HINGLISH_STT_HINT);
  if (params.languageHint === 'en') {
    form.append('language', 'en');
  } else if (params.languageHint === 'hi') {
    form.append('language', 'hi');
  }

  const res = await fetch(params.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.apiKey}`,
    },
    body: form,
    signal: AbortSignal.timeout(20_000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`STT HTTP ${res.status}: ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as { text?: string };
  return (data.text ?? '').trim();
}

async function transcribeWithGemini(params: {
  apiKey: string;
  audioBuffer: Buffer;
  mimeType: string;
  languageHint: VoiceLanguageHint;
}): Promise<string> {
  const google = createGoogleGenerativeAI({ apiKey: params.apiKey });
  const modelCandidates = Array.from(
    new Set([
      process.env.GEMINI_STT_MODEL,
      'gemini-2.5-flash',
      process.env.LLM_MODEL,
      'gemini-2.0-flash',
    ].filter((m): m is string => Boolean(m))),
  );

  const instruction =
    params.languageHint === 'en'
      ? 'Transcribe the spoken audio verbatim in English. Output ONLY the plain transcript text with no quotes or commentary. If silent or unintelligible noise, return an empty string.'
      : 'Transcribe the spoken audio verbatim. The speaker is ordering food in India and may speak English, Hindi, or code-mixed Hinglish. Output ONLY the plain transcript in natural Romanized Hinglish/English script (use standard English spelling for English words and readable Roman Hindi like "kuch teekha paneer bhej do"). Do not reply to the user, do not add quotes or commentary. If silent or just background noise, return an empty string.';

  let lastErr: unknown;
  for (const modelId of modelCandidates) {
    try {
      const result = await generateText({
        model: google(modelId),
        maxRetries: 1,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: instruction },
              {
                type: 'file',
                data: new Uint8Array(params.audioBuffer),
                mediaType: params.mimeType,
              },
            ],
          },
        ],
        abortSignal: AbortSignal.timeout(20_000),
      });
      return result.text.replace(/^["']|["']$/g, '').trim();
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Gemini STT failed');
}

export async function transcribeAudioWithProviders(params: {
  audioBuffer: Buffer;
  mimeType: string;
  requestedProvider?: VoiceProviderName | 'auto';
  languageHint?: VoiceLanguageHint;
}): Promise<{
  transcript: string;
  providerUsed: VoiceProviderName;
  attempted: VoiceProviderName[];
}> {
  const languageHint = params.languageHint ?? 'hinglish';
  const order = buildVoiceProviderOrder(params.requestedProvider, [
    'groq',
    'openai',
    'gemini',
  ]);

  if (order.length === 0) {
    throw new Error(
      'No STT API keys configured. Set GROQ_API_KEY, OPENAI_API_KEY, or GOOGLE_GENERATIVE_AI_API_KEY / GEMINI_API_KEY.',
    );
  }

  const errors: string[] = [];
  const attempted: VoiceProviderName[] = [];

  for (const provider of order) {
    attempted.push(provider);
    try {
      let rawText = '';
      if (provider === 'groq') {
        rawText = await transcribeWithOpenAiCompatible({
          url: 'https://api.groq.com/openai/v1/audio/transcriptions',
          apiKey: process.env.GROQ_API_KEY!,
          model: process.env.GROQ_STT_MODEL || 'whisper-large-v3-turbo',
          audioBuffer: params.audioBuffer,
          mimeType: params.mimeType,
          languageHint,
        });
      } else if (provider === 'openai') {
        try {
          rawText = await transcribeWithOpenAiCompatible({
            url: 'https://api.openai.com/v1/audio/transcriptions',
            apiKey: process.env.OPENAI_API_KEY!,
            model: process.env.OPENAI_STT_MODEL || 'gpt-4o-mini-transcribe',
            audioBuffer: params.audioBuffer,
            mimeType: params.mimeType,
            languageHint,
          });
        } catch {
          rawText = await transcribeWithOpenAiCompatible({
            url: 'https://api.openai.com/v1/audio/transcriptions',
            apiKey: process.env.OPENAI_API_KEY!,
            model: 'whisper-1',
            audioBuffer: params.audioBuffer,
            mimeType: params.mimeType,
            languageHint,
          });
        }
      } else {
        const googleKey =
          process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY;
        rawText = await transcribeWithGemini({
          apiKey: googleKey!,
          audioBuffer: params.audioBuffer,
          mimeType: params.mimeType,
          languageHint,
        });
      }

      const transcript = filterWhisperHallucinations(
        rawText,
        params.audioBuffer.length,
      );
      return { transcript, providerUsed: provider, attempted };
    } catch (err) {
      errors.push(
        `${provider}: ${err instanceof Error ? err.message : 'failed'}`,
      );
    }
  }

  throw new Error(`All STT providers failed (${errors.join(' | ')})`);
}

async function synthesizeWithOpenAi(
  apiKey: string,
  spokenText: string,
): Promise<{ audioBuffer: Buffer; contentType: string }> {
  const tryRequest = async (model: string, voice: string, withInstructions: boolean) => {
    const payload: Record<string, unknown> = {
      model,
      voice,
      input: spokenText,
      response_format: 'mp3',
    };
    if (withInstructions) {
      payload.instructions =
        'Speak warmly and naturally with clear Indian English and Hinglish pronunciation.';
    }
    const res = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`OpenAI TTS HTTP ${res.status}: ${txt.slice(0, 160)}`);
    }
    return Buffer.from(await res.arrayBuffer());
  };

  try {
    const buf = await tryRequest(
      process.env.OPENAI_TTS_MODEL || 'gpt-4o-mini-tts',
      'coral',
      true,
    );
    return { audioBuffer: buf, contentType: 'audio/mpeg' };
  } catch {
    const buf = await tryRequest('tts-1', 'nova', false);
    return { audioBuffer: buf, contentType: 'audio/mpeg' };
  }
}

async function synthesizeWithGemini(
  apiKey: string,
  spokenText: string,
): Promise<{ audioBuffer: Buffer; contentType: string }> {
  const model = process.env.GEMINI_TTS_MODEL || 'gemini-2.5-flash-preview-tts';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            {
              text: `Read the following food assistant message warmly in clear Indian English / Hinglish:\n${spokenText}`,
            },
          ],
        },
      ],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: 'Kore',
            },
          },
        },
      },
    }),
    signal: AbortSignal.timeout(20_000),
  });

  if (!res.ok) {
    const errTxt = await res.text().catch(() => '');
    throw new Error(`Gemini TTS HTTP ${res.status}: ${errTxt.slice(0, 160)}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{
          inlineData?: { mimeType?: string; data?: string };
        }>;
      };
    }>;
  };

  const inline = data.candidates?.[0]?.content?.parts?.find(
    (p) => p.inlineData?.data,
  )?.inlineData;

  if (!inline?.data) {
    throw new Error('Gemini TTS returned no inline audio data');
  }

  const rawBuf = Buffer.from(inline.data, 'base64');
  if (rawBuf.length < 2) {
    throw new Error('Gemini TTS returned empty PCM audio');
  }
  const mime = (inline.mimeType || '').toLowerCase();
  if (mime.includes('wav')) {
    return { audioBuffer: rawBuf, contentType: 'audio/wav' };
  }
  if (mime.includes('mp3') || mime.includes('mpeg')) {
    return { audioBuffer: rawBuf, contentType: 'audio/mpeg' };
  }

  const rateMatch = mime.match(/rate=(\d+)/);
  const sampleRate = rateMatch ? Number.parseInt(rateMatch[1], 10) : 24000;
  return {
    audioBuffer: pcm16ToWavBuffer(rawBuf, sampleRate, 1),
    contentType: 'audio/wav',
  };
}

async function synthesizeWithGroqOrpheus(
  apiKey: string,
  spokenText: string,
): Promise<{ audioBuffer: Buffer; contentType: string }> {
  if (spokenText.length > 200) {
    throw new Error('Groq Orpheus TTS supports inputs up to 200 characters');
  }
  const res = await fetch('https://api.groq.com/openai/v1/audio/speech', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: process.env.GROQ_TTS_MODEL || 'canopylabs/orpheus-v1-english',
      voice: process.env.GROQ_TTS_VOICE || 'troy',
      input: spokenText,
      response_format: 'wav',
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Groq Orpheus TTS HTTP ${res.status}: ${txt.slice(0, 160)}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 44) {
    throw new Error('Groq Orpheus TTS returned empty WAV audio');
  }
  return { audioBuffer: buf, contentType: 'audio/wav' };
}

export function resolveEdgeTtsVoice(
  spokenText: string,
  languageHint?: VoiceLanguageHint,
  env: NodeJS.ProcessEnv = process.env,
): { voiceName: string; lang: string } {
  const isHindiOrHinglish =
    languageHint === 'hi' ||
    (languageHint !== 'en' &&
      (/[\u0900-\u097F]/.test(spokenText) ||
        detectUserLanguageRegister(spokenText) === 'hinglish'));

  if (isHindiOrHinglish) {
    return {
      voiceName: env.EDGE_TTS_VOICE_HI || 'hi-IN-SwaraNeural',
      lang: 'hi-IN',
    };
  }
  return {
    voiceName: env.EDGE_TTS_VOICE_EN || 'en-IN-NeerjaNeural',
    lang: 'en-IN',
  };
}

async function synthesizeWithEdgeTtsOnce(
  voiceName: string,
  spokenText: string,
): Promise<{ audioBuffer: Buffer; contentType: string }> {
  const tts = new MsEdgeTTS({
    connectionTimeoutMs: 7000,
    synthesisTimeoutMs: 10000,
  });

  try {
    await tts.setMetadata(
      voiceName,
      OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3,
    );
    const { audioStream } = tts.toStream(spokenText);
    const chunks: Buffer[] = [];
    for await (const chunk of audioStream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const audioBuffer = Buffer.concat(chunks);
    if (audioBuffer.length === 0) {
      throw new Error('Edge TTS returned empty audio stream');
    }
    return { audioBuffer, contentType: 'audio/mpeg' };
  } finally {
    try {
      tts.close();
    } catch {
      // Ignore cleanup errors on already-closed sockets
    }
  }
}

async function synthesizeWithEdgeTts(
  spokenText: string,
  languageHint: VoiceLanguageHint,
): Promise<{ audioBuffer: Buffer; contentType: string }> {
  if (process.env.DISABLE_EDGE_TTS === 'true') {
    throw new Error('Edge TTS disabled via DISABLE_EDGE_TTS');
  }

  const { voiceName } = resolveEdgeTtsVoice(spokenText, languageHint);
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await synthesizeWithEdgeTtsOnce(voiceName, spokenText);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Edge TTS failed');
}

export async function synthesizeSpeechWithProviders(params: {
  spokenText: string;
  requestedProvider?: VoiceProviderName | 'edge' | 'auto';
  languageHint?: VoiceLanguageHint;
  edgeSynthesizer?: (
    spokenText: string,
    languageHint: VoiceLanguageHint,
  ) => Promise<{ audioBuffer: Buffer; contentType: string }>;
}): Promise<
  | {
      kind: 'audio';
      audioBuffer: Buffer;
      contentType: string;
      providerUsed: 'edge' | 'groq' | 'gemini' | 'openai';
    }
  | {
      kind: 'browser_tts';
      spokenText: string;
      lang: string;
      providerUsed: 'browser';
    }
> {
  const languageHint = params.languageHint ?? 'hinglish';
  const runEdge = params.edgeSynthesizer ?? synthesizeWithEdgeTts;
  const order: Array<'edge' | 'groq' | 'gemini' | 'openai'> = [];
  const pushUnique = (p: 'edge' | 'groq' | 'gemini' | 'openai') => {
    if (!order.includes(p)) order.push(p);
  };

  if (
    params.requestedProvider &&
    params.requestedProvider !== 'auto' &&
    params.requestedProvider !== 'edge'
  ) {
    if (hasProviderKey(params.requestedProvider)) {
      pushUnique(params.requestedProvider);
    }
    // Always include $0 server-side Edge neural TTS before paid fallbacks
    pushUnique('edge');
  } else {
    // Default $0 path: Microsoft Edge neural Indian MP3 first (no key / no billing)
    pushUnique('edge');
  }

  for (const keyed of buildVoiceProviderOrder(
    params.requestedProvider && params.requestedProvider !== 'edge'
      ? params.requestedProvider
      : 'auto',
    ['groq', 'gemini', 'openai'],
  )) {
    pushUnique(keyed);
  }

  for (const provider of order) {
    try {
      if (provider === 'edge') {
        const res = await runEdge(params.spokenText, languageHint);
        return { kind: 'audio', ...res, providerUsed: 'edge' };
      }
      if (provider === 'groq') {
        const res = await synthesizeWithGroqOrpheus(
          process.env.GROQ_API_KEY!,
          params.spokenText,
        );
        return { kind: 'audio', ...res, providerUsed: 'groq' };
      }
      if (provider === 'openai') {
        const res = await synthesizeWithOpenAi(
          process.env.OPENAI_API_KEY!,
          params.spokenText,
        );
        return { kind: 'audio', ...res, providerUsed: 'openai' };
      }
      const googleKey =
        process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY;
      const res = await synthesizeWithGemini(googleKey!, params.spokenText);
      return { kind: 'audio', ...res, providerUsed: 'gemini' };
    } catch {
      // Fall through cleanly to next server TTS provider or emergency browser fallback
    }
  }

  const { lang } = resolveEdgeTtsVoice(params.spokenText, languageHint);
  return {
    kind: 'browser_tts',
    spokenText: params.spokenText,
    lang,
    providerUsed: 'browser',
  };
}
