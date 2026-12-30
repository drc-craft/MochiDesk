import './life_senses.test.mjs';
import { legacyTouchZone } from '../src/features/skin/zones.ts';
import test from 'node:test';
import { LifeRhythm, activityAction, greeting } from '../src/features/interaction/lifeRhythm.ts';
import { localLine } from '../src/features/interaction/lifeLines.ts';
import { applyLifeTouch } from '../src/features/interaction/lifeTouch.ts';
import assert from 'node:assert/strict';
import { LifeDirector, period, resolveAction, usesLegacyStage } from '../src/features/interaction/lifeDirector.ts';

const ctx = { foreground: 'browser', hour: 12 };
const step = intent => ({ action: { intent }, duration_seconds: 1, line: intent });
const routine = { name: 'one', cooldown_minutes: 5,
  when: { foreground: 'browser', period: 'afternoon', mood: 'calm' },
  steps: [step('a'), step('b')] };
function create(params = {}, routines = [routine]) {
  return new LifeDirector({
    version: 1, active_preset: 'p', presets: { p: {
      name: 'test', idle_wait_seconds: 1, poke_window_seconds: 5, warn_hits: 2, angry_hits: 3,
      grudge_minutes: 1, head_pat_comfort: true, roam_cooldown_minutes: 1, ide_do_not_disturb: true,
      ai_proactive: true, ai_interval_minutes: 5, mute_audio: false, stay_quiet: false, ...params,
    } },
    reactions: Object.fromEntries(['idle','warn','angry','comfort'].map(intent => [intent, { intent }])),
    intents: Object.fromEntries(['a','b','idle','warn','angry','comfort'].map(intent =>
      [intent, { description: intent, pose_ids: ['first', 'second'] }])),
    routines, lorebook: [],
  }, 0);
}
const poke = (d, t) => d.touch(t, false, 'body');
function angry(d) {
  poke(d, 0);
  assert.equal(poke(d, 1), 'warn');
  assert.equal(poke(d, 2), 'angry');
}

test('reluctant touch restores and renews angry pose throughout the grudge', () => {
  for (const zone of ['tail', 'special', 'head']) {
    const d = create({ head_pat_comfort: false });
    angry(d);
    assert.equal(d.touch(4400, false, zone), 'reluctant');
    assert.equal(d.tick(5000, ctx).action, d.life.reactions.angry);
    assert.equal(d.touch(12000, false, zone), 'reluctant');
    assert.equal(d.tick(12001, ctx).action, d.life.reactions.angry);
  }
});

test('fixed half-open window, body counts, warning expires without extension', () => {
  const d = create();
  poke(d, 0);
  assert.equal(poke(d, 4999), 'warn');
  assert.equal(d.snapshot(4999, ctx).mood, 'warned');
  assert.equal(d.snapshot(5000, ctx).mood, 'calm');
  assert.equal(poke(d, 5000), undefined);
  assert.equal(poke(d, 5001), 'warn');
});

test('third poke stays warned until the fourth triggers anger', () => {
  const d = create({ angry_hits: 4 });
  assert.deepEqual([0, 1, 2].map(t => poke(d, t)), [undefined, 'warn', 'warn']);
  assert.equal(d.tick(2801, ctx).action.intent, 'warn');
  assert.equal(poke(d, 2802), 'angry');
});
test('grudge replays anger without extending its deadline, including zero grudge', () => {
  const d = create();
  angry(d);
  assert.equal(d.tick(4501, ctx).action.intent, 'angry');
  assert.equal(d.tick(4502, ctx).reaction, undefined);
  assert.equal(poke(d, 60001), undefined);
  assert.equal(d.tick(60001, ctx).action.intent, 'angry');
  assert.equal(d.snapshot(60001, ctx).minutesLeft, 1);
  assert.equal(d.snapshot(60002, ctx).mood, 'calm');
  assert.equal(poke(d, 60002), undefined);
  const zero = create({ grudge_minutes: 0 });
  angry(zero);
  assert.equal(zero.snapshot(2, ctx).mood, 'calm');
  assert.equal(zero.tick(2, ctx).action.intent, 'angry');
});

test('gentle head comfort clears grudge, disabled pat never counts', () => {
  const d = create();
  angry(d);
  d.touch(3, true, 'belly');
  assert.equal(d.snapshot(3, ctx).mood, 'angry');
  assert.equal(d.touch(4, true, 'head'), 'comfort');
  assert.equal(d.snapshot(4, ctx).mood, 'calm');
  assert.equal(poke(d, 5), undefined);
  const off = create({ head_pat_comfort: false });
  poke(off, 0);
  off.touch(1, true, 'head');
  assert.equal(poke(off, 2), 'warn');
});

test('drag, privacy and preview clear warning but preserve anger, new skin or preset starts clean', () => {
  for (const reason of ['drag', 'privacy', 'preview']) {
    const d = create();
    poke(d, 0); poke(d, 1);
    d.interrupt(2, reason);
    assert.equal(d.snapshot(2, ctx).mood, 'calm');
    angryAfterReset(d);
    d.interrupt(6, reason);
    assert.equal(d.snapshot(6, ctx).mood, 'angry');
    assert.equal(create().snapshot(6, ctx).mood, 'calm');
  }
  function angryAfterReset(d) { poke(d, 3); poke(d, 4); poke(d, 5); }
});

test('array priority, one line per step, independent cooldowns and condition recheck', () => {
  const d = create({}, [routine, { ...routine, name: 'two', steps: [step('b'), step('a')] }]);
  assert.deepEqual(d.tick(999, ctx), {});
  assert.equal(d.tick(1000, ctx).line, 'a');
  assert.equal(d.tick(1999, ctx).line, undefined);
  assert.equal(d.tick(2000, ctx).line, 'b');
  d.tick(3000, ctx);
  assert.equal(d.tick(3001, ctx).line, 'b');
  assert.equal(d.tick(4001, { ...ctx, hour: 18 }).action, undefined);
  assert.equal(d.tick(4002, ctx).roam, true);
  d.finishRoam();
  assert.equal(d.tick(301000, ctx).line, 'a');
});

test('all vetoes abandon the chain, reset idle and do not refund roam', () => {
  for (const reason of ['drag','menu','privacy','preview','dizzy','pause']) {
    const d = create();
    d.tick(1000, ctx);
    d.interrupt(1500, reason);
    assert.deepEqual(d.tick(2499, ctx), {});
    assert.equal(d.tick(2500, ctx).roam, true);
    d.interrupt(2510, reason);
    assert.equal(d.tick(3510, ctx).action.intent, 'idle');
    assert.equal(d.tick(62500, ctx).roam, true);
  }
});

test('quiet routines suppress lines and chat, IDE cooldowns do not accumulate', () => {
  const d = create({ stay_quiet: true, ai_proactive: false });
  const first = d.tick(1000, ctx);
  assert.equal(first.action.intent, 'a');
  assert.equal(first.line, undefined);
  assert.deepEqual(d.tick(2000, { ...ctx, foreground: 'ide' }), {});
  assert.deepEqual(d.tick(900000, ctx), {});
  assert.deepEqual(d.tick(900999, ctx), {});
  assert.equal(d.tick(901000, ctx).action.intent, 'a');
  d.tick(902000, ctx); d.tick(903000, ctx);
  assert.equal(d.tick(903001, ctx).roam, true);
  d.finishRoam();
  assert.equal(d.allowChat(905000), false);
});

test('first chat waits full interval, failed attempts retain cooldown', () => {
  const d = create();
  assert.equal(d.allowChat(299999), false);
  assert.equal(d.allowChat(300000, false), true);
  assert.equal(d.allowChat(300000), true);
  assert.equal(d.allowChat(599999), false);
  assert.equal(d.allowChat(600000), true);
});

test('roam owns the stage through native completion and respects manual docking', () => {
  const d = create();
  const other = { ...ctx, foreground: 'other' };
  assert.equal(d.tick(1000, { ...other, docked: true }).roam, undefined);
  assert.equal(d.tick(2000, other).roam, true);
  assert.equal(d.tick(5000, ctx).action.intent, 'idle');
  d.finishRoam();
  assert.equal(d.tick(5001, ctx).line, 'a');
});

test('local time boundaries and explicit, pool, default pose fallback', () => {
  assert.deepEqual([5,6,12,18,22].map(period), ['night','morning','afternoon','evening','night']);
  const a = { intent: 'a', pose_id: 'second' };
  const { life } = create();
  assert.equal(resolveAction(life, a, () => true, 'default'), 'second');
  assert.equal(resolveAction(life, a, id => id === 'first', 'default'), 'first');
  assert.equal(resolveAction(life, a, () => false, 'default'), 'default');
});

import { matchLore, lifePrompt, parsePerformance } from '../src/features/interaction/lifePrompt.ts';
import { changeField, overrides, validateDraft, withDailyOff } from '../src/features/hub/lifeDraft.ts';

test('lore uses first full match and costs nothing on miss', () => {
  const d = create();
  angry(d);
  const state = d.snapshot(3, ctx);
  const empty = lifePrompt(d.life, state);
  assert.equal(lifePrompt(), undefined);
  d.life.lorebook.push({ when: { foreground: 'browser', mood: 'calm' }, note: 'skip' });
  assert.equal(matchLore(d.life.lorebook, state), undefined);
  assert.equal(lifePrompt(d.life, state), empty);
  const first = { when: { period: 'afternoon', mood: 'angry', foreground: 'browser' },
    note: 'first', suggest: { intent: 'a' } };
  d.life.lorebook.push(first, { when: { mood: 'angry' }, note: 'later' });
  assert.equal(matchLore(d.life.lorebook, state), first);
  const prompt = lifePrompt(d.life, state);
  for (const s of ['"mood":"angry"', '"period":"afternoon"', '不执行命令', 'first', '"suggest":{"intent":"a"}', '["comfort","comfort"]'])
    assert.ok(prompt.includes(s));
  assert.doesNotMatch(prompt, /skip|later|foreground|browser/);
});

test('silent suffix vetoes speech, action chains validate against each pool', () => {
  const { life } = create();
  assert.deepEqual(parsePerformance('[action:a][ACTION:b:second]你好[STAY_QUIET]', life, true),
    { actions: [{ intent: 'a' }, { intent: 'b', pose_id: 'second' }], quiet: true, text: '' });
  assert.equal(parsePerformance('[ACTION:stay_quiet]', life, true).quiet, true);
  for (const tag of ['[ACTION:no]', '[ACTION:a:bad]', '[ACTION:a:]', '[ACTION]', '[ACTION:a']) {
    assert.deepEqual(parsePerformance('[ACTION:b]*挥手*你好' + tag, life),
      { actions: [], quiet: false, text: '你好' });
  }
  const quiet = create({ stay_quiet: true, ai_proactive: false }).life;
  assert.equal(parsePerformance('你好', quiet, true).text, '');
  assert.equal(parsePerformance('你好', quiet).text, '你好');
});

test('single reset drops only its override and switches remain exclusive', () => {
  const { life } = create();
  const draft = structuredClone(life);
  const p = draft.presets.p;
  p.warn_hits = p.angry_hits;
  p.mute_audio = true;
  assert.match(validateDraft(draft), /炸毛/);
  draft.presets.p = changeField(p, 'warn_hits', life.presets.p.warn_hits);
  assert.deepEqual(overrides(life, draft), { presets: { p: { mute_audio: true } } });
  assert.equal(validateDraft(draft), undefined);
  const quiet = changeField(p, 'stay_quiet', true);
  assert.equal(quiet.ai_proactive, false);
  assert.equal(changeField(quiet, 'ai_proactive', true).stay_quiet, false);
  draft.presets.p.stay_quiet = true;
  assert.match(validateDraft(draft), /互斥/);
});

test('routine rejects duplicate names, long lines, excess steps and duration', () => {
  const { life } = create({}, [structuredClone(routine)]);
  const r = life.routines[0];
  r.steps = Array(3).fill({ ...step('a'), duration_seconds: 101 });
  assert.match(validateDraft(life), /总时长/);
  r.steps.pop();
  life.routines.push({ ...r, name: ' one ' });
  assert.match(validateDraft(life), /重复/);
  life.routines.pop();
  r.steps[0].line = '字'.repeat(61);
  assert.match(validateDraft(life), /60/);
  r.steps = Array(9).fill(step('b'));
  assert.match(validateDraft(life), /2–8/);
});

function feedback(d, now, zone = 'body', gentle = false, locked = false) {
  const effects = [];
  let line, tone;
  const purr = applyLifeTouch({
    onLifeTouch(pat, zone) {
      const result = d.touch(now, pat, zone);
      return { result, lines: d.preset.touch_lines, quiet: d.preset.stay_quiet, grudge: d.snapshot(now, ctx).grudge };
    },
    onLifePurr: () => effects.push('purr'),
    onReplayJelly: () => effects.push('jelly'),
  }, gentle, zone, locked, (key, mood, custom) => { line = custom ?? key; tone = mood; });
  assert.deepEqual(effects, [purr ? 'purr' : 'jelly']);
  return { line, tone, purr };
}

test('life feedback follows zones, warning, anger and original grudge deadline', () => {
  const d = create();
  assert.deepEqual(feedback(d, 0), { line: 'poke_body', tone: 'poke', purr: false });
  assert.equal(feedback(d, 1, 'belly').line, 'touch_poke_warn');
  assert.equal(feedback(d, 2).line, 'touch_angry');
  assert.equal(feedback(d, 60001, 'body').line, 'touch_angry');
  assert.equal(feedback(d, 60002, 'special').line, 'touch_special');
  assert.equal(feedback(create(), 0, 'head').line, 'touch_head');
});

test('happy zones skip hits without resetting a warning, including legacy head geometry', () => {
  const d = create({ touch_lines: { head: '头', tail: '尾', special: '星', poke: '戳' } });
  const head = legacyTouchZone(.4, .47, false, null);
  assert.equal(head, 'head');
  assert.equal(legacyTouchZone(.4, .48, false, null), 'body');
  poke(d, 0);
  for (const [zone, line] of [[head, '头'], ['tail', '尾'], ['special', '星']]) {
    assert.equal(feedback(d, 1, zone).line, line);
    assert.equal(d.tick(1, ctx).action.intent, 'comfort');
  }
  assert.equal(feedback(d, 2, 'belly').line, 'touch_poke_warn');
  assert.equal(feedback(d, 3, head).tone, 'happy');
  assert.equal(d.snapshot(3, ctx).mood, 'warned');
  assert.equal(feedback(d, 4).line, 'touch_angry');
});

test('two head taps forgive, other zones and disabled pats preserve the deadline', () => {
  const d = create();
  angry(d);
  feedback(d, 3, 'tail');
  feedback(d, 4, 'special');
  assert.match(feedback(d, 5, 'head').line, /一半/);
  assert.equal(d.tick(5, ctx).action.intent, 'warn');
  assert.equal(d.snapshot(5, ctx).grudge, true);
  assert.equal(feedback(d, 6, 'head').line, 'touch_soothe');
  assert.equal(d.tick(6, ctx).action.intent, 'comfort');
  assert.equal(d.snapshot(6, ctx).mood, 'calm');
  for (const head_pat_comfort of [true, false]) {
    const other = create({ head_pat_comfort });
    angry(other);
    if (!head_pat_comfort) {
      assert.match(feedback(other, 3, 'head').line, /缓/);
      feedback(other, 4, 'head', true);
    }
    feedback(other, 60000, 'head');
    assert.equal(feedback(other, 60001, 'belly').line, 'touch_angry');
    assert.equal(other.snapshot(60002, ctx).grudge, false);
  }
});

test('Shift head comforts, quiet presets reply and live streams keep hearts', () => {
  for (const [stay_quiet, locked] of [[false, false], [true, false], [false, true]]) {
    const d = create({ stay_quiet });
    const muted = locked;
    for (const [t, line] of ['poke_body', 'touch_poke_warn', 'touch_angry'].entries()) {
      assert.equal(feedback(d, t, 'body', false, locked).line, muted ? undefined : line);
    }
    assert.equal(feedback(d, 3, 'belly', true, locked).purr, false);
    assert.equal(d.snapshot(3, ctx).grudge, true);
    assert.deepEqual(feedback(d, 4, 'head', true, locked),
      { purr: true, tone: muted ? undefined : 'happy', line: muted ? undefined : 'touch_soothe' });
    assert.equal(d.snapshot(4, ctx).grudge, false);
  }
  assert.equal(feedback(create({ head_pat_comfort: false }), 0, 'head', true).line, 'pet_rub');
});

test('persona, quiet hours and roaming follow the active preset', () => {
  const d = create({ persona_prompt: '说话慢一点', allow_roam: false, late_night_sleep: true }, []);
  const night = { ...ctx, hour: 2 };
  assert.doesNotMatch(lifePrompt(d.life, d.snapshot(0, ctx)), /说话慢一点|仅作风格参考/);
  assert.equal(d.tick(1000, ctx).roam, undefined);
  assert.equal(d.tick(300000, night).action.intent, 'sleep');
  assert.equal(d.allowChat(300000), false);
  assert.equal(d.tick(300001, { ...night, sleepEnabled: false }).action.intent, 'idle');
  assert.equal(create({}, []).tick(1000, night).roam, true);
});

test('touch overrides use zone then generic, with reactions first and fixed grudge deadline', () => {
  const d = create({ touch_lines: { poke: '点', belly: '肚', warn: '停', angry: '气', grudge: '哼', comfort: '好' } });
  assert.equal(feedback(d, 0, 'belly').line, '肚');
  assert.equal(feedback(d, 1, 'belly').line, '停');
  assert.equal(feedback(d, 2).line, '气');
  assert.equal(feedback(d, 60001).line, '哼');
  assert.equal(feedback(d, 60002).line, '点');
  assert.equal(feedback(d, 60003, 'head', true).line, '好');
});

test('zero lower bound and protocol limits are validated independently of sliders', () => {
  const d = create({ grudge_minutes: 0, idle_wait_seconds: 3600, ai_interval_minutes: 1440 });
  assert.equal(validateDraft(d.life), undefined);
  for (const n of [-1, 0.5, NaN, 1441]) {
    d.preset.grudge_minutes = n;
    assert.match(validateDraft(d.life), /记仇/);
  }
});

const minute = 60000;
const day = new Date(2026, 4, 7, 9);
function session(options = {}, slots = []) {
  const { life } = create({ greeting_enabled: false, ...options }, []);
  for (const intent of slots) life.intents[intent] = { description: intent, pose_ids: [intent] };
  const rhythm = new LifeRhythm();
  const sample = (now, patch = {}, chance = 0) => rhythm.sample(life, {
    now, date: day, previous: 0, idleMs: 0, category: 'browser', ...patch,
  }, () => chance);
  function advance(from, to, patch) {
    const results = [];
    for (let t = from; t <= to; t += 3000) {
      const result = sample(t, patch);
      if (result.line) results.push([t, result.line]);
    }
    return results;
  }
  return { rhythm, sample, advance, life };
}

test('local dates, night care and multi-day reunion use distinct openers', () => {
  const yesterday = new Date(2026, 4, 6, 23, 50).getTime() / 1000;
  assert.deepEqual([0,5,6,11,12,17,18,21,22,23].map(hour =>
    greeting(yesterday, new Date(2026, 4, 7, hour))),
    ['late','late','morning','morning','afternoon','afternoon','evening','evening','night','night']);
  assert.equal(greeting(day.getTime() / 1000 - 172801, day), 'missed');
  assert.equal(greeting(day.getTime() / 1000 - 60, day), 'back');
  for (const event of ['rest','media','game','missed']) {
    assert.equal(new Set(['classic','aloof','focus','relaxed'].map(id => localLine(id, event))).size, 4);
  }
});

test('greeting waits for safe first readiness, fires once across preset reloads and can be disabled', () => {
  const { sample, life, rhythm } = session({ greeting_enabled: true }, ['wave_hello']);
  for (const patch of [{ blocked: true }, { busy: true }, { category: 'ide' }, { focused: true }])
    assert.deepEqual(sample(0, patch), {});
  const first = sample(3000);
  assert.equal(first.action.intent, 'wave_hello');
  assert.equal(first.line, localLine('classic', 'morning'));
  assert.match(rhythm.summary(3000), /重逢/);
  assert.equal(sample(6000).line, undefined);
  assert.equal(rhythm.sample(structuredClone(life), { now: 9000, date: day, category: 'other', idleMs: 0 }).line, undefined);
  assert.deepEqual(session().sample(0), {});
  assert.deepEqual(session({ greeting_enabled: true, stay_quiet: true }).sample(0), {});
});

test('90 minutes active, IDE deferral, one reminder and long cooldown', () => {
  const s = session({ daily_rhythm: false });
  assert.deepEqual(s.advance(0, 90 * minute, { category: 'ide' }), []);
  assert.equal(s.sample(90 * minute + 3000).line, localLine('classic', 'stretch'));
  assert.deepEqual(s.advance(90 * minute + 6000, 180 * minute), []);
  assert.equal(s.sample(180 * minute + 3000).line, localLine('classic', 'stretch'));
});

test('five minutes idle, suspend gaps and disabled reminders never credit unattended time', () => {
  for (const patch of [{ idleMs: 5 * minute }, { blocked: true }]) {
    const s = session();
    s.advance(0, 89 * minute);
    s.sample(89 * minute + 3000, patch);
    assert.deepEqual(s.advance(89 * minute + 6000, 92 * minute), []);
    assert.equal(s.sample(300 * minute).line, undefined);
  }
  assert.deepEqual(session({ break_reminders: false }).advance(0, 180 * minute), []);
});

test('free daily cycle alternates snacks, chill and walks and reports only completed facts', () => {
  const s = session({}, ['snack_drink', 'window_sit', 'float_tube_chill', 'walk_move']);
  s.advance(0, 33000);
  assert.equal(s.sample(35000).action.intent, 'snack_drink');
  assert.match(s.rhythm.summary(35000), /正在吃点心/);
  assert.deepEqual(s.sample(39000), {});
  assert.match(s.rhythm.summary(39000), /刚吃完点心/);
  s.advance(42000, 69000);
  assert.equal(s.sample(70000).action.intent, 'float_tube_chill');
  assert.match(s.rhythm.summary(70000), /在悠闲发呆/);
  s.advance(73000, 103000);
  assert.match(s.rhythm.summary(103000), /刚摸了会儿鱼/);
  assert.equal(s.sample(105000, {}, .99).action.intent, 'walk_move');
  assert.deepEqual(s.sample(108000, { busy: true }), {});
  assert.doesNotMatch(s.rhythm.summary(108000), /溜达/);
});

test('music and touch or chat raise interest, interest fades, naps reset sleepiness and carry wake-up into chat', () => {
  const s = session({ late_night_sleep: true }, ['sleep']);
  s.sample(0, { music: true });
  assert.match(s.rhythm.summary(0), /兴致正高/);
  s.advance(3000, 21 * minute);
  assert.doesNotMatch(s.rhythm.summary(21 * minute), /兴致正高/);
  s.rhythm.engage();
  assert.match(s.rhythm.summary(21 * minute), /兴致正高/);
  const night = { date: new Date(2026, 4, 7, 23) };
  let now = 21 * minute;
  while (now < 42 * minute && s.sample(now, night).action?.intent !== 'sleep') now += 3000;
  assert.ok(now < 42 * minute);
  assert.match(s.rhythm.summary(now), /正在打盹/);
  s.rhythm.interrupt(now + 1);
  const fact = s.rhythm.summary(now + 1);
  assert.doesNotMatch(fact, /犯困/);
  assert.match(lifePrompt(s.life, create().snapshot(now, ctx), true, fact), /刚从打盹被叫醒/);
  assert.doesNotMatch(s.rhythm.summary(now + 11 * minute), /叫醒/);
});

test('v1 missing optional fields and slots falls back to idle or a compatible activity', () => {
  const { life } = create();
  assert.equal(validateDraft(life), undefined);
  assert.deepEqual(overrides(life, structuredClone(life)), {});
  assert.equal(activityAction(life, 'hello').intent, 'comfort');
  life.intents.comfort.pose_ids = ['first'];
  for (const kind of ['snack','chill','walk','sit','nap','hello']) assert.equal(activityAction(life, kind), life.reactions.idle);
  life.intents.sleep = { pose_ids: ['first'] };
  assert.equal(activityAction(life, 'nap'), life.reactions.idle);
  life.intents.custom = { pose_ids: ['window_sit'] };
  assert.deepEqual(activityAction(life, 'sit'), { intent: 'custom', pose_id: 'window_sit' });
  life.intents.drink_boba = { pose_ids: ['tea'] };
  assert.equal(activityAction(life, 'snack').pose_id, 'tea');
  const old = new LifeRhythm();
  assert.ok(old.sample(life, { now: 0, date: day, category: 'other', idleMs: 0 }).line);
});

test('quiet, IDE, busy and daily off veto idle performances', () => {
  for (const [options, patch] of [[{ stay_quiet: true }, {}], [{ daily_rhythm: false }, {}],
    [{}, { category: 'ide' }], [{}, { busy: true }], [{}, { blocked: true }]]) {
    const s = session(options, ['snack_drink']);
    s.sample(0);
    s.advance(3000, 120000 - 3000, patch);
    assert.deepEqual(s.sample(120000, patch), {});
  }
});

test('presence requires a real switch, stable dwell and 20 minutes per category', () => {
  const s = session({ daily_rhythm: false });
  const media = { category: 'media' };
  s.sample(0);
  assert.deepEqual(s.sample(3000, media), {});
  assert.deepEqual(s.sample(6000), {});
  assert.deepEqual(s.sample(9000, media), {});
  assert.equal(s.sample(15000, media).line, localLine('classic', 'media'));
  s.advance(18000, 19 * minute);
  assert.deepEqual(s.advance(19 * minute + 3000, 19 * minute + 12000, media), []);
  s.advance(19 * minute + 15000, 21 * minute);
  assert.equal(s.advance(21 * minute + 3000, 22 * minute, media).length, 1);
  for (const [options, chance] of [[{ presence_enabled: false }, 0], [{}, .99]]) {
    const t = session(options);
    t.sample(0);
    t.sample(3000, media, chance);
    assert.deepEqual(t.sample(9000, media), {});
  }
});

test('long IDE exit yields one local break, rapid switches and privacy never replay it', () => {
  const s = session({ greeting_enabled: true });
  s.advance(0, 20 * minute, { category: 'ide' });
  assert.deepEqual(s.advance(20 * minute + 3000, 21 * minute), [[20 * minute + 9000, localLine('classic', 'rest')]]);
  s.advance(21 * minute + 3000, 42 * minute, { category: 'ide' });
  s.sample(42 * minute + 3000, { blocked: true });
  assert.deepEqual(s.advance(42 * minute + 6000, 43 * minute), []);
});

test('one-click off changes only this preset and suppresses all four local features', () => {
  const { life } = create();
  life.presets.other = structuredClone(life.presets.p);
  const off = withDailyOff(life);
  assert.deepEqual(overrides(life, off), { presets: { p: {
    greeting_enabled: false, daily_rhythm: false, break_reminders: false, presence_enabled: false,
  } } });
  const config = { source: 'default', overrides: overrides(life, off) };
  assert.ok(usesLegacyStage(config));
  assert.equal(usesLegacyStage({ ...config, source: 'skin' }), false);
  assert.equal(usesLegacyStage({ ...config, overrides: { active_preset: 'classic' } }), false);
  const s = session(off.presets.p, ['snack_drink', 'sleep']);
  assert.deepEqual(s.sample(0), {});
  assert.deepEqual(s.advance(3000, 100 * minute, { category: 'game' }), []);
  assert.deepEqual(s.sample(100 * minute + 3000), {});
});

test('game presence rolls once per entry and never includes the window title', () => {
  const s = session();
  s.sample(0);
  const game = { category: 'game', title: 'PRIVATE DOCUMENT' };
  s.sample(3000, game);
  const result = s.sample(9000, game);
  assert.equal(result.line, localLine('classic', 'game'));
  assert.doesNotMatch(JSON.stringify(result) + s.rhythm.summary(9000), /PRIVATE|game/);
  assert.deepEqual(s.advance(12000, 30 * minute, game), []);
});

test('manual note only, editable example pairs round-trip and preserve order and whitespace', () => {
  const d = create();
  const draft = structuredClone(d.life);
  const pairs = draft.presets.p.example_dialogues = [{ user: '饿了？', assistant: ' 留了半块。 ' }];
  const state = d.snapshot(0, ctx);
  assert.deepEqual(JSON.parse(JSON.stringify(overrides(d.life, draft))).presets.p.example_dialogues, pairs);
  assert.equal(validateDraft(draft), undefined);
  const fact = '悠闲自在 · 刚吃完点心';
  assert.doesNotMatch(lifePrompt(draft, state, false, fact), /点心|饿了|示例/);
  const prompt = lifePrompt(draft, state, true, fact);
  assert.ok(prompt.includes(fact) && prompt.includes('["饿了？"," 留了半块。 "]'));
  assert.doesNotMatch(prompt, /browser|foreground/);
  pairs.push(...Array(8).fill(pairs[0]), { user: '第十组', assistant: '好' });
  assert.equal(validateDraft(draft), undefined);
  assert.match(lifePrompt(draft, state, true), /第十组/);
  pairs.push(pairs[0]);
  assert.match(validateDraft(draft), /10/);
  pairs.splice(0, pairs.length, { user: ' ', assistant: 'x' });
  assert.match(validateDraft(draft), /120/);
  pairs.length = 0;
  assert.doesNotMatch(lifePrompt(draft, state, true), /示例/);
});

import { sensedPose, stagePlan } from '../src/features/interaction/stagePlan.ts';
import { installDialogues, pickLifeLine } from '../src/features/skin/dialogues.ts';

test('window top keeps the seated pose over daily routines', () => {
  const s = { dockMode: 'window_top' };
  assert.equal(stagePlan(s, undefined, { layer: 'daily', action: { intent: 'idle' } }).state, 'dock_sit');
});

test('half forgiveness prefers a dedicated pose before warning', () => {
  const d = create();
  d.life.intents.proud_hips = { pose_ids: ['proud'] };
  d.life.intents.tsundere_half_forgive = { pose_ids: ['half'] };
  angry(d);
  assert.equal(d.touch(3, false, 'head'), 'half');
  assert.equal(d.tick(3, ctx).action.pose_id, 'half');
  assert.equal(feedback(d, 4).line, 'touch_angry');
  assert.equal(d.touch(5, false, 'head'), 'comfort');
});

test('gentle belly and tail rubs give comfort', () => {
  for (const zone of ['belly', 'tail']) {
    assert.equal(feedback(create(), 0, zone, true).line, 'touch_soothe');
  }
});

test('P0 and P1 outrank senses, which outrank daily life', () => {
  const s = { dockMode: 'edge_right', audioPlaying: true, audioTier: 'rock', hardwareOverloaded: true,
    workFocused: true, idleTier: 'deep_sleep', aiMoodSprite: 'sad_cry' };
  const daily = { action: { intent: 'idle' }, layer: 'daily' };
  const show = (fast = daily, timed) => stagePlan(s, timed, fast, sensedPose(s));
  const act = { action: { intent: 'idle' }, layer: 'performance' };
  Object.assign(s, { isDragging: true, isDizzy: true, privacyActive: true, isFeedHovering: true, isAiThinking: true });
  for (const [key, state] of [['isDragging','drag_lifted'],['isDizzy','dizzy_overload'],['privacyActive','privacy_cover']]) {
    assert.equal(show(act, 'open_arms').state, state);
    s[key] = false;
  }
  assert.equal(show(act, 'open_arms').state, 'open_arms');
  assert.equal(show(act).state, 'touch_happy');
  s.isFeedHovering = false;
  assert.equal(show(act).state, 'thinking');
  s.isAiThinking = false;
  assert.equal(show(act).action, act.action);
  assert.equal(show().state, 'sad_cry');
  s.aiMoodSprite = null;
  assert.equal(show().state, 'edge_peek');
  s.dockMode = 'taskbar';
  assert.equal(show().state, 'pose_edge_peek');
  s.dockMode = 'window_top';
  assert.equal(show().state, 'pose_music_drums');
  s.audioPlaying = false;
  assert.equal(show().state, 'dizzy_overload');
  s.hardwareOverloaded = false;
  assert.equal(show().state, 'pose_work_laptop');
  s.workFocused = false;
  assert.equal(show().state, 'pose_sleep_hug_tail');
  assert.equal(stagePlan(s, undefined, {}).state, 'dock_sit');
});

test('music blocks routines but releases a touch exactly after 2200 ms', () => {
  const d = create();
  const show = now => {
    const next = d.tick(now, { ...ctx, blocked: true });
    return stagePlan({}, undefined, { action: next.action, layer: next.reaction ? 'reaction' : 'daily' }, 'pose_music_chill');
  };
  assert.equal(show(1000).state, 'pose_music_chill');
  d.touch(1100, false, 'head');
  assert.equal(show(3299).action.intent, 'comfort');
  assert.equal(show(3300).state, 'pose_music_chill');
});

test('manual speech survives a quiet suffix with its performance intact', () => {
  assert.deepEqual(parsePerformance('[ACTION:a]你好[STAY_QUIET]', create().life, false),
    { actions: [{ intent: 'a' }], quiet: false, text: '你好' });
});

test('life greetings support old books and local fallback', () => {
  installDialogues({ startup_greeting: ['旧问候'], life_morning: ['早喵'] });
  const sample = () => new LifeRhythm(pickLifeLine).sample(create().life,
    { now: 0, date: day, previous: 0, idleMs: 0, category: 'other' }).line;
  assert.equal(sample(), '早喵');
  assert.equal(pickLifeLine('back'), '旧问候');
  installDialogues(null);
  assert.equal(sample(), localLine('p', 'morning'));
});

test('two actors using the same preset keep separate poke windows and grudges', () => {
  const main = create(), companion = create();
  assert.deepEqual([0,1,2].map(t => poke(companion, t)), [undefined, 'warn', 'angry']);
  assert.equal(main.snapshot(3, ctx).mood, 'calm');
  assert.equal(poke(main, 3), undefined);
  assert.equal(companion.snapshot(3, ctx).mood, 'angry');
});
