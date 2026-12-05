/**
 * URL policy for StageLeft Markdown. Raw HTML is sanitized before rendering;
 * this guards links and image sources independently of the sanitizer.
 */
const LINK_PROTOCOLS = new Set(['https:', 'http:', 'mailto:']);

export function safeLinkUrl(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const value = raw.trim();
  if (value.startsWith('#')) return value;
  try {
    const url = new URL(value);
    return LINK_PROTOCOLS.has(url.protocol) ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

const INTERNAL_UPLOAD_PATH = /^\/api\/stageleft\/uploads\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.(?:jpg|png|gif|webp)$/i;

/** Images: HTTPS links or a server-generated Stage Left upload path only. */
export function safeImageUrl(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const value = raw.trim();
  if (INTERNAL_UPLOAD_PATH.test(value)) return value;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

/** Card note body: explicit notes win; fall back to legacy payload.markdown. */
export function resolveNoteText(card: { type: string; notes?: string | null; payload?: Record<string, unknown> }): string {
  if (typeof card.notes === 'string') return card.notes;
  if (card.type === 'note' && typeof card.payload?.markdown === 'string') return card.payload.markdown;
  return '';
}
