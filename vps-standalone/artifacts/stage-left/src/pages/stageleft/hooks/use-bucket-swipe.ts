import { useRef, type TouchEvent, type MouseEvent } from 'react';
import type { ObjectBucket } from '../types';
import { bucketAfterSwipe, bucketSwipeAxis, type SwipeAxis, type SwipePoint } from '../lib/bucket-swipe';

/** Cards keep their own gestures; only unoccupied desk space navigates buckets. */
function isDeskBackground(target: EventTarget, root: HTMLElement): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('[data-bucket-swipe-ignore], button, a, input, textarea, select, [contenteditable], [role="slider"]')) return false;
  for (let node: Element | null = target; node && node !== root; node = node.parentElement) {
    const overflowX = getComputedStyle(node).overflowX;
    if (node.scrollWidth > node.clientWidth && /auto|scroll/.test(overflowX)) return false;
  }
  return true;
}

export function useBucketSwipe(
  bucket: ObjectBucket,
  onBucketChange: (bucket: ObjectBucket) => void,
  enabled: boolean,
) {
  const gesture = useRef<{ id: number; start: SwipePoint; axis: SwipeAxis | null } | null>(null);
  const suppressClickUntil = useRef(0);
  const cancel = () => { gesture.current = null; };

  return {
    onTouchStartCapture(event: TouchEvent<HTMLElement>) {
      cancel();
      if (!enabled || event.touches.length !== 1 || !isDeskBackground(event.target, event.currentTarget)) return;
      const touch = event.touches[0];
      // Leave the browser's own edge navigation and pinch-to-zoom alone.
      if (touch.clientX < 24 || touch.clientX > window.innerWidth - 24) return;
      if (window.getSelection()?.isCollapsed === false) return;
      gesture.current = {
        id: touch.identifier,
        start: { x: touch.clientX, y: touch.clientY, time: event.timeStamp },
        axis: null,
      };
    },
    onTouchMoveCapture(event: TouchEvent<HTMLElement>) {
      const current = gesture.current;
      if (!current) return;
      if (!enabled || event.touches.length !== 1) { cancel(); return; }
      const touch = event.touches[0];
      if (touch.identifier !== current.id) { cancel(); return; }
      current.axis ??= bucketSwipeAxis(current.start, { x: touch.clientX, y: touch.clientY, time: event.timeStamp });
      // No preventDefault: vertical scrolling and browser gestures remain native.
    },
    onTouchEndCapture(event: TouchEvent<HTMLElement>) {
      const current = gesture.current;
      cancel();
      if (!enabled || !current || event.touches.length) return;
      const touch = Array.from(event.changedTouches).find((item) => item.identifier === current.id);
      if (!touch || window.getSelection()?.isCollapsed === false) return;
      const end = { x: touch.clientX, y: touch.clientY, time: event.timeStamp };
      const next = bucketAfterSwipe(bucket, current.start, end, current.axis ?? bucketSwipeAxis(current.start, end));
      if (next) {
        suppressClickUntil.current = Date.now() + 500;
        onBucketChange(next);
      }
    },
    onTouchCancelCapture: cancel,
    onClickCapture(event: MouseEvent<HTMLElement>) {
      if (event.detail !== 0 && Date.now() < suppressClickUntil.current) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
  };
}
