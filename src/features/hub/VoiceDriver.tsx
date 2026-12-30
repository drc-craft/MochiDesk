import { useEffect, useState } from 'react';
import type { TtsProfile } from '../../types/pet';
import { Endpoint, field } from './Profiles';
import { SearchChoices } from './SearchChoices';
import { localVoices } from '../audio/ttsPlayer';

const templates: Record<string, [string, TtsProfile['driver'], string, string, string, object?]> = {
  local: ['本地开源语音（OpenAI 兼容）', 'openai_compat', 'http://127.0.0.1:8880/v1', 'kokoro', 'zf_xiaobei'],
  offline: ['本机离线语音', 'web_speech', '', '', ''],
  silicon: ['硅基流动', 'siliconflow', 'https://api.siliconflow.cn/v1', 'FunAudioLLM/CosyVoice2-0.5B', 'diana'],
  openai: ['OpenAI 兼容', 'openai_compat', 'https://api.openai.com/v1', 'tts-1', 'alloy'],
  minimax: ['MiniMax · 兼容网关', 'openai_compat', '', 'speech-02-hd', 'female-shaonv'],
  eleven: ['ElevenLabs · 兼容网关', 'openai_compat', '', 'eleven_multilingual_v2', 'EXAVITQu4vr4xnSDxMaL'],
  azure: ['Azure · 兼容网关', 'openai_compat', '', 'azure-tts', 'zh-CN-XiaoxiaoNeural'],
  volcano: ['火山引擎 · 兼容网关', 'openai_compat', '', 'volcano-tts', 'zh_female_cancan_mars_bigtts'],
  gpt: ['GPT-SoVITS', 'custom_http', 'http://127.0.0.1:9880/tts', '', '',
    { text_lang: 'zh', ref_audio_path: '', prompt_lang: 'zh', prompt_text: '', media_type: 'wav' }],
  fish: ['Fish Speech · JSON', 'custom_http', 'http://127.0.0.1:8080/v1/tts', '', '', { format: 'wav', streaming: false }],
  custom: ['自定义 HTTP', 'custom_http', '', '', ''],
};
interface Props {
  item: TtsProfile;
  patch: (p: Partial<TtsProfile>) => void;
  preview: (p: Partial<TtsProfile>) => void;
}

export function VoiceDriver({ item, patch, preview }: Props) {
  const [voices, setVoices] = useState(localVoices);
  useEffect(() => {
    const refresh = () => setVoices(localVoices());
    window.speechSynthesis?.addEventListener('voiceschanged', refresh);
    return () => window.speechSynthesis?.removeEventListener('voiceschanged', refresh);
  }, []);
  const apply = (key: string) => {
    const [, driver, baseUrl, model, voice, params = {}] = templates[key];
    patch({ driver, baseUrl, model, voice, apiKey: '', method: 'POST', extra: JSON.stringify(params, null, 2) });
  };
  const offline = item.driver === 'web_speech';
  const http = item.driver === 'custom_http';
  return <>
    <div className="hub-tint rounded-xl flex gap-3 p-3 items-center flex-wrap">
      <strong>{offline ? '本机离线语音' : http ? '自建 HTTP' : item.driver === 'siliconflow' ? '硅基流动' : 'OpenAI 兼容'}</strong>
      <select className={field} aria-label="套用语音模板" value="" onChange={e => apply(e.target.value)}>
        <option value="" disabled>套用语音模板…</option>
        {['免密钥语音', '云端服务', '自建服务'].map((name, i) =>
          <optgroup key={name} label={name}>
            {Object.entries(templates).filter(([key, [, driver]]) =>
              (driver === 'web_speech' || key === 'local' ? 0 : driver === 'custom_http' ? 2 : 1) === i
            ).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
          </optgroup>)}
      </select>
      <span className="hub-muted">支持任意 OpenAI TTS 兼容端点。套用模板会重填地址、音色并清空密钥。</span>
    </div>
    {offline ? <SearchChoices label="本机音色" value={item.voice}
      options={[{ value: '', label: voices.length ? '自动选择（优先中文）' : '请安装 Windows 离线语音包' },
        ...voices.map(v => ({ value: v.voiceURI, label: v.name + ' · ' + v.lang }))]}
      select={voice => patch({ voice })} preview={voice => preview({ voice })} />
      : <Endpoint item={item} patch={patch} models={!http} preview={model => preview({ model })} />}
    {item.driver === 'openai_compat' && <>
      <p className="hub-muted">本地开源服务可免 Key 直连。请按服务端配置填写模型和音色 ID。</p>
      <label className="flex flex-col gap-1">兼容服务音色 ID
        <input className={field} value={item.voice} onChange={e => patch({ voice: e.target.value })}/>
      </label>
      <SearchChoices label="预设音色" value={item.voice} select={voice => patch({ voice })}
        preview={voice => preview({ voice })}
        options={['alloy','echo','fable','onyx','nova','shimmer'].map(value => ({ value, label: value }))} />
    </>}
    {http && <>
      <select className={field} aria-label="请求方式" value={item.method} onChange={e => patch({ method: e.target.value })}>
        <option>POST</option><option>GET</option>
      </select>
      <label className="flex flex-col gap-1">附加 JSON 参数 · 自动填入 text，GET 仅支持简单值，密钥请用专用输入框
        <textarea rows={6} className={field} value={item.extra} onChange={e => patch({ extra: e.target.value })}/>
      </label>
      <p className="hub-muted">GPT-SoVITS 请填写服务端参考音频路径与对应台词。Fish Speech 需支持 JSON 请求，可添加 reference_id 指定音色。</p>
    </>}
  </>;
}
