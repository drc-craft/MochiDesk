import ts from 'typescript';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { eventTarget, menuChannel, isCompanion } from '../src/services/actorRouting.ts';

const actors = ['main', 'pet-2', 'pet-3', 'pet-4'];

test('actor signals target only the calling webview and menus have separate channels', () => {
  assert.equal(new Set(actors.map(menuChannel)).size, 4);
  for (const label of actors) {
    assert.equal(menuChannel(label), menuChannel(label === 'main' ? 'menu' : 'menu-' + label));
    for (const event of ['drag-ended', 'hover-state', 'dock-mode-changed', 'size-changed',
      'skin-changed', 'roam-state', 'gravity-landed', 'force-resync-mask']) {
      assert.deepEqual(actors.filter(owner => eventTarget(owner, event) === label), [label]);
    }
  }
  assert.equal(isCompanion('pet-5'), false);
  assert.equal(eventTarget('hub', 'size-changed'), 'hub');
});

test('shared perception reaches all actors while chat, speech and bridge audio stay on main', () => {
  for (const event of ['audio-beat', 'behavior-context', 'fullscreen-paused', 'ghost-mode-changed',
    'privacy-mode-changed', 'settings-updated', 'bridge-perform', 'bridge-cancel', 'bridge-lease']) {
    assert.deepEqual(actors.map(label => eventTarget(label, event)), actors);
  }
  for (const event of ['ai-stream-chunk', 'ptt-state', 'watch-line', 'bridge-voice', 'menu-chitchat',
    'chat-bar-changed', 'double-copy-detected', 'request-life-summary', 'reminder-fired', 'future-event']) {
    assert.deepEqual(actors.map(label => eventTarget(label, event)), ['main', null, null, null]);
  }
});

test('real event adapter isolates stage updates and removes subscriptions on dismissal', async () => {
  const source = readFileSync(new URL('../src/services/events.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } });
  const bus = new Set();
  const send = (event, target, payload) => {
    for (const sub of bus) if (sub.event === event && (!target || sub.target === target)) sub.fn({ payload });
  };
  async function mount(label) {
    const api = {};
    const modules = {
      './windows': { windowLabel: () => label },
      './actorRouting': { eventTarget },
      '@tauri-apps/api/event': {
        listen: async (event, fn, options) => {
          const sub = { event, fn, target: options?.target };
          bus.add(sub);
          return () => bus.delete(sub);
        },
      },
    };
    new Function('require', 'exports', outputText)(id => modules[id], api);
    const state = {};
    const unlisten = await Promise.all(['size_changed', 'fullscreen_paused', 'ai_stream_chunk', 'audio_beat']
      .map(key => api.listen(api.EVT[key], e => { state[key] = e.payload; })));
    return { state, close: () => unlisten.forEach(stop => stop()) };
  }
  const pets = await Promise.all(actors.map(mount));
  send('size-changed', 'pet-3', 340);
  send('fullscreen-paused', null, true);
  send('ai-stream-chunk', null, 'private');
  send('audio-beat', 'pet-4', 0.65);
  assert.deepEqual(pets.map(p => p.state), [
    { fullscreen_paused: true, ai_stream_chunk: 'private' }, { fullscreen_paused: true },
    { fullscreen_paused: true, size_changed: 340 }, { fullscreen_paused: true, audio_beat: 0.65 },
  ]);
  pets[2].close();
  const fresh = await mount('pet-3');
  send('size-changed', 'pet-3', 180);
  assert.equal(fresh.state.size_changed, 180);
  assert.equal(pets[2].state.size_changed, 340);
  fresh.close();
  pets.forEach(p => p.close());
  assert.equal(bus.size, 0);
});
