import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildVoiceProviderOrder,
  filterWhisperHallucinations,
  normalizeAudioMimeType,
  pcm16ToWavBuffer,
  resolveEdgeTtsVoice,
  synthesizeSpeechWithProviders,
  transcribeAudioWithProviders,
} from './voice-providers';

test('normalizeAudioMimeType strips codec params and maps defaults safely', () => {
  assert.equal(normalizeAudioMimeType('audio/webm;codecs=opus'), 'audio/webm');
  assert.equal(normalizeAudioMimeType('audio/mp4; codecs=mp4a'), 'audio/mp4');
  assert.equal(normalizeAudioMimeType('audio/x-wav'), 'audio/wav');
  assert.equal(normalizeAudioMimeType(undefined), 'audio/webm');
});

test('buildVoiceProviderOrder prioritizes requested provider and falls back to configured keys', () => {
  const env = {
    OPENAI_API_KEY: 'sk-test',
    GEMINI_API_KEY: 'gm-test',
  } as unknown as NodeJS.ProcessEnv;

  assert.deepEqual(
    buildVoiceProviderOrder('gemini', ['groq', 'openai', 'gemini'], env),
    ['gemini', 'openai'],
  );
  assert.deepEqual(
    buildVoiceProviderOrder('groq', ['groq', 'openai', 'gemini'], env),
    ['openai', 'gemini'],
  );
  assert.deepEqual(
    buildVoiceProviderOrder('auto', ['groq', 'openai', 'gemini'], env),
    ['openai', 'gemini'],
  );
});

test('filterWhisperHallucinations drops silence artifacts and tiny noise', () => {
  assert.equal(filterWhisperHallucinations('Thank you.', 4000), '');
  assert.equal(filterWhisperHallucinations('you', 1000), '');
  assert.equal(
    filterWhisperHallucinations('Ek masala dosa add karo', 12000),
    'Ek masala dosa add karo',
  );
});

test('pcm16ToWavBuffer builds a valid RIFF/WAVE header around PCM bytes', () => {
  const pcm = Buffer.alloc(160);
  const wav = pcm16ToWavBuffer(pcm, 24000, 1);
  assert.equal(wav.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(wav.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.equal(wav.readUInt32LE(40), 160);
  assert.equal(wav.length, 44 + 160);
});

test('P2-02 & P2-05: Groq STT uses whisper-large-v3-turbo with culinary prompt and supports audio/mp4', async () => {
  const prevGroq = process.env.GROQ_API_KEY;
  const prevOpenai = process.env.OPENAI_API_KEY;
  const prevGem = process.env.GEMINI_API_KEY;
  const prevGoogle = process.env.GOOGLE_GENERATIVE_AI_API_KEY;

  process.env.GROQ_API_KEY = 'gsk-mock';
  delete process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;

  let capturedUrl = '';
  let capturedModel = '';
  let capturedPrompt = '';

  const fetchMock = mock.method(
    globalThis,
    'fetch',
    async (input: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(input);
      const body = init?.body as FormData;
      capturedModel = String(body.get('model'));
      capturedPrompt = String(body.get('prompt'));
      return new Response(
        JSON.stringify({ text: 'Ek paneer masala dosa add karo' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
  );

  try {
    const res = await transcribeAudioWithProviders({
      audioBuffer: Buffer.alloc(4096, 1),
      mimeType: normalizeAudioMimeType('audio/mp4; codecs=mp4a'),
      requestedProvider: 'groq',
      languageHint: 'hinglish',
    });
    assert.equal(res.providerUsed, 'groq');
    assert.equal(res.transcript, 'Ek paneer masala dosa add karo');
    assert.equal(
      capturedUrl,
      'https://api.groq.com/openai/v1/audio/transcriptions',
    );
    assert.equal(capturedModel, 'whisper-large-v3-turbo');
    assert.equal(capturedPrompt.includes('masala dosa'), true);
  } finally {
    fetchMock.mock.restore();
    if (prevGroq !== undefined) process.env.GROQ_API_KEY = prevGroq;
    else delete process.env.GROQ_API_KEY;
    if (prevOpenai !== undefined) process.env.OPENAI_API_KEY = prevOpenai;
    if (prevGem !== undefined) process.env.GEMINI_API_KEY = prevGem;
    if (prevGoogle !== undefined) process.env.GOOGLE_GENERATIVE_AI_API_KEY = prevGoogle;
  }
});

test('P2-03 & P2-06: Groq 429 falls back to OpenAI STT, and all-failing throws cleanly', async () => {
  const prevGroq = process.env.GROQ_API_KEY;
  const prevOpenai = process.env.OPENAI_API_KEY;
  const prevGem = process.env.GEMINI_API_KEY;
  const prevGoogle = process.env.GOOGLE_GENERATIVE_AI_API_KEY;

  process.env.GROQ_API_KEY = 'gsk-mock';
  process.env.OPENAI_API_KEY = 'sk-mock';
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;

  const calls: string[] = [];
  const fallbackMock = mock.method(
    globalThis,
    'fetch',
    async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('groq.com')) {
        return new Response('rate limit', { status: 429 });
      }
      return new Response(
        JSON.stringify({ text: 'Do plate biryani bhej do' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
  );

  try {
    const res = await transcribeAudioWithProviders({
      audioBuffer: Buffer.alloc(4096, 1),
      mimeType: 'audio/webm',
      requestedProvider: 'groq',
    });
    assert.equal(res.providerUsed, 'openai');
    assert.deepEqual(res.attempted, ['groq', 'openai']);
    assert.equal(res.transcript, 'Do plate biryani bhej do');
    assert.equal(calls.length, 2);

    fallbackMock.mock.restore();
    const allFailMock = mock.method(
      globalThis,
      'fetch',
      async () => new Response('upstream error', { status: 500 }),
    );
    try {
      await assert.rejects(
        () =>
          transcribeAudioWithProviders({
            audioBuffer: Buffer.alloc(4096, 1),
            mimeType: 'audio/webm',
            requestedProvider: 'groq',
          }),
        /All STT providers failed/,
      );
    } finally {
      allFailMock.mock.restore();
    }
  } finally {
    fallbackMock.mock.restore();
    if (prevGroq !== undefined) process.env.GROQ_API_KEY = prevGroq;
    else delete process.env.GROQ_API_KEY;
    if (prevOpenai !== undefined) process.env.OPENAI_API_KEY = prevOpenai;
    else delete process.env.OPENAI_API_KEY;
    if (prevGem !== undefined) process.env.GEMINI_API_KEY = prevGem;
    if (prevGoogle !== undefined) process.env.GOOGLE_GENERATIVE_AI_API_KEY = prevGoogle;
  }
});

test('P2-10: Groq / failing TTS returns browser_tts fallback cleanly', async () => {
  const prevOpenai = process.env.OPENAI_API_KEY;
  const prevGem = process.env.GEMINI_API_KEY;
  const prevGoogle = process.env.GOOGLE_GENERATIVE_AI_API_KEY;

  delete process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;

  try {
    const res = await synthesizeSpeechWithProviders({
      spokenText: 'Order confirmed for 340 rupees',
      requestedProvider: 'groq',
      edgeSynthesizer: async () => {
        throw new Error('offline');
      },
    });
    assert.equal(res.kind, 'browser_tts');
    if (res.kind === 'browser_tts') {
      assert.equal(res.spokenText, 'Order confirmed for 340 rupees');
      assert.equal(res.lang, 'en-IN');
    }
  } finally {
    if (prevOpenai !== undefined) process.env.OPENAI_API_KEY = prevOpenai;
    if (prevGem !== undefined) process.env.GEMINI_API_KEY = prevGem;
    if (prevGoogle !== undefined) process.env.GOOGLE_GENERATIVE_AI_API_KEY = prevGoogle;
  }
});

test('VOX-03 & VOX-05: Hallucination filter traps, odd-length PCM alignment, and empty Gemini PCM fallback', async () => {
  // VOX-03: Whisper silence hallucinations & 0-byte audio
  assert.equal(filterWhisperHallucinations('Thank you for watching', 8000), '');
  assert.equal(filterWhisperHallucinations('Thank you for watching.', 8000), '');
  assert.equal(
    filterWhisperHallucinations('Subtitles by the Amara.org community', 8000),
    '',
  );
  assert.equal(filterWhisperHallucinations('Subtitles by someone', 8000), '');
  assert.equal(filterWhisperHallucinations('Masala Dosa', 0), '');

  // VOX-05 (part 1): Odd-length PCM16 is byte-aligned to even samples
  const oddWav = pcm16ToWavBuffer(Buffer.alloc(161, 7), 24000, 1);
  assert.equal(oddWav.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(oddWav.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(oddWav.readUInt32LE(40), 160);
  assert.equal(oddWav.length, 44 + 160);

  // VOX-05 (part 2): Empty PCM from Gemini TTS cleanly falls back to browser_tts
  const prevOpenai = process.env.OPENAI_API_KEY;
  const prevGem = process.env.GEMINI_API_KEY;
  const prevGoogle = process.env.GOOGLE_GENERATIVE_AI_API_KEY;

  delete process.env.OPENAI_API_KEY;
  process.env.GEMINI_API_KEY = 'gm-mock';
  delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;

  const emptyPcmMock = mock.method(globalThis, 'fetch', async () =>
    new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  inlineData: {
                    mimeType: 'audio/L16;rate=24000',
                    data: '',
                  },
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ),
  );

  try {
    const fallbackRes = await synthesizeSpeechWithProviders({
      spokenText: 'Order preview ready for 250 rupees',
      requestedProvider: 'gemini',
      edgeSynthesizer: async () => {
        throw new Error('offline');
      },
    });
    assert.equal(fallbackRes.kind, 'browser_tts');
    if (fallbackRes.kind === 'browser_tts') {
      assert.equal(fallbackRes.spokenText, 'Order preview ready for 250 rupees');
    }
  } finally {
    emptyPcmMock.mock.restore();
    if (prevOpenai !== undefined) process.env.OPENAI_API_KEY = prevOpenai;
    if (prevGem !== undefined) process.env.GEMINI_API_KEY = prevGem;
    else delete process.env.GEMINI_API_KEY;
    if (prevGoogle !== undefined) process.env.GOOGLE_GENERATIVE_AI_API_KEY = prevGoogle;
  }
});

test('VOX-06: resolveEdgeTtsVoice picks Indian English vs Hindi/Hinglish neural voices cleanly', () => {
  const en = resolveEdgeTtsVoice('Your Mysore Masala Dosa costs 260 rupees', 'en');
  assert.equal(en.voiceName, 'en-IN-NeerjaNeural');
  assert.equal(en.lang, 'en-IN');

  const hinglish = resolveEdgeTtsVoice(
    'Aapka Masala Dosa add kar diya hai bhai, confirm karein?',
    'hinglish',
  );
  assert.equal(hinglish.voiceName, 'hi-IN-SwaraNeural');
  assert.equal(hinglish.lang, 'hi-IN');
});

test('VOX-07: auto TTS prioritizes $0 Edge server audio ahead of paid OpenAI keys and supports Groq Orpheus', async () => {
  const prevOpenai = process.env.OPENAI_API_KEY;
  const prevGroq = process.env.GROQ_API_KEY;
  process.env.OPENAI_API_KEY = 'sk-mock-should-not-charge';
  delete process.env.GROQ_API_KEY;

  let fetchCalled = false;
  const noPaidFetch = mock.method(globalThis, 'fetch', async () => {
    fetchCalled = true;
    return new Response('should not reach openai', { status: 500 });
  });

  try {
    const autoRes = await synthesizeSpeechWithProviders({
      spokenText: 'Your order is confirmed.',
      requestedProvider: 'auto',
      languageHint: 'en',
      edgeSynthesizer: async () => ({
        audioBuffer: Buffer.from('ID3mockmp3bytes'),
        contentType: 'audio/mpeg',
      }),
    });
    assert.equal(autoRes.kind, 'audio');
    if (autoRes.kind === 'audio') {
      assert.equal(autoRes.providerUsed, 'edge');
      assert.equal(autoRes.contentType, 'audio/mpeg');
    }
    assert.equal(fetchCalled, false);

    // Explicit groq TTS calls Groq Orpheus audio/speech
    noPaidFetch.mock.restore();
    process.env.GROQ_API_KEY = 'gsk-mock';
    const wavHeader = Buffer.alloc(64, 1);
    wavHeader.write('RIFF', 0);
    let capturedOrpheusModel = '';
    const groqTtsMock = mock.method(
      globalThis,
      'fetch',
      async (_input: string | URL | Request, init?: RequestInit) => {
        const parsedBody = JSON.parse(String(init?.body ?? '{}')) as {
          model?: string;
        };
        capturedOrpheusModel = parsedBody.model ?? '';
        return new Response(wavHeader, {
          status: 200,
          headers: { 'Content-Type': 'audio/wav' },
        });
      },
    );
    try {
      const groqRes = await synthesizeSpeechWithProviders({
        spokenText: 'Order confirmed!',
        requestedProvider: 'groq',
        languageHint: 'en',
        edgeSynthesizer: async () => ({
          audioBuffer: Buffer.from('edge-fallback'),
          contentType: 'audio/mpeg',
        }),
      });
      assert.equal(groqRes.kind, 'audio');
      if (groqRes.kind === 'audio') {
        assert.equal(groqRes.providerUsed, 'groq');
        assert.equal(groqRes.contentType, 'audio/wav');
      }
      assert.equal(capturedOrpheusModel, 'canopylabs/orpheus-v1-english');
    } finally {
      groqTtsMock.mock.restore();
    }
  } finally {
    noPaidFetch.mock.restore();
    if (prevOpenai !== undefined) process.env.OPENAI_API_KEY = prevOpenai;
    else delete process.env.OPENAI_API_KEY;
    if (prevGroq !== undefined) process.env.GROQ_API_KEY = prevGroq;
    else delete process.env.GROQ_API_KEY;
  }
});
