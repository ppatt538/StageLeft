import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createDictation, joinDictation, MAX_DICTATION_MS, MAX_EMPTY_RESTARTS,
  SILENCE_GRACE_MS, type DictationState, type SpeechEngine, type SpeechResultEvent,
} from './dictation';

class FakeSpeech implements SpeechEngine {
  continuous = false;
  interimResults = false;
  lang = '';
  maxAlternatives = 0;
  onstart: SpeechEngine['onstart'] = null;
  onresult: SpeechEngine['onresult'] = null;
  onspeechstart: SpeechEngine['onspeechstart'] = null;
  onspeechend: SpeechEngine['onspeechend'] = null;
  onerror: SpeechEngine['onerror'] = null;
  onend: SpeechEngine['onend'] = null;
  aborted = false;
  start() { this.onstart?.(); }
  abort() { this.aborted = true; this.onend?.(); }
  result(parts: [string, boolean][]) {
    this.onresult?.({ results: parts.map(([transcript, isFinal]) => ({ 0: { transcript }, isFinal })) });
  }
}

function fixture() {
  let now = 0;
  let serial = 0;
  const timers = new Map<number, { time: number; fn: () => void }>();
  const engines: FakeSpeech[] = [];
  const completed: string[] = [];
  const states: DictationState[] = [];
  const controller = createDictation(
    () => { const engine = new FakeSpeech(); engines.push(engine); return engine; },
    (state) => states.push(state),
    (text) => completed.push(text),
    {
      set(fn, delay) { const id = ++serial; timers.set(id, { time: now + delay, fn }); return id; },
      clear(id) { timers.delete(id as number); },
    },
  );
  function advance(ms: number) {
    const end = now + ms;
    for (;;) {
      const due = [...timers].filter(([, timer]) => timer.time <= end).sort((a, b) => a[1].time - b[1].time)[0];
      if (!due) break;
      now = due[1].time;
      timers.delete(due[0]);
      due[1].fn();
    }
    now = end;
  }
  return { controller, engines, completed, states, advance, timers, latest: () => states.at(-1)! };
}

test('dictation stays active through a short pause and ends after five seconds of silence', () => {
  const f = fixture();
  f.controller.start();
  assert.equal(f.engines[0].continuous, true);
  f.engines[0].onspeechstart?.();
  f.engines[0].result([['First phrase', true]]);
  f.engines[0].onspeechend?.();
  f.advance(4000);
  assert.equal(f.latest().listening, true);
  f.engines[0].onspeechstart?.();
  f.engines[0].result([['First phrase', true], ['second phrase', true]]);
  f.engines[0].onspeechend?.();
  f.advance(SILENCE_GRACE_MS - 1);
  assert.equal(f.completed.length, 0);
  f.advance(1);
  assert.deepEqual(f.completed, ['First phrase second phrase']);
  assert.equal(f.latest().listening, false);
  assert.equal(f.engines[0].aborted, true);
  assert.equal(f.timers.size, 0);
});

test('browser endings preserve accumulated final and interim text across restarts', () => {
  const f = fixture();
  f.controller.start();
  f.engines[0].result([['First', true], ['draft', false]]);
  f.engines[0].onend?.();
  f.advance(250);
  assert.equal(f.engines.length, 2);
  f.engines[1].result([['next phrase', true]]);
  assert.equal(f.controller.stop(), 'First draft next phrase');
  assert.deepEqual(f.completed, ['First draft next phrase']);
});

test('cumulative result events do not duplicate finalized segments', () => {
  const f = fixture();
  f.controller.start();
  f.engines[0].result([['One', true]]);
  f.engines[0].result([['One', true], ['two', false]]);
  f.engines[0].result([['One', true], ['two', true]]);
  assert.equal(f.controller.stop(), 'One two');
});

test('stopping commits interim text once and ignores late finals or end callbacks', () => {
  const f = fixture();
  f.controller.start();
  f.engines[0].result([['Some', true], ['draft words', false]]);
  const lateResult = f.engines[0].onresult!;
  const lateEnd = f.engines[0].onend!;
  assert.equal(f.controller.stop(), 'Some draft words');
  lateResult({ results: [{ 0: { transcript: 'Late replacement' }, isFinal: true }] });
  lateEnd();
  f.advance(10_000);
  assert.deepEqual(f.completed, ['Some draft words']);
  assert.equal(f.engines.length, 1);
  assert.equal(f.latest().transcript, 'Some draft words');
});

test('cancel prevents completion callbacks from restoring sent or manually replaced drafts', () => {
  const f = fixture();
  f.controller.start();
  f.engines[0].result([['Draft', false]]);
  const callback = f.engines[0].onresult!;
  f.controller.cancel();
  callback({ results: [{ 0: { transcript: 'Too late' }, isFinal: true }] });
  f.advance(10_000);
  assert.deepEqual(f.completed, []);
  assert.equal(f.engines[0].aborted, true);
});

test('no-speech errors recover only within the original silence deadline', () => {
  const f = fixture();
  f.controller.start();
  f.advance(3000);
  f.engines[0].onerror?.({ error: 'no-speech' });
  f.engines[0].onend?.();
  f.advance(250);
  assert.equal(f.engines.length, 2);
  f.advance(1749);
  assert.equal(f.latest().listening, true);
  f.advance(1);
  assert.equal(f.latest().listening, false);
  assert.equal(f.completed.length, 1);
});

test('permission, network and audio errors stop all recognition without retrying', () => {
  for (const error of ['not-allowed', 'service-not-allowed', 'network', 'audio-capture', 'aborted']) {
    const f = fixture();
    f.controller.start();
    f.engines[0].onerror?.({ error });
    f.advance(10_000);
    assert.equal(f.latest().error, error);
    assert.equal(f.latest().listening, false);
    assert.equal(f.engines.length, 1);
    assert.equal(f.engines[0].aborted, true);
    assert.equal(f.timers.size, 0);
  }
});

test('stop during a pending restart cancels the restart immediately', () => {
  const f = fixture();
  f.controller.start();
  f.engines[0].onend?.();
  f.controller.stop();
  f.advance(10_000);
  assert.equal(f.engines.length, 1);
  assert.equal(f.timers.size, 0);
});

test('empty browser-ended sessions cannot create an infinite restart loop', () => {
  const f = fixture();
  f.controller.start();
  for (let i = 0; i <= MAX_EMPTY_RESTARTS; i++) {
    f.engines.at(-1)!.onend?.();
    f.advance(250);
  }
  assert.equal(f.latest().error, 'restart-limit');
  assert.equal(f.latest().listening, false);
  assert.equal(f.timers.size, 0);
});

test('cleanup aborts recognition, clears timers and ignores stale results', () => {
  const f = fixture();
  f.controller.start();
  const callback = f.engines[0].onresult!;
  const stateCount = f.states.length;
  f.controller.dispose();
  callback({ results: [] } as SpeechResultEvent);
  f.advance(MAX_DICTATION_MS);
  assert.equal(f.states.length, stateCount);
  assert.equal(f.engines[0].aborted, true);
  assert.equal(f.timers.size, 0);
  assert.deepEqual(f.completed, []);
});

test('a stuck speech-start session has a five-minute safety cutoff', () => {
  const f = fixture();
  f.controller.start();
  f.engines[0].onspeechstart?.();
  f.advance(MAX_DICTATION_MS);
  assert.equal(f.latest().error, 'session-limit');
  assert.equal(f.engines[0].aborted, true);
});

test('start failures clean up and preserve the ability to start again deliberately', () => {
  const states: DictationState[] = [];
  const controller = createDictation(() => { throw new Error('No recognition'); }, (s) => states.push(s), () => {});
  controller.start();
  assert.equal(states.at(-1)?.error, 'start-failed');
  assert.equal(states.at(-1)?.listening, false);
  controller.dispose();
});

test('starting a new recording isolates late events from an older one and keeps typed prefixes separate', () => {
  const f = fixture();
  f.controller.start();
  f.engines[0].result([['old draft', true]]);
  const lateResult = f.engines[0].onresult!;
  f.controller.start();
  lateResult({ results: [{ 0: { transcript: 'old late text' }, isFinal: true }] });
  f.engines[1].result([['new words', false]]);
  assert.equal(joinDictation('Already typed.', f.controller.stop()), 'Already typed. new words');
  assert.deepEqual(f.completed, ['new words']);
});
