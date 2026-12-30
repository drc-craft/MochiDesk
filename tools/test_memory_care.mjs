import test from 'node:test';
import assert from 'node:assert/strict';
import { canNudge, greetWithMemory } from '../src/features/interaction/memoryCare.ts';

test('quiet, private, sleeping, occupied, focused and listening contexts never consume notes', async () => {
  const clear = { quiet:false, privacy:false, sleeping:false, busy:false, focused:false, music:false };
  assert.ok(canNudge(clear));
  for (const key of Object.keys(clear)) {
    await greetWithMemory({
      safe: () => canNudge({ ...clear, [key]:true }),
      take: () => assert.fail(key),
    });
  }
});

test('one question replaces greeting, with local, AI, empty and interrupted paths', async () => {
  const calls = [];
  let safe = true;
  const io = {
    safe: () => safe,
    take: async () => '我还想问，面试顺利吗。',
    ready: async () => false,
    greet: () => calls.push('hello'),
    ask: text => calls.push('AI '+text),
    local: text => calls.push(text),
  };
  await greetWithMemory(io);
  assert.deepEqual(calls.splice(0), ['我还想问，面试顺利吗？']);
  await greetWithMemory({...io, ready:async()=>true});
  assert.equal(calls.length, 1);
  assert.match(calls.pop(), /^AI .*STAY_QUIET.*\n.*面试/);
  await greetWithMemory({...io, take:async()=>null});
  assert.deepEqual(calls.splice(0), ['hello']);
  await greetWithMemory({...io, ready:async()=>{safe=false; return true;}});
  assert.deepEqual(calls, []);
});
