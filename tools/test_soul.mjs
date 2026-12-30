import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { exportCharacterCard, readCharacterCard, cardDraft, parseCharacterCard } from '../src/features/hub/characterCard.ts';
import { validateDraft, overrides } from '../src/features/hub/lifeDraft.ts';
import { coreIntents, lifePrompt, parsePerformance } from '../src/features/interaction/lifePrompt.ts';
import { LifeRhythm } from '../src/features/interaction/lifeRhythm.ts';
import { offlineReply } from '../src/features/interaction/offlineReply.ts';
import { installDialogues, pickDialogue } from '../src/features/skin/dialogues.ts';

const load = name => JSON.parse(readFileSync(new URL('../skins/deepseek_whale/' + name + '.json', import.meta.url)));
const whale = load('life'), skin = load('skin'), book = load('dialogues');
const state = { mood: 'calm', period: 'morning', foreground: 'other' };

test('whale keeps all preset ids, legal actions and complete dialogue pools', () => {
  assert.equal(validateDraft(whale), undefined);
  assert.deepEqual(Object.keys(whale.presets).sort(), ['aloof','classic','focus','relaxed']);
  assert.equal(whale.active_preset, 'classic');
  for (const preset of Object.values(whale.presets)) {
    assert.equal(preset.example_dialogues.length, 8);
    assert.ok(preset.touch_lines.tail);
  }
  assert.equal(whale.codex.length, 10);
  assert.equal(whale.lorebook.length, 3);
  assert.equal(whale.routines.length, 3);
  for (const pool of Object.values(whale.intents))
    for (const id of pool.pose_ids) assert.ok(skin.poses[id], id);
  for (const [key, lines] of Object.entries(book)) {
    assert.ok(lines.length >= 2 && lines.every(line => typeof line === 'string' && line.trim()), key);
    if (key.startsWith('pose_touch:')) assert.ok(skin.poses[key.slice(11)]);
  }
});

test('eight performance categories, full response allowlist, ordered case-insensitive codex recall', () => {
  const keys = coreIntents(whale).map(([key]) => key);
  assert.equal(new Set(keys).size, 8);
  assert.ok(!keys.includes('whip_gyro_spin'));
  assert.equal(parsePerformance('[ACTION:whip_gyro_spin]', whale).actions.length, 1);
  assert.deepEqual(parsePerformance('[ACTION:sleep:think_r1]', whale).actions, []);
  const life = structuredClone(whale);
  const note = text => lifePrompt(life, state, true, undefined, undefined, text);
  const empty = note();
  assert.equal(note('unrelated'), empty);
  life.codex[0].enabled = false;
  const result = note('米饭 R1\n尾巴 BUG');
  assert.ok(result.includes('仅自然融入，不要背诵设定'));
  for (const [i, e] of life.codex.entries()) assert.equal(result.includes(e.content), i === 1 || i === 2);
  assert.ok(note('r1').includes(life.codex[1].content));
  delete life.codex;
  assert.equal(note('r1'), empty);
});

const data = {
  name: '鲸', description: '🐳'.repeat(2300), personality: '嘴硬', scenario: '同桌',
  mes_example: '<START>\r\n{{user}}: 早\r\n{{char}}：早呀\n还困吗\n<START>\n{{user}}: 晚安\n{{char}}: 好梦',
  character_book: { entries: [{ keys: ['饭', '饿'], content: '留一碗', enabled: false }] },
};
const card = version => ({ spec: 'chara_card_v' + version, data });
function chunk(type, key, value, compressed = false) {
  let text = Buffer.from(Buffer.from(JSON.stringify(value)).toString('base64'));
  if (compressed) text = deflateSync(text);
  const block = Buffer.concat([Buffer.from(key + '\0'), type === 'iTXt' ? Buffer.from([+compressed,0,0,0]) : Buffer.alloc(0), text]);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(block.length);
  return Buffer.concat([len, Buffer.from(type), block, Buffer.alloc(4)]);
}
const png = (...chunks) => new Blob([Buffer.from([137,80,78,71,13,10,26,10]), ...chunks]);
for (const [v, key] of [[2,'chara'], [3,'ccv3']]) {
  test('Tavern V' + v + ' JSON, tEXt, iTXt and compressed iTXt retain Unicode', async () => {
    const expected = await readCharacterCard(new Blob([JSON.stringify(card(v))]));
    assert.equal(expected.preset.name, '鲸');
    assert.equal([...expected.preset.persona_prompt].length, 2000);
    assert.match(expected.preset.persona_prompt, /嘴硬\n同桌$/);
    assert.deepEqual(expected.preset.example_dialogues, [{user:'早',assistant:'早呀\n还困吗'}, {user:'晚安',assistant:'好梦'}]);
    assert.equal(expected.codex[0].enabled, false);
    for (const [type, compressed] of [['tEXt',false],['iTXt',false],['iTXt',true]])
      assert.deepEqual(await readCharacterCard(png(chunk(type,key,card(v),compressed))), expected);
  });
}

test('desktop dialogue cleanup preserves speaker boundaries in PNG and JSON', async () => {
  const data = {
    name: '团子', description: '[System note: narration]\n{{char}}在等<USER>。[OOC: stop]',
    mes_example: '<START>\n<USER>: <BOT>？\n<BOT>: {{user}}来啦[OOC: off]\n{{user}}: {{char}}！\n{{char}}: <USER>好',
    character_book: { entries: [{keys:['晚饭'], content:'{{char}}给{{user}}留了饭。'}] },
  };
  for (const file of [png(chunk('tEXt','chara',{data})), new Blob([JSON.stringify({data})])]) {
    const card = await readCharacterCard(file);
    assert.equal(card.preset.persona_prompt, '团子在等你。');
    assert.deepEqual(card.preset.example_dialogues, [
      {user:'团子？',assistant:'你来啦'}, {user:'团子！',assistant:'你好'},
    ]);
    assert.equal(card.codex[0].content, '团子给你留了饭。');
  }
  assert.equal(parseCharacterCard({ description:'<BOT>想念{{user}}' }).preset.persona_prompt, '我想念你');
});

test('V2 export includes only selected personality, examples, behavior and shared book', async () => {
  const life = { ...whale, active_preset:'aloof' };
  const p = life.presets.aloof;
  const card = exportCharacterCard(life);
  assert.equal(card.spec, 'chara_card_v2');
  assert.equal(card.data.extensions.mochidesk.angry_hits, p.angry_hits);
  assert.equal(card.data.extensions.mochidesk.touch_lines, p.touch_lines);
  assert.ok(!JSON.stringify(card).includes(life.presets.classic.persona_prompt));
  const result = await readCharacterCard(new Blob([JSON.stringify(card)]));
  assert.deepEqual(result.preset, p);
  assert.deepEqual(result.codex.map(e => e.suggest), life.codex.map(e => e.suggest));
  assert.deepEqual(result.preset.example_dialogues, p.example_dialogues);
  assert.deepEqual(result.codex.map(e => e.content), life.codex.map(e => e.content));
  const note = lifePrompt(life, state, true);
  assert.ok(!note.includes(p.persona_prompt));
  assert.match(note, /角色真实对话范例.*不照抄原句/);
});

test('prefer ccv3, reject malformed files, standalone books never rename the preset or edit actions', async () => {
  const dual = png(chunk('tEXt','chara',card(2)), chunk('iTXt','ccv3',{...card(3),data:{...data,name:'三'}}));
  assert.equal((await readCharacterCard(dual)).preset.name, '三');
  await assert.rejects(readCharacterCard(png(Buffer.alloc(12))));
  await assert.rejects(readCharacterCard(new Blob(['{"name":"bad"}'])));
  const entries = Array(45).fill({ keys: Array(13).fill('x'.repeat(40)), content: '饭'.repeat(420) });
  const result = parseCharacterCard({ name:'独立书', description:'摘要', entries });
  const draft = { ...whale, ...cardDraft(whale, result) };
  assert.equal(validateDraft(draft), undefined);
  assert.equal(draft.codex.length, 40);
  assert.deepEqual(overrides(whale, draft), { codex: draft.codex });
  assert.equal(draft.intents, whale.intents);
  assert.equal(draft.reactions, whale.reactions);
  assert.equal(draft.presets.classic.name, whale.presets.classic.name);
  draft.codex[0].suggest = { intent:'sleep',pose_id:'missing' };
  assert.ok(validateDraft(draft));
});

test('pose touch wins on ordinary contact, never overrides angry responses', () => {
  installDialogues(book);
  for (const key of ['big_rice_feast','sleep_cushion','music_chill','screen_squish_peek','float_tube_chill','think_r1']) {
    for (const category of ['poke_body','touch_head','pet_rub'])
      assert.ok(book['pose_touch:' + key].includes(pickDialogue(category, undefined, '普通', key)));
    assert.ok(book.touch_angry.includes(pickDialogue('touch_angry', undefined, undefined, key)));
  }
  assert.ok(book.poke_body.includes(pickDialogue('poke_body', undefined, undefined, 'idle_calm')));
  installDialogues(null);
});

test('daily cooldown respects 35–90s endpoints and long waits, samples without adjacent repeats', () => {
  for (const [random, wait, first] of [[0,45,35000],[1,45,90000],[.5,180,180000]]) {
    const life = structuredClone(whale);
    Object.assign(life.presets.classic, { idle_wait_seconds:wait, greeting_enabled:false });
    life.intents.walk_move = {pose_ids:['walk_move']};
    const rhythm = new LifeRhythm();
    const sample = now => rhythm.sample(life, {now, date:new Date(2026,1,3,9), category:'other',idleMs:0}, () => random);
    for (let t=0;t<first;t+=1000) assert.deepEqual(sample(t), {});
    const pose = sample(first).action.pose_id;
    if (random === 1) assert.equal(pose, 'walk_move');
    rhythm.videoReady(pose, 3, first, true);
    const end = first + (random < .5 ? 3000 : 6000);
    assert.equal(sample(end-1).action.pose_id, pose);
    assert.deepEqual(sample(end), {});
    for (let t=end+1000;t<first*2;t+=1000) assert.deepEqual(sample(t), {});
    assert.notEqual(sample(first*2).action.pose_id, pose);
  }
});

test('offline reply uses local intent, mood and four voices', () => {
  for (const text of ['早安','晚安','好累','饿','摸鱼','代码','BUG','可爱','戳','听歌','嗨']) {
    const voices = Object.keys(whale.presets).map(id => offlineReply(text,id));
    assert.equal(new Set(voices.map(r => r.text)).size, 4);
    assert.ok(voices.every(r => r.intents.some(k => whale.intents[k])));
    assert.equal(offlineReply(text,'classic','angry').sprite, 'touch_angry');
  }
});
