import { menuChannel } from '../../services/actorRouting';
import { windowLabel } from '../../services/windows';
import { useEffect, useRef, useState } from 'react';
import { currentMonitor, getCurrentWindow } from '@tauri-apps/api/window';
import { CMD, invoke } from '../../services/commands';
import { HIT_MASK_SIZE, petMask } from '../stage/hitMask';
import { bodyBounds, type MenuData } from './menuGeometry';

type Info = Omit<MenuData, 'frame' | 'session'>;
type Actions = Record<string, (value: string | null) => unknown>;

export function useStageMenu(size: number, chat: boolean, blocked: boolean, info: Info, actions: Actions) {
  const [open, setOpen] = useState(false);
  const latest = useRef({ info, actions });
  latest.current = { info, actions };
  const channel = useRef<BroadcastChannel | null>(null);
  const current = useRef<MenuData | null>(null);
  const ticket = useRef(0);
  const state = open ? JSON.stringify(info) : null;

  useEffect(() => {
    const bus = new BroadcastChannel(menuChannel(windowLabel()));
    channel.current = bus;
    bus.onmessage = ({ data }) => {
      const menu = current.current;
      if (!menu) return;
      if (data.ready) return bus.postMessage(menu);
      if (data.session !== menu.session) return;
      if (data.close) {
        current.current = null;
        setOpen(false);
      }
      if (Object.hasOwn(latest.current.actions, data.action)) {
        void latest.current.actions[data.action](data.value);
      }
    };
    setOpen(false);
    return () => {
      ticket.current++;
      if (current.current) {
        bus.postMessage({ dismiss: true });
        void invoke(CMD.set_menu_layout, { open: false });
      }
      current.current = null;
      bus.close();
    };
  }, [size, chat, blocked]);

  useEffect(() => {
    if (!state || !current.current) return;
    Object.assign(current.current, latest.current.info);
    channel.current?.postMessage(current.current);
  }, [state]);

  async function show(y: number) {
    if (blocked) return;
    const token = ++ticket.current;
    const bounds = bodyBounds(petMask(), HIT_MASK_SIZE, size);
    const [origin, monitor, scale] = await Promise.all([
      getCurrentWindow().outerPosition(), currentMonitor(), getCurrentWindow().scaleFactor(),
    ]);
    if (!monitor || token !== ticket.current) return;
    await invoke(CMD.set_menu_layout, { open: true });
    if (token !== ticket.current) return invoke(CMD.set_menu_layout, { open: false });
    current.current = {
      ...latest.current.info, session: Date.now(),
      frame: { origin, area: monitor.workArea, scale, ...bounds, y },
    };
    setOpen(true);
    channel.current?.postMessage(current.current);
  }
  return { open, show };
}
