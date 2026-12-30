import { getCurrentWindow } from '@tauri-apps/api/window';
import { hubStyle } from '../features/hub/hubTheme';
import { HubThemeEditor } from '../features/hub/HubThemeEditor';
import { getSkin } from '../features/skin/skinAssets';
import '../features/hub/hub.css';
import { HubBoundary, DraftContext, readiness, EnableExtension } from '../features/hub/HubFeedback';
import { useEffect, useState, useRef } from 'react';
import { invoke, CMD } from '../services/commands';
import { WINDOW } from '../services/windows';
import { listen, EVT, type EventName, type Payload } from '../services/events';
import type {
  AiConfig,
  AppConfig,
  AudioBeatPayload,
  DailyStatsPayload,
  MemoryItem,
  ReminderItem,
} from '../types/pet';
import { Sidebar, ExtensionCenter, PageHeading, CaptureSettings, type TabKey } from '../features/hub/HubNavigation';
import RhythmTab from '../features/hub/RhythmTab';
import { ScreenWatchCard } from '../features/hub/ScreenWatchCard';
import AiMemoryTab from '../features/hub/AiMemoryTab';
import VoiceTab from '../features/hub/VoiceTab';
import AlarmReportTab from '../features/hub/AlarmReportTab';
import LifeTab from '../features/hub/LifeTab';
import DesktopTab from '../features/hub/DesktopTab';

const SILENT_BEAT: AudioBeatPayload = {
  isPlaying: false,
  rawActive: false,
  rmsEnergy: 0,
  highEnergy: 0,
  beatDensityBpm: 0,
  intensityTier: 'chill',
};

export default function HubWindow() {
  return <HubBoundary><HubContent /></HubBoundary>;
}

function HubContent() {
  const [tab, setTab] = useState<TabKey>(new URLSearchParams(location.search).get('tab') === 'alarm' ? 'alarm' : 'desktop');
  const currentTab = useRef(tab);
  currentTab.current = tab;
  const dirty = useRef(false);
  const go = (key: TabKey) => {
    if (key === currentTab.current) return;
    if (dirty.current && !window.confirm('有未保存的更改。放弃更改并切换页面？')) return;
    setTab(key);
  };
  const [liveBeat, setLiveBeat] = useState<AudioBeatPayload>(SILENT_BEAT);
  const [toast, setToast] = useState('');
  const [aiCfg, setAiCfg] = useState<AiConfig>({
    profiles: { active: '', items: [], bindings: {} },
    customPersona: '',
  });
  const [appCfg, setAppCfg] = useState<AppConfig | null>(null);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [reminders, setReminders] = useState<ReminderItem[]>([]);
  const [stats, setStats] = useState<DailyStatsPayload | null>(null);

  const [skinId, setSkinId] = useState('');
  const [accent, setAccent] = useState<string | null>();
  const ready = !!appCfg && accent !== undefined;
  useEffect(() => {
    if (!ready) return;
    const id = requestAnimationFrame(() => {
      const hub = getCurrentWindow();
      void hub.show().then(() => hub.setFocus());
    });
    return () => cancelAnimationFrame(id);
  }, [ready]);

  const toastTimerRef = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(toastTimerRef.current), []);
  const flash = (msg: string) => {
    setToast(msg);
    window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(''), 2600);
  };

  // 初始化拉取所有持久化配置与统计数据
  const loadAll = async () => {
    const [ai, app, mems, rems, st] = await Promise.all([
      invoke(CMD.get_ai_config),
      invoke(CMD.get_full_settings),
      invoke(CMD.get_memories),
      invoke(CMD.get_reminders),
      invoke(CMD.get_daily_stats),
    ]);
    setAiCfg(ai);
    setAppCfg(app);
    setMemories(mems);
    setReminders(rems);
    setStats(st);
  };

  useEffect(() => {
    if (tab !== 'rhythm') return;
    let cancelled = false;
    // 离开标签页或最小化期间可能错过静音事件。
    const resetPreview = () => {
      if (document.visibilityState === 'visible') setLiveBeat(SILENT_BEAT);
    };
    resetPreview();
    document.addEventListener('visibilitychange', resetPreview);
    let lastBeatUiAt = -Infinity;
    const subscription = listen(EVT.audio_beat, ({ payload }) => {
      if (cancelled || document.visibilityState !== 'visible') return;
      const now = performance.now();
      if (now - lastBeatUiAt >= 120 || !payload.isPlaying) {
        lastBeatUiAt = now;
        setLiveBeat(payload);
      }
    }, { target: WINDOW.hub });
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', resetPreview);
      void subscription.then((unlisten) => unlisten());
    };
  }, [tab]);

  // 订阅跨窗口同步事件
  useEffect(() => {
    void loadAll();
    let cancelled = false;
    const unlisteners: Array<() => void> = [];
    const safeListen = async <K extends EventName,>(event: K, handler: (e: { payload: Payload<K> }) => void) => {
      const fn = await listen(event, handler);
      if (cancelled) fn();
      else unlisteners.push(fn);
    };
    let generation = 0;
    const refreshAccent = async () => {
      const token = ++generation;
      const pack = await getSkin().catch(() => null);
      if (!cancelled && token === generation) {
        setAccent(pack?.manifest.theme?.accentColor ?? null);
        setSkinId(pack?.manifest.id ?? '');
      }
    };
    void refreshAccent();
    void Promise.all([
      safeListen(EVT.hub_alarm, () => go('alarm')),
      safeListen(EVT.watch_stopped, () => setAppCfg(prev => prev && ({
        ...prev, screenWatch: {...prev.screenWatch, enabled:false}
      }))),
      safeListen(EVT.skin_changed, () => {
        void refreshAccent();
        void invoke(CMD.get_memories).then(setMemories);
      }),
      safeListen(EVT.hot_reload_assets, refreshAccent),
      safeListen(EVT.memories_updated, () => {
        void invoke(CMD.get_memories).then((m) => {
          if (!cancelled) setMemories(m);
        });
      }),
      safeListen(EVT.reminders_updated, () => {
        void invoke(CMD.get_reminders).then((r) => {
          if (!cancelled) setReminders(r);
        });
      }),
      safeListen(EVT.size_changed, (e) => {
        const px = e.payload;
        setAppCfg((prev) =>
          prev ? { ...prev, logicalSize: px, globalScale: Number((px / 260).toFixed(2)) } : prev
        );
      }),
    ]);
    return () => {
      cancelled = true;
      for (const u of unlisteners) u();
      unlisteners.length = 0;
    };
  }, []);

  useEffect(() => {
    let live = true;
    const refresh = () => void invoke(CMD.get_daily_stats).then(s => { if (live) setStats(s); });
    window.addEventListener('focus', refresh);
    if (tab === 'alarm') refresh();
    const subs = tab === 'alarm' ? [EVT.hardware_stats, EVT.pomodoro_finished].map(event => listen(event, refresh)) : [];
    return () => {
      live = false;
      window.removeEventListener('focus', refresh);
      subs.forEach(sub => void sub.then(off => off()));
    };
  }, [tab]);

  // Serialize writes and merge only the submitted fields into the latest persisted state.
  const queue = useRef(Promise.resolve());
  const saveApp = (patch: Partial<AppConfig> = {}, success?: (saved: AppConfig) => void) => {
    const sttChanges = patch.stt && appCfg && Object.fromEntries(Object.entries(patch.stt).filter(([key, value]) =>
      value !== appCfg.stt[key as keyof typeof patch.stt]));
    const watch = patch.screenWatch;
    const watchChanges = watch && appCfg && Object.fromEntries(Object.entries(watch).filter(([key, value]) =>
      JSON.stringify(value) !== JSON.stringify(appCfg.screenWatch[key as keyof typeof watch])));
    if (!success) setAppCfg(prev => prev && { ...prev, ...patch });
    const job = queue.current.then(async () => {
      try {
        const persisted = await invoke(CMD.get_full_settings);
        const cfg = { ...persisted, ...patch };
        if (sttChanges) cfg.stt = { ...persisted.stt, ...sttChanges };
        if (watchChanges) cfg.screenWatch = { ...persisted.screenWatch, ...watchChanges };
        const failures = await invoke(CMD.update_settings, { cfg });
        const saved = await invoke(CMD.get_full_settings);
        if (queue.current === job) setAppCfg(saved);
        success?.(saved);
        flash(failures.length ? '快捷键注册失败 · ' + failures.join('、') : '设置已保存');
      } catch (e) {
        flash(String(e));
        const saved = await invoke(CMD.get_full_settings).catch(() => null);
        if (saved && queue.current === job) setAppCfg(saved);
      }
    });
    queue.current = job;
    return job;
  };
  const status = appCfg ? readiness(appCfg, aiCfg, skinId) : undefined;
  const enable = appCfg && (
    tab === 'alarm' && !appCfg.alarmReportEnabled ? { alarmReportEnabled: true }
    : tab === 'capture' && !appCfg.captureEnabled ? { captureEnabled: true }
    : tab === 'watch' && !appCfg.screenWatch.enabled ? { screenWatch: { ...appCfg.screenWatch, enabled: true } }
    : tab === 'rhythm' && (!appCfg.musicDanceEnabled || appCfg.musicMode === 'off')
      ? { musicDanceEnabled: true, musicMode: 'auto' as const } : null);

  return (
    <DraftContext.Provider value={dirty}>
    <div style={hubStyle(appCfg?.hubTheme, accent)} className="hub relative w-full h-full flex select-none overflow-hidden">
      <Sidebar app={appCfg} status={status} tab={tab} go={go} skinId={skinId} />
      {toast && (
        <div role="status" className="pointer-events-none fixed top-4 right-4 z-50 max-w-[360px] rounded-xl border hub-border hub-solid backdrop-blur-xl px-3 py-2 text-[11px] font-medium hub-link shadow-lg hub-shadow">
          {toast}
        </div>
      )}

      <main key={tab} className="thin-scroll flex-1 min-w-0 overflow-y-auto select-text">
        <div className="hub-page space-y-4">
          <PageHeading tab={tab} go={go} />
          {enable && <EnableExtension enable={() => void saveApp(enable)} />}
          {tab === 'life' && appCfg && <LifeTab global={aiCfg.customPersona} autoChat={appCfg.autoChatEnabled}
            setAutoChat={autoChatEnabled => void saveApp({ autoChatEnabled })} />}
          {tab === 'extensions' && appCfg && <ExtensionCenter app={appCfg} save={saveApp} go={go} />}
          {tab === 'capture' && appCfg && <CaptureSettings app={appCfg} save={saveApp} go={go} />}
          {tab === 'theme' && appCfg && <HubThemeEditor value={appCfg.hubTheme}
            change={(hubTheme, commit) => {
              setAppCfg(prev => prev && { ...prev, hubTheme });
              if (commit) queue.current = queue.current.then(() => invoke(CMD.set_hub_theme, { theme: hubTheme }))
                .catch(err => flash('主题保存失败 ' + String(err)));
            }} />}
          {tab === 'rhythm' && appCfg && (
            <RhythmTab
              appCfg={appCfg}
              setAppCfg={setAppCfg}
              liveBeat={liveBeat}
              saveApp={saveApp}
            />
          )}

          {tab === 'ai' && ready && (
            <AiMemoryTab
              skinId={skinId}
              aiCfg={aiCfg}
              setAiCfg={setAiCfg}
              memories={memories}
              setMemories={setMemories}
              flash={flash}
            />
          )}

          {tab === 'watch' && appCfg && <ScreenWatchCard app={appCfg} ai={aiCfg} save={saveApp} flash={flash}/>}
          {tab === 'voice' && appCfg && (
            <VoiceTab
              appCfg={appCfg}
              saveApp={saveApp}
              flash={flash}
            />
          )}

          {tab === 'alarm' && appCfg && (
            <fieldset disabled={!appCfg.alarmReportEnabled} className="space-y-4 min-w-0">
              {!appCfg.alarmReportEnabled && <p className="hub-muted text-xs">已暂停，重新启用后将补发到期提醒。</p>}
              <AlarmReportTab
                reminders={reminders}
                setReminders={setReminders}
                stats={stats}
                flash={flash}
              />
            </fieldset>
          )}

          {(tab === 'desktop' || tab === 'system') && appCfg && (
            <DesktopTab
              page={tab}
              appCfg={appCfg}
              setAppCfg={setAppCfg}
              saveApp={saveApp}
              flash={flash}
            />
          )}
        </div>
      </main>
    </div>
    </DraftContext.Provider>
  );
}
