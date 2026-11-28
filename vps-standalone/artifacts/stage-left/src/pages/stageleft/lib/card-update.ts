import type { DaydeskObject } from '../types';

const FIELDS = ['title', 'bucket', 'status', 'priority', 'tags', 'payload', 'notes', 'snooze_until'] as const;
type Field = typeof FIELDS[number];

/** Full PATCH body for a card, including notes (previously dropped by CardDetail). */
export function toUpdatePayload(card: DaydeskObject): Record<Field, unknown> {
  return {
    title: card.title,
    bucket: card.bucket,
    status: card.status,
    priority: card.priority,
    tags: card.tags,
    payload: card.payload,
    notes: card.notes ?? null,
    snooze_until: card.snooze_until ?? null,
  };
}

/**
 * Only fields that differ from `base`. Used for inline card updates built from
 * possibly stale list data, so they cannot overwrite notes saved elsewhere.
 */
export function diffUpdatePayload(base: DaydeskObject | undefined, next: DaydeskObject): Record<string, unknown> {
  const full = toUpdatePayload(next);
  if (!base) return full;
  const prev = toUpdatePayload(base);
  const out: Record<string, unknown> = {};
  for (const k of FIELDS) {
    if (JSON.stringify(prev[k]) !== JSON.stringify(full[k])) out[k] = full[k];
  }
  return out;
}

/** Runs tasks sequentially per key (card id); failures do not block later tasks. */
export function createKeyedQueue() {
  const tails = new Map<string, Promise<unknown>>();
  return function enqueue<T>(key: string, task: () => Promise<T>): Promise<T> {
    const prev = tails.get(key) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(task);
    tails.set(key, run);
    run.finally(() => { if (tails.get(key) === run) tails.delete(key); }).catch(() => undefined);
    return run;
  };
}
