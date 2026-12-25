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
  type GenieUserProfile,
  type OrderHistorySummary,
} from '@/lib/genie-prompt';
import { resolveLanguageModel, type LlmProviderName } from '@/lib/llm';
import { sanitizeMessagesForReplay } from '@/lib/mcp-parsers';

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
    // Non-JSON success output
  }
  return { status: 'success' };
}

function parseToolTextPayload(output: unknown): Record<string, unknown> | null {
  try {
    const asObj = output as {
      content?: Array<{ type?: string; text?: string }>;
    };
    const text = asObj?.content?.find((c) => typeof c.text === 'string')?.text;
    if (!text) return null;
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function hasPriorUnmutatedPreview(messages: UIMessage[]): boolean {
  let lastUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') {
      lastUserIdx = i;
      break;
    }
  }
  if (lastUserIdx <= 0) return false;

  // Check if a prior assistant message (before the latest user reply) completed preview_order
  // after any prior cart mutation.
  let hasPreviewBeforeUserReply = false;
  for (let i = 0; i < lastUserIdx; i++) {
    const msg = messages[i];
    if (msg.role !== 'assistant' || !Array.isArray(msg.parts)) continue;
    for (const part of msg.parts) {
      const p = part as {
        type?: string;
        toolName?: string;
        state?: string;
        output?: unknown;
      };
      if (!p.type || (!p.type.startsWith('tool-') && p.type !== 'dynamic-tool')) {
        continue;
      }
      const toolName =
        p.toolName ?? (p.type.startsWith('tool-') ? p.type.slice(5) : '');
      if (
        toolName === 'add_to_cart' ||
        toolName === 'update_cart_item' ||
        toolName === 'remove_from_cart' ||
        toolName === 'clear_cart'
      ) {
        const payload = parseToolTextPayload(p.output);
        if (!payload?.error) {
          hasPreviewBeforeUserReply = false;
        }
      } else if (toolName === 'preview_order' && p.state === 'output-available') {
        const payload = parseToolTextPayload(p.output);
        if (!payload?.error) {
          hasPreviewBeforeUserReply = true;
        }
      } else if (toolName === 'place_order' && p.state === 'output-available') {
        const payload = parseToolTextPayload(p.output);
        if (!payload?.error) {
          hasPreviewBeforeUserReply = false;
        }
      }
    }
  }
  return hasPreviewBeforeUserReply;
}

export async function POST(req: Request) {
  const authHeader = req.headers.get('authorization');
  if (!authHeader?.toLowerCase().startsWith('bearer ')) {
    return Response.json(
      { error: 'UNAUTHORIZED', message: 'Missing Authorization Bearer token.' },
      { status: 401 },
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
  };

  if (!Array.isArray(body.messages)) {
    return Response.json(
      { error: 'VALIDATION_ERROR', message: 'messages array is required.' },
      { status: 400 },
    );
  }

  // Resolve user profile and order history strictly via HTTP API (zero direct DB access)
  const [profileRes, historyRes] = await Promise.all([
    fetch(`${apiBase}/api/profile`, {
      headers: { Authorization: authHeader },
      cache: 'no-store',
    }),
    fetch(`${apiBase}/api/orders/history`, {
      headers: { Authorization: authHeader },
      cache: 'no-store',
    }),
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

  // Turn-level deterministic gate: block place_order if no preview_order completed in an
  // earlier turn before the latest user message, or if the cart was mutated in this turn.
  const hadPriorPreview = hasPriorUnmutatedPreview(body.messages);
  let cartMutatedThisTurn = false;
  const wrappedTools: ToolSet = {};

  const cartMutationTools = new Set([
    'add_to_cart',
    'update_cart_item',
    'remove_from_cart',
    'clear_cart',
  ]);

  for (const [name, toolDef] of Object.entries(rawTools)) {
    if (cartMutationTools.has(name) && toolDef.execute) {
      const origExecute = toolDef.execute.bind(toolDef);
      wrappedTools[name] = {
        ...toolDef,
        execute: async (input, options) => {
          const out = await origExecute(input, options);
          const payload = parseToolTextPayload(out);
          if (payload && !payload.error) {
            cartMutatedThisTurn = true;
          }
          return out;
        },
      };
    } else if (name === 'place_order' && toolDef.execute) {
      const origExecute = toolDef.execute.bind(toolDef);
      wrappedTools[name] = {
        ...toolDef,
        execute: async (input, options) => {
          if (cartMutatedThisTurn || !hadPriorPreview) {
            return {
              isError: true,
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    error: true,
                    code: 'USER_CONFIRMATION_REQUIRED',
                    message:
                      'Present the order preview summary, total, and ETA to the user and wait for their explicit confirmation reply before calling place_order.',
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

  try {
    const safeMessages = sanitizeMessagesForReplay(body.messages);
    const modelMessages = await convertToModelMessages(safeMessages);

    const result = streamText({
      model: resolvedModel.model,
      system: buildGenieSystemPrompt(profile, history),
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
      onError: async () => {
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
