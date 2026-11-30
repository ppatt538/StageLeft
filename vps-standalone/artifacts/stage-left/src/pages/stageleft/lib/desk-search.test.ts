import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deskListParams, deskResultGroups } from './desk-search';
import type { DaydeskObject, ObjectBucket } from '../types';

test('searches from each tab request all buckets', () => {
  for (const tab of ['today', 'week', 'archive'] as ObjectBucket[]) {
    assert.deepEqual(deskListParams(tab, '  gifts  '), { bucket: 'all', q: 'gifts' });
    assert.deepEqual(deskListParams(tab, ''), { bucket: tab });
    assert.deepEqual(deskListParams(tab, '   '), { bucket: tab });
  }
});

test('global results retain bucket labels and order, omitting empty groups', () => {
  const cards = [
    { id: 'archived', bucket: 'archive' },
    { id: 'today', bucket: 'today' },
    { id: 'week', bucket: 'week' },
  ] as DaydeskObject[];
  const groups = deskResultGroups(cards, 'week', true);
  assert.deepEqual(groups.map((group) => [group.bucket, group.cards.map((card) => card.id)]), [
    ['today', ['today']], ['week', ['week']], ['archive', ['archived']],
  ]);
  assert.deepEqual(deskResultGroups([cards[0]], 'today', true).map((group) => group.bucket), ['archive']);
  assert.deepEqual(deskResultGroups([], 'today', true), []);
});

test('clearing search restores the selected bucket without regrouping its manual order', () => {
  const cards = [{ id: 'second', bucket: 'today' }, { id: 'first', bucket: 'today' }] as DaydeskObject[];
  assert.deepEqual(deskResultGroups(cards, 'today', false), [{ bucket: 'today', cards }]);
});
