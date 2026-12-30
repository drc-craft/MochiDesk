import { SttCard } from './SttCard';
import { changedKeyScope, keyHint } from './Profiles';
import { SaveBar } from './HubFeedback';
import { CardTitle } from './HubIcon';
import {ProfileBar,update,current} from './Profiles';
import {VoiceDriver} from './VoiceDriver';
import { SearchChoices } from './SearchChoices';
import { useEffect, useRef, useState } from 'react';
import { invoke, CMD } from '../../services/commands';
import type { TtsProfile, AppConfig, CustomVoiceItem } from '../../types/pet';
import { ttsPlayer } from '../audio/ttsPlayer';
import { PRESET_VOICES, type FlashFn, type SaveAppFn } from './hubShared';
import VoiceCloneCard from './VoiceCloneCard';

interface VoiceTabProps {
  appCfg: AppConfig;
  saveApp: SaveAppFn;
  flash: FlashFn;
}

const inputCls = 'rounded-lg hub-card border hub-border px-2 py-1.5 outline-none hub-focus';

export default function VoiceTab({ appCfg: saved, saveApp, flash }: VoiceTabProps) {
  const fields = ({ttsProfiles,ttsSpeed,ttsVolume,stt}:AppConfig) => ({ttsProfiles,ttsSpeed,ttsVolume,stt});
  const [draft, setDraft] = useState(fields(saved));
  const appCfg = {...saved, ...draft};
  const setAppCfg = (cfg: AppConfig) => setDraft(fields(cfg));
  const item = current(appCfg.ttsProfiles);
  const patch = (p:Partial<TtsProfile>) => setAppCfg({...appCfg,ttsProfiles:update(appCfg.ttsProfiles,p)});
  const saveVoice = async (voice:string) => patch({voice});
  const [customVoices, setCustomVoices] = useState<CustomVoiceItem[]>([]);
  const [voicesLoading, setVoicesLoading] = useState(false);
  const [voicesFailed, setVoicesFailed] = useState(false);

  const voiceRequest = useRef(0);
  const refreshCustomVoices = async (manual = false) => {
    const token = ++voiceRequest.current;
    const key = item.apiKey.trim();
    const base = (item.baseUrl ?? 'https://api.siliconflow.cn/v1').trim();
    setVoicesFailed(false);
    if (!key) {
      setCustomVoices([]);
      if (manual) flash('请先填写硅基流动 API 密钥');
      return;
    }
    setVoicesLoading(true);
    try {
      const voices = await invoke(CMD.list_custom_voices, { apiKey: key, baseUrl: base });
      if (token === voiceRequest.current) setCustomVoices(voices);
    } catch (e) {
      if (token !== voiceRequest.current) return;
      if (manual) flash(`❌ 拉取自定义音色失败：${String(e).slice(0, 64)}`);
      else setVoicesFailed(true);
    } finally {
      if (token === voiceRequest.current) setVoicesLoading(false);
    }
  };

  useEffect(() => {
    const token = ++voiceRequest.current;
    setCustomVoices([]);
    setVoicesLoading(false);
    setVoicesFailed(false);
    if (!saved.ttsEnabled) return;
    if (item.driver !== 'siliconflow' || !item.apiKey.trim()) return;
    // Never forward an existing key automatically to a newly typed endpoint.
    const known = saved.ttsProfiles.items.some(p => p.id === item.id && p.baseUrl === item.baseUrl);
    if (!known && item.baseUrl !== 'https://api.siliconflow.cn/v1') return;
    const timer = window.setTimeout(() => {
      if (token === voiceRequest.current) void refreshCustomVoices();
    }, 500);
    return () => { clearTimeout(timer); voiceRequest.current++; };
  }, [saved.ttsEnabled,item.id,item.driver,item.apiKey,item.baseUrl]);
  useEffect(() => {
    const unsub=ttsPlayer.subscribeSpeaking(speaking=>{ void invoke(CMD.set_tts_speaking,{speaking}); });
    return ()=>{ttsPlayer.stop();unsub();};
  },[]);

  const handlePreviewVoice = async (override: Partial<TtsProfile> = {}) => {
    try {
      flash('正在试听当前音色…');
      await ttsPlayer.speak('主人你好呀，今天也一起元气满满地推进度吧！', {
        source: 'preview',
        emotionPrompt: '请用开心甜美、可爱撒娇的少女语气说',
        override: {
          profile: { ...item, ...override },
          speed: appCfg.ttsSpeed,
          volume: appCfg.ttsVolume,
        },
      });
    } catch (e) {
      flash(`❌ 试听失败：${String(e).slice(0, 72)}`);
    }
  };

  const handleClearTtsCache = async () => {
    try {
      const count = await invoke(CMD.clear_tts_cache);
      flash(`已清理 ${count} 个本地语音缓存文件`);
    } catch (e) {
      flash(`❌ 清理失败：${String(e)}`);
    }
  };

  const handleDeleteCustomVoice = async (uri: string) => {
    try {
      await invoke(CMD.delete_custom_voice, {
        apiKey: item.apiKey,
        baseUrl: item.baseUrl,
        uri,
      });
      if (item.voice === uri) await saveVoice('diana');
      await refreshCustomVoices();
      flash('🗑️ 已删除自定义音色');
    } catch (e) {
      flash(`❌ 删除失败：${String(e).slice(0, 64)}`);
    }
  };


  return (
    <div className="rounded-2xl border hub-border hub-card p-4 space-y-4 text-xs">
      <CardTitle icon="voice">语音朗读</CardTitle>
      <div className="space-y-3">
        <label className="flex items-center justify-between cursor-pointer">
          <div>
            <div className="font-semibold hub-text">启用语音朗读</div>
            <div className="text-[11px] hub-muted">
              本机离线语音免密钥。专属绑定优先于皮肤默认音色。
            </div>
          </div>
          <input
            type="checkbox"
            checked={appCfg.ttsEnabled}
            onChange={(e) => void saveApp({ ttsEnabled: e.target.checked })}
          />
        </label>

        <label className="flex items-center justify-between cursor-pointer">
          <div>
            <span className="hub-text">听歌时自动避让静音</span>
            <span className="ml-1.5 text-[10.5px] hub-muted">
              （放歌时仅主动聊天或控制台试听发声）
            </span>
          </div>
          <input
            type="checkbox"
            checked={appCfg.ttsMuteWhenMusic}
            onChange={(e) => void saveApp({ ttsMuteWhenMusic: e.target.checked })}
          />
        </label>
      </div>

      <label className="flex items-center justify-between text-xs">
        使用皮肤提供的语速和音色（未指定音色时沿用当前设置）
        <input type="checkbox" checked={appCfg.useSkinVoice}
          onChange={e => void saveApp({ useSkinVoice: e.target.checked })} />
      </label>

      {/* 音量与语速滑块 */}
      <div className="grid grid-cols-2 gap-4">
        <label className="flex flex-col gap-1.5">
          <div className="flex justify-between">
            <span>音量</span>
            <span className="hub-link tabular-nums">{Math.round(appCfg.ttsVolume * 100)}%</span>
          </div>
          <input type="range" min={0} max={1} step={0.05} value={appCfg.ttsVolume} onChange={(e) => setAppCfg({ ...appCfg, ttsVolume: Number(e.target.value) })} />
        </label>
        <label className="flex flex-col gap-1.5">
          <div className="flex justify-between">
            <span>语速</span>
            <span className="hub-link tabular-nums">{appCfg.ttsSpeed.toFixed(2)}x</span>
          </div>
          <input type="range" min={0.5} max={2.0} step={0.05} value={appCfg.ttsSpeed} onChange={(e) => setAppCfg({ ...appCfg, ttsSpeed: Number(e.target.value) })} />
        </label>
      </div>

      {/* API 连接与音色选择 */}
      <div className="rounded-xl border hub-border hub-card p-3 space-y-2.5">
        <ProfileBar<TtsProfile> set={appCfg.ttsProfiles} change={ttsProfiles=>setAppCfg({...appCfg,ttsProfiles})}
          blank={{id:'',name:'新音色',driver:'web_speech',voice:'',apiKey:'',baseUrl:'',model:'',method:'POST',extra:'{}'}}/>
        <VoiceDriver preview={handlePreviewVoice} key={item.id+item.driver} item={item} patch={patch}/>
        {item.driver==='siliconflow' && <>
        <div className="flex gap-3 items-center">
          <input aria-label="音色名或 URI" value={item.voice} onChange={e => patch({ voice: e.target.value })}
            placeholder="diana 或 speech:... URI" className={inputCls + ' flex-1'} />
          <button className="hub-link" disabled={voicesLoading} onClick={() => void refreshCustomVoices(true)}>
            {voicesLoading ? '刷新中…' : '↻ 刷新克隆列表'}
          </button>
        </div>
        {voicesFailed && <p role="status" className="hub-muted">克隆列表暂未更新，可稍后手动刷新。</p>}
        <SearchChoices label="音色" value={item.voice} select={voice => patch({ voice })}
          preview={voice => handlePreviewVoice({ voice })} remove={handleDeleteCustomVoice}
          options={[...customVoices.map(v => ({ value: v.uri, label: v.customName, group: '我的克隆' })),
            ...PRESET_VOICES.map(v => ({ ...v, group: '预设音色' }))]} />
        </>}
      </div>

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void handlePreviewVoice()} className="px-3 py-1.5 rounded-xl border hub-border hub-hover font-semibold cursor-pointer">
          试听当前声音
        </button>

        <button type="button" onClick={() => void handleClearTtsCache()} className="px-3 py-1.5 rounded-xl border hub-border hub-card hub-hover cursor-pointer">
          清理语音缓存
        </button>
      </div>

      {/* 专属声音克隆折叠卡片 */}
      {item.driver==='siliconflow' && <VoiceCloneCard key={item.id} item={item} saveVoice={saveVoice} flash={flash} onCloned={() => refreshCustomVoices()} />}

      <SttCard cfg={draft.stt} change={stt => setDraft(prev => ({...prev,stt}))} />
      <SaveBar dirty={JSON.stringify(draft) !== JSON.stringify(fields(saved))}
        discard={() => setDraft(fields(saved))}
        save={async () => {
          if (changedKeyScope(saved.ttsProfiles, draft.ttsProfiles)) return flash(keyHint);
          await saveApp(draft, result => setDraft(prev => prev === draft ? fields(result) : prev));
        }} />
    </div>
  );
}
