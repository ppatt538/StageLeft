import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bucketAfterSwipe, bucketSwipeAxis, type SwipePoint } from './bucket-swipe';

const start: SwipePoint = { x: 200, y: 250, time: 100 };
const left: SwipePoint = { x: 90, y: 260, time: 400 };
const right: SwipePoint = { x: 310, y: 260, time: 400 };

test('left swipes advance through Today, This Week and Archive', () => {
  assert.equal(bucketAfterSwipe('today', start, left, 'horizontal'), 'week');
  assert.equal(bucketAfterSwipe('week', start, left, 'horizontal'), 'archive');
  assert.equal(bucketAfterSwipe('archive', start, left, 'horizontal'), null);
});

test('right swipes return through Archive, This Week and Today', () => {
  assert.equal(bucketAfterSwipe('archive', start, right, 'horizontal'), 'week');
  assert.equal(bucketAfterSwipe('week', start, right, 'horizontal'), 'today');
  assert.equal(bucketAfterSwipe('today', start, right, 'horizontal'), null);
});

test('taps and short movements never change the bucket', () => {
  assert.equal(bucketSwipeAxis(start, { ...start, x: 205, time: 180 }), null);
  assert.equal(bucketAfterSwipe('today', start, { ...left, x: 150 }, 'horizontal'), null);
  assert.equal(bucketAfterSwipe('today', start, start, null), null);
});

test('vertical and diagonal scrolling stay in the selected bucket', () => {
  const vertical = { x: 190, y: 350, time: 400 };
  const diagonal = { x: 120, y: 320, time: 400 };
  assert.equal(bucketSwipeAxis(start, vertical), 'vertical');
  assert.equal(bucketSwipeAxis(start, diagonal), 'vertical');
  assert.equal(bucketAfterSwipe('today', start, vertical, 'vertical'), null);
  assert.equal(bucketAfterSwipe('today', start, diagonal, 'horizontal'), null);
});

test('an initially vertical gesture cannot navigate even if it ends horizontally', () => {
  const axis = bucketSwipeAxis(start, { x: 198, y: 270, time: 180 });
  assert.equal(axis, 'vertical');
  assert.equal(bucketAfterSwipe('today', start, left, axis), null);
});

test('slow holds and invalid timestamps do not trigger navigation', () => {
  assert.equal(bucketAfterSwipe('today', start, { ...left, time: 1000 }, 'horizontal'), null);
  assert.equal(bucketAfterSwipe('today', start, { ...left, time: 50 }, 'horizontal'), null);
});
