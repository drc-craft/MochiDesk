import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { BehaviorDirector, sleeping, weights, daily, relativeY } from '../src/features/interaction/behaviorDirector.ts';
import { poseMenu } from '../src/features/skin/poseMenu.ts';
import { perchOffset } from '../src/features/stage/previewAnchor.ts';

test('窗沿按实际动作对齐臀部或脚底，其他停靠模式不偏移', () => {
  for (const key of ['window_sit_kick', 'dock_sit', 'static_dock_sit']) {
    assert.equal(perchOffset('window_top', key, 400), 0);
  }
  for (const key of ['idle_happy', 'tsundere_half_forgive', 'tantrum_sit_thump', 'svg']) {
    assert.equal(perchOffset('window_top', key, 400) + 400 * .92, 400 * .79);
    for (const mode of ['free', 'edge_left', 'edge_right', 'taskbar']) {
      assert.equal(perchOffset(mode, key, 400), 0);
    }
  }
});

const root = new URL('../skins/deepseek_whale/', import.meta.url);
const skin = JSON.parse(readFileSync(new URL('skin.json', root)));
const signals = { foreground: 'other', idleMs: 0, audio: false, dragging: false,
  thinking: false, privacy: false, busy: false };
const step = (model, ms, overrides = {}) => model.step(ms, 720, {...signals, ...overrides});

test('22 个基础动作及可选散步动作均有中文标签、独立视频及掩码，菜单覆盖所有可见动作', () => {
  assert.equal(Object.keys(skin.poses).filter(k => k !== 'walk_move').length, 22);
  const menu = new Set(poseMenu(skin).map(item => item.key));
  for (const [key, pose] of Object.entries(skin.poses)) {
    assert.match(pose.label, key === 'walk_move' ? /\p{Script=Han}/u : /^\p{Extended_Pictographic}.*\p{Script=Han}/u, key);
    assert.equal(menu.has(key), pose.menuVisible !== false);
    assert.equal(pose.video, 'anims/' + key + '.webm');
    assert.equal(pose.hitmask, 'hitmasks/' + key + '_hitmask.png');
    for (const file of [pose.video, pose.hitmask]) {
      const stat = statSync(new URL(file, root));
      assert.ok(stat.isFile() && stat.size > 0, file);
    }
  }
  for (const key of ['bow_503_kneel','busy_overload','whip_gyro_spin','big_rice_feast']) assert.ok(menu.has(key));
  assert.equal(skin.poses.bottom_edge_peek.anchor, 'bottom_edge');
  assert.equal(skin.poses.edge_peek.anchor, 'left_edge');
  for (const key of Object.values(skin.fallbacks)) assert.ok(skin.poses[key], key);
});

test('旧槽位精确映射，L3 菜单包含全部四种特殊反馈', () => {
  const expected = {
    idle_happy: 'idle_playful touch_happy star_eyes hold_face_star open_arms wave_hello wave_hello_hd',
    big_rice_feast: 'eat_rice',
    float_tube_chill: 'pose_drink_boba drink_boba',
    window_sit_kick: 'dock_sit static_dock_sit',
    tantrum_sit_thump: 'pose_angry_tantrum pose_angry_hiss touch_angry angry_pout',
    tail_hug_shy_sit: 'touch_warn static_touch_warn shy',
    tsundere_half_forgive: 'proud_hips sweet_reject',
    bow_503_kneel: 'sad_cry',
    busy_overload: 'state_overload cook_overload dizzy_overload',
    bottom_edge_peek: 'peek_bottom',
    edge_peek: 'pose_edge_peek dock_peek_left',
  };
  for (const [target, slots] of Object.entries(expected)) {
    for (const slot of slots.split(' ')) assert.equal(skin.fallbacks[slot],target,slot);
  }
  const eggs = poseMenu(skin).filter(p => p.category === 'easter_egg').map(p => p.key);
  for (const k of ['bow_503_kneel','busy_overload','whip_gyro_spin','big_rice_feast']) assert.ok(eggs.includes(k));
});

test('掩码上下留白不参与分区，45% 属于舒服区', () => {
  const mask = new Uint8Array(100);
  mask[31] = mask[79] = 1;
  assert.equal(relativeY(mask, 10, .525, 0), .45);
  assert.equal(relativeY(null, 10, .6, .4), .4);
  const d = new BehaviorDirector();
  assert.equal(d.touch(0, .45), 'idle_happy');
  assert.equal(step(d,11999), 'idle_happy');
  assert.equal(step(d,12000), 'idle_calm');
  assert.equal(d.touch(13000,.451), 'tail_hug_shy_sit');
  assert.equal(step(d,21000), 'idle_calm');
});

function anger(d) {
  d.touch(0,.7);
  d.touch(4000,.7);
  assert.equal(d.touch(6000,.7), 'tantrum_sit_thump');
}

test('滑动窗口、18 秒怒气和两次摸头安抚', () => {
  const d = new BehaviorDirector();
  for (const t of [0,4000,6001]) assert.equal(d.touch(t,.8), 'tail_hug_shy_sit');
  assert.equal(d.touch(7000,.8), 'tantrum_sit_thump');
  assert.equal(step(d,24999),'tantrum_sit_thump');
  assert.equal(step(d,25000),'idle_calm');
  for (const again of [true,false]) {
    const model = new BehaviorDirector();
    anger(model);
    assert.equal(model.touch(7000,.3),'tsundere_half_forgive');
    assert.equal(step(model,15999),'tsundere_half_forgive');
    if (again) assert.equal(model.touch(15999,.2),'idle_happy');
    assert.equal(step(model,16000), again ? 'idle_happy' : 'idle_calm');
  }
});

test('生气后独立计数，5 秒内追加 5 戳才爆发', () => {
  for (const [roll,key,duration] of [[.1,'whip_gyro_spin',7000],[.9,'bow_503_kneel',8000]]) {
    const d = new BehaviorDirector(() => roll);
    anger(d);
    for (const t of [6100,8000,9000,10000,12000]) assert.equal(d.touch(t,.8),'tantrum_sit_thump');
    assert.equal(d.touch(13000,.8), key);
    assert.equal(step(d,13000+duration), 'idle_calm');
  }
});

test('睡眠跨午夜、唤醒和办公思考边界', () => {
  for (const minute of [1410,0,389]) {
    assert.equal(sleeping(149999,minute),false);
    assert.equal(sleeping(150000,minute),true);
  }
  for (const minute of [390,1409]) {
    assert.equal(sleeping(599999,minute),false);
    assert.equal(sleeping(600000,minute),true);
  }
  const d = new BehaviorDirector();
  for (const [idleMs,key] of [[34999,'work_focus'],[35000,'think_r1'],[90000,'think_r1'],
    [90001,'idle_calm'],[600000,'sleep_cushion']]) {
    assert.equal(step(d,idleMs,{idleMs,foreground:'office'}),key);
  }
  assert.equal(step(d,601000,{foreground:'office'}),'idle_calm');
  assert.equal(step(d,605000,{foreground:'browser'}),'idle_calm');
  assert.equal(step(d,606000,{busy:true}),'busy_overload');
  assert.equal(step(d,607000,{busy:true,thinking:true}),'think_r1');
  assert.equal(step(d,608000,{dragging:true,thinking:true}),'drag_lifted');
  assert.equal(step(d,609000,{feedback:'sad_cry'}),'bow_503_kneel');
  assert.equal(step(d,610000,{idleMs:600000}),'sleep_cushion');
  assert.equal(d.touch(610100,.8),'idle_happy');
  assert.equal(step(d,610100),'idle_happy');
  assert.equal(step(d,630001,{dock:'dock_sit'}),'dock_sit');
  assert.equal(step(d,700000,{dock:'dock_sit',foreground:'office'}),'dock_sit');
  assert.equal(step(d,700001),'idle_calm');
});

test('饭点和音频权重、闲置不挪窗与 2.5% 陀螺', () => {
  for (const [a,b] of [[690,795],[1050,1155],[1320,1395]]) {
    for (const minute of [a,b-1]) assert.ok(weights(minute,false).big_rice_feast > 20);
    for (const minute of [a-1,b]) assert.equal(weights(minute,false).big_rice_feast,1);
  }
  assert.ok(weights(720,true).music_chill > 4 * weights(720,false).music_chill);
  const counts = {};
  for (let i=0;i<1000;i++) {
    // Sweep the pool ticket independently of the branch selector.
    const draws = [(i+.5)/1000, ((i*137)%1000+.5)/1000, .5];
    const {key,ms} = daily(720,false,()=>draws.shift());
    counts[key] = (counts[key] ?? 0)+1;
    assert.ok(skin.poses[key]);
    const [min,max] = ({whip_gyro_spin:[6,6],think_r1:[12,12]})[key] ?? [15,25];
    assert.ok(ms>=min*1000 && ms<=max*1000);
  }
  assert.equal(counts.whip_gyro_spin,25);
  for (const key of ['edge_peek','bottom_edge_peek','screen_squish_peek']) assert.equal(counts[key],undefined);
  for (const key of Object.keys(weights(720,false))) assert.ok(counts[key]);
});

test('只在连续平静待机期间计时，打断后重新抽取间隔', () => {
  const d = new BehaviorDirector(()=>0);
  assert.equal(step(d,0),'idle_calm');
  assert.equal(step(d,39999),'idle_calm');
  assert.equal(step(d,40000),'whip_gyro_spin');
  assert.equal(step(d,46000),'idle_calm');
  d.touch(85000,.2);
  assert.equal(step(d,85500),'idle_happy');
  assert.equal(step(d,97000),'idle_calm');
  assert.equal(step(d,136999),'idle_calm');
  assert.equal(step(d,137000),'whip_gyro_spin');
});

test('贴屏每轮只出现一次，回神、入睡与打断', () => {
  const d = new BehaviorDirector(() => .5);
  assert.equal(step(d,120000,{idleMs:120000}), 'idle_peek');
  assert.equal(step(d,131999,{idleMs:131999}), 'idle_peek');
  assert.equal(step(d,132000,{idleMs:132000}), 'idle_calm');
  assert.equal(step(d,133000,{idleMs:133000}), 'idle_calm');
  assert.equal(step(d,134000), 'idle_calm');
  assert.equal(step(d,260000,{idleMs:126000}), 'idle_peek');
  assert.equal(step(d,261000), 'tail_hug_shy_sit');
  assert.equal(step(d,264000), 'idle_calm');
  assert.equal(step(d,265000,{dizzy:true}), 'whip_gyro_spin');
  assert.equal(step(d,266000,{deepSleep:true}), 'sleep_cushion');
  for (const dock of ['dock_sit','peek_bottom','dock_peek_left']) {
    assert.equal(step(d,270000,{dock,idleMs:500000,audio:true}),dock);
    assert.equal(step(d,270001,{dock,dragging:true}),'drag_lifted');
  }
});

test('显式热区反馈独立于旧高度分区，连续戳击后仍能安抚', () => {
  const d = new BehaviorDirector();
  assert.equal(d.touch(0, false), 'tail_hug_shy_sit');
  d.touch(100, false);
  assert.equal(d.touch(200, false), 'tantrum_sit_thump');
  assert.equal(d.touch(300, true), 'tsundere_half_forgive');
  assert.equal(d.touch(400, true), 'idle_happy');
});
