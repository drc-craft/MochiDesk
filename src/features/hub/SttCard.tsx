import { useEffect, useState } from 'react';
import { CMD, invoke } from '../../services/commands';
import { EVT, listen } from '../../services/events';
import type { SttConfig } from '../../types/pet';
import { field } from './Profiles';
import { CardTitle } from './HubIcon';

const templates = [
  ['硅基流动 · SenseVoiceSmall', 'https://api.siliconflow.cn/v1', 'FunAudioLLM/SenseVoiceSmall'],
  ['OpenAI · Whisper', 'https://api.openai.com/v1', 'whisper-1'],
  ['Groq · Whisper', 'https://api.groq.com/openai/v1', 'whisper-large-v3-turbo'],
  ['本机兼容服务', 'http://127.0.0.1:8000/v1', 'whisper-1'],
];

export function SttCard({cfg,change}: {cfg: SttConfig; change: (cfg: SttConfig) => void}) {
  const [hint,setHint] = useState('');
  const [status,setStatus] = useState('');
  const [busy,setBusy] = useState(false);
  const [listening,setListening] = useState(false);
  const patch = (next: Partial<SttConfig>) => change({...cfg,...next});
  useEffect(() => {
    let active = true;
    setHint('');
    const timer = window.setTimeout(() => {
      void invoke(CMD.test_stt_ready,{cfg}).catch(String).then(msg => { if (active) setHint(msg); });
    },300);
    return () => { active=false; clearTimeout(timer); };
  },[cfg]);
  useEffect(() => {
    let live = true;
    const off = listen(EVT.ptt_state,({payload:p}) => {
      if (!live) return;
      setBusy(p.phase === 'recording' || p.phase === 'transcribing');
      setStatus(p.phase === 'recording' ? '正在试录 · '+Math.floor((p.ms ?? 0)/1000)+' / 3 秒'
        : p.phase === 'transcribing' ? '识别中…' : p.phase === 'error' ? p.message
        : p.phase === 'done' ? '识别结果　'+p.text : '已取消试录');
    },{target:'hub'});
    void off.then(() => { if(live) setListening(true); });
    return () => {
      live=false;
      void off.then(fn => fn());
      void invoke(CMD.ptt_cancel);
    };
  },[]);
  const test = async () => {
    if (busy) { await invoke(CMD.ptt_cancel); return; }
    setBusy(true);
    try { await invoke(CMD.ptt_start,{test:cfg}); }
    catch(e) { setStatus(String(e)); setBusy(false); }
  };
  const sealed = cfg.apiKey.startsWith('dpapi:');
  return <section className="border-t hub-border pt-4 space-y-3">
    <CardTitle icon="voice">按住说话 · 语音输入</CardTitle>
    <p className="hub-muted">按住 {cfg.shortcutPtt || '聊天条麦克风'} 说话，松开识别，Esc 取消。最长 30 秒。录音仅在内存中处理，松开后发往下方服务。</p>
    <fieldset disabled={busy} className="grid grid-cols-2 gap-3">
      <select className={field+' col-span-2'} aria-label="语音输入模板" value="" onChange={e => {
        const [,baseUrl,model] = templates[Number(e.target.value)];
        patch({baseUrl,model,apiKey:''});
      }}>
        <option value="" disabled>套用识别模板（清空独立密钥）</option>
        {templates.map(([name],i) => <option key={name} value={i}>{name}</option>)}
      </select>
      <label className="col-span-2 grid gap-1">API 地址
        <input className={field} value={cfg.baseUrl} onChange={e => patch({baseUrl:e.target.value,apiKey:''})}/>
      </label>
      <label className="col-span-2 grid gap-1">独立密钥 · 留空自动查找同源档位，修改地址会清空
        <input type="password" autoComplete="new-password" className={field} value={sealed?'••••••••':cfg.apiKey}
          onFocus={e=>{if(sealed)e.target.select()}} onChange={e=>patch({apiKey:e.target.value.replaceAll('•','')})}/>
      </label>
      <label className="grid gap-1">模型<input className={field} value={cfg.model} onChange={e=>patch({model:e.target.value})}/></label>
      <label className="grid gap-1">语言 · 留空自动识别<input className={field} value={cfg.language} onChange={e=>patch({language:e.target.value})}/></label>
      <label className="col-span-2 flex items-center gap-2">
        <input type="checkbox" checked={cfg.autoSend} onChange={e=>patch({autoSend:e.target.checked})}/>识别后自动发送
      </label>
    </fieldset>
    <p className="hub-muted">{hint}</p>
    <div className="flex gap-3 items-center">
      <button disabled={!listening} className="hub-primary px-3 py-2 shrink-0" onClick={()=>void test()}>{busy?'取消':'试录 3 秒并识别'}</button>
      <span role="status" className="break-all">{status || '使用当前填写的配置，结果只在这里显示。'}</span>
    </div>
  </section>;
}
