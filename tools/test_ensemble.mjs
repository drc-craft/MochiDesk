import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { visibleExtensions } from '../src/features/interaction/menuGeometry.ts';
import { eventTarget } from '../src/services/actorRouting.ts';

const require = createRequire(import.meta.url);
function load(path, modules, win = {}) {
  const source = readFileSync(new URL('../src/features/' + path, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,
  }});
  const exports = {};
  new Function('require','exports','window',outputText)(
    id => id.startsWith('react') ? require(id) : modules[id] ?? {}, exports,win);
  return exports;
}

test('extension menu renders exactly the enabled shortcuts, including both watch actions', () => {
  for (let mask=0; mask<16; mask++) {
    const stage = visibleExtensions({
      stage: { watch:true, capture:true, alarm:true, rhythm:true },
      watchEnabled:!!(mask&1), captureEnabled:!!(mask&2), alarmReportEnabled:!!(mask&4),
      musicDanceEnabled:!!(mask&8), musicMode:'auto',
    });
    const { ContextMenu } = load('interaction/ContextMenu.tsx',{
      '../../services/windows': {windowLabel:()=> 'menu'},
      './useDraggableMenu': {useDraggableMenu:()=>({})},
      './MenuIcon': {MenuIcon:()=>null},
    });
    const menu = {stage,music:true,frame:{area:{size:{height:900}},scale:1}};
    const html = renderToStaticMarkup(createElement(ContextMenu,{menu}));
    for (const text of ['凑过来看一眼','锁定窗口陪看']) assert.equal(html.includes(text),!!(mask&1));
    assert.equal(html.includes('框选截屏'),!!(mask&2));
    assert.equal(html.includes('快捷提醒'),!!(mask&4));
    assert.equal(html.includes('听歌联动'),!!(mask&8));
    assert.ok(!html.includes('未开启'));
    assert.ok(html.includes('同台伴宠'));
  }
});

test('extension rows disable menu preferences without erasing them or listing the bridge', () => {
  const { ExtensionCenter } = load('hub/HubNavigation.tsx', { './HubIcon': { HubIcon: () => null } });
  for (const enabled of [false, true]) {
    const app = {
      stage: { watch:true, capture:true, alarm:true, rhythm:true },
      musicDanceEnabled:enabled, musicMode:'auto', screenWatch:{enabled},
      captureEnabled:enabled, alarmReportEnabled:enabled,
    };
    const html = renderToStaticMarkup(createElement(ExtensionCenter, { app }));
    assert.equal(html.match(/<article/g)?.length, 4);
    assert.equal(html.match(/显示在右键菜单"/g)?.length, 4);
    assert.equal(html.match(/ disabled=/g)?.length ?? 0, enabled ? 0 : 4);
    assert.equal(html.match(/ checked=/g)?.length ?? 0, enabled ? 8 : 0);
    assert.ok(!html.includes('MochiBridge'));
  }
});

test('cast menu gates theatre on a second actor and caps summoning at four', () => {
  const {CastMenu} = load('interaction/CastMenu.tsx',{'../../services/windows':{windowLabel:()=> 'menu'}});
  for (const n of [1,2,3,4]) {
    const actors = Array.from({length:n},(_,i)=>({label:i?'pet-'+(i+1):'main',id:'a'}));
    const html=renderToStaticMarkup(createElement(CastMenu,{actors,skins:[['a','团子']],page:'cast'}));
    assert.equal(html.includes('来段小剧场'),n>1);
    assert.equal(html.includes('全部遣返'),n>1);
    assert.equal(html.includes(' disabled='),n===4);
  }
  assert.equal(eventTarget('pet-2','theatre-audio'),null);
  assert.equal(eventTarget('pet-2','ensemble-line'),'pet-2');
  assert.equal(eventTarget('pet-2','theatre-stop'),'pet-2');
});

test('theatre speech waits for playback, skips overlaps and ignores cancelled synthesis',async () => {
  const requests=[], spoken=[];
  let finish;
  const {ttsPlayer:p} = load('audio/ttsPlayer.ts',{
    '../../services/commands': { CMD:{},invoke:(_,args)=>new Promise(resolve=>requests.push({args,resolve})) },
    './localSpeech': { playSpeech:({text})=>new Promise(resolve=>{spoken.push(text);finish=resolve;}) },
  },{setTimeout,clearTimeout});
  p.configure({enabled:true});
  const first=p.theatre('甲','skin-voice');
  await p.theatre('冲突','');
  assert.equal(requests.length,1);
  assert.equal(requests[0].args.theatreVoice,'skin-voice');
  requests[0].resolve({text:'甲'});
  await Promise.resolve();
  assert.ok(p.busy());
  finish();
  await first;
  const second=p.theatre('乙','');
  assert.equal(requests[1].args.theatreVoice,'');
  p.stopTheatre();
  await second;
  requests[1].resolve({text:'乙'});
  await Promise.resolve();
  assert.deepEqual(spoken,['甲']);
  assert.ok(!p.busy());
});
