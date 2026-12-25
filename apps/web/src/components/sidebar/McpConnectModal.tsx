'use client';

import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  PlugZap,
  Terminal,
  X,
} from 'lucide-react';

interface McpConnectModalProps {
  apiBase: string;
  token: string;
  onClose: () => void;
}

export function McpConnectModal({
  apiBase,
  token,
  onClose,
}: McpConnectModalProps) {
  const [showToken, setShowToken] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [clientTab, setClientTab] = useState<'cursor' | 'claude' | 'inspector'>(
    'cursor',
  );

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const mcpUrl = `${apiBase.replace(/\/$/, '')}/mcp`;
  const maskedToken =
    token.length > 12
      ? `${token.slice(0, 10)}${'•'.repeat(12)}${token.slice(-4)}`
      : '••••••••••••';

  const cursorConfig = JSON.stringify(
    {
      mcpServers: {
        'twiggy-commerce': {
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      },
    },
    null,
    2,
  );

  const claudeConfig = JSON.stringify(
    {
      mcpServers: {
        'twiggy-commerce': {
          command: 'npx',
          args: [
            '-y',
            'mcp-remote',
            mcpUrl,
            '--header',
            `Authorization:Bearer ${token}`,
          ],
        },
      },
    },
    null,
    2,
  );

  const inspectorCmd = `npx @modelcontextprotocol/inspector --transport http --server-url "${mcpUrl}" --header "Authorization: Bearer ${token}"`;

  async function copyText(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2000);
    } catch {
      // Clipboard fallback ignored
    }
  }

  const activeSnippet =
    clientTab === 'cursor'
      ? cursorConfig
      : clientTab === 'claude'
        ? claudeConfig
        : inspectorCmd;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Connect External MCP Client"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-[#FFF7ED]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#FC8019] text-white flex items-center justify-center shadow-xs">
              <PlugZap className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Connect External MCP Client
              </h2>
              <p className="text-xs text-slate-600">
                Use your live session Bearer token in Claude Desktop, Cursor, or MCP Inspector.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close MCP modal"
            className="rounded-lg p-1.5 text-slate-500 hover:text-slate-900 hover:bg-white/80 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-sm max-h-[80vh] overflow-y-auto">
          {/* Endpoint URL */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Streamable HTTP Endpoint
            </label>
            <div className="flex items-center gap-2">
              <code className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-800 truncate">
                {mcpUrl}
              </code>
              <button
                type="button"
                onClick={() => void copyText('url', mcpUrl)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 shrink-0 transition-colors"
              >
                {copiedKey === 'url' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy URL
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Bearer Token */}
          <div>
            <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-1.5">
              <KeyRound className="w-3.5 h-3.5 text-[#FC8019]" />
              Authorization Bearer Token
            </label>
            <div className="flex items-center gap-2">
              <code className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-800 truncate">
                {showToken ? token : maskedToken}
              </code>
              <button
                type="button"
                onClick={() => setShowToken((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-2 text-xs font-medium text-slate-600 shrink-0"
                title={showToken ? 'Hide token' : 'Reveal token'}
              >
                {showToken ? (
                  <EyeOff className="w-3.5 h-3.5" />
                ) : (
                  <Eye className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => void copyText('token', token)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#FC8019] hover:bg-[#FF5200] px-3 py-2 text-xs font-semibold text-white shrink-0 transition-colors"
              >
                {copiedKey === 'token' ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy Token
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Client Snippets */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs">
                {(
                  [
                    ['cursor', 'Cursor'],
                    ['claude', 'Claude Desktop'],
                    ['inspector', 'MCP Inspector'],
                  ] as const
                ).map(([tabId, label]) => (
                  <button
                    key={tabId}
                    type="button"
                    onClick={() => setClientTab(tabId)}
                    className={`px-3 py-1.5 rounded-lg font-semibold transition-colors ${
                      clientTab === tabId
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => void copyText('snippet', activeSnippet)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#C2410C] hover:text-[#FF5200]"
              >
                {copiedKey === 'snippet' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    Copied snippet
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy config
                  </>
                )}
              </button>
            </div>

            <div className="relative rounded-xl border border-slate-200 bg-slate-900 text-slate-100 p-3.5 overflow-x-auto">
              <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-400 mb-2">
                <Terminal className="w-3 h-3 text-[#FC8019]" />
                {clientTab === 'cursor'
                  ? '~/.cursor/mcp.json'
                  : clientTab === 'claude'
                    ? 'claude_desktop_config.json'
                    : 'Terminal command'}
              </div>
              <pre className="font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all">
                {activeSnippet}
              </pre>
            </div>
          </div>

          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-900">
            All 11 MCP tools (<span className="font-mono">search_restaurants</span>,{' '}
            <span className="font-mono">get_menu</span>,{' '}
            <span className="font-mono">add_to_cart</span>,{' '}
            <span className="font-mono">preview_order</span>,{' '}
            <span className="font-mono">place_order</span>, etc.) enforce your active profile guardrails in real time.
          </div>
        </div>
      </div>
    </div>
  );
}
