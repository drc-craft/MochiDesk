import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import assert from 'node:assert/strict';
import { canPerform, interrupted } from '../src/features/stage/bridgePolicy.ts';

const ready = {
  privacy: false, paused: false, dragging: false, menu: false, chat: false, occupied: false,
  skin: 'demo', poses: { wave: {}, broken: {} }, failed: new Set(['broken']), speaking: false,
};
const pose = { actor: 'main', skin: 'demo', pose: 'wave', ms: 900 };
const say = { actor: 'main', skin: 'demo', ms: 3000 };
test('bridge yields on late interaction, stream and bubble changes', () => {
  for (const action of [pose, say]) {
    assert.ok(canPerform(ready, action, false, false));
    for (const reason of ['privacy', 'paused', 'dragging', 'menu', 'chat', 'occupied']) {
      const updated = { ...ready, [reason]: true };
      assert.ok(interrupted(updated));
      assert.equal(canPerform(updated, action, false, false), false);
    }
    assert.equal(canPerform({ ...ready, speaking: true }, action, false, false), false);
    assert.equal(canPerform(ready, action, true, false), false);
    assert.equal(canPerform(ready, action, false, true), false);
  }
});
test('bridge rejects stale skin, unknown, failed and inherited poses or unbounded durations', () => {
  for (const patch of [{ skin: 'old' }, { pose: 'missing' }, { pose: 'broken' },
    { pose: 'constructor' }, { ms: 0 }, { ms: 10001 }]) {
    assert.equal(canPerform(ready, { ...pose, ...patch }, false, false), false);
  }
});

function mountBridge() {
  const source = readFileSync(new URL('../src/features/stage/useMochiBridge.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } });
  const handlers = {}, poses = [], audio = [], api = {};
  let cleanup, seq = 0, speech;
  const timers = new Set();
  const win = {
    addEventListener: (event, fn) => { handlers[event] = fn; },
    removeEventListener: event => { delete handlers[event]; },
    setTimeout: (fn, ms) => { const timer = { fn, ms }; timers.add(timer); return timer; },
  };
  const relayed = [];
  const modules = {
    '@tauri-apps/api/event': { emitTo: async (...args) => relayed.push(args) },
    react: { useRef: current => ({ current }), useLayoutEffect: fn => fn(), useEffect: fn => { cleanup = fn(); } },
    '../../services/events': {
      EVT: { bridge_voice: 'voice', bridge_perform: 'perform', bridge_cancel: 'cancel' },
      listen: async (key, fn) => { handlers[key] = fn; return () => { delete handlers[key]; }; },
    },
    '../audio/ttsPlayer': { ttsPlayer: {
      busy: () => !!speech,
      ownsBridgeSpeech: () => speech === 'own',
      speakBridge(text, relay) {
        speech = relay ? 'relay' : 'own';
        audio.push(text);
        return () => { speech = undefined; audio.push('stop'); };
      },
    } },
    './bridgePolicy': { interrupted, canPerform },
  };
  new Function('require', 'exports', 'window', 'clearTimeout', outputText)(
    id => modules[id], api, win, timer => timers.delete(timer));
  const bubble = {
    activeStreamIdRef: { current: null }, bubbleRefVal: { current: null },
    showBubble(text) { this.bubbleRefVal.current = { id: ++seq, text }; return seq; },
    dismissBubble() { this.bubbleRefVal.current = null; },
  };
  const stage = { ...ready, actor: 'main', bubble, setPose: p => poses.push(p) };
  api.useMochiBridge(stage, false);
  assert.deepEqual(handlers, {});
  api.useMochiBridge(stage);
  return { handlers, stage, bubble, audio, poses, relayed, timers, cleanup };
}

test('same actor replaces its speech, timer and bubble only after validation', () => {
  const { handlers, stage, bubble, audio, timers, poses, cleanup } = mountBridge();
  handlers.perform({ payload: { ...pose, text: 'first', speak: true } });
  const [old] = timers;
  stage.speaking = true;
  handlers.perform({ payload: { ...pose, pose: 'broken' } });
  assert.ok(timers.has(old));
  handlers.perform({ payload: { ...say, text: 'next', speak: true } });
  assert.deepEqual(audio, ['first', 'stop', 'next']);
  assert.equal(poses.at(-1), null);
  assert.equal(timers.size, 1);
  assert.ok(!timers.has(old));
  old.fn();
  assert.equal(bubble.bubbleRefVal.current.text, 'next');
  bubble.bubbleRefVal.current = { id: 99 };
  handlers.perform({ payload: pose });
  assert.equal(poses.at(-1), null);
  assert.equal(audio.at(-1), 'next');
  cleanup();
  assert.equal(bubble.bubbleRefVal.current.id, 99);
});

test('main can relay one companion over its silent bridge bubble while yielding to native activity', () => {
  const { handlers, stage, bubble, audio, timers, cleanup } = mountBridge();
  const line = { payload: { id: 'pet', text: 'relay', ms: 800 } };
  handlers.perform({ payload: { ...say, text: 'own', speak: true } });
  handlers.voice(line);
  assert.deepEqual(audio, ['own']);
  handlers.perform({ payload: { ...say, text: 'silent' } });
  stage.speaking = true;
  handlers.voice(line);
  stage.speaking = false;
  bubble.activeStreamIdRef.current = 'stream';
  handlers.voice(line);
  bubble.activeStreamIdRef.current = null;
  assert.deepEqual(audio, ['own', 'stop']);
  handlers.voice(line);
  handlers.voice({ payload: { ...line.payload, id: 'other' } });
  assert.equal(timers.size, 2);
  assert.equal(bubble.bubbleRefVal.current.text, 'silent');
  handlers.voice({ payload: { id: 'pet' } });
  bubble.bubbleRefVal.current = { id: 99 };
  handlers.voice(line);
  assert.deepEqual(audio, ['own', 'stop', 'relay', 'stop']);
  cleanup();
});

test('stage releases timed poses, cancels passive speech and preserves a newer bubble', () => {
  const { handlers, stage, bubble, audio, poses, relayed, timers, cleanup } = mountBridge();
  handlers.perform({ payload: pose });
  const [timer] = timers;
  assert.equal(timer.ms, 900);
  timer.fn();
  assert.deepEqual(poses, ['wave', null]);
  handlers.perform({ payload: { ...say, text: 'hello', speak: true } });
  bubble.bubbleRefVal.current = { id: 2 };
  handlers.pointerdown();
  assert.deepEqual(audio, ['hello', 'stop']);
  assert.equal(bubble.bubbleRefVal.current.id, 2);
  assert.equal(timers.size, 0);
  bubble.bubbleRefVal.current = null;
  handlers.perform({ payload: pose });
  handlers.cancel();
  assert.equal(poses.at(-1), null);
  handlers.perform({ payload: { ...pose, actor: 'pet-2' } });
  assert.equal(timers.size, 0);
  handlers.perform({ payload: { ...pose, text: 'combined' } });
  assert.equal(poses.at(-1), 'wave');
  assert.equal(bubble.bubbleRefVal.current.text, 'combined');
  [...timers][0].fn();
  assert.equal(poses.at(-1), null);
  assert.equal(bubble.bubbleRefVal.current, null);
  stage.actor = 'pet-2';
  handlers.perform({ payload: { ...pose, actor: 'pet-2', text: 'companion', speak: true } });
  assert.equal(relayed[0][0], 'main');
  assert.equal(relayed[0][2].text, 'companion');
  assert.equal(audio.length, 2);
  handlers.cancel();
  assert.equal(relayed[1][2].id, relayed[0][2].id);
  stage.actor = 'main';
  handlers.voice({ payload: relayed[0][2] });
  handlers.voice({ payload: { id: 'other', text: 'overlap', ms: 500 } });
  handlers.voice({ payload: relayed[1][2] });
  assert.deepEqual(audio, ['hello', 'stop', 'companion', 'stop']);
  cleanup();
});
