export interface StageleftAIReply {
  message: string;
  ops: unknown[];
  webSearch: boolean;
  searchResults?: string;
}

export type SearchNoteOperation = {
  op: "create";
  type: "note";
  title: string;
  bucket: "today";
  priority: 0;
  tags: string[];
  notes: string;
  payload: Record<string, never>;
};

export function getSearchTimeContext(now: Date, requestedTimeZone?: string) {
  let timeZone = "UTC";
  if (requestedTimeZone) {
    try {
      timeZone = new Intl.DateTimeFormat("en-US", { timeZone: requestedTimeZone })
        .resolvedOptions().timeZone;
    } catch { /* Use an explicit deterministic fallback, not the server's zone. */ }
  }
  return {
    timeZone,
    localDateTime: new Intl.DateTimeFormat("en-US", {
      timeZone, dateStyle: "full", timeStyle: "short",
    }).format(now),
  };
}

function requestCommand(message: string): string {
  return message.trim().replace(/^(?:(?:please|hey|stageleft)[,\s]+)*(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?/i, "");
}

export function isExplicitWebSearchRequest(message: string): boolean {
  const command = requestCommand(message);
  if (/\b(?:web\s+search|search\s+(?:the\s+web|online|for|about))\b/i.test(command)) return true;
  if (!/\blook\s*up\b/i.test(command)) return false;
  const targetsExistingCard = /\b(?:add|append|save|put|store|update)\b[\s\S]{0,160}\b(?:card|note|checklist|reminder|task|event)\b/i.test(command);
  const looksLikeDeskLookup = /\b(?:my|our|this|that|the)\s+(?:cards?|notes?|checklists?|reminders?|tasks?|desk)\b/i.test(command);
  return targetsExistingCard || !looksLikeDeskLookup;
}

export function isExplicitSearchCardUpdate(message: string): boolean {
  return isExplicitWebSearchRequest(message)
    && /\b(?:add|append|save|put|store|update)\b[\s\S]{0,160}\b(?:card|note|checklist|reminder|task|event)\b/i.test(message);
}

export function isExplicitCardAction(message: string): boolean {
  const command = requestCommand(message);
  if (/^(?:remind\s+me|save|capture|record|note|jot\s+down|remember|edit|delete|remove|archive|pin|unpin|move|mark|complete|finish|check\s+off)\b/i.test(command)) return true;
  if (/^update\b(?!\s+me\b)/i.test(command)) return true;
  if (/^(?:rename|reschedule|postpone|snooze|unsnooze|reopen|restore|uncheck|untick)\b/i.test(command)) return true;
  if (/^(?:change|set|adjust|amend|revise|replace|append|prepend|toggle|check|tick|cancel)\b.*\b(?:notes?|cards?|reminders?|tasks?|checklists?|events?|title|name|date|time|priority|bucket|it|them|its|their)\b/i.test(command)) return true;
  // "Make a table of showtimes" is research, not an instruction to save a card.
  return /^(?:create|make|add)\b.*\b(?:notes?|cards?|checklists?|tasks?|reminders?|events?)\b/i.test(command)
    || /^add\b.*\b(?:my|the|this)\s+list\b/i.test(command)
    || (/^(?:create|make)\s+(?:a\s+)?list\b/i.test(command)
      && !/\b(?:showtimes?|movies?|weather|forecast|prices?|latest|news|availability)\b/i.test(command));
}

export function isLookupOnly(message: string): boolean {
  if (isExplicitCardAction(message)) return false;
  // Polite grammar and a question mark do not imply a lookup: "Could you
  // change my note?" must retain a correctly classified update operation.
  return /^(?:search\b|look\s*up\b|find\b|tell\s+me\b|show\s+me\b|what\b|where\b|when\b|who\b|why\b|how\b|which\b|is\b|are\b|does\b|do\b|any\b|update\s+me\b|(?:can|could|would)\s+(?:I|we)\b|(?:make|create|give)(?:\s+me)?\s+(?:a\s+)?(?:table|comparison|summary|list)\b)/i.test(requestCommand(message));
}

export function isLikelyLiveSearchRequest(message: string): boolean {
  if (isExplicitWebSearchRequest(message)) return true;
  if (!isLookupOnly(message)) return false;
  // Requests about the user's desk belong to the card-aware assistant.
  if (/\b(?:cards?|notes?|checklists?|reminders?|tasks?|desk)\b/i.test(message)) return false;
  return /\b(search|look\s*up|showtimes?|movie\s+times|tonight|today|current|currently|latest|recent|weather|forecast|open\s+now|hours|availability|stock\s+price|breaking\s+news)\b/i.test(message);
}

export function makeSearchNoteOperation(message: string, notes: string): SearchNoteOperation {
  const request = message.trim().replace(/\s+/g, " ").replace(/[?.!]+$/, "");
  const title = `Web search: ${request || "Search results"}`.slice(0, 500);
  return {
    op: "create",
    type: "note",
    title,
    bucket: "today",
    priority: 0,
    tags: ["web-search"],
    notes: notes.slice(0, 200_000),
    payload: {},
  };
}

export function appendSearchResultsToNotes(existingNotes: string | null, searchResults: string): string {
  const existing = existingNotes?.trimEnd();
  return existing ? `${existing}\n\n---\n\n${searchResults}` : searchResults;
}

export function parseStageleftAIReply(value: unknown): StageleftAIReply {
  if (!value || typeof value !== "object") throw new Error("Invalid assistant response");
  const reply = value as Record<string, unknown>;
  if (typeof reply.message !== "string" || !Array.isArray(reply.ops)) {
    throw new Error("Invalid assistant response");
  }
  return { message: reply.message, ops: reply.ops, webSearch: reply.webSearch === true };
}

export function enforceReplyIntent(message: string, reply: StageleftAIReply): StageleftAIReply {
  const explicitSearch = isExplicitWebSearchRequest(message);
  const webSearch = explicitSearch || (!isExplicitCardAction(message)
    && (reply.webSearch || isLikelyLiveSearchRequest(message)));
  const lookupOnly = isLookupOnly(message);
  const searchUpdates = isExplicitSearchCardUpdate(message)
    ? reply.ops.filter((op): op is { op: "update"; id: string } =>
      !!op && typeof op === "object" && (op as Record<string, unknown>).op === "update"
      && typeof (op as Record<string, unknown>).id === "string")
    : [];
  return {
    ...reply,
    message: !webSearch && lookupOnly && reply.ops.length
      ? "No cards were changed. Ask me explicitly to save or edit a card if that is what you intended."
      : reply.message,
    webSearch,
    ops: webSearch ? searchUpdates : lookupOnly ? [] : reply.ops,
  };
}

interface SearchResponseLike {
  output_text?: string | null;
  output?: {
    type?: string;
    content?: {
      type?: string;
      text?: string;
      annotations?: { type?: string; title?: string; url?: string }[];
    }[];
  }[];
}

export function formatSourcedSearchAnswer(response: SearchResponseLike): string | null {
  const messages = (response.output ?? []).filter(item => item.type === "message");
  const answer = (response.output_text || messages.flatMap(item => item.content ?? [])
    .filter(content => content.type === "output_text").map(content => content.text ?? "").join("\n")).trim();
  if (!answer) return null;
  const sources = new Map<string, string>();
  for (const item of messages) {
    for (const content of item.content ?? []) {
      if (content.type !== "output_text") continue;
      for (const citation of content.annotations ?? []) {
        if (citation.type !== "url_citation" || !citation.url) continue;
        try {
          const url = new URL(citation.url);
          if (url.protocol !== "https:" || url.username || url.password) continue;
          if (!sources.has(url.href)) {
            sources.set(url.href, citation.title?.replace(/\s+/g, " ").trim() || url.hostname);
          }
        } catch { /* Never render malformed or unsafe source URLs. */ }
      }
    }
  }
  // Require actual tool citation annotations, not merely model-written links.
  if (!sources.size) return null;
  const sourceList = [...sources].map(([url, title]) =>
    `- [${title.replace(/[\\[\]()]/g, "\\$&")}](${url.replaceAll("(", "%28").replaceAll(")", "%29")})`).join("\n");
  return `${answer}\n\n**Sources**\n${sourceList}`;
}

export const SEARCH_FAILURE = "I couldn't complete a live web search just now. No cards were changed. Please try again.";
export const SEARCH_UNVERIFIED = "I couldn't verify reliable results with source links just now. No cards were changed. Try a more specific place or date.";

export async function resolveStageleftReply(
  message: string,
  classify: () => Promise<unknown>,
  search: () => Promise<SearchResponseLike>,
  onFailure: (phase: "assistant" | "search", error: unknown) => void,
): Promise<StageleftAIReply> {
  let reply: StageleftAIReply;
  try {
    reply = enforceReplyIntent(message, parseStageleftAIReply(await classify()));
  } catch (error) {
    onFailure("assistant", error);
    reply = {
      message: "I couldn't process that request. No cards were changed. Please try again.",
      ops: [],
      webSearch: isLikelyLiveSearchRequest(message),
    };
  }
  if (!reply.webSearch) return reply;
  try {
    const results = formatSourcedSearchAnswer(await search());
    if (!results) return { message: SEARCH_UNVERIFIED, ops: [], webSearch: true };
    const target = isExplicitSearchCardUpdate(message)
      ? reply.ops.find((op): op is { op: "update"; id: string } =>
        !!op && typeof op === "object" && (op as Record<string, unknown>).op === "update"
        && typeof (op as Record<string, unknown>).id === "string")
      : undefined;
    if (target) {
      return {
        message: "I added the sourced search results to your existing card.",
        ops: [{ op: "update", id: target.id, notes: "" }],
        webSearch: true,
        searchResults: results,
      };
    }
    return {
      message: "I saved the sourced search results to a new note card.",
      ops: [makeSearchNoteOperation(message, results)],
      webSearch: true,
      searchResults: results,
    };
  } catch (error) {
    onFailure("search", error);
    return { message: SEARCH_FAILURE, ops: [], webSearch: true };
  }
}
