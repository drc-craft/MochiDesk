import { CardTitle } from './HubIcon';
import { useEffect, useState } from 'react';
import { CMD, invoke } from '../../services/commands';
import type { AiConfig, AppConfig, ScreenWatchConfig } from '../../types/pet';
import { button, field } from './Profiles';
import type { FlashFn } from './hubShared';

const styles = {
  'CS / 电竞激情解说':'激情电竞赛事解说，盯紧 HUD 比分、存活人数、右上角击杀刷屏与残局操作，语速紧凑，情绪饱满，多用短句金句。',
  '毒舌锐评':'像幽默毒舌的主播，抓住离谱操作，用反差和冷幽默锐评，不攻击玩家本人。',
  '相声捧哏':'像相声捧哏，紧跟画面，用一句俏皮的反问或惊叹接住包袱。',
};

interface Props {
  app: AppConfig;
  ai: AiConfig;
  save: (change: Partial<AppConfig>)=>Promise<void>;
  flash: FlashFn;
}

export function ScreenWatchCard({app,ai,save,flash}:Props) {
  const cfg = app.screenWatch;
  const [keywords,setKeywords] = useState(cfg.allowlistKeywords.join('，'));
  const [prompt,setPrompt] = useState(cfg.casterStylePrompt);
  useEffect(() => setKeywords(cfg.allowlistKeywords.join('，')), [cfg.allowlistKeywords.join('，')]);
  const [gap,setGap] = useState<number>();
  const [status,setStatus] = useState({locked:false,busy:false,status:'',target:''});
  useEffect(() => setPrompt(cfg.casterStylePrompt), [cfg.casterStylePrompt]);
  useEffect(()=>{
    const refresh = () => void invoke(CMD.get_screen_watch_status).then(setStatus).catch(()=>{});
    refresh();
    const timer = window.setInterval(refresh,1500);
    return ()=>window.clearInterval(timer);
  },[]);
  const patch = (part:Partial<ScreenWatchConfig>)=>void save({screenWatch:{...cfg,...part}});
  const caster = cfg.mode==='caster';
  const delay = caster?cfg.casterGapSecs:cfg.intervalSecs;
  const toggle = (key:'enabled'|'dualFrameDiff'|'casterIgnoreMusicMute'|'privacyOcrGuard',label:string) =>
    <label className="flex gap-2 items-center cursor-pointer"><input type="checkbox" checked={cfg[key]}
      onChange={e=>patch({[key]:e.target.checked})}/>{label}</label>;
  return <section className="hub-card hub-border border rounded-2xl p-4 space-y-3 text-xs hub-text">
    <div className="flex items-center justify-between flex-wrap gap-2">
      <CardTitle icon="watch">陪看模式</CardTitle>
      {toggle('enabled','自动陪看白名单窗口')}
    </div>
    <div className="grid grid-cols-2 gap-1 rounded-xl border hub-border p-1">
      {(['companion','caster'] as const).map(mode=><button key={mode} aria-pressed={cfg.mode===mode}
        className={'rounded-lg py-2 cursor-pointer '+(cfg.mode===mode?'hub-primary':'hub-hover')}
        onClick={()=>patch({mode})}>{mode==='caster'?'实时赛事解说':'日常陪看吐槽'}</button>)}
    </div>
    <div className="grid grid-cols-2 gap-2">
      <label className="grid gap-1 min-w-0">视觉模型档位
        <select className={field} value={cfg.visionProfileId??''} onChange={e=>patch({visionProfileId:e.target.value||null})}>
          <option value="">跟随主 AI（需支持视觉）</option>
          {ai.profiles.items.filter(p=>p.isVisionModel).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <label className="grid gap-1 min-w-0">解说专属语音
        <select className={field} value={cfg.commentaryTtsProfileId??''} onChange={e=>patch({commentaryTtsProfileId:e.target.value||null})}>
          <option value="">跟随默认语音</option>
          {app.ttsProfiles.items.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
    </div>
    <p className="opacity-75">请先保存视觉档位。可在「语音与音色」页上传参考音频克隆解说员声线后在此绑定。关闭语音时仅显示气泡。</p>
    {caster && <>
      <div className="flex gap-1 flex-wrap">{Object.entries(styles).map(([label,text])=>
        <button key={label} className={button} onClick={()=>patch({casterStylePrompt:text})}>{label}</button>)}</div>
      <textarea aria-label="解说风格" rows={3} className={field+' w-full'} value={prompt}
        onChange={e=>setPrompt(e.target.value)} onBlur={() => prompt !== cfg.casterStylePrompt && patch({casterStylePrompt:prompt})}/>
      {toggle('dualFrameDiff','双帧动态战况对比')}
      {toggle('casterIgnoreMusicMute','直播背景音下仍播报解说')}
    </>}
    <label className="flex gap-3 items-center">{caster?'播完后间隔':'陪看间隔'} {gap ?? delay} 秒
      <input className="flex-1" type="range" min={caster?2:20} max={caster?30:600} value={gap ?? delay}
        onChange={e=>setGap(+e.target.value)}
        onPointerUp={e=>{setGap(undefined); patch(caster?{casterGapSecs:+e.currentTarget.value}:{intervalSecs:+e.currentTarget.value});}}
        onKeyUp={e=>{setGap(undefined); patch(caster?{casterGapSecs:+e.currentTarget.value}:{intervalSecs:+e.currentTarget.value});}}/>
    </label>
    <label className="grid gap-1">窗口标题白名单（逗号分隔）
      <input className={field} value={keywords} onChange={e=>setKeywords(e.target.value)} onBlur={e=>{
        patch({allowlistKeywords:e.target.value.split(/[,，]/).map(k=>k.trim()).filter(Boolean)});
      }}/>
    </label>
    <label className="flex gap-2 items-center">锁定 / 停止快捷键
      <kbd>{cfg.shortcutWatch || "未绑定"}</kbd> · 在常规与快捷键中录制
    </label>
    {toggle('privacyOcrGuard','发送到非本机模型前，用离线 OCR 拦截敏感内容')}
    <p className="opacity-75 leading-relaxed">截图会发给所选视觉服务。锁定和单次试看可越过白名单，优先使用锁定窗口，否则使用最近聚焦的外部窗口。OCR 可能漏检。</p>
    <div role="status" className="break-all">{status.locked?'已锁定 ':''}{status.target} · {status.status||'待机'}</div>
    <div className="flex flex-wrap gap-2">
      <span className="hub-muted">更改自动保存</span>
      <button className={button+' disabled:opacity-50'} disabled={status.busy}
        onClick={()=>void invoke(CMD.watch_peek_once).catch(e=>flash(String(e)))}>立即试看解说一句</button>
      {status.locked && <button className={button} onClick={()=>void invoke(CMD.toggle_watch_current_window).catch(e=>flash(String(e)))}>停止并解锁</button>}
    </div>
  </section>;
}
