import { useRef } from 'react';
import { HubGuideModal } from './HubGuideModal';
import type { readiness } from './HubFeedback';
import type { AppConfig } from '../../types/pet';
import { Brand, HubIcon, CardTitle } from './HubIcon';
import { SkinPicker } from './SkinPicker';
import type { SaveAppFn } from './hubShared';

const groups = [
  ['角色', ['desktop', 'life']],
  ['大脑', ['ai', 'voice']],
  ['扩展', ['extensions']],
  ['系统', ['system', 'theme']],
] as const;

const pages = {
  desktop: '角色与外观', life: '灵魂与性格', ai: 'AI 与记忆', voice: '语音与音色',
  extensions: '扩展中心', system: '常规与快捷键', theme: '界面与主题',
  rhythm: '音乐律动', watch: '屏幕陪看与解说', alarm: '闹钟与日报', capture: '划词速递与截屏 OCR',
};
export type TabKey = keyof typeof pages;
interface Navigation {
  tab: TabKey;
  go: (key: TabKey) => void;
}
const extensions = ['rhythm', 'watch', 'alarm', 'capture'] as const;
type Extension = typeof extensions[number];
const isExtension = (key: TabKey): key is Extension => extensions.some(id => id === key);

export function Sidebar({ app, tab, go, skinId, status }: Navigation & { app: AppConfig | null; status?: ReturnType<typeof readiness>; skinId: string }) {
  const guide = useRef<HTMLDialogElement>(null);
  const active = isExtension(tab) ? 'extensions' : tab;
  return <aside className="hub-sidebar thin-scroll flex flex-col">
    <Brand />
    <SkinPicker editingLife={tab === 'life'} skinId={skinId} />
    <nav aria-label="控制台">
      {groups.map(([label, items]) => <section key={label}>
        <h2>{label}</h2>
        {items.map(key => <button key={key} onClick={() => go(key)}
          aria-current={active === key ? 'page' : undefined}>
          <HubIcon name={key} />{pages[key]}
          {status && key === "extensions" && <small className="ml-auto opacity-75">{status.extensions}/{extensions.length}</small>}
          {status && (key === "ai" || key === "voice") && status[key] && <span className="ml-auto hub-link" title="已配置">●</span>}
        </button>)}
      </section>)}
    </nav>
    <button className="mt-auto flex items-center gap-2 px-3 pt-5 pb-2 text-xs hub-muted hub-link-hover"
      disabled={!app} aria-haspopup="dialog" onClick={() => guide.current?.showModal()}>
      <HubIcon name="guide" size={16} />使用指南
    </button>
    {app && <HubGuideModal dialog={guide} app={app} configure={() => go('system')} />}
  </aside>;
}

export function PageHeading({ tab, go }: Navigation) {
  return <header className="hub-heading">
    {isExtension(tab) && <button className="hub-muted hub-link-hover" onClick={() => go('extensions')}>
      <HubIcon name="back" size={15} />扩展中心
    </button>}
    <h1>{pages[tab]}</h1>
  </header>;
}

type Settings = { app: AppConfig; save: SaveAppFn };

export function ExtensionCenter({ app, save, go }: Settings & Pick<Navigation, 'go'>) {
  const { musicMode, screenWatch } = app;
  const entries: Record<Extension, {
    description: string; enabled: boolean; toggle: (on: boolean) => Partial<AppConfig>;
  }> = {
    rhythm: {
      description: '随系统音乐切换听歌律动与变速，显示音乐浮标。',
      enabled: app.musicDanceEnabled && musicMode !== 'off',
      toggle: on => ({ musicDanceEnabled: on, musicMode: on && musicMode === 'off' ? 'auto' : musicMode }),
    },
    watch: {
      description: '将白名单窗口截图发送给视觉服务。',
      enabled: screenWatch.enabled,
      toggle: enabled => ({ screenWatch: { ...screenWatch, enabled } }),
    },
    alarm: {
      description: '定时提醒与桌面日报，暂停时保留队列。',
      enabled: app.alarmReportEnabled,
      toggle: alarmReportEnabled => ({ alarmReportEnabled }),
    },
    capture: {
      description: '双击复制处理选文，框选识字或提问。',
      enabled: app.captureEnabled,
      toggle: captureEnabled => ({ captureEnabled, doubleCopyEnabled: captureEnabled && app.doubleCopyEnabled }),
    },
  };
  return <div className="hub-extensions">
    {extensions.map(key => {
      const { description, enabled, toggle } = entries[key];
      return <article key={key} className="hub-card hub-border border rounded-2xl">
        <span className="hub-tile"><HubIcon name={key} size={18} /></span>
        <div className="min-w-0">
          <strong>{pages[key]}</strong>
          <p className="hub-muted truncate text-xs" title={description}>{description}</p>
        </div>
        <label className="flex items-center gap-1.5 text-xs hub-muted">
          <input type="checkbox" disabled={!enabled} checked={enabled && app.stage[key]}
            aria-label={pages[key] + '显示在右键菜单'}
            onChange={e => void save({ stage: { ...app.stage, [key]: e.target.checked } })} />
          显示在右键菜单
        </label>
        <button className="hub-open hub-link" aria-label={'配置' + pages[key]} onClick={() => go(key)}>
          配置<HubIcon name="next" size={14} />
        </button>
        <input type="checkbox" role="switch" checked={enabled}
          aria-label={key === 'watch' ? '自动陪看白名单窗口' : pages[key]}
          onChange={e => void save(toggle(e.target.checked))} />
      </article>;
    })}
  </div>;
}

export function CaptureSettings({ app, save, go }: Settings & Pick<Navigation, 'go'>) {
  return <section className="hub-card rounded-2xl border hub-border p-5 space-y-4 text-xs">
    <CardTitle icon="capture">划词与框选</CardTitle>
    {!app.captureEnabled && <p className="hub-muted">框选和剪贴板历史已暂停。双击复制可单独开启，不保存历史。</p>}
    <label className="flex items-center justify-between gap-3">
      双击 Ctrl+C 显示翻译、解释与润色快捷操作
      <input type="checkbox" checked={app.doubleCopyEnabled}
        onChange={e => void save({ doubleCopyEnabled: e.target.checked })} />
    </label>
    <p>按 <kbd className="hub-tint rounded px-2 py-1">{app.shortcutSnip}</kbd> 框选屏幕。</p>
    <p className="hub-muted">视觉模型直接接收截图。其他模型接收 Windows 离线 OCR 识别出的文字。</p>
    <button className="hub-link" onClick={() => go('system')}>修改全局快捷键 →</button>
  </section>;
}
