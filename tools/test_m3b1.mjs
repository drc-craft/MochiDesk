import test from 'node:test';
import assert from 'node:assert/strict';
import { visibleExtensions } from '../src/features/interaction/menuGeometry.ts';
import { flipEncounter } from '../src/features/skin/resolvePose.ts';
import { greetingFor } from '../src/features/interaction/greetings.ts';

test('menu entries require both an enabled extension and its saved preference', () => {
  const stage = { watch: true, capture: true, alarm: true, rhythm: true };
  const on = { stage, watchEnabled: true, captureEnabled: true, alarmReportEnabled: true,
    musicDanceEnabled: true, musicMode: 'auto' };
  for (const [key, flag] of Object.entries({
    watch: 'watchEnabled', capture: 'captureEnabled', alarm: 'alarmReportEnabled', rhythm: 'musicDanceEnabled',
  })) {
    const expected = { ...stage, [key]: false };
    assert.deepEqual(visibleExtensions({ ...on, [flag]: false }), expected);
    assert.deepEqual(visibleExtensions({ ...on, stage: expected }), expected);
    assert.deepEqual(visibleExtensions(on), stage);
  }
  assert.equal(visibleExtensions({ ...on, musicMode: 'off' }).rhythm, false);
});

test('encounters only mirror explicitly directional poses', () => {
  for (const left of [true, false]) {
    assert.equal(flipEncounter(undefined, left), false);
    assert.equal(flipEncounter('left', left), !left);
    assert.equal(flipEncounter('right', left), left);
  }
});

test('each personality has distinct opening and reply variants', () => {
  const lines = ['classic', 'aloof', 'focus', 'relaxed'].flatMap(preset =>
    [true, false].flatMap(reply => [0, .99].map(random => greetingFor(preset, reply, random))));
  assert.equal(new Set(lines).size, 16);
  assert.ok(lines.every(Boolean));
});
