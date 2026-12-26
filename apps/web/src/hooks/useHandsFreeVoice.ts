'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { sanitizeForSpeech } from '@twiggy/shared';
import type { LlmProviderName } from '@/lib/llm';

export type VoicePhase =
  | 'idle'
  | 'calibrating'
  | 'listening'
  | 'transcribing'
  | 'waiting_reply'
  | 'speaking'
  | 'paused';

export type VoiceLanguageMode = 'auto' | 'en' | 'hinglish';

export interface VoiceTranscriptEntry {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  provider?: string;
  timestamp: string;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
  isFinal: boolean;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

interface UseHandsFreeVoiceOptions {
  token: string;
  provider: LlmProviderName;
  onFinalTranscript: (transcript: string) => void | Promise<void>;
  onInterruptStreaming?: () => void;
}

function pickSupportedMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  return candidates.find((m) => MediaRecorder.isTypeSupported(m));
}

function computeRms(bytes: Uint8Array): number {
  let sumSq = 0;
  for (let i = 0; i < bytes.length; i++) {
    const centered = (bytes[i]! - 128) / 128;
    sumSq += centered * centered;
  }
  return Math.sqrt(sumSq / bytes.length);
}

function formatTime(): string {
  return new Date().toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function useHandsFreeVoice({
  token,
  provider,
  onFinalTranscript,
  onInterruptStreaming,
}: UseHandsFreeVoiceOptions) {
  const [supported, setSupported] = useState(false);
  const [active, setActive] = useState(false);
  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [autoLoop, setAutoLoop] = useState(true);
  const [languageMode, setLanguageMode] = useState<VoiceLanguageMode>('auto');
  const [micLevel, setMicLevel] = useState(0);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [lastTranscript, setLastTranscript] = useState('');
  const [lastProviderUsed, setLastProviderUsed] = useState<string | null>(null);
  const [transcriptLog, setTranscriptLog] = useState<VoiceTranscriptEntry[]>(
    [],
  );
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const activeRef = useRef(false);
  const phaseRef = useRef<VoicePhase>('idle');
  const autoSpeakRef = useRef(autoSpeak);
  const autoLoopRef = useRef(autoLoop);
  const languageModeRef = useRef(languageMode);
  const providerRef = useRef(provider);
  const tokenRef = useRef(token);
  const onFinalTranscriptRef = useRef(onFinalTranscript);
  const onInterruptStreamingRef = useRef(onInterruptStreaming);

  autoSpeakRef.current = autoSpeak;
  autoLoopRef.current = autoLoop;
  languageModeRef.current = languageMode;
  providerRef.current = provider;
  tokenRef.current = token;
  onFinalTranscriptRef.current = onFinalTranscript;
  onInterruptStreamingRef.current = onInterruptStreaming;

  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const stopReasonRef = useRef<'utterance' | 'silence_reset' | 'abort'>(
    'abort',
  );
  const vadTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const echoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const speechPreviewDisabledRef = useRef(false);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeAudioUrlRef = useRef<string | null>(null);
  const activeAudioResolveRef = useRef<(() => void) | null>(null);
  const noiseFloorRef = useRef(0.012);
  const interruptSeqRef = useRef(0);
  const speakSeqRef = useRef(0);
  const hardwarePromiseRef = useRef<Promise<boolean> | null>(null);

  const updatePhase = useCallback((next: VoicePhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  useEffect(() => {
    const hasMedia =
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== 'undefined';
    setSupported(hasMedia);
  }, []);

  const stopPreviewRecognition = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        // Ignore
      }
      recognitionRef.current = null;
    }
  }, []);

  const startPreviewRecognition = useCallback(() => {
    if (speechPreviewDisabledRef.current) return;
    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) return;

    stopPreviewRecognition();
    try {
      const rec = new Ctor();
      rec.lang = 'en-IN';
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (event) => {
        const parts: string[] = [];
        for (let i = 0; i < event.results.length; i++) {
          const item = event.results[i]?.[0]?.transcript;
          if (item) parts.push(item);
        }
        const combined = parts.join(' ').trim();
        if (combined) {
          setInterimTranscript(combined);
        }
      };
      rec.onerror = (evt) => {
        if (evt.error === 'audio-capture' || evt.error === 'not-allowed') {
          speechPreviewDisabledRef.current = true;
        }
      };
      recognitionRef.current = rec;
      rec.start();
    } catch {
      // Non-fatal; primary STT still handles transcription cleanly
    }
  }, [stopPreviewRecognition]);

  const stopPlayback = useCallback(() => {
    speakSeqRef.current += 1;
    if (activeAudioResolveRef.current) {
      const resolvePending = activeAudioResolveRef.current;
      activeAudioResolveRef.current = null;
      resolvePending();
    }
    if (activeAudioRef.current) {
      try {
        activeAudioRef.current.onended = null;
        activeAudioRef.current.onerror = null;
        activeAudioRef.current.pause();
      } catch {
        // Ignore
      }
      activeAudioRef.current = null;
    }
    if (activeAudioUrlRef.current) {
      URL.revokeObjectURL(activeAudioUrlRef.current);
      activeAudioUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
  }, []);

  const stopListeningHardware = useCallback(() => {
    if (vadTimerRef.current) {
      clearInterval(vadTimerRef.current);
      vadTimerRef.current = null;
    }
    if (echoTimerRef.current) {
      clearTimeout(echoTimerRef.current);
      echoTimerRef.current = null;
    }
    stopPreviewRecognition();
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      stopReasonRef.current = 'abort';
      try {
        recorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
    recorderRef.current = null;
    setMicLevel(0);
  }, [stopPreviewRecognition]);

  const stopSession = useCallback(() => {
    activeRef.current = false;
    interruptSeqRef.current += 1;
    hardwarePromiseRef.current = null;
    setActive(false);
    stopListeningHardware();
    stopPlayback();

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
      analyserRef.current = null;
    }
    setInterimTranscript('');
    updatePhase('idle');
  }, [stopListeningHardware, stopPlayback, updatePhase]);

  useEffect(() => {
    return () => {
      stopSession();
    };
  }, [stopSession]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleVisibilityChange = () => {
      if (
        document.hidden &&
        activeRef.current &&
        (phaseRef.current === 'listening' ||
          phaseRef.current === 'speaking' ||
          phaseRef.current === 'calibrating')
      ) {
        stopListeningHardware();
        stopPlayback();
        setInterimTranscript('');
        setVoiceError('Voice paused while tab was in background.');
        updatePhase('paused');
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [stopListeningHardware, stopPlayback, updatePhase]);

  const appendLog = useCallback(
    (entry: Omit<VoiceTranscriptEntry, 'id' | 'timestamp'>) => {
      setTranscriptLog((prev) => [
        ...prev.slice(-11),
        {
          ...entry,
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: formatTime(),
        },
      ]);
    },
    [],
  );

  const startListeningRef = useRef<() => void>(() => {});

  const handleUtteranceBlob = useCallback(
    async (blob: Blob, speechDurationMs: number) => {
      if (!activeRef.current) return;
      if (speechDurationMs < 350 || blob.size < 1800) {
        setInterimTranscript('');
        if (activeRef.current && phaseRef.current !== 'paused') {
          startListeningRef.current();
        }
        return;
      }

      updatePhase('transcribing');
      try {
        const form = new FormData();
        form.append('audio', blob, 'utterance.webm');
        form.append('provider', providerRef.current);
        form.append(
          'languageHint',
          languageModeRef.current === 'en' ? 'en' : 'hinglish',
        );

        const res = await fetch('/api/voice/transcribe', {
          method: 'POST',
          headers: { Authorization: `Bearer ${tokenRef.current}` },
          body: form,
        });
        const data = (await res.json()) as {
          transcript?: string;
          providerUsed?: string;
          message?: string;
        };

        if (!res.ok) {
          throw new Error(data.message || 'Voice transcription failed.');
        }

        const transcript = (data.transcript ?? '').trim();
        setInterimTranscript('');

        if (!transcript) {
          if (activeRef.current && autoLoopRef.current) {
            startListeningRef.current();
          } else {
            stopSession();
          }
          return;
        }

        setLastTranscript(transcript);
        if (data.providerUsed) setLastProviderUsed(data.providerUsed);
        appendLog({
          role: 'user',
          text: transcript,
          provider: data.providerUsed,
        });

        // Voice-controlled exit
        if (
          /^(?:stop\s+(?:listening|voice|call)|end\s+(?:voice|call)|band\s*karo(?:\s+voice)?|voice\s*off)\b/i.test(
            transcript,
          )
        ) {
          stopSession();
          return;
        }

        updatePhase('waiting_reply');
        await onFinalTranscriptRef.current(transcript);
      } catch (err) {
        setInterimTranscript('');
        setVoiceError(
          err instanceof Error ? err.message : 'Unable to transcribe audio.',
        );
        if (activeRef.current && autoLoopRef.current) {
          echoTimerRef.current = setTimeout(() => {
            if (activeRef.current && phaseRef.current !== 'paused') {
              startListeningRef.current();
            }
          }, 800);
        } else {
          stopSession();
        }
      }
    },
    [appendLog, stopSession, updatePhase],
  );

  const beginListeningCycle = useCallback(() => {
    if (!activeRef.current || !streamRef.current || !analyserRef.current) {
      return;
    }

    stopListeningHardware();
    updatePhase('listening');
    setInterimTranscript('');
    startPreviewRecognition();

    const stream = streamRef.current;
    const analyser = analyserRef.current;
    const mimeType = pickSupportedMimeType();
    const timeDomain = new Uint8Array(analyser.fftSize);

    let speechStarted = false;
    let consecutiveSpeechFrames = 0;
    let recorderStartedAt = Date.now();
    let speechStartedAt = 0;
    let lastSpeechAt = 0;

    const launchRecorder = () => {
      if (!activeRef.current || phaseRef.current !== 'listening') return;
      const chunks: BlobPart[] = [];
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      recorderStartedAt = Date.now();
      speechStarted = false;
      consecutiveSpeechFrames = 0;
      stopReasonRef.current = 'abort';

      recorder.ondataavailable = (evt) => {
        if (evt.data && evt.data.size > 0) {
          chunks.push(evt.data);
        }
      };

      recorder.onerror = () => {
        if (!activeRef.current) return;
        stopListeningHardware();
        setVoiceError('Microphone recorder encountered an error.');
        updatePhase('paused');
      };

      recorder.onstop = () => {
        const reason = stopReasonRef.current;
        if (reason === 'silence_reset') {
          if (activeRef.current && phaseRef.current === 'listening') {
            launchRecorder();
          }
          return;
        }
        if (reason === 'utterance') {
          const durationMs = speechStartedAt
            ? Math.max(0, Date.now() - speechStartedAt)
            : 0;
          const outBlob = new Blob(chunks, {
            type: recorder.mimeType || mimeType || 'audio/webm',
          });
          void handleUtteranceBlob(outBlob, durationMs);
        }
      };

      recorderRef.current = recorder;
      recorder.start(250);
    };

    launchRecorder();

    vadTimerRef.current = setInterval(() => {
      if (!activeRef.current || phaseRef.current !== 'listening') return;
      analyser.getByteTimeDomainData(timeDomain);
      const rms = computeRms(timeDomain);
      setMicLevel(Math.min(1, rms * 8));

      const threshold = Math.max(0.018, noiseFloorRef.current * 2.25);
      const now = Date.now();

      if (!speechStarted) {
        if (rms > threshold) {
          consecutiveSpeechFrames += 1;
          if (consecutiveSpeechFrames >= 2) {
            speechStarted = true;
            speechStartedAt = now;
            lastSpeechAt = now;
          }
        } else {
          consecutiveSpeechFrames = 0;
          // Refresh MediaRecorder every 3.5s during silence to keep a valid EBML header and tiny pre-roll
          if (
            now - recorderStartedAt > 3500 &&
            recorderRef.current?.state === 'recording'
          ) {
            stopReasonRef.current = 'silence_reset';
            recorderRef.current.stop();
          }
        }
      } else {
        if (rms > threshold * 0.78) {
          lastSpeechAt = now;
        }
        const silenceMs = now - lastSpeechAt;
        const totalSpeechMs = now - speechStartedAt;
        if (silenceMs >= 1300 || totalSpeechMs >= 20_000) {
          if (vadTimerRef.current) {
            clearInterval(vadTimerRef.current);
            vadTimerRef.current = null;
          }
          stopPreviewRecognition();
          setMicLevel(0);
          if (recorderRef.current?.state === 'recording') {
            stopReasonRef.current = 'utterance';
            recorderRef.current.stop();
          }
        }
      }
    }, 60);
  }, [
    handleUtteranceBlob,
    startPreviewRecognition,
    stopListeningHardware,
    stopPreviewRecognition,
    updatePhase,
  ]);

  startListeningRef.current = beginListeningCycle;

  const ensureAudioHardware = useCallback(async () => {
    const existingTracks = streamRef.current?.getAudioTracks() ?? [];
    if (
      streamRef.current &&
      analyserRef.current &&
      existingTracks.some((t) => t.readyState === 'live')
    ) {
      return true;
    }
    if (hardwarePromiseRef.current) {
      return hardwarePromiseRef.current;
    }

    const initPromise = (async () => {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (!activeRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return false;
      }

      for (const track of stream.getAudioTracks()) {
        track.onended = () => {
          if (activeRef.current) {
            setVoiceError('Microphone disconnected or permission revoked.');
            stopSession();
          }
        };
      }

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);

      streamRef.current = stream;
      audioCtxRef.current = ctx;
      analyserRef.current = analyser;

      // 280ms ambient noise calibration
      updatePhase('calibrating');
      const samples: number[] = [];
      const buf = new Uint8Array(analyser.fftSize);
      await new Promise<void>((resolve) => {
        const started = Date.now();
        const timer = setInterval(() => {
          if (!activeRef.current) {
            clearInterval(timer);
            resolve();
            return;
          }
          analyser.getByteTimeDomainData(buf);
          samples.push(computeRms(buf));
          if (Date.now() - started >= 280) {
            clearInterval(timer);
            resolve();
          }
        }, 50);
      });
      if (!activeRef.current) {
        stopSession();
        return false;
      }
      if (samples.length > 0) {
        const avg = samples.reduce((a, b) => a + b, 0) / samples.length;
        noiseFloorRef.current = Math.min(0.06, Math.max(0.008, avg));
      }
      return true;
    })();

    hardwarePromiseRef.current = initPromise;
    try {
      return await initPromise;
    } finally {
      if (hardwarePromiseRef.current === initPromise) {
        hardwarePromiseRef.current = null;
      }
    }
  }, [stopSession, updatePhase]);

  const startSession = useCallback(async () => {
    setVoiceError(null);
    if (!supported) {
      setVoiceError('Microphone recording is not supported in this browser.');
      return;
    }

    try {
      stopPlayback();
      activeRef.current = true;
      setActive(true);
      await ensureAudioHardware();
      if (!activeRef.current) return;
      beginListeningCycle();
    } catch (err) {
      activeRef.current = false;
      setActive(false);
      updatePhase('idle');
      const msg =
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Microphone permission denied. Allow mic access to use hands-free voice.'
          : err instanceof Error
            ? err.message
            : 'Unable to initialize microphone.';
      setVoiceError(msg);
    }
  }, [
    beginListeningCycle,
    ensureAudioHardware,
    stopPlayback,
    supported,
    updatePhase,
  ]);

  const togglePause = useCallback(() => {
    if (!activeRef.current) return;
    if (phaseRef.current === 'paused') {
      beginListeningCycle();
    } else {
      stopListeningHardware();
      stopPlayback();
      updatePhase('paused');
    }
  }, [beginListeningCycle, stopListeningHardware, stopPlayback, updatePhase]);

  const sendCurrentUtteranceNow = useCallback(() => {
    if (phaseRef.current !== 'listening') return;
    if (vadTimerRef.current) {
      clearInterval(vadTimerRef.current);
      vadTimerRef.current = null;
    }
    stopPreviewRecognition();
    setMicLevel(0);
    if (recorderRef.current?.state === 'recording') {
      stopReasonRef.current = 'utterance';
      recorderRef.current.stop();
    }
  }, [stopPreviewRecognition]);

  const resumeAfterSpeech = useCallback(() => {
    if (activeRef.current && autoLoopRef.current) {
      echoTimerRef.current = setTimeout(() => {
        if (activeRef.current && phaseRef.current !== 'paused') {
          beginListeningCycle();
        }
      }, 320);
    } else if (activeRef.current && !autoLoopRef.current) {
      stopSession();
    } else {
      updatePhase('idle');
    }
  }, [beginListeningCycle, stopSession, updatePhase]);

  const speakWithBrowserFallback = useCallback(
    (spokenText: string, lang: string): Promise<void> => {
      return new Promise((resolve) => {
        if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
          resolve();
          return;
        }
        try {
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(spokenText);
          utterance.lang = lang || 'en-IN';
          utterance.rate = 1.03;

          const voices = window.speechSynthesis.getVoices();
          const preferred =
            voices.find((v) => /en-IN/i.test(v.lang)) ??
            voices.find((v) => /hi-IN/i.test(v.lang)) ??
            voices.find((v) => /^en/i.test(v.lang));
          if (preferred) utterance.voice = preferred;

          const safetyTimeout = setTimeout(() => resolve(), 25_000);
          utterance.onend = () => {
            clearTimeout(safetyTimeout);
            resolve();
          };
          utterance.onerror = () => {
            clearTimeout(safetyTimeout);
            resolve();
          };
          window.speechSynthesis.speak(utterance);
        } catch {
          resolve();
        }
      });
    },
    [],
  );

  const speakReply = useCallback(
    async (rawText: string, forceSpeak = false) => {
      const cleanSpoken = sanitizeForSpeech(rawText);
      if (!cleanSpoken) {
        if (!forceSpeak) resumeAfterSpeech();
        return;
      }

      if (!forceSpeak) {
        appendLog({ role: 'assistant', text: cleanSpoken });
      }

      if (!forceSpeak && !autoSpeakRef.current) {
        resumeAfterSpeech();
        return;
      }

      stopListeningHardware();
      stopPlayback();
      const mySpeakSeq = speakSeqRef.current;
      updatePhase('speaking');
      let pausedDueToOffline = false;

      try {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          await speakWithBrowserFallback(cleanSpoken, 'en-IN');
          if (mySpeakSeq !== speakSeqRef.current) return;
          if (activeRef.current) {
            pausedDueToOffline = true;
            setVoiceError('Network appears offline. Voice paused.');
          }
          return;
        }

        const languageHint =
          languageModeRef.current === 'hinglish'
            ? 'hi'
            : languageModeRef.current === 'en'
              ? 'en'
              : 'hinglish';

        const res = await fetch('/api/voice/speak', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${tokenRef.current}`,
          },
          body: JSON.stringify({
            text: cleanSpoken,
            provider: 'auto',
            languageHint,
          }),
        });

        if (mySpeakSeq !== speakSeqRef.current || (!activeRef.current && !forceSpeak)) {
          return;
        }

        const contentType = res.headers.get('content-type') || '';
        const voiceProvider = res.headers.get('x-voice-provider');
        if (voiceProvider) setLastProviderUsed(voiceProvider);

        if (res.ok && contentType.startsWith('audio/')) {
          const audioBlob = await res.blob();
          if (mySpeakSeq !== speakSeqRef.current || (!activeRef.current && !forceSpeak)) {
            return;
          }
          const url = URL.createObjectURL(audioBlob);
          activeAudioUrlRef.current = url;
          const audio = new Audio(url);
          activeAudioRef.current = audio;

          await new Promise<void>((resolve) => {
            const finish = () => {
              if (activeAudioResolveRef.current === finish) {
                activeAudioResolveRef.current = null;
              }
              resolve();
            };
            activeAudioResolveRef.current = finish;
            audio.onended = finish;
            audio.onerror = finish;
            audio.play().catch(finish);
          });
        } else {
          const data = res.ok
            ? ((await res.json()) as {
                mode?: string;
                spokenText?: string;
                lang?: string;
              })
            : null;
          if (mySpeakSeq !== speakSeqRef.current || (!activeRef.current && !forceSpeak)) {
            return;
          }
          await speakWithBrowserFallback(
            data?.spokenText || cleanSpoken,
            data?.lang || 'en-IN',
          );
        }
      } catch {
        if (mySpeakSeq !== speakSeqRef.current || (!activeRef.current && !forceSpeak)) {
          return;
        }
        const offlineNow =
          typeof navigator !== 'undefined' && navigator.onLine === false;
        await speakWithBrowserFallback(cleanSpoken, 'en-IN');
        if (offlineNow && activeRef.current) {
          pausedDueToOffline = true;
          setVoiceError('Network appears offline. Voice paused.');
        }
      } finally {
        if (mySpeakSeq === speakSeqRef.current) {
          stopPlayback();
          if (pausedDueToOffline && activeRef.current) {
            updatePhase('paused');
          } else if (!forceSpeak || activeRef.current) {
            resumeAfterSpeech();
          } else {
            updatePhase('idle');
          }
        }
      }
    },
    [
      appendLog,
      resumeAfterSpeech,
      speakWithBrowserFallback,
      stopListeningHardware,
      stopPlayback,
      updatePhase,
    ],
  );

  const interruptAndListen = useCallback(async () => {
    const seq = ++interruptSeqRef.current;
    stopPlayback();
    onInterruptStreamingRef.current?.();
    if (!activeRef.current) {
      await startSession();
      return;
    }
    try {
      const ok = await ensureAudioHardware();
      if (!ok || seq !== interruptSeqRef.current || !activeRef.current) {
        return;
      }
      beginListeningCycle();
    } catch (err) {
      if (seq === interruptSeqRef.current) {
        setVoiceError(
          err instanceof Error ? err.message : 'Unable to resume microphone.',
        );
      }
    }
  }, [beginListeningCycle, ensureAudioHardware, startSession, stopPlayback]);

  const clearVoiceError = useCallback(() => {
    setVoiceError(null);
  }, []);

  return {
    supported,
    active,
    phase,
    autoSpeak,
    setAutoSpeak,
    autoLoop,
    setAutoLoop,
    languageMode,
    setLanguageMode,
    micLevel,
    interimTranscript,
    lastTranscript,
    lastProviderUsed,
    transcriptLog,
    voiceError,
    clearVoiceError,
    startSession,
    stopSession,
    togglePause,
    sendCurrentUtteranceNow,
    speakReply,
    interruptAndListen,
    stopPlayback,
  };
}
