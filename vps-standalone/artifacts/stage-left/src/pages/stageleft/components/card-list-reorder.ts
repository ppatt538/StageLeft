export const REORDER_HOLD_MS = 360;
export const REORDER_CANCEL_DISTANCE = 6;

export function movedBeforeHold(
  start: { x: number; y: number },
  current: { x: number; y: number },
): boolean {
  return Math.hypot(current.x - start.x, current.y - start.y) > REORDER_CANCEL_DISTANCE;
}

export function moveItem<T>(items: T[], fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex < 0
    || fromIndex >= items.length
    || toIndex < 0
    || toIndex >= items.length
    || fromIndex === toIndex
  ) return items;

  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function moveItemWithinGroup<T>(
  items: T[],
  fromIndex: number,
  toIndex: number,
  groupFor: (item: T) => unknown,
): T[] {
  if (fromIndex < 0 || fromIndex >= items.length) return items;
  const group = groupFor(items[fromIndex]);
  const eligible = items
    .map((item, index) => groupFor(item) === group ? index : -1)
    .filter((index) => index >= 0);
  const boundedIndex = Math.max(eligible[0], Math.min(toIndex, eligible[eligible.length - 1]));
  return moveItem(items, fromIndex, boundedIndex);
}