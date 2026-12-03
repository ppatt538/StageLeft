import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildAgentTaskPatch, dirtyFields, displayFields, reconcileAfterSave, EMPTY_DRAFTS } from './agent-task-draft';
import { AGENT_TASK_STATUSES, agentResponse } from './agent-task';

test('Agent Tasks expose exactly the four requested status labels', () => {
  assert.deepEqual(AGENT_TASK_STATUSES.map((status) => status.label),
    ['Active', 'Ready for Review', 'Complete', 'On Hold']);
});

test('untouched task fields follow server changes while Request drafts remain intact', () => {
  const before = { title: 'Task', notes: 'Original request' };
  assert.deepEqual(displayFields(EMPTY_DRAFTS, before), { title: 'Task', request: 'Original request' });
  const newer = { title: 'Agent-synced title', notes: 'Saved request', payload: { response: '**Reply**' } };
  assert.deepEqual(displayFields({ title: null, request: 'My unsaved request' }, newer),
    { title: 'Agent-synced title', request: 'My unsaved request' });
  assert.equal(agentResponse(newer), '**Reply**');
});

test('Request saves contain only changed owner fields, not Response or task status', () => {
  const server = { title: 'Task', notes: 'Old request', status: 'ready_for_review', payload: { response: 'Preserve me' } };
  assert.deepEqual(buildAgentTaskPatch({ title: null, request: 'New request' }, server), { notes: 'New request' });
  assert.deepEqual(buildAgentTaskPatch({ title: 'Renamed', request: null }, server), { title: 'Renamed' });
  assert.deepEqual(buildAgentTaskPatch({ title: 'Task', request: 'Old request' }, server), {});
});

test('clearing a Request is explicit and a blank title has a safe non-empty fallback', () => {
  assert.deepEqual(buildAgentTaskPatch({ title: ' ', request: '' }, { title: 'Task', notes: 'Old' }),
    { title: 'Untitled task', notes: '' });
  assert.equal(dirtyFields({ title: null, request: '' }, { title: 'Task', notes: null }).any, false);
});

test('acknowledging a save never clears newer edits typed during its request', () => {
  const sent = { title: 'Old title draft', request: 'Old request draft' };
  const newer = { title: 'New title draft', request: 'New request draft' };
  assert.deepEqual(reconcileAfterSave(newer, sent, { title: sent.title, notes: sent.request }), newer);
  assert.deepEqual(reconcileAfterSave({ ...sent, request: 'Still typing' }, sent,
    { title: sent.title, notes: sent.request }), { title: null, request: 'Still typing' });
  assert.deepEqual(reconcileAfterSave(sent, sent, { notes: sent.request }),
    { title: sent.title, request: null });
});

test('a completed save can use current server fields while a failed save leaves drafts unchanged', () => {
  const drafts = { title: null, request: 'Saved successfully' };
  const saved = reconcileAfterSave(drafts, drafts, { notes: drafts.request });
  assert.deepEqual(saved, EMPTY_DRAFTS);
  assert.deepEqual(displayFields(saved, { title: 'Task', notes: 'Saved successfully' }),
    { title: 'Task', request: 'Saved successfully' });
  const snapshot = JSON.stringify(drafts);
  buildAgentTaskPatch(drafts, { title: 'Task', notes: 'Before failure' });
  assert.equal(JSON.stringify(drafts), snapshot); // collecting a patch never consumes the draft
});
