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
  /** Preview total exceeded the user's profile budget. */
  requiresBudgetAck?: boolean;
  /** Assistant told the user about the budget overrun before they replied. */
  assistantSurfacedBudgetWarning?: boolean;
  /** The latest user message is an explicit, unhedged "yes". */
  latestUserAffirmed?: boolean;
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

function messageMentionsBudgetWarning(text: string): boolean {
  if (!text) return false;
  return /budget/i.test(text);
}

// Benign phrases that contain a negative word but do not withhold consent.
const BENIGN_NEGATIVE_PHRASES =
  /\b(?:no\s+(?:problem|worries|issues?|changes?|need\s+to\s+change)|nothing\s+else|koi\s+(?:baat|problem)\s+nahi(?:n)?)\b/gi;

const NEGATIVE_OR_HESITANT =
  /(?:\b(?:no|nope|nah|not|don'?t|dont|never|wait|hold|stop|cancel|change|instead|swap|remove|replace|cheaper|less|later|maybe|hmm+|nahi(?:n)?|nai|mat|ruko|ruk|rehne)\b|\?\s*$)/i;

const AFFIRMATIVE =
  /\b(?:yes|yeah|yea|yep|yup|ya|sure|ok(?:ay)?|confirm(?:ed)?|go\s+ahead|proceed|place\s+(?:it|the\s+order|my\s+order|order)|order\s+it|book\s+it|do\s+it|sounds\s+good|perfect|absolutely|please\s+do|haan?|haa+|ha+n|ji|theek|thik|kar\s+do|karo|chalega)\b/i;

/**
 * Deterministic check that a user message is an explicit, unhedged confirmation.
 * Conservative by design: any negative/hesitant word or a trailing question blocks.
 */
export function isExplicitUserConfirmation(text: string | null | undefined): boolean {
  if (!text) return false;
  const normalized = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(BENIGN_NEGATIVE_PHRASES, ' ')
    .trim();
  if (!normalized) return false;
  if (NEGATIVE_OR_HESITANT.test(normalized)) return false;
  return AFFIRMATIVE.test(normalized);
}

function extractMessageText(msg: GateMessage | undefined): string {
  if (!msg) return '';
  if (typeof msg.content === 'string') return msg.content;
  if (!Array.isArray(msg.parts)) return '';
  return msg.parts
    .filter((p) => p.type === 'text' && typeof p.text === 'string')
    .map((p) => p.text)
    .join(' ');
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
  let requiresBudgetAck = false;
  let warnedBudget = false;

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
          requiresBudgetAck = false;
          warnedBudget = false;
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
            requiresBudgetAck = Boolean(
              payload.requires_budget_ack ?? payload.budget_warning,
            );
            warnedBudget = false;
          }
        }
      }
      if (hasPreview && requiresHighValueAck && messageMentionsHighValueWarning(assistantText)) {
        warnedUser = true;
      }
      if (hasPreview && requiresBudgetAck && messageMentionsBudgetWarning(assistantText)) {
        warnedBudget = true;
      }
    }
  }

  return {
    hasPriorUnmutatedPreview: hasPreview,
    requiresHighValueAck,
    assistantSurfacedHighValueWarning: warnedUser,
    requiresBudgetAck,
    assistantSurfacedBudgetWarning: warnedBudget,
    latestUserAffirmed: isExplicitUserConfirmation(
      extractMessageText(messages[lastUserIdx]),
    ),
  };
}

export interface PlaceOrderGateDecision {
  allowed: boolean;
  code?:
    | 'USER_CONFIRMATION_REQUIRED'
    | 'EXPLICIT_YES_REQUIRED'
    | 'HIGH_VALUE_WARNING_NOT_SHOWN'
    | 'BUDGET_WARNING_NOT_SHOWN';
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

  // latestUserAffirmed is optional for backward compatibility with older callers;
  // inspectPriorCheckoutPreview always sets it, and only an explicit false blocks.
  if (params.priorState.latestUserAffirmed === false) {
    return {
      allowed: false,
      code: 'EXPLICIT_YES_REQUIRED',
      message:
        "The user's latest message is not an explicit confirmation of the previewed order. Do not place the order: answer them, and ask for a clear yes (e.g. \"yes, place it\") before calling place_order.",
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

  if (
    params.priorState.requiresBudgetAck &&
    !params.priorState.assistantSurfacedBudgetWarning
  ) {
    return {
      allowed: false,
      code: 'BUDGET_WARNING_NOT_SHOWN',
      message:
        "This order exceeds the user's profile budget. Tell the user the total is over their budget and get their agreement before calling place_order with budget_confirmed=true.",
    };
  }

  return { allowed: true };
}

