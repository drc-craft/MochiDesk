import { CastMenu, row, type CastPage } from './CastMenu';
import type { CastMember } from '../../services/commands';
import { windowLabel } from '../../services/windows';
import { useEffect, useState } from 'react';
import { invoke, CMD } from '../../services/commands';
import { PosePreview } from './PosePreview';
import type { MenuData } from './menuGeometry';
import { useDraggableMenu } from './useDraggableMenu';
import { MenuIcon } from './MenuIcon';

interface Props {
  menu: MenuData;
  send: (action?: string, value?: string | null, close?: boolean) => Promise<void>;
}

export function ContextMenu({ menu, send }: Props) {
  const guest = windowLabel().startsWith('menu-pet-');
  const { panel, reset, grip } = useDraggableMenu(menu.frame);
  const { timer: pomodoroActive, music: musicEnabled, accent } = menu;
  const [locked,setLocked] = useState(false);
  useEffect(() => {
    if (guest || !menu.stage.watch) return;
    void invoke(CMD.get_screen_watch_status).then(s => setLocked(s.locked))
      .catch(err => void send('notice', String(err)));
  }, [menu.session, menu.stage.watch]);
  const [actors,setActors] = useState<CastMember[]>([]);
  const [skins,setSkins] = useState<[string,string][]>([]);
  useEffect(() => {
    void invoke(CMD.actor_cast).then(setActors).catch(err => send('notice',String(err)));
    void invoke(CMD.list_skins).then(setSkins).catch(err => send('notice',String(err)));
  }, [menu.session]);
  const watch = (toggle: boolean) => send(toggle ? 'watch' : 'peek');
  const [subMenu, setSubMenu] = useState<'none' | 'reminder' | 'pose' | CastPage>('none');
  useEffect(() => {
    const dismiss = () => void send();
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') dismiss(); };
    window.addEventListener('blur', dismiss);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('blur', dismiss);
      window.removeEventListener('keydown', escape);
    };
  }, [send]);

  return (
    <div className="pet-menu thin-scroll flex flex-col gap-0.5 overflow-y-auto rounded-2xl border p-1.5 text-[11.5px] select-none"
      ref={panel} onContextMenu={e => e.preventDefault()}
      style={{ maxHeight: Math.min(450, menu.frame.area.size.height / menu.frame.scale),
        ['--skin-accent' as string]: /^#[0-9a-f]{6}$/i.test(accent) ? accent : '#56c4bd' }}>
      <div className="sticky top-0 z-10 flex items-center shrink-0">
        <div {...grip} title="拖动定位，双击复位" className="flex flex-1 justify-center gap-2 py-2 pl-5 font-semibold cursor-grab active:cursor-grabbing touch-none">
          <span aria-hidden="true" className="skin-accent tracking-widest">⠿</span> 动作与控制
        </div>
        <button type="button" className="skin-accent rounded-lg cursor-pointer px-1.5 text-sm" title="恢复菜单默认位置" onClick={reset}><MenuIcon name="reset" /></button>
      </div>
      {subMenu === 'pose' ? (
        <PosePreview items={menu.items} active={menu.active} select={id => void send('pose', id, false)}
          done={() => void send()} back={() => setSubMenu('none')} />
        ) : subMenu === 'cast' || subMenu === 'skin' || subMenu === 'preset' ?
          <CastMenu page={subMenu} actors={actors} skins={skins} send={send} back={() => setSubMenu('none')} />
        : guest ? <>
          <button className={row} onClick={() => setSubMenu('preset')}>切换性格 ▸</button>
          <button className={row} onClick={() => setSubMenu('skin')}>切换皮肤 ▸</button>
          <button className="text-left p-2 rounded-xl hover:bg-[var(--skin-hover)]" onClick={() => setSubMenu('pose')}>姿势预览 ▸</button>
          <button className="text-left p-2 rounded-xl hover:bg-[var(--skin-hover)]" onClick={() => send('dismiss')}>遣返这只伴宠</button>
        </> : <>
        <button
          type="button"
          onClick={() => send('chat')}
          className="w-full text-left px-2.5 py-1.5 rounded-xl hover:bg-[var(--skin-hover)] flex items-center gap-2 transition cursor-pointer"
        >
          <MenuIcon name="chat" />
          <span className="flex-1">找桌宠聊聊</span>
        </button>
        <button
          type="button"
          onClick={() => send('talk')}
          className="w-full text-left px-2.5 py-1.5 rounded-xl hover:bg-[var(--skin-hover)] flex items-center gap-2 transition cursor-pointer"
        >
          <MenuIcon name="talk" />
          <span className="flex-1">让桌宠搭话</span>
        </button>
        <button className={row} onClick={() => setSubMenu('cast')}>
          <MenuIcon name="pose" />同台伴宠 <span className="ml-auto skin-accent">{actors.length || 1}/4 ▸</span>
        </button>
        {menu.stage.watch && <><button className="flex items-center gap-2 text-left px-2.5 py-1.5 rounded-xl hover:bg-[var(--skin-hover)] cursor-pointer" onClick={()=>watch(false)}><MenuIcon name="watch" /> 凑过来看一眼</button>
        <button className="flex items-center gap-2 text-left px-2.5 py-1.5 rounded-xl hover:bg-[var(--skin-hover)] cursor-pointer" onClick={()=>watch(true)}>
          <MenuIcon name={locked ? "check" : "mic"} /> {locked ? "停止陪看并解锁" : "锁定窗口陪看 / 赛事解说"}
        </button></>}
        {menu.stage.capture && <button
          type="button"
          onClick={() => send('snip')}
          className="w-full text-left px-2.5 py-1.5 rounded-xl hover:bg-[var(--skin-hover)] flex items-center gap-2 transition cursor-pointer"
        >
          <MenuIcon name="snip" />
          <span className="flex-1">框选截屏</span>
          <span className="text-[9.5px] text-[color:var(--skin-accent)]">{menu.shortcutSnip}</span>
        </button>}

        {menu.stage.alarm && <>
        <button
          type="button"
          onClick={() => setSubMenu((cur) => (cur === 'reminder' ? 'none' : 'reminder'))}
          className={`w-full text-left px-2.5 py-1.5 rounded-xl flex items-center gap-2 transition cursor-pointer ${
            subMenu === 'reminder' ? 'bg-[var(--skin-hover)] text-white' : 'hover:bg-[var(--skin-hover)]'
          }`}
        >
          <MenuIcon name="alarm" />
          <span className="flex-1">快捷提醒</span>
          <span className="text-[10px] text-[color:var(--skin-accent)]">{subMenu === 'reminder' ? '▾' : '▸'}</span>
        </button>
        {subMenu === 'reminder' && (
          <div className="my-0.5 ml-2 pl-2 border-l border-[var(--skin-glow)] flex flex-col gap-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => send('reminder', '5')}
              className="text-left px-2 py-1 rounded-lg hover:bg-[var(--skin-hover)] cursor-pointer"
            >
              5 分钟后提醒
            </button>
            <button
              type="button"
              onClick={() => send('reminder', '15')}
              className="text-left px-2 py-1 rounded-lg hover:bg-[var(--skin-hover)] cursor-pointer"
            >
              15 分钟后提醒
            </button>
            <button
              type="button"
              onClick={() => send('timer')}
              className="text-left px-2 py-1 rounded-lg hover:bg-[var(--skin-hover)] flex items-center justify-between cursor-pointer"
            >
              <span><MenuIcon name="alarm" /> 25 分钟番茄钟</span>
              {pomodoroActive && <span className="text-[9px] text-amber-200">进行中</span>}
            </button>
            <button
              type="button"
              onClick={() => send('hub', 'alarm')}
              className="text-left px-2 py-1 rounded-lg hover:bg-[var(--skin-hover)] cursor-pointer"
            >
              <MenuIcon name="edit" /> 自定义提醒…
            </button>
          </div>
        )}

        </>}
        {/* 二级：姿势预览 */}
        <button
          type="button"
          onClick={() => setSubMenu('pose')}
          className={`w-full text-left px-2.5 py-1.5 rounded-xl flex items-center gap-2 transition cursor-pointer hover:bg-[var(--skin-hover)]`}
        >
          <MenuIcon name="pose" />
          <span className="flex-1">姿势预览</span>
          <span className="text-[10px] text-[color:var(--skin-accent)]">▸</span>
        </button>


        {menu.stage.rhythm && musicEnabled && <button
          type="button"
          onClick={() => send('music')}
          className="w-full text-left px-2.5 py-1.5 rounded-xl hover:bg-[var(--skin-hover)] flex items-center gap-2 transition cursor-pointer"
        >
          <MenuIcon name="music" />
          <span className="flex-1">听歌联动</span>
          <span className="ml-auto skin-accent">开</span>
        </button>}

        <div className="my-1 border-t border-white/10" />

        <button
          type="button"
          onClick={() => send('hub')}
          className="w-full text-left px-2.5 py-1.5 rounded-xl hover:bg-[var(--skin-hover)] flex items-center gap-2 transition cursor-pointer"
        >
          <MenuIcon name="hub" />
          <span className="flex-1">MochiDesk 控制台</span>
        </button>
        <button
          type="button"
          onClick={() => send('hide')}
          className="w-full text-left px-2.5 py-1.5 rounded-xl hover:bg-rose-500/30 text-[color:var(--skin-accent)] hover:text-rose-100 flex items-center gap-2 transition cursor-pointer"
        >
          <MenuIcon name="hide" />
          <span className="flex-1">隐藏到托盘</span>
          <span className="text-[9.5px] text-[color:var(--skin-accent)]">{menu.shortcutHide}</span>
        </button>
        </>}
    </div>
  );
}
