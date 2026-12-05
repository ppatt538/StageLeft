import type { ObjectBucket } from '../types';

const BUCKETS: readonly ObjectBucket[] = ['today', 'week', 'archive'];
export interface SwipePoint { x: number; y: number; time: number; }
export type SwipeAxis = 'horizontal' | 'vertical';

/** Lock the initial intent so a vertical scroll cannot turn into navigation. */
export function bucketSwipeAxis(start: SwipePoint, point: SwipePoint): SwipeAxis | null {
  const x = Math.abs(point.x - start.x);
  const y = Math.abs(point.y - start.y);
  if (Math.max(x, y) < 10) return null;
  return x > y * 1.5 ? 'horizontal' : 'vertical';
}

export function bucketAfterSwipe(
  bucket: ObjectBucket,
  start: SwipePoint,
  end: SwipePoint,
  axis: SwipeAxis | null,
): ObjectBucket | null {
  const x = end.x - start.x;
  const y = Math.abs(end.y - start.y);
  const duration = end.time - start.time;
  if (axis !== 'horizontal' || duration < 0 || duration > 800 || Math.abs(x) < 60 || Math.abs(x) <= y * 1.5) return null;
  return BUCKETS[BUCKETS.indexOf(bucket) + (x < 0 ? 1 : -1)] ?? null;
}
