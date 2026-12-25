const UUID_REGEX =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

/**
 * Converts a markdown/UI assistant reply into crisp, natural spoken prose
 * suitable for OpenAI/Gemini TTS and browser speechSynthesis in English or Hinglish.
 */
export function sanitizeForSpeech(rawText: string, maxChars = 600): string {
  if (!rawText) return '';

  let cleaned = rawText
    // Replace markdown links [label](url) with label and strip bare URLs
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/gi, ' ')
    // Remove fenced code blocks and inline code
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    // Strip markdown table separator rows and convert pipe separators into natural pauses
    .replace(/^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*$/gm, ' ')
    .replace(/\|/g, ', ')
    // Strip bold/italic markers, headings, and list bullets
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    // Remove internal catalog IDs in parentheses like (D0001) or (R012)
    .replace(/\((?:[RD]\d{2,5}|[0-9a-f-]{8,})\)/gi, '')
    // Remove raw UUIDs and short hash labels
    .replace(UUID_REGEX, '')
    .replace(/\bconfirmation_id[:\s]*[a-z0-9-]*\b/gi, 'confirmation ID')
    // Speak Rupees naturally (supporting optional decimals like ₹1,250.50)
    .replace(
      /₹\s*([\d,]+(?:\.\d{1,2})?)/g,
      (_m, num: string) => `${num.replace(/,/g, '')} rupees`,
    )
    // Remove emojis and pictographs
    .replace(/\p{Extended_Pictographic}/gu, '')
    // Convert separators into clean pauses
    .replace(/\s*[•—]\s*/g, ', ')
    .replace(/,\s*,+/g, ',')
    .replace(/\n+/g, '. ')
    .replace(/\.\s*\./g, '.')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length > maxChars) {
    const slice = cleaned.slice(0, maxChars);
    const lastStop = Math.max(
      slice.lastIndexOf('. '),
      slice.lastIndexOf('? '),
      slice.lastIndexOf('! '),
    );
    cleaned =
      lastStop > maxChars * 0.45
        ? slice.slice(0, lastStop + 1).trim()
        : `${slice.trim()}...`;
  }

  return cleaned;
}
