import test from 'node:test';
import assert from 'node:assert/strict';
import { playSpeech } from '../src/features/audio/localSpeech.ts';

const local = { name:'Microsoft Huihui',lang:'zh-CN',localService:true,voiceURI:'local' };
const online = { name:'Microsoft Xiaoyi Online (Natural) - Chinese (Mainland)',lang:'zh-CN',localService:false,voiceURI:'online' };
const speech = { text:'你好',voice:'',speed:1.1 };

test('offline speech uses local voices only and honors cancellation', async t => {
  const calls = [];
  let current = true;
  let voices = [local,online];
  globalThis.window = {setTimeout,speechSynthesis:{
    getVoices:()=>voices,
    speak(line) {
      calls.push(line.voice);
      assert.equal(line.rate,1.1);
      assert.equal(line.volume,0.6);
      if (line.voice===online) line.onerror();
      else line.onend();
    },
  }};
  globalThis.SpeechSynthesisUtterance = class {};
  t.after(()=>{delete globalThis.window;delete globalThis.SpeechSynthesisUtterance;});
  const run = () => playSpeech(speech,0.6,()=>current,()=>{});
  await run();
  assert.deepEqual(calls.splice(0),[local]);
  voices=[online];
  await assert.rejects(run(),/本机离线/);
  current=false;
  await run();
  assert.deepEqual(calls,[]);
});
