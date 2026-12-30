import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { poseMenu } from '../src/features/skin/poseMenu.ts';
import { hitZone, legacyHappyZone, legacyTouchZone, mediaPoint, resolveZones } from '../src/features/skin/zones.ts';
import { installDialogues, pickDialogue } from '../src/features/skin/dialogues.ts';
import { directorPose, supportsDirector, dockPose, flipWalk, resolvePose } from '../src/features/skin/resolvePose.ts';

const classic = JSON.parse(readFileSync(new URL('../skins/gemini_classic/skin.json', import.meta.url)));
const tiny = {
  defaultPose: 'idle_calm',
  poses: { idle_calm: {}, idle_playful: {}, work_notebook: {}, sleepy_yawn: {}, touch_warn: {} },
  fallbacks: { thinking: 'work_notebook', music_groove: 'idle_playful', sleep: 'sleepy_yawn' },
};
const none = new Set();

test('经典皮肤覆盖全部状态，保留动作别名与静态回退', () => {
  const types = readFileSync(new URL('../src/types/pet.ts', import.meta.url), 'utf8');
  const union = types.split('export type PetStateKey =')[1].split(';')[0];
  for (const [, key] of union.matchAll(/'([a-z_]+)'/g)) {
    assert.ok(classic.poses[key] || classic.fallbacks[key], key);
    assert.ok(resolvePose(classic, key, none));
  }
  assert.equal(resolvePose(classic, 'pose_music_drums', none), 'music_groove');
  assert.equal(resolvePose(classic, 'wave_hello_hd', none), classic.poses.wave_hello ? 'wave_hello' : 'idle_playful');
  assert.equal(resolvePose(classic, 'privacy_cover', new Set(['privacy_cover'])), 'static_privacy_cover');
});

test('精简皮肤仅使用本包动作', () => {
  assert.equal(resolvePose(tiny, 'music_groove', none), 'idle_playful');
  assert.equal(resolvePose(tiny, 'pose_music_drums', none), 'idle_playful');
  assert.equal(resolvePose(tiny, 'pose_sleep_hug_tail', none), 'sleepy_yawn');
  assert.equal(resolvePose(tiny, 'pose_work_laptop', none), 'work_notebook');
  assert.equal(resolvePose(tiny, 'privacy_cover', none), 'idle_calm');
  assert.equal(resolvePose(tiny, 'touch_warn', none), 'touch_warn');
});

test('循环回退和损坏的默认动作可终止', () => {
  const cycle = { ...tiny, fallbacks: { a: 'b', b: 'a', default: 'a' } };
  assert.equal(resolvePose(cycle, 'a', none), 'idle_calm');
  assert.equal(resolvePose(cycle, 'b', new Set(['idle_calm'])), null);
});

test('极简清单可省略回退、主题与动作元数据', () => {
  const skin = { id: 'tiny', defaultPose: 'hello-world_2', poses: { 'hello-world_2': { kind: 'static', image: 'a.png' } } };
  assert.equal(resolvePose(skin, 'idle_stand', none), 'hello-world_2');
  assert.deepEqual(poseMenu(skin), [{ key: 'hello-world_2', label: 'Hello World 2' }]);
});

test('预览只列可见实体动作，角色主题和锚点独立', () => {
  const whale = JSON.parse(readFileSync(new URL('../skins/deepseek_whale/skin.json', import.meta.url)));
  const items = poseMenu(whale);
  const visible = Object.keys(whale.poses).filter(key => whale.poses[key].menuVisible !== false);
  assert.deepEqual(items.map(item => item.key).sort(), visible.sort());
  assert.deepEqual(poseMenu(whale, new Set(['think_r1'])), items.filter(item => item.key !== 'think_r1'));
  for (const [key, label, category, level] of [
    ['tantrum_sit_thump', '💢 坐地生闷气', 'core', 'L1'],
    ['bow_503_kneel', '🙇‍♀️ 503 繁忙致歉', 'easter_egg', 'L3'],
    ['float_tube_chill', '🛟 泳圈摸鱼汽水', 'signature', 'L2'],
    ['squat_whale_spout', '🐳 团子蹲喷水花', 'signature', 'L2'],
  ]) {
    assert.equal(items.find(item => item.key === key)?.label, label);
    assert.equal(whale.poses[key].category, category);
    assert.ok(whale.poses[key].tags.includes(level));
    if (level !== 'L1') assert.ok(whale.poses[key].tags.includes(category));
  }
  assert.equal(items[0].key, 'idle_calm');
  assert.equal(items.find(item => item.key === 'think_r1').label, '💡 R1 深度思考');
  assert.equal(whale.poses.edge_peek.anchor, 'left_edge');
  assert.equal(whale.theme.cursor, 'water_bubble');
  assert.equal(classic.theme.cursor, 'cat_paw');
  for (const skin of [classic, whale]) {
    for (const { key, label } of poseMenu(skin)) {
      assert.ok(skin.poses[key]?.label === label);
      assert.ok(!key.startsWith('static_') && key !== 'drag_lifted');
      assert.equal(resolvePose(skin, key, none), key);
    }
  }
});

import { bodyBounds, placeMenu } from '../src/features/interaction/menuGeometry.ts';
import { hubStyle, defaults, presets, parseTheme } from '../src/features/hub/hubTheme.ts';

test('550px 舞台忽略透明留白并紧贴角色左右实体边缘', () => {
  const mask = new Uint8Array(256 * 256);
  mask[100 * 256 + 64] = mask[210 * 256 + 191] = 1;
  const bounds = bodyBounds(mask, 256, 550);
  assert.deepEqual(bounds, { left: 137.5, right: 412.5 });
  const frame = {
    ...bounds, origin: { x: 200, y: 0 }, scale: 1, y: 250,
    area: { position: { x: 0, y: 0 }, size: { width: 1920, height: 1040 } },
  };
  assert.equal(placeMenu(frame, 300).x, 623);
  frame.origin.x = 1370;
  assert.equal(placeMenu(frame, 300).x, 1304);
  assert.deepEqual(bodyBounds(null, 256, 200), { left: 50, right: 150 });
});

test('负坐标副屏和 150% DPI 下拖动偏移记忆与工作区夹紧', () => {
  const frame = {
    origin: { x: -900, y: 150 }, scale: 1.5, y: 180, left: 80, right: 180,
    area: { position: { x: -1920, y: -40 }, size: { width: 1920, height: 1040 } },
  };
  assert.deepEqual(placeMenu(frame, 300, { x: 100, y: -40 }),
    { x: -750, y: 90, width: 291, height: 450 });
  assert.deepEqual(placeMenu(frame, 300, { x: 900, y: 900 }),
    { x: -291, y: 550, width: 291, height: 450 });
  assert.deepEqual(placeMenu(frame, 800, { x: -900, y: -900 }),
    { x: -1920, y: -40, width: 291, height: 1040 });
});

test('主题默认跟随、预设明暗、自定义对比色和内置徽标', () => {
  assert.equal(hubStyle(undefined, '#38bdf8')['--hub-accent'], '#38bdf8');
  assert.ok(Object.keys(presets).length >= 8);
  assert.equal(hubStyle({ ...defaults, mode: 'preset', preset: 'cream' }).colorScheme, 'light');
  for (const [accent, ink] of [['#ffffff', '#000'], ['#000000', '#fff']]) {
    assert.equal(hubStyle({ ...defaults, mode: 'custom', accent })['--hub-on-accent'], ink);
  }
  assert.equal(classic.theme.badgeIcon, 'cat_paw');
  const whale = JSON.parse(readFileSync(new URL('../skins/deepseek_whale/skin.json', import.meta.url)));
  assert.equal(whale.theme.badgeIcon, 'whale_water');
});

test('实际停靠按能力解析，右侧优先独立素材，失败回退到左侧镜像', () => {
  const whale = JSON.parse(readFileSync(new URL('../skins/deepseek_whale/skin.json', import.meta.url)));
  for (const [pack, seat, bottom] of [[whale, 'window_sit_kick', 'bottom_edge_peek'], [classic, 'static_dock_sit', 'peek_bottom']]) {
    assert.equal(dockPose(pack, 'window_top', none).key, seat);
    assert.equal(dockPose(pack, 'taskbar', none).key, bottom);
    assert.equal(dockPose(pack, 'free', none), null);
    assert.deepEqual(dockPose(pack, 'edge_left', none), {key:'edge_peek', anchor:'left_edge', flip:false});
    assert.deepEqual(dockPose(pack, 'edge_right', none), {key:'edge_peek', anchor:'right_edge', flip:true});
  }
  whale.poses.custom_right = { anchor: 'right_edge' };
  assert.deepEqual(dockPose(whale, 'edge_right', none), {key:'custom_right', anchor:'right_edge', flip:false});
  assert.equal(dockPose(whale, 'edge_right', new Set(['custom_right'])).flip, true);
  assert.equal(dockPose(tiny, 'edge_right', none), null);
});

test('window_sit 槽位保持窗沿高度，居中时清空本帧边缘偏移', async () => {
  const { previewShift, perchOffset } = await import('../src/features/stage/previewAnchor.ts');
  assert.equal(dockPose({poses:{window_sit:{}}}, 'window_top', none).key, 'window_sit');
  assert.equal(perchOffset('window_top', 'window_sit', 300), 0);
  const cleared = [];
  const frame = {dataset:{anchor:'center'}, style:{removeProperty: key => cleared.push(key)}};
  assert.deepEqual(previewShift(frame, {}, 300), {x:0, y:0});
  assert.deepEqual(cleared, ['--preview-x', '--preview-y']);
});

test('不对称掩码镜像后使用左留白对齐右边缘', async () => {
  const { previewShift } = await import('../src/features/stage/previewAnchor.ts');
  const data = new Uint8ClampedArray(256 * 256 * 4);
  for (const x of [17, 202]) data[(128 * 256 + x) * 4 + 3] = 255;
  const ctx = {drawImage() {}, getImageData: () => ({data})};
  const mask = { naturalWidth: 256, naturalHeight: 256 };
  const stage = {dataset: {anchor:'left_edge'}, style: {setProperty() {}}};
  const old = globalThis.document;
  try {
    globalThis.document = {createElement: () => ({getContext: () => ctx})};
    assert.equal(previewShift(stage,mask,512).x,-34);
    stage.dataset.anchor = 'right_edge';
    assert.equal(previewShift(stage,mask,512,true).x,34);
    assert.equal(previewShift(stage,mask,512,false).x,106);
  } finally {
    if (old) globalThis.document = old;
    else delete globalThis.document;
  }
});

test('热区按键继承、覆盖和禁用，非法覆盖不遮蔽默认值', () => {
  const head = [0, 0, 1, .4], tail = [.6, .5, 1, 1];
  const skin = {
    interaction: { zones: { head, tail, belly: [0, .4, 1, 1] } },
    poses: { a: {}, b: { zones: { head: [0, 0, .3, .3], tail: null, belly: [0, .4, 1, 2] } } },
  };
  assert.equal(hitZone(resolveZones(skin, 'a'), .8, .8, false), 'tail');
  const zones = resolveZones(skin, 'b');
  assert.equal(hitZone(zones, .8, .8, false), 'belly');
  assert.equal(hitZone(zones, .8, .2, false), 'body');
  assert.equal(hitZone(zones, .8, .2, true), 'head');
  assert.equal(hitZone(zones, .3, .3, false), 'head');
  assert.equal(hitZone({ head: null }, .1, .1, false), 'body');
});

test('重叠热区优先级和无配置回退', () => {
  const rect = [0, 0, 1, 1];
  const zones = { belly: rect, head: rect, tail: rect, special: rect };
  for (const key of ['special', 'tail', 'head', 'belly']) {
    assert.equal(hitZone(zones, .5, .5, false), key);
    zones[key] = null;
  }
  for (const skin of [{ ...classic, interaction: undefined }, tiny, { poses: { a: { zones: { head: [0, 0, 0, 1] } } } }]) {
    assert.equal(hitZone(resolveZones(skin, 'a'), .2, .2, false), undefined);
  }
});

test('按实际媒体矩形消除 CSS 偏移、缩放及上下或左右留白', () => {
  const box = { left: -30, top: 80, width: 400, height: 400 };
  assert.deepEqual(mediaPoint(box, 800, 400, 70, 380), { x: .25, y: .5 });
  assert.deepEqual(mediaPoint(box, 400, 800, 120, 280), { x: .25, y: .5 });
});

test('特殊台词优先，缺省回退本皮肤摸头台词', () => {
  installDialogues({ touch_special: ['special'], touch_head: ['head'] });
  assert.equal(pickDialogue('touch_special'), 'special');
  installDialogues({ touch_head: ['head'] });
  assert.equal(pickDialogue('touch_special'), 'head');
  installDialogues(null);
});

test('导演按反馈能力选择，支持自定义动作名和旧探头别名', () => {
  const whale = JSON.parse(readFileSync(new URL('../skins/deepseek_whale/skin.json', import.meta.url)));
  assert.equal(supportsDirector(classic), false);
  assert.equal(supportsDirector(whale), true);
  assert.equal(directorPose(whale, 'idle_peek'), 'screen_squish_peek');
  const skin = { defaultPose: 'base', poses: { base: {}, a: {}, b: {}, c: {}, d: {}, e: {} },
    fallbacks: { touch_happy: 'a', touch_warn: 'b', touch_angry: 'c', proud_hips: 'd', idle_peek: 'e' } };
  assert.equal(supportsDirector(skin), true);
  assert.equal(directorPose(skin, 'idle_peek'), 'e');
  assert.equal(directorPose(skin, 'tail_hug_shy_sit'), 'b');
  delete skin.fallbacks.touch_warn;
  assert.equal(supportsDirector(skin), false);
});

test('旧姿态沿用 poses_meta 头部高度、尾部矩形与缺省阈值', () => {
  const meta = { headZoneY: .25, tailZone: [.7, .4, .9, .6] };
  assert.equal(legacyHappyZone(.5, .3, false, meta), false);
  assert.equal(legacyHappyZone(.5, .3, false, null), true);
  assert.equal(legacyHappyZone(.2, .5, true, meta), true);
  assert.equal(legacyHappyZone(.2, .5, false, meta), false);
  assert.equal(legacyTouchZone(.5, .6, false, null), 'belly');
  assert.equal(legacyTouchZone(.7, .6, false, null), 'tail');
  assert.equal(legacyTouchZone(.5, .85, false, null), 'body');
  assert.equal(legacyHappyZone(.7, .7, false, null), true);
});

test('theme workshop validates legacy defaults, round trip, scale and local-only background', () => {
  const t = parseTheme({ mode: 'preset', preset: 'mist', density: 'compact', fontScale: 120 });
  assert.equal(t.blur, 8);
  assert.deepEqual(parseTheme(JSON.parse(JSON.stringify(t))), t);
  assert.equal(hubStyle(t).colorScheme, 'light');
  assert.equal(hubStyle(t)['--hub-font'], 1.2);
  for (const bad of [{ background: 'https://example.org/a.jpg' }, { fontScale: 250 }, { apiKey: 'x' },
    { density: 'invalid' }, { accent: 'red' }, { background: 'data:image/svg+xml,abc' }]) {
    assert.throws(() => parseTheme({ ...t, ...bad }));
  }
});

import { downloadJson, exportJson, readJson } from '../src/features/hub/jsonFiles.ts';
test('JSON file helpers remove credential fields and reject malformed documents', async () => {
  const data = exportJson({ apiKey: 'secret', nested: { api_key: 'secret', id: 'safe' } });
  assert.ok(!data.includes('secret'));
  assert.deepEqual(await readJson(new File([data], 'theme.json')), { nested: { id: 'safe' } });
  await assert.rejects(readJson(new File(['{'], 'broken.json')), /JSON/);
});

test('desktop JSON export reports the actual path or write error and strips credentials before IPC', async () => {
  const previous = { window: globalThis.window, isTauri: globalThis.isTauri };
  const calls = [], messages = [];
  const path = 'C:/Downloads/猫.life (1).json';
  try {
    globalThis.isTauri = true;
    globalThis.window = { __TAURI_INTERNALS__: { invoke(cmd, args) {
      calls.push([cmd, args.name, JSON.parse(args.data)]);
      if (calls.length === 2) throw Error('磁盘已满');
      return path;
    } } };
    for (const name of ['猫.life', 'MochiDesk.theme']) {
      await downloadJson(name, () => ({ nested: [{ 'API-Key': 'secret', apiKey: 'secret', id: 1 }] }),
        message => messages.push(message));
      assert.deepEqual(calls.at(-1), ['export_json_file', name, { nested: [{ id: 1 }] }]);
    }
    assert.equal(messages[0], '已导出至 ' + path);
    assert.match(messages[1], /导出失败.*磁盘已满/);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});

test('散步按原片朝向决定镜像，其他皮肤及回退动作沿用默认方向', () => {
  for (const left of [true, false]) {
    assert.equal(flipWalk('deepseek_whale', 'walk_move', left), !left);
    assert.equal(flipWalk('other', 'walk_move', left, { facing: 'left' }), !left);
    assert.equal(flipWalk('deepseek_whale', 'walk_move', left, { facing: 'right' }), left);
    assert.equal(flipWalk('deepseek_whale', 'walk_move', left, {}), !left);
    assert.equal(flipWalk('other', 'walk_move', left), left);
    assert.equal(flipWalk('deepseek_whale', 'idle_calm', left), left);
  }
});
