import crypto from 'node:crypto';
import path from 'node:path';
import dotenv from 'dotenv';
import { createMCPClient } from '@ai-sdk/mcp';
import {
  convertToModelMessages,
  stepCountIs,
  streamText,
  type ToolSet,
  type UIMessage,
} from 'ai';
import {
  buildGenieSystemPrompt,
  CART_MUTATION_TOOL_NAMES,
  detectUserLanguageRegister,
  evaluatePlaceOrderTurnGate,
  inspectPriorCheckoutPreview,
  type GateMessage,
  type GenieContextMeta,
  type GenieUserProfile,
  type OrderHistorySummary,
  type TimeSlot,
  type WeatherCondition,
} from '@twiggy/shared';
import { resolveLanguageModel, type LlmProviderName } from '@/lib/llm';
import { sanitizeMessagesForReplay } from '@/lib/mcp-parsers';
import { checkSlidingWindowLimit } from '@/lib/rate-limit';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

export const maxDuration = 60;

interface ToolTraceMeta {
  durationMs: number;
  status: 'success' | 'guardrail_blocked' | 'error';
  code?: string;
}

function classifyMcpResult(output: unknown): {
  status: 'success' | 'guardrail_blocked' | 'error';
  code?: string;
} {
  try {
    const asObj = output as {
      isError?: boolean;
      content?: Array<{ type?: string; text?: string }>;
    };
    const text = asObj?.content?.find((c) => typeof c.text === 'string')?.text;
    if (text) {
      const parsed = JSON.parse(text) as { error?: boolean; code?: string };
      if (parsed?.error && parsed?.code) {
        if (
          parsed.code !== 'INTERNAL_ERROR' &&
          parsed.code !== 'INTERNAL_SERVER_ERROR'
        ) {
          return { status: 'guardrail_blocked', code: parsed.code };
        }
        return { status: 'error', code: parsed.code };
      }
    }
    if (asObj?.isError) {
      return { status: 'error', code: 'MCP_TOOL_ERROR' };
    }
  } catch {
    // Non-JSON or XML-fenced success output
  }
  return { status: 'success' };
}

function parseToolPayload(output: unknown): Record<string, unknown> | null {
  try {
    const asObj = output as {
      isError?: boolean;
      structuredContent?: Record<string, unknown>;
      content?: Array<{ type?: string; text?: string }>;
    };
    if (asObj?.isError) return { error: true };
    if (asObj?.structuredContent && typeof asObj.structuredContent === 'object') {
      return asObj.structuredContent;
    }
    const text = asObj?.content?.find((c) => typeof c.text === 'string')?.text;
    if (!text) return null;
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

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
  const rate = checkSlidingWindowLimit('chat', tokenHashKey, 45, 60_000);
  if (!rate.allowed) {
    return Response.json(
      {
        error: 'RATE_LIMIT_EXCEEDED',
        message: `Too many chat requests. Retry after ${rate.resetSeconds}s.`,
      },
      {
        status: 429,
        headers: {
          'X-RateLimit-Limit': String(rate.limit),
          'X-RateLimit-Remaining': '0',
          'X-RateLimit-Reset': String(rate.resetSeconds),
          'Retry-After': String(rate.resetSeconds),
        },
      },
    );
  }

  const apiBase =
    process.env.TWIGGY_API_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    'http://localhost:4000';
  const mcpUrl = process.env.MCP_SERVER_URL || `${apiBase}/mcp`;

  const body = (await req.json()) as {
    messages?: UIMessage[];
    provider?: LlmProviderName;
    modelId?: string;
    voiceMode?: boolean;
    languageMode?: 'auto' | 'en' | 'hinglish';
    weatherOverride?: WeatherCondition;
    timeSlotOverride?: TimeSlot;
  };

  if (!Array.isArray(body.messages)) {
    return Response.json(
      { error: 'VALIDATION_ERROR', message: 'messages array is required.' },
      { status: 400 },
    );
  }

  const suggestionParams = new URLSearchParams({ limit: '1' });
  if (body.weatherOverride) {
    suggestionParams.set('weather_override', body.weatherOverride);
  }
  if (body.timeSlotOverride) {
    suggestionParams.set('time_slot_override', body.timeSlotOverride);
  }

  // Resolve user profile, order history, and live weather/time context via HTTP API
  const [profileRes, historyRes, suggestionsRes] = await Promise.all([
    fetch(`${apiBase}/api/profile`, {
      headers: { Authorization: authHeader },
      cache: 'no-store',
    }),
    fetch(`${apiBase}/api/orders/history`, {
      headers: { Authorization: authHeader },
      cache: 'no-store',
    }),
    fetch(`${apiBase}/api/suggestions?${suggestionParams.toString()}`, {
      headers: { Authorization: authHeader },
      cache: 'no-store',
      signal: AbortSignal.timeout(2500),
    }).catch(() => null),
  ]);

  if (!profileRes.ok) {
    return Response.json(
      { error: 'UNAUTHORIZED', message: 'Invalid or expired Bearer token.' },
      { status: 401 },
    );
  }

  const { user: profile } = (await profileRes.json()) as {
    user: GenieUserProfile;
  };
  const history = historyRes.ok
    ? ((await historyRes.json()) as OrderHistorySummary)
    : null;

  let contextMeta: GenieContextMeta | null = null;
  if (suggestionsRes && suggestionsRes.ok) {
    try {
      const sData = (await suggestionsRes.json()) as {
        context?: {
          local_time_ist?: string;
          time_slot?: TimeSlot;
          time_label?: string;
          weather_condition?: WeatherCondition;
          temp_c?: number;
          weather_description?: string;
          is_override?: boolean;
        };
      };
      if (sData.context?.time_slot && sData.context?.weather_condition) {
        contextMeta = {
          localTimeIST: sData.context.local_time_ist ?? '',
          timeSlot: sData.context.time_slot,
          timeLabel: sData.context.time_label ?? sData.context.time_slot,
          weatherCondition: sData.context.weather_condition,
          tempC: sData.context.temp_c ?? 26,
          weatherDescription: sData.context.weather_description ?? 'Pleasant',
          isOverride: sData.context.is_override,
        };
      }
    } catch {
      // Non-fatal; continue without live weather metadata
    }
  }

  let resolvedModel;
  try {
    resolvedModel = resolveLanguageModel({
      provider: body.provider,
      modelId: body.modelId,
    });
  } catch (err) {
    return Response.json(
      {
        error: 'LLM_NOT_CONFIGURED',
        message: err instanceof Error ? err.message : 'LLM configuration missing.',
      },
      { status: 500 },
    );
  }

  const mcpClient = await createMCPClient({
    transport: {
      type: 'http',
      url: mcpUrl,
      headers: {
        Authorization: authHeader,
      },
    },
  });

  const rawTools = await mcpClient.tools();
  const safeMessages = sanitizeMessagesForReplay(body.messages);

  // Turn-level deterministic gate: block place_order if no unmutated preview completed
  // in an earlier turn, or if a > ₹2,000 order was not explicitly warned in assistant text.
  const priorPreviewState = inspectPriorCheckoutPreview(
    safeMessages as unknown as GateMessage[],
  );
  let cartMutatedThisTurn = false;
  const wrappedTools: ToolSet = {};

  for (const [name, toolDef] of Object.entries(rawTools)) {
    if (CART_MUTATION_TOOL_NAMES.has(name) && toolDef.execute) {
      const origExecute = toolDef.execute.bind(toolDef);
      wrappedTools[name] = {
        ...toolDef,
        execute: async (input, options) => {
          const out = await origExecute(input, options);
          const payload = parseToolPayload(out);
          if (payload && !payload.error) {
            cartMutatedThisTurn = true;
          }
          return out;
        },
      };
    } else if (
      (name === 'place_order' || name === 'place_group_order') &&
      toolDef.execute
    ) {
      const origExecute = toolDef.execute.bind(toolDef);
      wrappedTools[name] = {
        ...toolDef,
        execute: async (input, options) => {
          const gate = evaluatePlaceOrderTurnGate({
            priorState: priorPreviewState,
            cartMutatedThisTurn,
          });
          if (!gate.allowed) {
            return {
              isError: true,
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    error: true,
                    code: gate.code,
                    message: gate.message,
                  }),
                },
              ],
            };
          }
          return origExecute(input, options);
        },
      };
    } else {
      wrappedTools[name] = toolDef;
    }
  }

  const toolTraces: Record<string, ToolTraceMeta> = {};

  const latestUserText =
    [...safeMessages]
      .reverse()
      .find((m) => m.role === 'user')
      ?.parts?.filter(
        (p): p is { type: 'text'; text: string } =>
          p.type === 'text' && typeof p.text === 'string',
      )
      .map((p) => p.text)
      .join(' ') ?? '';

  const resolvedLanguageMode =
    body.languageMode === 'en' || body.languageMode === 'hinglish'
      ? body.languageMode
      : detectUserLanguageRegister(latestUserText);

  try {
    const modelMessages = await convertToModelMessages(safeMessages);

    const result = streamText({
      model: resolvedModel.model,
      system: buildGenieSystemPrompt(profile, history, {
        voiceMode: Boolean(body.voiceMode),
        languageMode: resolvedLanguageMode,
        contextMeta,
      }),
      messages: modelMessages,
      tools: wrappedTools,
      stopWhen: stepCountIs(10),
      onToolExecutionEnd: (event) => {
        const output =
          event.toolOutput.type === 'tool-error'
            ? { isError: true }
            : event.toolOutput.output;
        const classified = classifyMcpResult(output);
        toolTraces[event.toolCall.toolCallId] = {
          durationMs: Math.round(event.toolExecutionMs),
          status: classified.status,
          ...(classified.code ? { code: classified.code } : {}),
        };
      },
      onFinish: async () => {
        await mcpClient.close().catch(() => {});
      },
      onError: async ({ error }) => {
        console.error('[Chat streamText error]', error);
        await mcpClient.close().catch(() => {});
      },
    });

    return result.toUIMessageStreamResponse({
      messageMetadata: ({ part }) => {
        if (part.type === 'finish') {
          return {
            toolTraces,
            usage: part.totalUsage,
            provider: resolvedModel.provider,
            modelId: resolvedModel.modelId,
          };
        }
        return undefined;
      },
    });
  } catch (err) {
    await mcpClient.close().catch(() => {});
    return Response.json(
      {
        error: 'CHAT_ERROR',
        message: err instanceof Error ? err.message : 'Failed to stream response.',
      },
      { status: 500 },
    );
  }
}
