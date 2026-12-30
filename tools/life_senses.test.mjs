import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LifeRhythm, daysSince, motionAction } from '../src/features/interaction/lifeRhythm.ts';
import { LifeDirector } from '../src/features/interaction/lifeDirector.ts';
import { lifePrompt } from '../src/features/interaction/lifePrompt.ts';
import { withDaily } from '../src/features/hub/lifeDraft.ts';
import { resolvePose } from '../src/features/skin/resolvePose.ts';

const load = (id, file = 'life') => JSON.parse(readFileSync(new URL('../skins/' + id + '/' + file + '.json', import.meta.url)));
const whale = 'deepseek_whale';
const cat = 'gemini_classic';
const morning = new Date(2026, 4, 7, 9);
function session(id = whale, patch = {}) {
  const life = load(id);
  Object.assign(life.presets.classic, { greeting_enabled: false }, patch);
  const rhythm = new LifeRhythm(event => event === 'peek_caught' ? '被看见了' : undefined);
  const sample = (now, idleMs, opts = {}) => rhythm.sample(life, {
    now, idleMs, previous: 0, date: morning, category: 'other', ...opts,
  });
  return { sample, rhythm, life };
}

test('chat thinking resolves to each skin’s thinking pose', () => {
  assert.equal(resolvePose(load(whale, 'skin'), 'thinking', new Set()), 'think_r1');
  assert.equal(resolvePose(load(cat, 'skin'), 'thinking', new Set()), 'work_notebook');
});

test('window sitting requires a perch and stops when leaving it', () => {
  for (const seated of [false, true]) {
    const { sample, life } = session(whale, { idle_wait_seconds: 120 });
    life.intents = { window_sit: { pose_ids: ['window_sit_kick'] } };
    for (let t = 0; t < 120000; t += 3000) sample(t, 0, { seated });
    const result = sample(120000, 0, { seated });
    assert.equal(result.action?.pose_id, seated ? 'window_sit_kick' : undefined);
    assert.equal(sample(123000, 0, { seated: false }).action, undefined);
  }
});

test('peek starts after two minutes, returns shy for 4.5 seconds, then cools down', () => {
  const { sample, rhythm } = session();
  assert.equal(sample(0, 119999).action, undefined);
  const peek = sample(1, 120000);
  assert.equal(peek.action.intent, 'screen_squish_peek');
  assert.equal(peek.line, undefined);
  const shy = sample(10001, 4999);
  assert.equal(shy.action.intent, 'tail_hug_shy_sit');
  assert.equal(shy.line, '被看见了');
  assert.equal(sample(11000, 100).line, undefined);
  assert.equal(rhythm.expirePeek(14500), false);
  assert.equal(rhythm.expirePeek(14501), true);
  assert.equal(sample(140000, 120000).action, undefined);
  assert.equal(sample(900001, 120000).action.intent, 'screen_squish_peek');
});

test('quiet peek has no speech and never repeats in a single idle period', () => {
  for (const patch of [{ stay_quiet: true }, { mute_audio: true }]) {
    const { sample } = session(cat, patch);
    assert.equal(sample(0, 120000).action.intent, 'idle_playful');
    assert.equal(sample(1000, 0).line, patch.stay_quiet ? undefined : '被看见了');
  }
  const { sample } = session(cat);
  sample(0, 120000);
  assert.equal(sample(12000, 132000).action, undefined);
  assert.equal(sample(900001, 170000).action, undefined);
});

test('free peek rejects edge aliases and aligns muted text with the caught pose', () => {
  const { life, sample, rhythm } = session(cat, { mute_audio: true });
  life.intents.idle_peek = { pose_ids: ['edge_peek'] };
  const action = sample(0, 120000).action;
  assert.equal(action.pose_id, 'idle_playful');
  const caught = sample(800, 0);
  assert.equal(caught.duration, 4500);
  assert.equal(caught.line, '被看见了');
  assert.equal(rhythm.expirePeek(5299), false);
  assert.equal(rhythm.expirePeek(5300), true);
});

test('peek respects IDE, music, privacy, sleep, occupancy, and missing assets', () => {
  for (const patch of [{ category: 'ide' }, { music: true }, { blocked: true },
    { sleeping: true }, { busy: true }, { seated: true }]) {
    assert.equal(session().sample(0, 120000, patch).action, undefined);
  }
  const { life, sample } = session();
  life.intents = { idle: life.intents.idle };
  assert.equal(sample(0, 120000).action, undefined);
});

test('only authorized autonomous seats request a jump', () => {
  const life = load(cat);
  life.routines = [];
  const d = new LifeDirector(life, 0);
  const ctx = { foreground: 'other', hour: 10, docked: true, seated: true };
  assert.equal(d.tick(60000, ctx).action.intent, 'window_sit');
  assert.equal(d.tick(61000, { ...ctx, releaseDue: true }).roam, true);
  d.finishRoam();
  assert.equal(d.tick(62000, { ...ctx, releaseDue: true }).roam, undefined);
});

test('motion lookup accepts grouped poses and degrades without a walking clip', () => {
  const life = load(cat);
  const slots = ['walk_move', 'walk_step'];
  assert.equal(motionAction(life, slots), undefined);
  life.intents.stride = { pose_ids: ['walk_step'] };
  assert.equal(motionAction(life, slots).pose_id, 'walk_step');
  life.intents.walk_move = { pose_ids: ['walking'] };
  assert.equal(motionAction(life, slots).pose_id, 'walking');
  assert.equal(resolvePose({ poses: { dizzy_overload: {} } }, 'mouse_shock', new Set()), 'dizzy_overload');
});

test('calendar counts local midnights, marks milestones once and respects greeting switch', () => {
  assert.equal(daysSince(new Date(2026, 4, 6, 23, 59).getTime() / 1000, morning), 2);
  assert.equal(daysSince(0, morning), undefined);
  for (const days of [7, 30, 100]) {
    const firstSeen = new Date(2026, 4, 8 - days, 10).getTime() / 1000;
    const { sample } = session(cat, { greeting_enabled: true });
    assert.ok(sample(0, 0, { firstSeen }).line.includes('第 ' + days + ' 天'));
    assert.equal(sample(3000, 0, { firstSeen }).line, undefined);
    assert.equal(session().sample(0, 0, { firstSeen }).line, undefined);
  }
});

test('Friday evening and weekend morning replace only the daily greeting', () => {
  const { sample } = session(cat, { greeting_enabled: true });
  assert.match(sample(0, 0, { date: new Date(2026, 4, 8, 18) }).line, /星期五/);
  assert.match(sample(60000, 0, { date: new Date(2026, 4, 9, 9) }).line, /周末/);
});

test('manual prompt shares only day count and never adds it to proactive context', () => {
  const life = load(whale);
  const state = new LifeDirector(life, 0).snapshot(0, { foreground: 'other', hour: 9 });
  assert.match(lifePrompt(life, state, true, '休息', 31), /已陪伴第 31 天/);
  assert.doesNotMatch(lifePrompt(life, state, false, '休息', 31), /已陪伴/);
});

test('both characters have four distinct tails and complete local reaction lines', () => {
  for (const id of [cat, whale]) {
    const life = load(id);
    const book = load(id, 'dialogues');
    assert.equal(new Set(Object.values(life.presets).map(p => p.touch_lines.tail)).size, 4);
    for (const k of ['life_peek_caught', 'life_startle']) {
      assert.ok(id === cat ? book[k].length >= 4 && book[k].length <= 6 : book[k].length >= 2 && book[k].length <= 3);
      assert.doesNotMatch(book[k].join(''), /[{}]/);
    }
    assert.deepEqual(withDaily(withDaily(life, false), true), life);
  }
});
