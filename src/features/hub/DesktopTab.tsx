import { BridgeCard } from './BridgeCard';
import { ActorsCard } from './ActorsCard';
import { SaveBar } from './HubFeedback';
import { CardTitle } from './HubIcon';
import { menuOffsetKey } from '../interaction/menuGeometry';
import { CustomSelect } from './CustomSelect';
import { useEffect, useRef, useState } from 'react';
import { invoke, CMD } from '../../services/commands';
import { resetAllOrbPositions } from '../interaction/useDraggableOrb';
import type { AppConfig } from '../../types/pet';
import type { FlashFn, SaveAppFn } from './hubShared';

interface DesktopTabProps {
  page: 'desktop' | 'system';
  appCfg: AppConfig;
  setAppCfg: (cfg: AppConfig) => void;
  saveApp: SaveAppFn;
  flash: FlashFn;
}

const SHORTCUT_FIELDS: ReadonlyArray<{
  key: 'shortcutChat' | 'shortcutSnip' | 'shortcutPrivacy' | 'shortcutGhost' | 'shortcutHide' | 'shortcutWatch' | 'shortcutPtt';
  label: string;
}> = [
  { key: 'shortcutChat', label: '聊天呼出快捷键' },
  { key: 'shortcutSnip', label: '框选看屏 / OCR' },
  { key: 'shortcutPrivacy', label: '隐私捂眼模式' },
  { key: 'shortcutGhost', label: '幽灵穿透模式' },
  { key: 'shortcutHide', label: '一键隐身 / 现身（默认 Alt+H）' },
  { key: 'shortcutPtt', label: '按住说话（语音输入）' },
  { key: 'shortcutWatch', label: '锁定或停止陪看' },
];

export default function DesktopTab({
  page,
  appCfg,
  setAppCfg,
  saveApp,
  flash,
}: DesktopTabProps) {
  async function importPack() {
    setImporting(true);
    try {
      const name = await invoke(CMD.import_mochipack, {});
      if (name) flash('已换上 ' + name);
    } catch (error) { flash(String(error)); }
    finally { setImporting(false); }
  }
  const fields = (cfg: AppConfig) => ({
    shortcutChat: cfg.shortcutChat, shortcutSnip: cfg.shortcutSnip, shortcutPrivacy: cfg.shortcutPrivacy,
    shortcutGhost: cfg.shortcutGhost, shortcutHide: cfg.shortcutHide, shortcutWatch: cfg.screenWatch.shortcutWatch,
    shortcutPtt: cfg.stt?.shortcutPtt ?? '',
    keywordDraft: cfg.privacyKeywords.join(', '),
  });
  const [draft, setDraft] = useState(fields(appCfg));
  const [importing, setImporting] = useState(false);
  const submit = () => {
    const { shortcutWatch, shortcutPtt, keywordDraft, ...keys } = draft;
    return saveApp({ ...keys, stt: { ...(appCfg.stt ?? { baseUrl: 'https://api.siliconflow.cn/v1', apiKey: '', model: 'FunAudioLLM/SenseVoiceSmall', language: 'zh', autoSend: true }), shortcutPtt }, screenWatch: { ...appCfg.screenWatch, shortcutWatch },
      privacyKeywords: keywordDraft.split(/[,，]/).map(s => s.trim()).filter(Boolean) },
      saved => setDraft(prev => prev === draft ? fields(saved) : prev));
  };
  // 桌宠显示尺寸滑块 100ms 节流 + 单飞互斥锁，防止快速拖动引发 Win32 WM_SIZE / WebView2 死锁
  const sizeThrottleTimerRef = useRef<number | null>(null);
  const pendingSizeRef = useRef<number | null>(null);
  const isResizingRef = useRef(false);

  const flushPetSize = () => {
    if (isResizingRef.current) return;
    const nextPx = pendingSizeRef.current;
    if (nextPx === null) return;
    pendingSizeRef.current = null;
    isResizingRef.current = true;
    void invoke(CMD.set_pet_size, { size: nextPx })
      .catch(() => {})
      .finally(() => {
        isResizingRef.current = false;
        if (pendingSizeRef.current !== null && sizeThrottleTimerRef.current === null) {
          sizeThrottleTimerRef.current = window.setTimeout(() => {
            sizeThrottleTimerRef.current = null;
            flushPetSize();
          }, 100);
        }
      });
  };

  const schedulePetSize = (px: number) => {
    pendingSizeRef.current = px;
    if (sizeThrottleTimerRef.current === null) {
      sizeThrottleTimerRef.current = window.setTimeout(() => {
        sizeThrottleTimerRef.current = null;
        flushPetSize();
      }, 100);
    }
  };

  const commitPetSize = (px: number) => {
    if (sizeThrottleTimerRef.current !== null) {
      window.clearTimeout(sizeThrottleTimerRef.current);
      sizeThrottleTimerRef.current = null;
    }
    pendingSizeRef.current = null;
    void saveApp({
      logicalSize: px,
      globalScale: Number((px / 260).toFixed(2)),
    });
  };

  useEffect(() => {
    return () => {
      if (sizeThrottleTimerRef.current !== null) {
        window.clearTimeout(sizeThrottleTimerRef.current);
      }
    };
  }, []);

  return (
    <div className="space-y-3.5 text-xs">
      {page === 'desktop' ? <>
        <div className="rounded-2xl border hub-border hub-card p-4 flex items-center justify-between gap-3">
          <div><CardTitle icon="life">角色包</CardTitle>
            <p className="hub-muted mt-1">也可以将 .mochipack 拖到桌宠上，确认后立即换装。</p></div>
          <button type="button" disabled={importing} onClick={importPack}
            className="px-3 py-2 rounded-lg border hub-border hub-hover hub-text whitespace-nowrap">
            {importing ? '正在导入…' : '导入角色包'}
          </button>
        </div>
        <ActorsCard flash={flash} />
        <section className="rounded-2xl border hub-border hub-card p-4 space-y-3">
          {([['alwaysOnTop','桌宠始终置顶'], ['theatreVoice','小剧场朗读（需开启全局语音）']] as const).map(([key,label]) =>
            <label key={key} className="flex justify-between">{label}
              <input type="checkbox" checked={appCfg.stage?.[key] ?? (key === 'alwaysOnTop')}
                onChange={e => void saveApp({stage:{...appCfg.stage,[key]:e.target.checked}})} />
            </label>)}
        </section>
        <div className="rounded-2xl border hub-border hub-card p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <CardTitle icon="desktop">显示与缩放</CardTitle>
            <button
              type="button"
              onClick={() => {
                resetAllOrbPositions();
                localStorage.removeItem(menuOffsetKey);
                flash('↺ 已重置悬浮球和菜单位置');
              }}
              className="px-2.5 py-1 rounded-lg border hub-border hub-card hub-hover text-[11px] hub-text cursor-pointer whitespace-nowrap"
            >
              ↺ 重置悬浮球和菜单位置
            </button>
          </div>

          <label className="flex flex-col gap-1.5">
            <div className="flex justify-between">
              <span>桌宠显示尺寸</span>
              <span className="hub-link font-semibold tabular-nums">{appCfg.logicalSize} px</span>
            </div>
            <input
              type="range"
              min={160}
              max={560}
              step={10}
              value={appCfg.logicalSize}
              onChange={(e) => {
                const px = Number(e.target.value);
                const sc = Number((px / 260).toFixed(2));
                setAppCfg({ ...appCfg, globalScale: sc, logicalSize: px });
                schedulePetSize(px);
              }}
              onPointerUp={e => commitPetSize(+e.currentTarget.value)}
              onKeyUp={e => commitPetSize(+e.currentTarget.value)}
            />
            <span className="text-[10.5px] hub-muted">
              160px ~ 560px 无级调节，与桌面 Ctrl + 滚轮双向实时同步
            </span>
          </label>

          <label className="flex flex-col gap-1.5">
            <div className="flex justify-between">
              <span>气泡与文字缩放</span>
              <span className="hub-link font-semibold tabular-nums">{appCfg.bubbleScale ?? 100}%</span>
            </div>
            <input type="range" min={80} max={150} step={5} value={appCfg.bubbleScale ?? 100}
              onChange={e => setAppCfg({ ...appCfg, bubbleScale: Number(e.target.value) })}
              onPointerUp={e => void saveApp({ bubbleScale: Number(e.currentTarget.value) })}
              onKeyUp={e => void saveApp({ bubbleScale: Number(e.currentTarget.value) })} />
          </label>
          <label className="flex items-center justify-between">
            显示角色旁快捷聊天小圆钮
            <input type="checkbox" checked={appCfg.showChatButton ?? true}
              onChange={e => void saveApp({ showChatButton: e.target.checked })} />
          </label>
        </div>
        <div className="rounded-2xl border hub-border hub-card p-4 space-y-3.5">
          <CardTitle icon="life">光标、特效与停靠</CardTitle>
          <label className="flex items-center justify-between gap-4">
            触摸光标
            <CustomSelect label="触摸光标" value={appCfg.cursorOverride ?? 'skin'}
              options={[
                { value: 'skin', label: '跟随角色皮肤默认' }, { value: 'default', label: '系统原生指针' },
                { value: 'cat_paw', label: '猫爪' }, { value: 'water_bubble', label: '水泡' },
                { value: 'sparkles', label: '星光' },
              ]} onChange={v => void saveApp({ cursorOverride: v as AppConfig['cursorOverride'] })} />
          </label>

          <div className="flex flex-col gap-2.5 pt-1">
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span>氛围粒子小特效（星芒 / 气泡 / 听歌音符）</span>
              <input
                type="checkbox"
                checked={appCfg.ambientVfxEnabled}
                onChange={(e) => void saveApp({ ambientVfxEnabled: e.target.checked })}
              />
            </label>
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span>显示 CPU / RAM 状态（贴边时自动隐藏）</span>
              <input
                type="checkbox"
                checked={appCfg.showHwCapsule}
                onChange={(e) => void saveApp({ showHwCapsule: e.target.checked })}
              />
            </label>
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span>拖拽松手后落到任务栏，关闭后可自由悬停</span>
              <input
                type="checkbox"
                checked={appCfg.gravityEnabled}
                onChange={(e) => void saveApp({ gravityEnabled: e.target.checked })}
              />
            </label>
          </div>
        </div>
      </> : <>
        <div className="rounded-2xl border hub-border hub-card p-4 space-y-3">
          <CardTitle icon="system">全屏避让</CardTitle>
          <label className="flex items-center justify-between gap-3 cursor-pointer">
            <div>
              <div className="font-semibold hub-text">全屏游戏或视频播放时隐藏桌宠</div>
              <div className="text-[11px] hub-muted">
                使用系统截屏（Win + Shift + S）时保持可见。
              </div>
            </div>
            <input
              type="checkbox"
              checked={appCfg.hideOnFullscreen}
              onChange={(e) => void saveApp({ hideOnFullscreen: e.target.checked })}
            />
          </label>
        </div>

        {/* 卡片 C：全局快捷键与隐私敏感词 */}
        <div className="rounded-2xl border hub-border hub-card p-4 space-y-3.5">
          <CardTitle icon="keyboard">全局快捷键与隐私敏感词</CardTitle>
          <div className="grid grid-cols-2 gap-3">
            {SHORTCUT_FIELDS.map(({ key, label }) => (
              <label key={key} className="flex flex-col gap-1">
                <span className="hub-muted">{label}</span>
                <input
                  readOnly value={draft[key]} placeholder="按键录制 · 退格清除"
                  title="按下组合键录制，退格清除"
                  onKeyDown={e => {
                    if (e.key === 'Tab' || e.nativeEvent.isComposing || e.keyCode === 229) return;
                    e.preventDefault();
                    if (e.repeat || ['Shift','Control','Alt','Meta','Escape'].includes(e.key)) return;
                    const combo = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift',
                      e.metaKey && 'Super', e.code.replace(/^(Key|Digit)/, '')].filter(Boolean).join('+');
                    setDraft({...draft, [key]: e.key === 'Backspace' ? '' : combo});
                  }}
                  className="rounded-lg hub-card border hub-border px-2.5 py-1.5 outline-none hub-focus"
                />
              </label>
            ))}
          </div>

          <label className="flex flex-col gap-1">
            <span className="hub-muted">隐私捂眼与跳过剪贴板敏感词（逗号分隔）</span>
            <input
              value={draft.keywordDraft}
              onChange={(e) => setDraft({...draft, keywordDraft:e.target.value})}
              className="rounded-lg hub-card border hub-border px-2.5 py-1.5 outline-none hub-focus"
            />
          </label>

          <SaveBar dirty={JSON.stringify(fields(appCfg)) !== JSON.stringify(draft)}
            save={submit} discard={() => setDraft(fields(appCfg))} />
        </div>
        <details className="rounded-2xl border hub-border hub-card p-4">
          <summary className="cursor-pointer text-sm font-semibold">高级 · 开发者插件桥（MochiBridge）</summary>
          <BridgeCard config={appCfg.bridge} save={saveApp} />
        </details>
      </>}
    </div>
  );
}
