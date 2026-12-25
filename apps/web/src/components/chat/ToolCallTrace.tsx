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
  Zap,
} from 'lucide-react';
import { classifyToolOutput, sanitizeToolArgs } from '@/lib/mcp-parsers';
import type { ToolTraceMeta } from '@/types/twiggy';

export interface ToolTraceItem {
  toolCallId: string;
  toolName: string;
  state: string;
  input: unknown;
  output?: unknown;
  errorText?: string;
  traceMeta?: ToolTraceMeta;
}

interface ToolCallTraceProps {
  items: ToolTraceItem[];
}

export function ToolCallTrace({ items }: ToolCallTraceProps) {
  const [groupExpanded, setGroupExpanded] = useState(false);
  const [expandedToolIds, setExpandedToolIds] = useState<Record<string, boolean>>({});

  if (items.length === 0) return null;

  const classified = items.map((item) => ({
    ...item,
    classified: classifyToolOutput(item.state, item.output, item.traceMeta),
  }));

  const totalMs = classified.reduce(
    (sum, item) => sum + (item.traceMeta?.durationMs ?? 0),
    0,
  );
  const anyRunning = classified.some((i) => i.classified.kind === 'running');
  const blockedCount = classified.filter(
    (i) => i.classified.kind === 'guardrail_blocked',
  ).length;
  const errorCount = classified.filter(
    (i) => i.classified.kind === 'error',
  ).length;

  function toggleToolDetail(id: string) {
    setExpandedToolIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden text-xs">
      {/* Compact Group Header */}
      <button
        type="button"
        onClick={() => setGroupExpanded((prev) => !prev)}
        className="w-full flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-50/80 hover:bg-slate-100/70 transition-colors text-left"
      >
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          {groupExpanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          )}
          <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
            <Zap className="w-3.5 h-3.5 text-[#FC8019]" />
            {items.length} MCP {items.length === 1 ? 'Tool' : 'Tools'}
          </span>

          {totalMs > 0 && (
            <span className="font-mono text-[11px] text-slate-500">
              • {totalMs}ms
            </span>
          )}

          <div className="hidden sm:flex items-center gap-1 flex-wrap">
            {classified.map((item) => (
              <span
                key={item.toolCallId}
                className={`font-mono text-[10px] px-1.5 py-0.5 rounded-md border ${
                  item.classified.kind === 'guardrail_blocked'
                    ? 'bg-amber-50 border-amber-200 text-amber-800'
                    : item.classified.kind === 'error'
                      ? 'bg-rose-50 border-rose-200 text-rose-700'
                      : item.classified.kind === 'running'
                        ? 'bg-sky-50 border-sky-200 text-sky-700'
                        : 'bg-white border-slate-200 text-slate-600'
                }`}
              >
                {item.toolName}
              </span>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {anyRunning && (
            <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 border border-sky-200 px-2 py-0.5 text-[10px] font-semibold text-sky-700">
              <Loader2 className="w-2.5 h-2.5 animate-spin" />
              Running
            </span>
          )}
          {!anyRunning && blockedCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
              <ShieldAlert className="w-2.5 h-2.5" />
              {blockedCount} Guardrail
            </span>
          )}
          {!anyRunning && errorCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 border border-rose-200 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
              <AlertTriangle className="w-2.5 h-2.5" />
              {errorCount} Error
            </span>
          )}
          {!anyRunning && blockedCount === 0 && errorCount === 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
              <CheckCircle2 className="w-2.5 h-2.5" />
              Verified
            </span>
          )}
        </div>
      </button>

      {/* Expanded Individual Tool Calls */}
      {groupExpanded && (
        <div className="divide-y divide-slate-100 border-t border-slate-200">
          {classified.map((item) => {
            const { kind, code, parsedOutput } = item.classified;
            const isDetailOpen = Boolean(expandedToolIds[item.toolCallId]);

            const badgeStyle =
              kind === 'running'
                ? 'bg-sky-50 text-sky-700 border-sky-200'
                : kind === 'guardrail_blocked'
                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                  : kind === 'error'
                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                    : 'bg-emerald-50 text-emerald-700 border-emerald-200';

            const badgeLabel =
              kind === 'running'
                ? 'Running'
                : kind === 'guardrail_blocked'
                  ? `Blocked${code ? `: ${code}` : ''}`
                  : kind === 'error'
                    ? `Error${code ? `: ${code}` : ''}`
                    : 'Success';

            return (
              <div key={item.toolCallId} className="bg-white">
                <button
                  type="button"
                  onClick={() => toggleToolDetail(item.toolCallId)}
                  className="w-full flex flex-wrap items-center justify-between gap-2 px-3 py-2 hover:bg-slate-50 transition-colors text-left"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {isDetailOpen ? (
                      <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronRight className="w-3 h-3 text-slate-400 shrink-0" />
                    )}
                    <span className="font-mono font-semibold text-slate-800">
                      {item.toolName}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {item.traceMeta?.durationMs !== undefined && (
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-500">
                        <Clock className="w-3 h-3" />
                        {item.traceMeta.durationMs}ms
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-semibold ${badgeStyle}`}
                    >
                      {kind === 'running' && (
                        <Loader2 className="w-2.5 h-2.5 animate-spin" />
                      )}
                      {kind === 'success' && (
                        <CheckCircle2 className="w-2.5 h-2.5" />
                      )}
                      {kind === 'guardrail_blocked' && (
                        <ShieldAlert className="w-2.5 h-2.5" />
                      )}
                      {kind === 'error' && (
                        <AlertTriangle className="w-2.5 h-2.5" />
                      )}
                      {badgeLabel}
                    </span>
                  </div>
                </button>

                {isDetailOpen && (
                  <div className="border-t border-slate-100 bg-slate-50 px-3 py-2.5 space-y-2">
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                        Sanitized JSON Arguments
                      </div>
                      <pre className="font-mono text-[11px] text-slate-800 bg-white border border-slate-200 rounded-lg p-2 overflow-x-auto max-h-40">
                        {JSON.stringify(sanitizeToolArgs(item.input ?? {}), null, 2)}
                      </pre>
                    </div>
                    {(parsedOutput !== undefined || item.errorText) && (
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                          MCP Tool Output
                        </div>
                        <pre className="font-mono text-[11px] text-slate-800 bg-white border border-slate-200 rounded-lg p-2 overflow-x-auto max-h-56">
                          {item.errorText
                            ? item.errorText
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
          })}
        </div>
      )}
    </div>
  );
}

