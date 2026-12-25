'use client';

import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Headphones,
  Loader2,
  Mic,
  MicOff,
  Pause,
  PhoneOff,
  Play,
  Send,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  VoiceLanguageMode,
  VoicePhase,
  VoiceTranscriptEntry,
} from '@/hooks/useHandsFreeVoice';

interface VoiceConversationBarProps {
  active: boolean;
  phase: VoicePhase;
  autoSpeak: boolean;
  autoLoop: boolean;
  languageMode: VoiceLanguageMode;
  micLevel: number;
  interimTranscript: string;
  lastTranscript: string;
  lastProviderUsed: string | null;
  transcriptLog: VoiceTranscriptEntry[];
  voiceError: string | null;
  onToggleAutoSpeak: () => void;
  onToggleAutoLoop: () => void;
  onChangeLanguageMode: (mode: VoiceLanguageMode) => void;
  onTogglePause: () => void;
  onSendNow: () => void;
  onInterruptAndListen: () => void;
  onStopSession: () => void;
  onClearError: () => void;
}

const PHASE_COPY: Record<VoicePhase, { label: string; badgeClass: string }> = {
  idle: {
    label: 'Voice Ready',
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
  },
  calibrating: {
    label: 'Calibrating mic...',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  listening: {
    label: 'Listening (Speak English or Hinglish)...',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  transcribing: {
    label: 'Transcribing voice...',
    badgeClass: 'bg-orange-50 text-[#C2410C] border-orange-200',
  },
  waiting_reply: {
    label: 'Genie is responding...',
    badgeClass: 'bg-orange-50 text-[#C2410C] border-orange-200',
  },
  speaking: {
    label: 'Genie is speaking...',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  },
  paused: {
    label: 'Voice Paused',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-300',
  },
};

export function VoiceConversationBar({
  active,
  phase,
  autoSpeak,
  autoLoop,
  languageMode,
  micLevel,
  interimTranscript,
  lastTranscript,
  lastProviderUsed,
  transcriptLog,
  voiceError,
  onToggleAutoSpeak,
  onToggleAutoLoop,
  onChangeLanguageMode,
  onTogglePause,
  onSendNow,
  onInterruptAndListen,
  onStopSession,
  onClearError,
}: VoiceConversationBarProps) {
  const [showHistory, setShowHistory] = useState(false);

  if (!active && !voiceError && transcriptLog.length === 0) {
    return null;
  }

  const phaseMeta = PHASE_COPY[phase];
  const barHeights = [0.45, 0.85, 1.0, 0.72, 0.5];

  return (
    <div className="max-w-3xl mx-auto mb-2 rounded-2xl border border-[#FED7AA] bg-gradient-to-r from-[#FFF7ED] via-white to-[#FFF7ED] px-3.5 py-2.5 shadow-xs space-y-2">
      {voiceError && (
        <div className="flex items-center justify-between gap-2 text-[11px] text-rose-800 bg-rose-50 border border-rose-200 rounded-xl px-2.5 py-1.5">
          <span>{voiceError}</span>
          <button
            type="button"
            onClick={onClearError}
            className="text-rose-600 font-bold hover:underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {active && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold ${phaseMeta.badgeClass}`}
              >
                {phase === 'listening' ? (
                  <span className="flex items-end gap-0.5 h-3">
                    {barHeights.map((mult, idx) => (
                      <span
                        key={idx}
                        style={{
                          height: `${Math.max(25, Math.min(100, Math.round((0.2 + micLevel * mult) * 100)))}%`,
                        }}
                        className="w-0.5 rounded-full bg-emerald-600 transition-all duration-75"
                      />
                    ))}
                  </span>
                ) : phase === 'transcribing' || phase === 'waiting_reply' ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : phase === 'speaking' ? (
                  <Volume2 className="w-3 h-3 animate-pulse" />
                ) : (
                  <Headphones className="w-3 h-3" />
                )}
                <span>{phaseMeta.label}</span>
              </div>

              {lastProviderUsed && (
                <span className="hidden sm:inline-block rounded-full bg-white border border-slate-200 px-2 py-0.5 text-[10px] font-mono text-slate-500">
                  voice:{lastProviderUsed}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              <select
                aria-label="Voice reply language"
                value={languageMode}
                onChange={(e) =>
                  onChangeLanguageMode(e.target.value as VoiceLanguageMode)
                }
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700"
              >
                <option value="auto">Auto (EN/Hinglish)</option>
                <option value="hinglish">Hinglish Reply</option>
                <option value="en">English Reply</option>
              </select>

              <button
                type="button"
                onClick={onToggleAutoLoop}
                title="Toggle hands-free continuous listening loop"
                className={`rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors ${
                  autoLoop
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-white border-slate-200 text-slate-600'
                }`}
              >
                {autoLoop ? 'Hands-Free Loop' : 'Single Turn'}
              </button>

              <button
                type="button"
                onClick={onToggleAutoSpeak}
                title={autoSpeak ? 'Mute spoken replies' : 'Speak Genie replies'}
                aria-label={autoSpeak ? 'Mute spoken replies' : 'Speak replies'}
                className={`p-1.5 rounded-lg border transition-colors ${
                  autoSpeak
                    ? 'bg-white border-slate-200 text-slate-700 hover:border-[#FC8019]'
                    : 'bg-slate-100 border-slate-200 text-slate-400'
                }`}
              >
                {autoSpeak ? (
                  <Volume2 className="w-3.5 h-3.5 text-[#FC8019]" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" />
                )}
              </button>

              {phase === 'speaking' ? (
                <button
                  type="button"
                  onClick={onInterruptAndListen}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#FC8019] hover:bg-[#FF5200] px-2.5 py-1 text-[11px] font-bold text-white transition-colors"
                >
                  <Mic className="w-3 h-3" />
                  Interrupt &amp; Talk
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onTogglePause}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700"
                >
                  {phase === 'paused' ? (
                    <>
                      <Play className="w-3 h-3 text-emerald-600" />
                      Resume
                    </>
                  ) : (
                    <>
                      <Pause className="w-3 h-3 text-slate-600" />
                      Pause
                    </>
                  )}
                </button>
              )}

              {phase === 'listening' && (
                <button
                  type="button"
                  onClick={onSendNow}
                  title="Send current speech immediately"
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-900 hover:bg-slate-800 px-2 py-1 text-[11px] font-bold text-white"
                >
                  <Send className="w-3 h-3" />
                  Send Now
                </button>
              )}

              <button
                type="button"
                onClick={onStopSession}
                title="End hands-free voice session"
                aria-label="End hands-free voice session"
                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 px-2 py-1 text-[11px] font-bold text-rose-700"
              >
                <PhoneOff className="w-3 h-3" />
                <span className="hidden sm:inline">End</span>
              </button>
            </div>
          </div>

          {/* Live Transcript Banner */}
          <div className="rounded-xl border border-slate-200/80 bg-white px-3 py-2 flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1 text-xs">
              {interimTranscript ? (
                <div className="text-slate-700">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 mr-1.5">
                    Live:
                  </span>
                  <span className="italic">{interimTranscript}</span>
                </div>
              ) : lastTranscript ? (
                <div className="text-slate-800 truncate">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#FF5200] mr-1.5">
                    Heard:
                  </span>
                  <span>&ldquo;{lastTranscript}&rdquo;</span>
                </div>
              ) : (
                <div className="text-slate-400 flex items-center gap-1.5">
                  {phase === 'paused' ? (
                    <MicOff className="w-3.5 h-3.5" />
                  ) : (
                    <Mic className="w-3.5 h-3.5 text-[#FC8019]" />
                  )}
                  <span>
                    {phase === 'paused'
                      ? 'Microphone paused. Click Resume when ready.'
                      : 'Speak naturally — e.g., "Kuch spicy paneer under 300 bhej do"'}
                  </span>
                </div>
              )}
            </div>

            {transcriptLog.length > 0 && (
              <button
                type="button"
                onClick={() => setShowHistory((prev) => !prev)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-[#FC8019] shrink-0"
              >
                <span>Transcript ({transcriptLog.length})</span>
                {showHistory ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            )}
          </div>
        </>
      )}

      {!active && transcriptLog.length > 0 && (
        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
          <span>
            Voice transcript saved ({transcriptLog.length} turns).
          </span>
          <button
            type="button"
            onClick={() => setShowHistory((prev) => !prev)}
            className="inline-flex items-center gap-1 font-semibold text-[#FC8019] hover:underline"
          >
            <span>{showHistory ? 'Hide Transcript' : 'Show Transcript'}</span>
            {showHistory ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      )}

      {showHistory && transcriptLog.length > 0 && (
        <div className="max-h-36 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/80 p-2.5 space-y-1.5 text-xs">
          {transcriptLog.map((entry) => (
            <div key={entry.id} className="flex items-start gap-2">
              <span
                className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                  entry.role === 'user'
                    ? 'bg-orange-100 text-[#C2410C]'
                    : 'bg-slate-200 text-slate-700'
                }`}
              >
                {entry.role === 'user' ? 'You' : 'Genie'}
              </span>
              <span className="text-slate-800 flex-1 leading-snug">
                {entry.text}
              </span>
              <span className="text-[10px] text-slate-400 shrink-0">
                {entry.timestamp}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
