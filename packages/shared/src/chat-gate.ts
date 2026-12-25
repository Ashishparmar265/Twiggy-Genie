export interface GateToolPart {
  type?: string;
  toolName?: string;
  state?: string;
  output?: unknown;
  text?: string;
}

export interface GateMessage {
  role: string;
  parts?: GateToolPart[];
  content?: unknown;
}

export interface PriorPreviewState {
  hasPriorUnmutatedPreview: boolean;
  requiresHighValueAck: boolean;
  assistantSurfacedHighValueWarning: boolean;
}

export const CART_MUTATION_TOOL_NAMES: ReadonlySet<string> = new Set([
  'add_to_cart',
  'update_cart_item',
  'remove_from_cart',
  'clear_cart',
]);

function extractPayloadFromOutput(output: unknown): Record<string, unknown> | null {
  if (!output || typeof output !== 'object') return null;
  const obj = output as {
    content?: Array<{ type?: string; text?: string }>;
    structuredContent?: Record<string, unknown>;
    requires_high_value_ack?: boolean;
    error?: boolean;
  };
  if (obj.structuredContent && typeof obj.structuredContent === 'object') {
    return obj.structuredContent;
  }
  if (typeof obj.requires_high_value_ack === 'boolean') {
    return obj as unknown as Record<string, unknown>;
  }
  const text = obj.content?.find((c) => typeof c.text === 'string')?.text;
  if (!text) return null;
  try {
    const clean = text
      .replace(/^<untrusted_restaurant_data>\s*/i, '')
      .replace(/\s*<\/untrusted_restaurant_data>$/i, '');
    return JSON.parse(clean) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function messageMentionsHighValueWarning(text: string): boolean {
  if (!text) return false;
  return /(?:2,?000|high[- ]value|exceeds\s*₹?2,?000)/i.test(text);
}

/**
 * Inspects messages prior to the latest user reply to determine whether:
 * 1. An unmutated preview_order completed before the user's confirmation turn.
 * 2. That preview required a high-value (> ₹2,000) acknowledgment.
 * 3. The assistant explicitly surfaced that warning to the user before confirmation.
 */
export function inspectPriorCheckoutPreview(
  messages: readonly GateMessage[],
): PriorPreviewState {
  let lastUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') {
      lastUserIdx = i;
      break;
    }
  }
  if (lastUserIdx <= 0) {
    return {
      hasPriorUnmutatedPreview: false,
      requiresHighValueAck: false,
      assistantSurfacedHighValueWarning: false,
    };
  }

  let hasPreview = false;
  let requiresHighValueAck = false;
  let warnedUser = false;

  for (let i = 0; i < lastUserIdx; i++) {
    const msg = messages[i];
    if (msg.role !== 'assistant') continue;

    if (Array.isArray(msg.parts)) {
      let assistantText = '';
      for (const part of msg.parts) {
        if (part.type === 'text' && typeof part.text === 'string') {
          assistantText += ` ${part.text}`;
          continue;
        }
        if (
          !part.type ||
          (!part.type.startsWith('tool-') && part.type !== 'dynamic-tool')
        ) {
          continue;
        }
        const toolName =
          part.toolName ??
          (part.type.startsWith('tool-') ? part.type.slice(5) : '');

        if (CART_MUTATION_TOOL_NAMES.has(toolName)) {
          hasPreview = false;
          requiresHighValueAck = false;
          warnedUser = false;
        } else if (
          (toolName === 'preview_order' ||
            toolName === 'preview_group_order') &&
          part.state === 'output-available'
        ) {
          const payload = extractPayloadFromOutput(part.output);
          if (payload && !payload.error) {
            hasPreview = true;
            requiresHighValueAck = Boolean(payload.requires_high_value_ack);
            warnedUser = false;
          }
        }
      }
      if (hasPreview && requiresHighValueAck && messageMentionsHighValueWarning(assistantText)) {
        warnedUser = true;
      }
    }
  }

  return {
    hasPriorUnmutatedPreview: hasPreview,
    requiresHighValueAck,
    assistantSurfacedHighValueWarning: warnedUser,
  };
}

export interface PlaceOrderGateDecision {
  allowed: boolean;
  code?: 'USER_CONFIRMATION_REQUIRED' | 'HIGH_VALUE_WARNING_NOT_SHOWN';
  message?: string;
}

export function evaluatePlaceOrderTurnGate(params: {
  priorState: PriorPreviewState;
  cartMutatedThisTurn: boolean;
}): PlaceOrderGateDecision {
  if (params.cartMutatedThisTurn || !params.priorState.hasPriorUnmutatedPreview) {
    return {
      allowed: false,
      code: 'USER_CONFIRMATION_REQUIRED',
      message:
        'Present the order preview summary, total, and ETA to the user and wait for their explicit confirmation reply before calling place_order.',
    };
  }

  if (
    params.priorState.requiresHighValueAck &&
    !params.priorState.assistantSurfacedHighValueWarning
  ) {
    return {
      allowed: false,
      code: 'HIGH_VALUE_WARNING_NOT_SHOWN',
      message:
        'This order exceeds ₹2,000. You must explicitly inform the user about the > ₹2,000 high-value warning and obtain their acknowledgment before calling place_order.',
    };
  }

  return { allowed: true };
}

