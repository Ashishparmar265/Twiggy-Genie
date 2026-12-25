'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Loader2,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import type { ToolTraceMeta } from '@/types/twiggy';

interface ToolTraceCardProps {
  toolName: string;
  state: string;
  input: unknown;
  output?: unknown;
  errorText?: string;
  traceMeta?: ToolTraceMeta;
}

const SENSITIVE_KEYS = new Set([
  'token',
  'authorization',
  'password',
  'password_hash',
  'api_token',
  'secret',
]);

function sanitizeArgs(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeArgs(item));
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SENSITIVE_KEYS.has(k.toLowerCase()) ? '[REDACTED]' : sanitizeArgs(v);
    }
    return out;
  }
  return value;
}

function parseOutputStatus(
  state: string,
  output: unknown,
  traceMeta?: ToolTraceMeta,
): {
  kind: 'running' | 'success' | 'guardrail_blocked' | 'error';
  code?: string;
  parsedOutput: unknown;
} {
  if (state === 'input-streaming' || state === 'input-available') {
    return { kind: 'running', parsedOutput: output };
  }

  let parsedOutput: unknown = output;
  let detectedCode = traceMeta?.code;
  let detectedKind = traceMeta?.status;

  try {
    const asObj = output as {
      isError?: boolean;
      content?: Array<{ type?: string; text?: string }>;
    };
    const text = asObj?.content?.find((c) => typeof c.text === 'string')?.text;
    if (text) {
      const cleanText = text
        .replace(/^<untrusted_restaurant_data>\s*/i, '')
        .replace(/\s*<\/untrusted_restaurant_data>$/i, '');
      try {
        const json = JSON.parse(cleanText) as {
          error?: boolean;
          code?: string;
        };
        parsedOutput = json;
        if (json?.error && json?.code && !detectedKind) {
          detectedCode = json.code;
          detectedKind =
            json.code === 'INTERNAL_ERROR' ? 'error' : 'guardrail_blocked';
        }
      } catch {
        parsedOutput = cleanText;
      }
    }
    if (!detectedKind && asObj?.isError) {
      detectedKind = 'error';
    }
  } catch {
    // Keep original output
  }

  if (state === 'output-error') {
    return { kind: detectedKind ?? 'error', code: detectedCode, parsedOutput };
  }

  return {
    kind: detectedKind ?? 'success',
    code: detectedCode,
    parsedOutput,
  };
}

export function ToolTraceCard({
  toolName,
  state,
  input,
  output,
  errorText,
  traceMeta,
}: ToolTraceCardProps) {
  const [expanded, setExpanded] = useState(false);
  const { kind, code, parsedOutput } = parseOutputStatus(
    state,
    output,
    traceMeta,
  );

  const badgeStyle =
    kind === 'running'
      ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
      : kind === 'guardrail_blocked'
        ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
        : kind === 'error'
          ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
          : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';

  const badgeLabel =
    kind === 'running'
      ? 'Running'
      : kind === 'guardrail_blocked'
        ? `Guardrail Blocked${code ? `: ${code}` : ''}`
        : kind === 'error'
          ? `Error${code ? `: ${code}` : ''}`
          : 'Success';

  return (
    <div className="my-1.5 rounded-xl border border-slate-800 bg-slate-900/75 text-xs overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-slate-800/50 transition-colors"
      >
        <div className="flex items-center gap-2 min-w-0">
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          )}
          <Wrench className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
          <span className="font-mono font-medium text-slate-200 truncate">
            {toolName}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {traceMeta?.durationMs !== undefined && (
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
              <Clock className="w-3 h-3" />
              {traceMeta.durationMs}ms
            </span>
          )}
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-medium ${badgeStyle}`}
          >
            {kind === 'running' && <Loader2 className="w-3 h-3 animate-spin" />}
            {kind === 'success' && <CheckCircle2 className="w-3 h-3" />}
            {kind === 'guardrail_blocked' && <ShieldAlert className="w-3 h-3" />}
            {kind === 'error' && <AlertTriangle className="w-3 h-3" />}
            {badgeLabel}
          </span>
        </div>
      </button>

      {expanded && (
        <div className="border-t border-slate-800 px-3 py-2.5 space-y-2 bg-slate-950/60">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-400 mb-1">
              Sanitized Arguments
            </div>
            <pre className="text-[11px] text-slate-300 bg-slate-900/90 rounded-lg p-2 overflow-x-auto max-h-40">
              {JSON.stringify(sanitizeArgs(input ?? {}), null, 2)}
            </pre>
          </div>
          {(parsedOutput !== undefined || errorText) && (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-400 mb-1">
                Tool Response
              </div>
              <pre className="text-[11px] text-slate-300 bg-slate-900/90 rounded-lg p-2 overflow-x-auto max-h-56">
                {errorText
                  ? errorText
                  : typeof parsedOutput === 'string'
                    ? parsedOutput
                    : JSON.stringify(parsedOutput, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
