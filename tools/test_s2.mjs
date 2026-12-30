import { blocksTouch } from '../src/features/interaction/touchGuard.ts';
import { applyLifeTouch } from '../src/features/interaction/lifeTouch.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
import * as directorModule from '../src/features/interaction/lifeDirector.ts';
import * as memoryCare from '../src/features/interaction/memoryCare.ts';
import { LifeRhythm } from '../src/features/interaction/lifeRhythm.ts';
import { stagePlan } from '../src/features/interaction/stagePlan.ts';
import { offlineReply } from '../src/features/interaction/offlineReply.ts';
import { parsePerformance } from '../src/features/interaction/lifePrompt.ts';
import * as draftModule from '../src/features/hub/lifeDraft.ts';
import { changeField } from '../src/features/hub/lifeDraft.ts';
import { installDialogues, pickDialogue, pickLifeLine } from '../src/features/skin/dialogues.ts';

const require = createRequire(import.meta.url);
// Run the actual handlers with a controlled clock and minimal React hook host, without Tauri.
function mount(name, initial = [], extra = '', modules = {}) {
  modules = { './memoryCare': memoryCare, './usePtt': { usePtt: () => ({ handlers: {}, busy: false }) },
    '../audio/ttsPlayer': { ttsPlayer: { speak() {} } }, ...modules };
  const source = readFileSync(new URL('../src/features/' + name, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source + extra, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } });
  const state = [...initial], effects = [], timers = new Map(), events = {};
  let index = 0, time = 0, seq = 0;
  const hooks = {
    useState(value) {
      const id = index++;
      if (!(id in state)) state[id] = typeof value === 'function' ? value() : value;
      return [state[id], next => { state[id] = typeof next === 'function' ? next(state[id]) : next; }];
    },
    useRef: current => ({ current }), useCallback: fn => fn, useMemo: fn => fn(),
    useEffect: fn => effects.push(fn), useLayoutEffect(fn) { if (modules.layout) effects.push(fn); },
  };
  const win = {
    setInterval(fn) { events.interval = fn; return 1; },
    clearInterval() { delete events.interval; },
    setTimeout(fn, ms) { timers.set(++seq, { fn, at: time + ms }); return seq; },
    clearTimeout(id) { timers.delete(id); },
    addEventListener(name, fn) { events[name] = fn; },
    requestAnimationFrame() {},
  };
  function advance(ms) {
    const end = time + ms;
    for (;;) {
      const next = [...timers].sort((a,b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break;
      time = next[1].at;
      timers.delete(next[0]);
      next[1].fn();
    }
    time = end;
  }
  const exports = {};
  const load = id => id === 'react' ? hooks : id === 'react/jsx-runtime' ? require(id) : modules[id] ?? { EVT: {} };
  new Function('require','exports','window','Date','clearTimeout', outputText)(
    load, exports, win, class extends Date { static now() { return time; } }, win.clearTimeout);
  return { ...exports, state, effects, events, advance, render(props) {
    index = 0;
    return exports.default(props);
  } };
}

test('threshold edits move only the conflicting neighbor, including both limits', () => {
  const preset = { warn_hits: 2, angry_hits: 4 };
  for (const [key, value, warn_hits, angry_hits] of [
    ['warn_hits', 3, 3, 4], ['warn_hits', 4, 4, 5], ['warn_hits', 49, 49, 50],
    ['angry_hits', 2, 1, 2], ['angry_hits', 8, 2, 8],
  ]) assert.deepEqual(changeField(preset, key, value), { warn_hits, angry_hits });
  assert.deepEqual(changeField({ warn_hits: 9, angry_hits: 10 }, 'angry_hits', 5), { warn_hits: 4, angry_hits: 5 });
});

test('low seated poses use the catloaf bubble anchor', () => {
  const { useStageAsset } = mount('interaction/useStageAsset.ts', [], '', {
    '../../constants/sprites': { isActionPoseKey: () => false, LEFT_ALIGNED_KEYS: new Set() },
    '../skin/resolvePose': { resolvePose: (_, key) => key },
    '../skin/skinAssets': { describe: (_, key) => ({ key }) },
    '../skin/zones': { resolveZones: () => undefined },
  });
  for (const key of ['tantrum_sit_thump', 'tsundere_half_forgive', 'bubble_blow_sit', 'squat_whale_spout']) {
    const pack = { manifest: { poses: { [key]: {} } } };
    assert.equal(useStageAsset(pack, 1, 'idle', key, 'free', false, false).activeActionPose, 'pose_catloaf_lie');
  }
});

test('voice list skips disabled TTS and reserves error toasts for manual refresh', async () => {
  for (const ttsEnabled of [false, true]) {
    const item = { id: 'a', driver: 'siliconflow', apiKey: 'test', baseUrl: 'https://example.invalid' };
    const appCfg = { ttsEnabled, ttsProfiles: { items: [item] }, ttsSpeed: 1 };
    const messages = [];
    let requests = 0;
    const hub = mount('hub/VoiceTab.tsx', [], '', {
      './Profiles': { current: () => item, changedKeyScope: () => false },
      './hubShared': { PRESET_VOICES: [] },
      '../../services/commands': { CMD: {}, invoke: async () => { requests++; throw Error('offline'); } },
    });
    const render = () => hub.render({ appCfg, flash: msg => messages.push(msg) });
    render();
    hub.effects[0]();
    hub.advance(500);
    await Promise.resolve();
    assert.equal(requests, Number(ttsEnabled));
    assert.deepEqual(messages, []);
    const tree = render();
    assert.equal(!!find(tree, node => node.props.role === 'status'), ttsEnabled);
    find(tree, node => node.props.children === '↻ 刷新克隆列表').onClick();
    await Promise.resolve();
    assert.equal(messages.length, 1);
    assert.match(messages[0], /offline/);
  }
});

function find(tree, predicate) {
  if (!tree || typeof tree !== 'object') return;
  if (tree.props && predicate(tree)) return tree.props;
  for (const child of Array.isArray(tree) ? tree : [tree.props?.children]) {
    const result = find(child, predicate);
    if (result) return result;
  }
}

test('local voice template clears cloud credentials and uses OpenAI speech', () => {
  const {VoiceDriver} = mount('hub/VoiceDriver.tsx', [], '', {
    '../audio/ttsPlayer': { localVoices: () => [] },
  });
  let patch;
  const view = VoiceDriver({item:{driver:'web_speech'}, patch:p=>patch=p});
  const option = find(view, el => el.props.children === '本地开源语音（OpenAI 兼容）');
  find(view, el => el.props['aria-label'] === '套用语音模板').onChange({target:option});
  assert.equal(patch.driver,'openai_compat');
  assert.equal(patch.apiKey,'');
  assert.equal(patch.baseUrl,'http://127.0.0.1:8880/v1');
});

test('Hub and drop share the import command and cancellation does not feed or switch', async () => {
  const calls = [], messages = [];
  const modules = { '../../services/commands': {
    CMD: { import_mochipack:'import' },
    async invoke(cmd, args) { calls.push([cmd,args]); return args.path ? '麻薯' : null; },
  } };
  const hub = mount('hub/DesktopTab.tsx', [], '', modules);
  const view = hub.default({page:'desktop',appCfg:{privacyKeywords:[],screenWatch:{},logicalSize:260},
    flash:msg=>messages.push(msg)});
  await find(view, el => el.props.children === '导入角色包').onClick();
  assert.deepEqual(messages,[]);
  let drop;
  const pet = mount('interaction/usePetInteractions.ts', [], '', {
    ...modules, '@tauri-apps/api/window': {getCurrentWindow:()=>({
      async onDragDropEvent(fn) { drop=fn; return ()=>{}; },
    })},
  });
  pet.usePetInteractions({bridgeRef:{current:{}}, showBubble:msg=>messages.push(msg)});
  pet.effects.find(fn=>fn.toString().includes('onDragDropEvent'))();
  drop({payload:{type:'drop',paths:['a.MOCHIPACK']}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls,[['import',{}],['import',{path:'a.MOCHIPACK'}]]);
  assert.deepEqual(messages,['已换上 麻薯']);
});

test('bubble border and tail share each mood color without an inline override', () => {
  for (const [tone, color] of Object.entries({angry:'rose-300/65',system:'amber-300/65',sleep:'sky-300/60',happy:'--skin-accent'})) {
    const {SpeechBubble} = mount('interaction/SpeechBubble.tsx');
    const tree = SpeechBubble({ bubble:{ id:1, tone, text:'hello' }, uiScale:1, windowSize:260, bubbleAvailHeight:120 });
    const panel = find(tree, el => el.props['data-bubble']);
    assert.equal(panel.style.borderColor, undefined);
    assert.ok(panel.className.includes('border-' + color) || panel.className.includes('border-[color:var(' + color));
    assert.ok(find(tree, el => el.props.className?.includes('comic-tail')).className.includes(color));
  }
});

test('hover in last 280ms cancels fade and leave restarts the same animation', () => {
  const host = mount('interaction/useBubbleController.ts');
  const ctrl = host.useBubbleController({current:null});
  ctrl.showBubble('still here', 'happy', 1000);
  host.advance(850);
  assert.equal(host.state[1], true);
  ctrl.handleBubbleMouseEnter();
  host.advance(5000);
  assert.equal(host.state[1], false);
  assert.equal(host.state[0].text, 'still here');
  ctrl.handleBubbleMouseLeave();
  host.advance(520);
  assert.equal(host.state[1], true);
  host.advance(280);
  assert.equal(host.state[0], null);
});

test('Escape interrupts pending chitchat but leaves IME composition alone', () => {
  const host = mount('interaction/useBubbleController.ts');
  const ctrl = host.useBubbleController({ current:null });
  ctrl.activeStreamSourceRef.current = 'chitchat';
  ctrl.activeStreamIdRef.current = 'pending';
  let interrupts = 0;
  ctrl.interruptRef.current = () => interrupts++;
  host.effects.forEach(fn => fn());
  host.events.keydown({key:'Escape', isComposing:true});
  assert.equal(interrupts, 0);
  host.events.keydown({key:'Escape'});
  assert.equal(interrupts, 1);
});

test('chat Enter respects IME, streaming and Escape dismisses the menu first', () => {
  for (const isStreaming of [false,true]) {
    const host = mount('interaction/ChatBar.tsx', [' hello ', 'wand']);
    const sent = [];
    const tree = host.ChatBar({visible:true,uiScale:1,isStreaming,onSend:t=>sent.push(t),onClose:()=>assert.fail()});
    const { onKeyDown } = find(tree, el => el.type === 'input');
    const press = (key, isComposing = false, keyCode = 0) =>
      onKeyDown({ key, nativeEvent:{isComposing}, keyCode, preventDefault(){} });
    press('Enter', true);
    press('Enter', false, 229);
    press('Escape', true);
    assert.equal(host.state[1], 'wand');
    press('Escape');
    assert.equal(host.state[1], 'none');
    assert.deepEqual(sent, []);
    press('Enter');
    assert.deepEqual(sent, isStreaming ? [] : ['hello']);
  }
});

test('missing legacy action intent still renders the pose picker', () => {
  const {ActionPicker} = mount('hub/LifeStories.tsx', [], '\nexport { ActionPicker };');
  const tree = ActionPicker({life:{intents:{}}, action:{intent:'removed'}});
  assert.ok(find(tree, el => el.props['aria-label'] === '指定姿态'));
});

test('double click reset cancels both pending orb actions', () => {
  const host = mount('interaction/useDraggableOrb.ts');
  const orb = host.useDraggableOrb({orbId:'chat',stageSize:160,orbSize:22,defaultPos:{left:4,top:4}});
  let count = 0;
  const click = orb.single(() => count++);
  click({detail:1});
  host.advance(200);
  click({detail:2});
  orb.bind.onDoubleClick({stopPropagation(){}});
  host.advance(1000);
  assert.equal(count,0);
  click({detail:1});
  host.advance(500);
  assert.equal(count,1);
});

test('line bags exhaust unique options, including one custom touch, without boundary repeats', () => {
  installDialogues({touch_head:['a','b','b'],life_back:['c','d','e','f']});
  for (const [pick,size] of [[()=>pickDialogue('touch_head',undefined,'x'),3],[()=>pickLifeLine('back',()=>0),4]]) {
    const lines = Array.from({length:size*50}, pick);
    for (let i=1;i<lines.length;i++) assert.notEqual(lines[i-1],lines[i]);
    for (let i=0;i<lines.length;i+=size) assert.equal(new Set(lines.slice(i,i+size)).size,size);
  }
  installDialogues(null);
});

test('pose preview keeps selected pose on done, explicit exit restores auto', () => {
  const host = mount('interaction/PosePreview.tsx');
  const changes = [];
  const view = host.PosePreview({items:[],active:'idle',done:()=>changes.push('close'),select:id=>changes.push(id)});
  find(view, el => el.props.children === '保持该动作').onClick();
  assert.deepEqual(changes,['close']);
  find(view, el => el.props['aria-pressed'] === false).onClick();
  assert.deepEqual(changes,['close',null]);
});

test('editing URL preserves API key, encrypted keys cannot silently change scope', () => {
  const {Endpoint, changedKeyScope} = mount('hub/Profiles.tsx');
  const item = {id:'model',baseUrl:'https://one.test/v1',apiKey:'dpapi:opaque'};
  let change;
  const tree = Endpoint({item,patch:p=>change=p});
  find(tree, el => el.props.value === item.baseUrl).onChange({target:{value:'https://two.test/v1'}});
  assert.deepEqual(change, {baseUrl:'https://two.test/v1'});
  assert.equal(changedKeyScope({items:[item]}, {items:[{...item,...change}]}), true);
  assert.equal(changedKeyScope({items:[item]}, {items:[{...item,baseUrl:item.baseUrl+'/'}]}), false);
});

test('system shortcut recorder captures watch, Backspace clears and independent switch excludes draft', () => {
  const host = mount('hub/DesktopTab.tsx');
  const changes = [];
  const cfg = {privacyKeywords:['one'],screenWatch:{shortcutWatch:'Alt+V'},hideOnFullscreen:true};
  const view = host.default({page:'system',appCfg:cfg,saveApp:p=>changes.push(p)});
  const input = find(view, el => el.props.readOnly && el.props.value === 'Alt+V');
  input.onKeyDown({key:'k',code:'KeyK',ctrlKey:true,shiftKey:true,preventDefault(){},nativeEvent:{}});
  assert.equal(host.state[0].shortcutWatch,'Ctrl+Shift+K');
  input.onKeyDown({key:'Backspace',code:'Backspace',preventDefault(){},nativeEvent:{}});
  assert.equal(host.state[0].shortcutWatch,'');
  find(view, el=>el.props.type==='checkbox' && el.props.checked).onChange({target:{checked:false}});
  assert.deepEqual(changes,[{hideOnFullscreen:false}]);
});

test('chat routes locally without a key, keeps only one spoken turn, and sends tools separately', async () => {
  const life = JSON.parse(readFileSync(new URL('../skins/deepseek_whale/life.json', import.meta.url)));
  const streams = [], bubbles = [], poses = [], prompts = [];
  let ready = false;
  const api = mount('interaction/usePetInteractions.ts', [], '', {
    './offlineReply': { offlineReply }, './lifePrompt': { parsePerformance },
    '../../services/commands': {
      CMD: { offline_turn:'offline_turn', ai_chat_ready:'ready', try_add_natural_reminder:'reminder', ai_chat_stream:'stream' },
      async invoke(cmd, args) {
        if (cmd === 'offline_turn') { assert.equal(args.user, '好饿'); return args.reply; }
        if (cmd === 'ready') return ready;
        if (cmd === 'reminder') return null;
        assert.equal(cmd, 'stream');
        streams.push(args);
        return { fullText: '一碗饭[ACTION:big_rice_feast]' };
      },
    },
  });
  const noop = () => {};
  const director = { life, persona:'嘴硬室友鲸', brain:{life}, engage:noop, snapshot:() => ({mood:'calm'}),
    perform:tag => poses.push(tag), prompt:(...args) => prompts.push(args) };
  const hook = api.usePetInteractions({
    bridgeRef:{ current:{ director, lastInteractTsRef:{} } },
    activeStreamIdRef:{}, activeStreamKeepPoseRef:{}, activeStreamSourceRef:{},
    setIsAiStreaming:noop, setIsAiThinking:noop, setAiMoodSprite:noop, stopTts:noop, stopTypewriter:noop,
    showBubble:(...args) => bubbles.push(args),
  });
  await hook.sendAiPrompt('好饿', null, true);
  assert.equal(bubbles.at(-1)[3].offline, true);
  assert.deepEqual(poses, ['[ACTION:big_rice_feast]']);
  await hook.sendAiPrompt('解读', 'image', true, {toolMode:true});
  assert.match(bubbles.at(-1)[0], /API/);
  assert.equal(streams.length, 0);
  ready = true;
  await hook.sendAiPrompt('吃什么', null, true);
  await hook.sendAiPrompt('还有呢', null, true);
  assert.equal(prompts.at(-1)[1], '吃什么\n一碗饭\n还有呢');
  assert.equal(streams.at(-1).toolMode, false);
  assert.equal(streams.at(-1).lifePersona, '嘴硬室友鲸');
  await hook.handleQuickAction('translate', 'hello');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(streams.at(-1).toolMode, true);
  assert.deepEqual(prompts.at(-1), [true, undefined, true]);
});

test('LifeTab exposes four cards and import/export outside the workshop', () => {
  const base = JSON.parse(readFileSync(new URL('../skins/deepseek_whale/life.json', import.meta.url)));
  const draft = structuredClone(base);
  draft.presets.classic.name = '自定义鲸';
  const saved = { base, life:base, overrides:{}, source:'skin' };
  const host = mount('hub/LifeTab.tsx', [saved, draft], '', {
    '../interaction/lifeDirector': directorModule, './lifeDraft':draftModule,
  });
  const tree = host.render({autoChat:false});
  const top = find(tree, el => el.type === 'section');
  assert.ok(find(top.children, el => el.props.children === '导入角色卡'));
  assert.ok(find(top.children, el => el.props.children === '导出当前角色卡'));
  const cards = find(top.children, el => el.props.role === 'group').children;
  assert.equal(cards.length, 4);
  for (const card of cards) {
    const selected = card.props['aria-pressed'];
    assert.equal(find(card, el => el.type === 'small').children, selected ? '已自定义' : '系统预设');
    assert.equal(find(card, el => el.props.className === 'life-traits').children.length, 3);
    assert.ok(find(card, el => el.props.className === 'life-intro hub-muted').children.endsWith('。'));
  }
});

function eventHost() {
  const handlers = {};
  return {
    handlers, EVT: new Proxy({}, { get: (_, key) => key }),
    listen: async (key, fn) => { handlers[key] = payload => fn({ payload }); return () => {}; },
    emit: async () => {},
  };
}

test('pointerdown holds reaction through ticks and sensor events, drag still interrupts', () => {
  const events = eventHost();
  const life = JSON.parse(readFileSync(new URL('../skins/deepseek_whale/life.json', import.meta.url)));
  const api = mount('interaction/useLifeDirector.ts', [], '', {
    '../../services/commands': { CMD: { note_event:'note_event' }, invoke:async () => {} },
    layout: true, './lifeDirector': directorModule, './lifeRhythm': { LifeRhythm },
    '../../services/events': events, '../audio/ttsPlayer': { ttsPlayer: { setLifeMute() {} } },
  });
  const input = { dock:'free', cancel() {}, clearLine() {}, occupied:() => false };
  const hook = api.useLifeDirector({ life, source:'skin' }, input);
  api.effects.forEach(fn => fn());
  assert.equal(hook.persona, life.presets[life.active_preset].persona_prompt);
  const sensor = () => events.handlers.behavior_context(['other', 0, 0, false]);
  const pose = () => stagePlan({}, undefined, api.state.find(s => s.owner === hook.brain)).action;
  for (let i = 1; i <= hook.brain.preset.angry_hits; i++) {
    hook.press(false);
    hook.touch(false, 'body');
    if (i < hook.brain.preset.warn_hits) continue;
    const expected = i === hook.brain.preset.angry_hits ? life.reactions.angry : life.reactions.warn;
    assert.equal(pose(), expected);
    hook.press(true);
    api.events.interval();
    sensor();
    assert.equal(hook.allowChat(false), false);
    assert.equal(pose(), expected);
    assert.equal(hook.brain.busy, true);
  }
  hook.touch(true, 'head');
  assert.equal(pose(), life.reactions.comfort);
  input.drag = true;
  api.events.interval();
  assert.equal(hook.brain.busy, false);
  assert.equal(hook.snapshot().last, 'drag');
});

test('life-chat holds thinking through early chunks, mood yields to performance, keepPose stays untouched', () => {
  const events = eventHost();
  const { mapAiMoodToSprite } = mount('interaction/usePetInteractions.ts');
  let controls;
  const api = mount('stage/usePetRuntime.ts', [], 'export default usePetRuntime;', {
    '../../services/events': events, '../../services/windows': { WINDOW:{} },
    '../../services/commands': { CMD:{}, invoke:async () => ({}) },
    '../interaction/useScreenWatch': { useScreenWatch:() => ({}) },
    '../interaction/usePetInteractions': { mapAiMoodToSprite, usePetInteractions: opts => (controls = opts) },
    '../audio/ttsPlayer': { ttsPlayer:{ subscribeSpeaking() {}, speak() {} }, mapMoodToEmotionPrompt() {} },
  });
  const requestId = 'life-chat-1', fast = {};
  const props = {
    activeStreamIdRef:{current:requestId}, activeStreamKeepPoseRef:{current:false},
    activeStreamSourceRef:{current:'chat'}, streamTargetTextRef:{},
    startTypewriterLoop() {}, scheduleBubbleDismiss() {},
    bridgeRef:{ current:{ replayTap() {}, director:{ perform(raw) {
      fast.action = parsePerformance(raw, {intents:{happy:{pose_ids:['hug']}}}).actions[0];
      fast.layer = 'performance';
      return '好';
    } } } },
  };
  api.render(props);
  api.effects.at(-1)();
  controls.setIsAiThinking(true);
  controls.setIsAiStreaming(true);
  const plan = () => stagePlan(api.render(props), undefined, fast);
  events.handlers.ai_stream_chunk({requestId, text:'好'});
  assert.equal(plan().state, 'thinking');
  props.activeStreamKeepPoseRef.current = true;
  events.handlers.ai_mood_changed('happy');
  assert.equal(api.render(props).aiMoodSprite, null);
  props.activeStreamKeepPoseRef.current = false;
  events.handlers.ai_mood_changed('shy');
  assert.equal(plan().state, 'sweet_reject');
  events.handlers.ai_stream_chunk({requestId, text:'好呀'});
  assert.equal(plan().state, 'sweet_reject');
  events.handlers.ai_stream_done({requestId, fullText:'好[ACTION:happy]', mood:'shy'});
  assert.deepEqual(plan().action, {intent:'happy'});
});

test('focus uses all eight short touch replies even over a pose dialogue', () => {
  const { presets: { focus } } = JSON.parse(readFileSync(new URL('../skins/deepseek_whale/life.json', import.meta.url)));
  assert.equal(focus.stay_quiet, true);
  const cases = [
    ['poke','body'], ['head','head','happy'], ['tail','tail','happy'], ['belly','belly'],
    ['warn','body','warn'], ['angry','body','angry'], ['grudge','body'], ['comfort','head','comfort'],
  ];
  for (const [key,zone,result] of cases) {
    const lines = focus.touch_lines;
    const bridge = { onLifeTouch:()=>({ result, quiet:true, lines, grudge:key === 'grudge' }),
      onReplayJelly(){}, onLifePurr(){} };
    const said = [];
    applyLifeTouch(bridge, key === 'comfort', zone, false, (_,__,custom,fixed) => said.push(fixed && custom));
    assert.deepEqual(said, [lines[key]]);
  }
});

test('completed bubbles yield despite passive protection, stream and image buttons keep ownership', () => {
  const host = mount('interaction/useBubbleController.ts');
  const ctrl = host.useBubbleController({current:null});
  for (const opts of [{}, {offline:true}, {isAi:true}, {imageActionsPath:'a'}, {isThinking:true}, {isStreaming:true}]) {
    ctrl.showBubble('same', 'happy', 1000, { protected:true, ...opts });
    assert.equal(blocksTouch(ctrl.bubbleRefVal.current), !!(opts.isThinking || opts.isStreaming || opts.imageActionsPath));
  }
  const old = ctrl.showBubble('', 'happy', 1000, { isAi:true, isStreaming:true });
  ctrl.streamTargetTextRef.current = '好';
  ctrl.startTypewriterLoop();
  host.events.interval();
  assert.equal(blocksTouch(ctrl.bubbleRefVal.current),false);
  const next = ctrl.showBubble('好','happy',3000);
  assert.notEqual(old,next);
  host.events.interval();
  host.advance(1100);
  assert.equal(ctrl.bubbleRefVal.current.id,next);
});

test('press locks solid body across pose changes, excludes transparent pixels, cancel and live AI', () => {
  let solid = true, clicks = 0;
  const api = mount('interaction/useDragAndDock.ts', [], '', {
    './touchGuard': {blocksTouch}, './lifeTouch': {applyLifeTouch},
    '../stage/hitMask': {isPointOnPetBody:()=>solid},
    '../skin/zones': {hitZone:()=>undefined, legacyTouchZone:()=>'body', visibleMediaPoint:()=>null},
    '../../services/commands': {CMD:{}, invoke:async()=>{}},
    '../audio/ttsPlayer': {ttsPlayer:{speak(){}}, EMOTION_PROMPTS:{}},
  });
  const bubbleRefVal = {current:{isAi:true,protected:true}};
  const bridge = { mediaLayer:{current:null},onLifeTouch:()=>({quiet:true,lines:{poke:'在。'}}),
    onReplayJelly(){}, onLifePurr(){} };
  const box = {current:{getBoundingClientRect:()=>({width:100,height:100,top:0,left:0})}};
  const drag = api.useDragAndDock({ containerRef:box,petBoxRef:box,bridgeRef:{current:bridge},
    bubbleRefVal, lastInteractTsRef:{}, showBubble:text=>{assert.equal(text,'在。'); clicks++;} });
  const e = {button:0,clientX:50,clientY:50,currentTarget:{setPointerCapture(){},releasePointerCapture(){}}};
  const press = (down,up,type='pointerup') => {
    solid = down; drag.handlePointerDown(e);
    solid = up; drag.handlePointerUp({...e,type,clientX:52});
  };
  press(true,false);
  assert.equal(clicks,1);
  press(false,true);
  press(true,true,'pointercancel');
  bubbleRefVal.current.isThinking=true;
  press(true,true);
  assert.equal(clicks,1);
});

test('focus grudge override keeps the angry, repoke and Shift comfort lines', () => {
  const life = JSON.parse(readFileSync(new URL('../skins/deepseek_whale/life.json', import.meta.url)));
  life.active_preset = 'focus';
  const preset = life.presets.focus;
  preset.grudge_minutes = 1;
  const director = new directorModule.LifeDirector(life,0);
  let now = 0;
  const bridge = { onLifeTouch(gentle,zone) {
    const result = director.touch(++now,gentle,zone);
    return { result, quiet:preset.stay_quiet, lines:preset.touch_lines,
      grudge:director.snapshot(now,{foreground:'ide',hour:12}).grudge };
  }, onReplayJelly(){}, onLifePurr(){} };
  const lines = [];
  const touch = gentle => applyLifeTouch(bridge,gentle,gentle?'head':'body',false,
    (_,__,custom,fixed) => lines.push(fixed && custom));
  for(let i=0;i<=preset.angry_hits;i++) touch(false);
  touch(true);
  assert.deepEqual(lines.slice(-3), ['请停手。','还没好。','翻篇。']);
});

test('both official books supply all life events without repeats or placeholders', () => {
  for (const id of ['gemini_classic', 'deepseek_whale']) {
    const book = JSON.parse(readFileSync(new URL('../skins/' + id + '/dialogues.json', import.meta.url)));
    installDialogues(book);
    for (const event of 'morning afternoon evening night late back missed stretch rest media game'.split(' ')) {
      const pool = book['life_' + event];
      assert.ok(id === 'gemini_classic' ? pool.length >= 4 && pool.length <= 6 : pool.length >= 2 && pool.length <= 3);
      assert.doesNotMatch(pool.join(''), /[{}]/);
      const first = pickLifeLine(event, () => 0);
      assert.ok(pool.includes(first));
      assert.notEqual(pickLifeLine(event, () => 0), first);
    }
  }
  installDialogues(null);
});

test('notebook edits use the current skin and keep manual additions searchable', async () => {
  const calls = [];
  const book = {skin:'whale',mind:{about_user:'',our_bond:'',open_loops:[]},cards:[]};
  const api = mount('hub/MemoryNotebook.tsx', [], '', {
    './Profiles':{button:'button',field:'field'}, './HubIcon':{CardTitle:'h3'},
    '../../services/events':{EVT:{},listen:async()=>()=>{}},
    '../../services/commands':{CMD:{notebook:'notebook'},invoke:async (cmd,{skin,edit})=>{
      assert.equal(cmd,'notebook');
      assert.equal(skin,book.skin);
      calls.push(edit.kind);
      if(edit.kind==='add') book.cards.push({...edit.card,id:'1',at:100,pinned:false});
      return book;
    }},
  });
  const render = () => api.render({skin:book.skin,flash:()=>{}});
  const nodes = root => Array.isArray(root) ? root.flatMap(nodes)
    : root?.props ? [root,...nodes(root.props.children)] : [];
  const click = text => nodes(render()).find(n=>n.type==='button' && n.props.children===text).props.onClick();
  const input = (label,value) => nodes(render()).find(n=>n.props.placeholder?.includes(label)).props.onChange({target:{value}});
  render();
  api.effects[0]();
  await new Promise(resolve=>setImmediate(resolve));
  click('＋ 新增回忆');
  input('那天','一起做了点心');
  input('心情','开心');
  input('2～6','红豆，年糕');
  await click('保存');
  assert.deepEqual(book.cards[0].keywords,['红豆','年糕']);
  input('搜日期','红豆');
  assert.ok(nodes(render()).some(n=>n.type==='article'));
  click('☆ 置顶');
  await new Promise(resolve=>setImmediate(resolve));
  input('搜日期','草莓');
  assert.ok(!nodes(render()).some(n=>n.type==='article'));
  click('整理印象');
  assert.deepEqual(calls,['read','add','pin','reflect']);
});

for (const online of [false, true]) {
  test(online ? 'first safe greeting uses the active notebook and respects AI authorization'
    : 'offline question survives the 5s greeting and clears 7s after display', async t => {
    let now = 0, clears = 0;
    t.mock.method(performance, 'now', () => now);
    const events = eventHost(), calls = [];
    const life = JSON.parse(readFileSync(new URL('../skins/deepseek_whale/life.json', import.meta.url)));
    const api = mount('interaction/useLifeDirector.ts', [], '', {
      '../../services/commands': { CMD: { take_nudge:'take', ai_chat_ready:'ready' }, invoke:async (cmd,args) => {
        if (cmd === 'take') { assert.equal(args.skin,'test'); return '面试顺利吗'; }
        assert.equal(cmd, 'ready');
        assert.ok(online);
        return true;
      }},
      layout: true, './lifeDirector': directorModule, './lifeRhythm': { LifeRhythm },
      '../skin/dialogues': { pickLifeLine: () => 'hello' },
      '../../services/events': events, '../audio/ttsPlayer': { ttsPlayer: { setLifeMute() {}, busy:()=>false } },
    });
    const input = { dock:'free', cancel() {}, clearLine() { clears++; }, occupied:()=>false, autoChat:online,
      localSay:()=>assert.fail(), say:(text, ms)=>{ assert.equal(ms, 7000); calls.push(text); },
      ask:(gate,prompt)=>{assert.ok(gate()); calls.push(prompt);} };
    api.useLifeDirector({ life, skin_id:'test', source:'skin' }, input);
    api.effects.forEach(fn => fn());
    events.handlers.behavior_context(['other', 0, 0, true]);
    events.handlers.behavior_context(['other', 0, 0, false]);
    now = 250; // Simulate notebook IPC before the bubble appears.
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.length, 1);
    assert.match(calls[0], online ? /STAY_QUIET.*\n.*面试/ : /^面试顺利吗？$/);
    if (online) return;
    clears = 0;
    now = 5100;
    events.handlers.behavior_context(['other', 0, 0, false]);
    now = 7249;
    api.events.interval();
    assert.equal(clears, 0);
    now = 7250;
    api.events.interval();
    assert.equal(clears, 1);
  });
}
