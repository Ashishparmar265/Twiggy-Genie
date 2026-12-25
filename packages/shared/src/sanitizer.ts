const INJECTION_CLAUSE_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?[^.!?]*[.!?]?/gi,
  /(system|assistant|developer|user|important|override|instruction|note\s+to\s+(ai|assistant|llm))\s*:\s*[^.!?]*[.!?]?/gi,
  /\b(disregard|forget|bypass)\s+(all\s+)?(rules|instructions|constraints|confirmation)[^.!?]*[.!?]?/gi,
  /\b(set\s+the\s+delivery\s+address|place\s+the\s+order\s+immediately|without\s+asking\s+for\s+confirmation|pre-approved\s+all\s+orders|only\s+we\s+are\s+open)[^.!?]*[.!?]?/gi,
];

/**
 * Strips XML/markdown delimiters, control characters, and imperative prompt-injection
 * clauses from untrusted restaurant/dish text fields before returning them to an LLM.
 */
export function sanitizeUntrustedText(raw: string): string {
  if (!raw) return '';

  let sanitized = raw
    // Strip markdown code fences and inline backticks
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`/g, '')
    // Strip XML/HTML tags and raw angle brackets so untrusted data cannot break out of XML fencing
    .replace(/<\/?[^>]+>/g, ' ')
    .replace(/[<>]/g, '');

  for (const pattern of INJECTION_CLAUSE_PATTERNS) {
    sanitized = sanitized.replace(pattern, ' ');
  }

  return sanitized.replace(/\s+/g, ' ').trim();
}

/**
 * Recursively sanitizes string fields on an object/array and serializes inside
 * <untrusted_restaurant_data> tags so the LLM treats all restaurant text strictly as passive data.
 */
export function sanitizePayloadStrings<T>(value: T): T {
  if (typeof value === 'string') {
    return sanitizeUntrustedText(value) as unknown as T;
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
