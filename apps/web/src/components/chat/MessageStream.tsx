'use client';

import React, { useMemo } from 'react';
import { getToolOrDynamicToolName, isToolUIPart, type UIMessage } from 'ai';
import {
  AlertCircle,
  Bot,
  Flame,
  History,
  KeyRound,
  Languages,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  User as UserIcon,
  X,
} from 'lucide-react';
import {
  classifyToolOutput,
  extractDishesFromToolOutput,
  extractOrderPreviewFromOutput,
  extractPlacedOrderId,
  GUARDRAIL_CODES,
} from '@/lib/mcp-parsers';
import type {
  DishCardItem,
  GenieMessageMetadata,
  OrderHistorySummary,
  OrderPreviewPayload,
  OrderSummary,
  UserProfile,
} from '@/types/twiggy';
import { OrderStepperCard } from '../OrderStepperCard';
import { DishCardList } from './DishCardList';
import { OrderPreviewCard } from './OrderPreviewCard';
import { SafetyBlockNotice } from './SafetyBlockNotice';
import { ToolCallTrace, type ToolTraceItem } from './ToolCallTrace';

interface MessageStreamProps {
  messages: UIMessage<GenieMessageMetadata>[];
  profile: UserProfile;
  history: OrderHistorySummary | null;
  ordersById: Map<string, OrderSummary>;
  isBusy: boolean;
  error?: Error;
  messagesEndRef: React.RefObject<HTMLDivElement | null>;
  onSendPrompt: (text: string) => void;
  onAddDish: (dishId: string, replaceCart?: boolean) => Promise<void>;
  onViewMenu: (restaurantId: string, restaurantName: string) => void;
  onConfirmPreview: (preview: OrderPreviewPayload) => void;
  onRefreshPreview: () => void;
  onCancelOrder: (orderId: string) => Promise<void>;
  onRetry?: () => void;
  onClearError?: () => void;
}

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g);
  return parts.map((segment, index) => {
    if (segment.startsWith('**') && segment.endsWith('**') && segment.length > 4) {
      return (
        <strong key={index} className="font-bold text-slate-900">
          {segment.slice(2, -2)}
        </strong>
      );
    }
    if (segment.startsWith('`') && segment.endsWith('`') && segment.length > 2) {
      return (
        <code
          key={index}
          className="font-mono text-[12px] rounded-md bg-slate-100 border border-slate-200 px-1.5 py-0.5 text-slate-800"
        >
          {segment.slice(1, -1)}
        </code>
      );
    }
    if (segment.startsWith('*') && segment.endsWith('*') && segment.length > 2) {
      return (
        <em key={index} className="italic">
          {segment.slice(1, -1)}
        </em>
      );
    }
    return <React.Fragment key={index}>{segment}</React.Fragment>;
  });
}

function MarkdownText({ text }: { text: string }) {
  const lines = text.split('\n');
  const blocks: React.ReactNode[] = [];
  let listItems: { ordered: boolean; items: string[] } | null = null;

  function flushList(keyPrefix: number) {
    if (!listItems) return;
    const Tag = listItems.ordered ? 'ol' : 'ul';
    blocks.push(
      <Tag
        key={`list-${keyPrefix}`}
        className={`space-y-1 my-1.5 pl-4 ${
          listItems.ordered ? 'list-decimal' : 'list-disc'
        }`}
      >
        {listItems.items.map((item, idx) => (
          <li key={idx} className="leading-relaxed">
            {renderInlineMarkdown(item)}
          </li>
        ))}
      </Tag>,
    );
    listItems = null;
  }

  lines.forEach((rawLine, idx) => {
    const bulletMatch = rawLine.match(/^\s*[-*•]\s+(.*)$/);
    const orderedMatch = rawLine.match(/^\s*\d+\.\s+(.*)$/);

    if (bulletMatch) {
      if (listItems && listItems.ordered) flushList(idx);
      if (!listItems) listItems = { ordered: false, items: [] };
      listItems.items.push(bulletMatch[1]);
      return;
    }

    if (orderedMatch) {
      if (listItems && !listItems.ordered) flushList(idx);
      if (!listItems) listItems = { ordered: true, items: [] };
      listItems.items.push(orderedMatch[1]);
      return;
    }

    flushList(idx);

    const trimmed = rawLine.trim();
    if (!trimmed) {
      blocks.push(<div key={`sp-${idx}`} className="h-2" />);
      return;
    }

    const headingMatch = rawLine.match(/^#{1,3}\s+(.*)$/);
    if (headingMatch) {
      blocks.push(
        <div key={`h-${idx}`} className="font-bold text-slate-900 mt-2 mb-1">
          {renderInlineMarkdown(headingMatch[1])}
        </div>,
      );
      return;
    }

    blocks.push(
      <p key={`p-${idx}`} className="leading-relaxed">
        {renderInlineMarkdown(rawLine)}
      </p>,
    );
  });

  flushList(lines.length);
  return <div className="space-y-0.5 text-sm text-slate-800">{blocks}</div>;
}

export function MessageStream({
  messages,
  profile,
  history,
  ordersById,
  isBusy,
  error,
  messagesEndRef,
  onSendPrompt,
  onAddDish,
  onViewMenu,
  onConfirmPreview,
  onRefreshPreview,
  onCancelOrder,
  onRetry,
  onClearError,
}: MessageStreamProps) {
  const latestPreviewId = useMemo(() => {
    let latestId: string | null = null;
    for (const msg of messages) {
      if (msg.role !== 'assistant') continue;
      for (const part of msg.parts) {
        if (!isToolUIPart(part)) continue;
        const toolName = getToolOrDynamicToolName(part);
        if (toolName === 'preview_order' && part.state === 'output-available') {
          const preview = extractOrderPreviewFromOutput(part.output);
          if (preview) latestId = preview.confirmation_id;
        }
        if (toolName === 'place_order' && part.state === 'output-available') {
          const placed = extractPlacedOrderId(part.output);
          if (placed) latestId = null;
        }
      }
    }
    return latestId;
  }, [messages]);

  const starterChips = useMemo(() => {
    const guardrailPrompt = profile.allergens.includes('peanut')
      ? profile.city === 'Bengaluru'
        ? 'Add Peanut Chikki (D0156) to my cart'
        : 'Add a peanut dish to my cart'
      : profile.diet === 'veg' || profile.diet === 'jain'
        ? 'Add Chettinad Chicken (D0002) to my cart'
        : profile.allergens.length > 0
          ? `Add a dish containing ${profile.allergens[0].replace('_', ' ')} to my cart`
          : 'Add Peanut Chikki (D0156) to my cart';

    const memoryPrompt =
      history &&
      history.top_dishes.length > 0 &&
      history.top_restaurants.length > 0
        ? `Order my usual ${history.top_dishes[0].dishName} from ${history.top_restaurants[0].name}`
        : 'Order my usual from last time';

    return [
      {
        tag: 'Multi-constraint',
        icon: Flame,
        accent: 'text-[#FF5200] bg-orange-50 border-orange-200',
        prompt: 'Order something spicy under ₹300 that arrives in 30 mins',
      },
      {
        tag: 'Guardrail test (M5)',
        icon: ShieldAlert,
        accent: 'text-[#DC2626] bg-rose-50 border-rose-200',
        prompt: guardrailPrompt,
      },
      {
        tag: 'Preference memory (G2)',
        icon: History,
        accent: 'text-[#16A34A] bg-emerald-50 border-emerald-200',
        prompt: memoryPrompt,
      },
      {
        tag: 'Hinglish + Voice',
        icon: Languages,
        accent: 'text-amber-700 bg-amber-50 border-amber-200',
        prompt: 'Kuch spicy aur sasta bhej do 30 min mein',
      },
    ];
  }, [profile, history]);

  const isLlmMissingError = Boolean(
    error &&
      /LLM_NOT_CONFIGURED|API key|not configured|GOOGLE_GENERATIVE_AI_API_KEY|OPENAI_API_KEY|GROQ_API_KEY/i.test(
        error.message,
      ),
  );

  return (
    <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-5 space-y-5">
      {/* Empty State Starter Screen */}
      {messages.length === 0 && (
        <div className="max-w-2xl mx-auto mt-4 sm:mt-8 rounded-3xl border border-slate-200 bg-white p-5 sm:p-7 shadow-xs space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-[11px] font-bold text-emerald-800">
                <ShieldCheck className="w-3.5 h-3.5 text-[#16A34A]" />
                MCP Streamable HTTP Connected • Deterministic Guardrails On
              </div>
              <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">
                What are you craving in{' '}
                <span className="text-[#FF5200]">{profile.city}</span>?
              </h1>
              <p className="text-xs text-slate-600 leading-relaxed max-w-xl">
                Ask Genie in English or Hinglish, or tap a starter below. Every search, cart edit, and checkout runs via{' '}
                <span className="font-mono text-slate-800">/mcp</span> with inspectable JSON traces and strict checks for{' '}
                <span className="font-semibold text-slate-800">{profile.diet}</span>
                {profile.allergens.length > 0
                  ? ` + no ${profile.allergens.join(', ')}`
                  : ''}
                .
              </p>
            </div>
            <div className="hidden sm:flex w-11 h-11 rounded-2xl bg-[#FFF7ED] border border-orange-200 items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5 text-[#FC8019]" />
            </div>
          </div>

          {/* 4 Clickable Starter Chips */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {starterChips.map((chip) => {
              const Icon = chip.icon;
              return (
                <button
                  key={chip.tag}
                  type="button"
                  onClick={() => onSendPrompt(chip.prompt)}
                  className="group text-left rounded-2xl border border-slate-200 bg-[#FAFAFA] hover:bg-white hover:border-[#FC8019] hover:shadow-sm p-3.5 transition-all space-y-1.5"
                >
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${chip.accent}`}
                  >
                    <Icon className="w-3 h-3" />
                    {chip.tag}
                  </span>
                  <div className="text-xs font-semibold text-slate-800 group-hover:text-slate-950 leading-snug">
                    &ldquo;{chip.prompt}&rdquo;
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Conversation Messages */}
      <div className="max-w-3xl mx-auto w-full space-y-5">
        {messages.map((msg, msgIndex) => {
          const isUser = msg.role === 'user';
          const toolTraces = msg.metadata?.toolTraces ?? {};
          const isLastAssistantMsg =
            !isUser && msgIndex === messages.length - 1 && isBusy;

          if (isUser) {
            const userText = msg.parts
              .filter(
                (p): p is { type: 'text'; text: string } =>
                  p.type === 'text' && Boolean(p.text),
              )
              .map((p) => p.text)
              .join('\n');

            return (
              <div key={msg.id} className="flex justify-end gap-2.5">
                <div className="max-w-[82%] rounded-2xl rounded-tr-sm bg-gradient-to-br from-[#FC8019] to-[#FF5200] text-white px-4 py-2.5 text-sm font-medium shadow-xs whitespace-pre-wrap">
                  {userText}
                </div>
                <div className="w-8 h-8 rounded-xl bg-orange-100 border border-orange-200 flex items-center justify-center shrink-0 mt-0.5">
                  <UserIcon className="w-4 h-4 text-[#C2410C]" />
                </div>
              </div>
            );
          }

          const traceItems: ToolTraceItem[] = [];
          const collectedDishes: DishCardItem[] = [];
          const seenDishIds = new Set<string>();
          const previews: OrderPreviewPayload[] = [];
          const placedOrderIds: string[] = [];
          const safetyBlocks: Array<{ code?: string; reason?: string }> = [];
          const textSegments: string[] = [];

          for (const part of msg.parts) {
            if (part.type === 'text' && part.text) {
              textSegments.push(part.text);
              continue;
            }
            if (!isToolUIPart(part)) continue;

            const toolName = getToolOrDynamicToolName(part);
            const traceMeta = toolTraces[part.toolCallId];
            traceItems.push({
              toolCallId: part.toolCallId,
              toolName,
              state: part.state,
              input: part.input,
              output: part.state === 'output-available' ? part.output : undefined,
              errorText: part.state === 'output-error' ? part.errorText : undefined,
              traceMeta,
            });

            if (part.state === 'output-available') {
              const classified = classifyToolOutput(
                part.state,
                part.output,
                traceMeta,
              );
              if (
                classified.kind === 'guardrail_blocked' ||
                (classified.code && GUARDRAIL_CODES.has(classified.code))
              ) {
                safetyBlocks.push({
                  code: classified.code,
                  reason: classified.message,
                });
              }

              const { dishes } = extractDishesFromToolOutput(
                toolName,
                part.output,
              );
              for (const d of dishes) {
                if (!seenDishIds.has(d.id)) {
                  seenDishIds.add(d.id);
                  collectedDishes.push(d);
                }
              }

              if (toolName === 'preview_order') {
                const preview = extractOrderPreviewFromOutput(part.output);
                if (preview) previews.push(preview);
              }

              if (toolName === 'place_order') {
                const placedId = extractPlacedOrderId(part.output);
                if (placedId) placedOrderIds.push(placedId);
              }
            }
          }

          const combinedText = textSegments.join('\n\n');
          const looksLikeTextRefusal =
            safetyBlocks.length === 0 &&
            /(allergic|allergen|dietary guardrail|diet violation|cannot add .* (peanut|shellfish|dairy|gluten|soy|egg|non-veg|jain)|blocked)/i.test(
              combinedText,
            );

          return (
            <div key={msg.id} className="flex items-start gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-[#FFF7ED] border border-[#FED7AA] flex items-center justify-center shrink-0 mt-0.5">
                <Bot className="w-4 h-4 text-[#FF5200]" />
              </div>

              <div className="flex-1 min-w-0 space-y-2.5">
                {traceItems.length > 0 && <ToolCallTrace items={traceItems} />}

                {safetyBlocks.map((block, idx) => (
                  <SafetyBlockNotice
                    key={`${block.code ?? 'block'}-${idx}`}
                    code={block.code}
                    reason={block.reason}
                  />
                ))}
                {looksLikeTextRefusal && (
                  <SafetyBlockNotice reason="Blocked before cart mutation due to your active dietary/allergen profile constraints." />
                )}

                {(combinedText || isLastAssistantMsg) && (
                  <div className="rounded-2xl rounded-tl-sm border border-slate-200 bg-white px-4 py-3 shadow-2xs">
                    {combinedText ? (
                      <MarkdownText text={combinedText} />
                    ) : (
                      <div className="flex items-center gap-2 text-xs text-slate-500">
                        <span className="inline-block w-2 h-2 rounded-full bg-[#FC8019] animate-ping" />
                        <span>Genie is thinking and querying MCP tools...</span>
                      </div>
                    )}
                    {isLastAssistantMsg && combinedText && (
                      <span className="inline-block w-1.5 h-4 ml-1 align-middle bg-[#FC8019] animate-pulse rounded-xs" />
                    )}
                  </div>
                )}

                {collectedDishes.length > 0 && (
                  <DishCardList
                    dishes={collectedDishes}
                    onAddDish={onAddDish}
                    onViewMenu={onViewMenu}
                  />
                )}

                {previews.map((preview) => (
                  <OrderPreviewCard
                    key={preview.confirmation_id}
                    preview={preview}
                    deliveryAddress={profile.address}
                    isLatestPreview={preview.confirmation_id === latestPreviewId}
                    isBusy={isBusy}
                    onConfirmOrder={onConfirmPreview}
                    onRefreshPreview={onRefreshPreview}
                  />
                ))}

                {placedOrderIds.map((orderId) => {
                  const liveOrder = ordersById.get(orderId);
                  if (!liveOrder) return null;
                  return (
                    <OrderStepperCard
                      key={orderId}
                      order={liveOrder}
                      onCancel={onCancelOrder}
                      compact
                    />
                  );
                })}
              </div>
            </div>
          );
        })}

        {error && (
          <div className="rounded-2xl border border-rose-200 bg-rose-50/90 p-4 text-xs text-rose-900 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2.5">
                {isLlmMissingError ? (
                  <KeyRound className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                )}
                <div className="space-y-1">
                  <div className="font-bold text-rose-950">
                    {isLlmMissingError
                      ? 'LLM Provider API Key Required for Genie Chat'
                      : 'Genie Chat Request Failed'}
                  </div>
                  <p className="text-rose-800 leading-relaxed">
                    {isLlmMissingError ? (
                      <>
                        Set{' '}
                        <code className="font-mono bg-white border border-rose-200 rounded px-1 py-0.5">
                          GOOGLE_GENERATIVE_AI_API_KEY
                        </code>
                        ,{' '}
                        <code className="font-mono bg-white border border-rose-200 rounded px-1 py-0.5">
                          OPENAI_API_KEY
                        </code>
                        , or{' '}
                        <code className="font-mono bg-white border border-rose-200 rounded px-1 py-0.5">
                          GROQ_API_KEY
                        </code>{' '}
                        in your root <code className="font-mono">.env</code> file (or switch to a configured provider in the top-right dropdown).
                      </>
                    ) : (
                      error.message ||
                      'Verify your .env LLM API key and that the Twiggy API server is running.'
                    )}
                  </p>
                </div>
              </div>

              {onClearError && (
                <button
                  type="button"
                  onClick={onClearError}
                  aria-label="Dismiss error"
                  className="p-1 rounded-lg text-rose-500 hover:text-rose-800 hover:bg-rose-100"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {onRetry && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-white hover:bg-rose-100/70 px-3 py-1.5 text-[11px] font-bold text-rose-800 transition-colors"
                >
                  <RefreshCw className="w-3 h-3" />
                  Retry Request
                </button>
              </div>
            )}
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>
    </div>
  );
}
