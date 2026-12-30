import type { RefObject } from 'react';
import type { AppConfig } from '../../types/pet';
import { CardTitle } from './HubIcon';

interface Props {
  dialog: RefObject<HTMLDialogElement | null>;
  app: AppConfig;
  configure: () => void;
}

export function HubGuideModal({ dialog, app, configure }: Props) {
  const shortcuts = [
    ['语音输入（按住说话）', app.stt.shortcutPtt],
    ['聊天', app.shortcutChat], ['屏幕陪看', app.screenWatch.shortcutWatch],
    ['隐身', app.shortcutHide], ['隐私捂眼', app.shortcutPrivacy],
    ['幽灵穿透', app.shortcutGhost], ['框选截屏', app.shortcutSnip],
  ];
  const close = () => dialog.current?.close();
  return <dialog ref={dialog} aria-labelledby="guide-title"
    className="m-auto w-[min(540px,92vw)] max-h-[88vh] rounded-2xl hub-solid hub-text border hub-border shadow-xl backdrop:bg-black/40 thin-scroll"
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="p-6 space-y-5 text-sm leading-relaxed">
      <header className="flex justify-between items-center">
        <h2 id="guide-title" className="text-lg font-bold">使用指南</h2>
        <button className="hub-muted hub-link-hover w-7 text-xl" aria-label="关闭使用指南" onClick={close}>×</button>
      </header>
      <section>
        <CardTitle icon="desktop">桌面互动</CardTitle>
        <p className="mt-1">点点她，摸摸头，来回搓揉，或戳一下肚子。戳多了她会闹别扭，按住 Shift 摸头就能一步哄好。</p>
        <p>拖到屏幕左右边缘或窗口顶沿松手就能停靠。鼠标放在她身上，按住 Ctrl 滚动滚轮，随时调整大小。</p>
      </section>
      <section>
        <CardTitle icon="life">灵魂与角色卡</CardTitle>
        <p className="mt-1">在「灵魂与性格」一键切换四套性格卡，也可以直接拖入或导入酒馆 V2 / V3 角色卡（PNG 或 JSON）。在设定集里写下关键词，聊到时她就能想起相关背景。用情境演出安排她在不同场合的动作。</p>
      </section>
      <section>
        <CardTitle icon="ai">她的小本本</CardTitle>
        <p className="mt-1">她会自动记下最近的对话和陪伴情景，定期整理对你的印象和挂在心上的小事。去「AI 与记忆」翻翻她的小本本吧。</p>
      </section>
      <section>
        <CardTitle icon="keyboard">快捷键速查</CardTitle>
        <dl className="grid grid-cols-2 gap-x-5 gap-y-2 my-3 text-xs">
          {shortcuts.map(([label, key]) => <div key={label} className="flex items-center justify-between gap-2 first:col-span-2">
            <dt className="shrink-0">{label}</dt>
            <dd><kbd className="block hub-tint px-2 py-1 rounded break-all">{key?.trim() || '未绑定'}</kbd></dd>
          </div>)}
        </dl>
        <button className="hub-link text-xs" onClick={() => { close(); configure(); }}>去配置快捷键 →</button>
      </section>
    </div>
  </dialog>;
}
