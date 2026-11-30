import { getSearchTimeContext } from "./stageleft-search";

// UTF-8 serialized-byte budgets, NOT exact model token counts.
export const CONTEXT_LIMITS = {
  messages: 10,
  dialogueBytes: 16_000,
  currentMessageBytes: 12_000,
  cardBytes: 20_000,
  cards: 30,
  candidateCards: 100,
} as const;

export type ContextMessage = { role: string; content: string; created_at: string; id?: string };
export type CardSnapshot = {
  id: string; type: string; title: string; bucket: string; status: string;
  payload: string; notes: string | null; updated_at: string;
};
export const serializedBytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value), "utf8");

function localDay(date: Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(date);
}

export function currentMessageFits(content: string) {
  return serializedBytes({ role: "user", content }) <= CONTEXT_LIMITS.currentMessageBytes;
}

export function boundedDailyHistory(
  history: ContextMessage[], current: ContextMessage, now: Date, requestedTimeZone?: string,
) {
  if (!currentMessageFits(current.content)) throw new Error("Current message exceeds AI context budget");
  const { timeZone } = getSearchTimeContext(now, requestedTimeZone);
  const today = localDay(now, timeZone);
  const messages: { role: "user" | "assistant"; content: string }[] = [{ role: "user", content: current.content }];
  const candidates = history.filter((row) => {
    const date = new Date(row.created_at);
    return (!current.id || row.id !== current.id)
      && (row.role === "user" || row.role === "assistant")
      && Number.isFinite(date.getTime()) && date <= now && localDay(date, timeZone) === today;
  }).sort((a, b) => b.created_at.localeCompare(a.created_at));
  for (const row of candidates) {
    if (messages.length >= CONTEXT_LIMITS.messages) break;
    const next = { role: row.role as "user" | "assistant", content: row.content };
    // Keep a contiguous recent suffix instead of skipping a large message and
    // reconnecting older replies to unrelated requests.
    if (serializedBytes([next, ...messages]) > CONTEXT_LIMITS.dialogueBytes) break;
    messages.unshift(next);
  }
  // Never begin with an orphaned assistant answer after dropping its question.
  while (messages[0]?.role === "assistant") messages.shift();
  return messages;
}

export function relevantCardTerms(message: string) {
  return [...new Set(message.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])]
    .filter((term) => !["the", "and", "this", "that", "card", "note", "please", "with", "from", "for", "my", "update"].includes(term))
    .slice(0, 12);
}

export function boundedCardContext(rows: CardSnapshot[], message: string, totalCards = rows.length) {
  const terms = relevantCardTerms(message);
  const score = (row: CardSnapshot) => (message.includes(row.id) ? 100 : 0)
    + terms.filter((term) => row.title.toLowerCase().includes(term)).length;
  const ranked = [...rows].sort((a, b) => score(b) - score(a) || b.updated_at.localeCompare(a.updated_at));
  const cards: Record<string, unknown>[] = [];
  const complete = new Map<string, CardSnapshot>();
  const envelope = () => ({
    cards,
    omittedCards: Math.max(0, totalCards - cards.length),
    notice: "Only editable:true cards are complete. Others omit content and must not be changed. Additional cards may be omitted. Ask the user to identify a card if context is insufficient.",
  });
  for (const row of ranked) {
    if (cards.length >= CONTEXT_LIMITS.cards) break;
    let payload: unknown;
    try { payload = JSON.parse(row.payload); } catch { continue; }
    const full = {
      id: row.id, type: row.type, title: row.title, bucket: row.bucket,
      status: row.status, payload, notes: row.notes, editable: true,
    };
    cards.push(full);
    if (serializedBytes(envelope()) <= CONTEXT_LIMITS.cardBytes) {
      complete.set(row.id, row);
      continue;
    }
    cards.pop();
    cards.push({
      id: row.id, type: row.type, title: row.title.slice(0, 500),
      bucket: row.bucket, status: row.status, editable: false,
      contextIncomplete: true, omittedFields: ["notes", "payload"],
    });
    if (serializedBytes(envelope()) > CONTEXT_LIMITS.cardBytes) { cards.pop(); break; }
  }
  return { text: JSON.stringify(envelope()), complete };
}

export function contextAllowsOperations(ops: unknown[], complete: ReadonlyMap<string, CardSnapshot>) {
  return ops.every((value) => {
    if (!value || typeof value !== "object") return false;
    const op = value as Record<string, unknown>;
    return op.op === "create" || (typeof op.id === "string" && complete.has(op.id));
  });
}

export function snapshotStillMatches(expected: CardSnapshot, actual: CardSnapshot) {
  return (["id", "type", "title", "bucket", "status", "payload", "notes", "updated_at"] as const)
    .every((key) => expected[key] === actual[key]);
}
