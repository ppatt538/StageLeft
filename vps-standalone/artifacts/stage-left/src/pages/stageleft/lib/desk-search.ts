import type { DaydeskObject, ObjectBucket } from '../types';

export function deskListParams(activeTab: ObjectBucket, query: string) {
  const term = query.trim();
  return term ? { bucket: 'all', q: term } : { bucket: activeTab };
}

export function deskResultGroups(cards: DaydeskObject[], activeTab: ObjectBucket, searching: boolean) {
  if (!searching) return [{ bucket: activeTab, cards }];
  return (['today', 'week', 'archive'] as const)
    .map((bucket) => ({ bucket, cards: cards.filter((card) => card.bucket === bucket) }))
    .filter((group) => group.cards.length > 0);
}
