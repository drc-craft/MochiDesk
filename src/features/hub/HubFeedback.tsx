import { Component, createContext, useContext, useLayoutEffect, type ReactNode, useEffect, useState } from 'react';
import { CMD, invoke } from '../../services/commands';
import { usesLegacyStage } from '../interaction/lifeDirector';
import { getSkin } from '../skin/skinAssets';
import type { AiConfig, AppConfig, Connection, Profiles } from '../../types/pet';

export class HubBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div className="p-8 text-white bg-slate-900 h-full" role="alert">
      控制台无法显示当前页面。<button onClick={() => location.reload()}>重新加载</button>
    </div>;
  }
}

export const DraftContext = createContext<{current: boolean} | null>(null);

export function SaveBar({ dirty, save, discard, invalid }: {
  dirty: boolean; save: () => Promise<void>; discard: () => void; invalid?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const guard = useContext(DraftContext);
  useLayoutEffect(() => {
    if (!guard) return;
    guard.current = dirty;
    return () => { guard.current = false; };
  }, [dirty, guard]);
  if (!dirty) return null;
  return <div role="status" className="sticky bottom-2 z-20 rounded-xl hub-solid border hub-border shadow-lg flex items-center gap-2 p-2 text-xs">
    <span className="mr-auto px-2 hub-link">有未保存的更改</span>
    <button disabled={busy} className="hub-hover rounded-lg px-3 py-2" onClick={discard}>放弃</button>
    <button disabled={busy || invalid} className="hub-primary px-4 py-2"
      onClick={() => { setBusy(true); void save().finally(() => setBusy(false)); }}>保存更改</button>
  </div>;
}

export function PersonaPreview({ global, style }: { global: string; style?: string }) {
  const [base, setBase] = useState('');
  const [voice, setVoice] = useState('');
  useEffect(() => {
    let live = true;
    void getSkin().then(pack => {
      if (live) setBase(pack?.manifest.persona?.systemPrompt || '默认桌宠');
    }).catch(() => { if (live) setBase('读取失败'); });
    if (style === undefined) void invoke(CMD.get_life).then(config => {
      const { life } = config;
      if (live && !usesLegacyStage(config)) setVoice(life.presets[life.active_preset]?.persona_prompt || '');
    }).catch(() => { if (live) setVoice('读取失败'); });
    return () => { live = false; };
  }, [style === undefined]);
  return <details className="text-xs hub-muted hub-tint rounded-xl p-3 leading-relaxed">
    <summary className="cursor-pointer">实际生效人设预览 · 含当前草稿，保存后生效</summary>
    <p>角色卡人设留空时沿用皮肤身份。若有冲突，以全局补充为准。</p>
    <p className="mt-2 whitespace-pre-wrap break-words"><b>主角色设定　</b>{(style ?? voice).trim() || base}</p>
    <p className="mt-2 whitespace-pre-wrap break-words"><b>全局补充　</b>{global.trim() || '未设置'}</p>
  </details>;
}

export function EnableExtension({ enable }: { enable: () => void }) {
  return <div className="hub-tint rounded-xl p-3 text-xs flex items-center justify-between">
    此扩展已暂停<button className="hub-primary px-3" onClick={enable}>立即启用该扩展</button>
  </div>;
}

function bound<T extends Connection>(set: Profiles<T>, skin: string) {
  return set.items.find(p => p.id === set.bindings[skin]) ?? set.items.find(p => p.id === set.active) ?? set.items[0];
}

export function readiness(app: AppConfig, ai: AiConfig, skin: string) {
  const brain = bound(ai.profiles, skin);
  const voice = bound(app.ttsProfiles, skin);
  const connected = (p: Connection) => !!p?.baseUrl.trim() && (!!p.apiKey.trim() || /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(p.baseUrl));
  return {
    ai: !!brain?.model.trim() && connected(brain),
    voice: app.ttsEnabled && (voice?.driver === 'web_speech' || connected(voice)),
    extensions: [app.musicDanceEnabled && app.musicMode !== 'off', app.screenWatch.enabled,
      app.captureEnabled, app.alarmReportEnabled].filter(Boolean).length,
  };
}
