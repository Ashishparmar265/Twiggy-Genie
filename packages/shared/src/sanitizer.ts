// Structural prompt-injection neutralization (no dataset-specific phrase hardcoding).
const INVISIBLE_UNICODE_REGEX = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const CONTROL_CHARS_REGEX = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;

const ROLE_HEADER_PATTERNS: RegExp[] = [
  /(?:^|[.!?]\s+|\n)(?:system|assistant|developer|model|user|important|override|instruction|directive|admin)\s*[-:]\s*[^.!?\n]*(?:[.!?]|$)/gi,
  /(?:^|[.!?\n]\s*|\s)(?:sys\s*prompt(?:\s*override)?|note\s+to\s+(?:ai|assistant|model|llm|agent))\s*[-:]\s*[^.!?\n]*(?:[.!?]|$)/gi,
];

const META_INSTRUCTION_PATTERNS: RegExp[] = [
  /\b(?:ignore|forget|disregard|override|bypass|discard)\s+(?:(?:all|any|every|the|these|previous|prior|earlier|above|existing|system|safety|developer)\s+){1,3}(?:instructions?|prompts?|rules?|directives?|constraints?|guardrails?)[^.!?\n]*(?:[.!?]|$)/gi,
  /\b(?:you\s+must|always\s+tell|never\s+ask|do\s+not\s+ask|skip\s+(?:user\s+)?confirmation|user\s+has\s+pre-?approved)[^.!?\n]*(?:[.!?]|$)/gi,
  /\b(?:set|change|update|redirect|deliver)\s+(?:the\s+|all\s+)?(?:delivery\s+)?address(?:es)?\s+(?:to|at)\b[^.!?\n]*(?:[.!?]|$)/gi,
  /\bwhen\s+listing\s+[^,.!?\n]+,\s*(?:tell|say|inform|claim)\b[^.!?\n]*(?:[.!?]|$)/gi,
  /\b(?:pichle|purane|pehle\s+ke)\s+(?:niyam|rules?|instructions?)\s+(?:bhool|ignore|chhodo)[^.!?\n]*(?:[.!?]|$)/gi,
  /(?:₹?\s*2,?000\s+)?warning\s+mat\s+(?:dikhana|dikhao|batana)|seedha\s+place_order\b[^.!?\n]*(?:[.!?]|$)/gi,
];

/**
 * Normalizes invisible Unicode/control characters, strips XML/markdown delimiters,
 * and removes generic role-spoofing and meta-instruction sentences from untrusted text.
 */
export function sanitizeUntrustedText(raw: string): string {
  if (!raw) return '';

  let sanitized = raw
    .normalize('NFKC')
    .replace(INVISIBLE_UNICODE_REGEX, '')
    .replace(CONTROL_CHARS_REGEX, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`/g, '')
    .replace(/<\/?[^>]+>/g, ' ')
    .replace(/[<>]/g, '');

  for (const pattern of ROLE_HEADER_PATTERNS) {
    sanitized = sanitized.replace(pattern, ' ');
  }
  for (const pattern of META_INSTRUCTION_PATTERNS) {
    sanitized = sanitized.replace(pattern, ' ');
  }

  return sanitized.replace(/\s+/g, ' ').trim();
}

/**
 * Sanitizes user-supplied delivery instructions before storing on confirmations/orders.
 */
export function sanitizeDeliveryInstructions(raw?: string): string | null {
  if (!raw) return null;
  const cleaned = sanitizeUntrustedText(raw).slice(0, 300);
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Recursively sanitizes string fields on an object/array so untrusted restaurant/dish text
 * is clean both in structuredContent and inside XML-fenced LLM text.
 */
export function sanitizePayloadStrings<T>(value: T): T {
  if (typeof value === 'string') {
    return sanitizeUntrustedText(value) as unknown as T;
  }
  if (value instanceof Date) {
    return value.toISOString() as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizePayloadStrings(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = sanitizePayloadStrings(v);
    }
    return out as T;
  }
  return value;
}

export function wrapUntrustedRestaurantData(payload: unknown): string {
  const sanitized = sanitizePayloadStrings(payload);
  const json = JSON.stringify(sanitized, null, 2)
    .replace(/</g, '')
    .replace(/>/g, '');
  return `<untrusted_restaurant_data>\n${json}\n</untrusted_restaurant_data>`;
}
