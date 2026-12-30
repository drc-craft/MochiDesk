import { menuChannel } from '../services/actorRouting';
import { windowLabel } from '../services/windows';
import { useEffect, useState } from 'react';
import { CMD, invoke } from '../services/commands';
import { ContextMenu } from '../features/interaction/ContextMenu';
import type { MenuData } from '../features/interaction/menuGeometry';

const bus = new BroadcastChannel(menuChannel(windowLabel()));

export default function MenuWindow() {
  const [menu, setMenu] = useState<MenuData>();
  useEffect(() => {
    bus.onmessage = ({ data }) => {
      if (data.dismiss) setMenu(undefined);
      else if (data.frame) setMenu(prev => prev && prev.session === data.session
        ? { ...data, frame: prev.frame } : data);
    };
    bus.postMessage({ ready: true });
    return () => { bus.onmessage = null; };
  }, []);
  if (!menu) return null;

  let closing = false;
  async function send(action?: string, value?: string | null, close = true) {
    if (closing) return;
    if (close) {
      closing = true;
      setMenu(undefined);
      await invoke(CMD.set_menu_layout, { open: false });
    }
    bus.postMessage({ session: menu!.session, action, value, close });
  }
  return <ContextMenu key={menu.session} menu={menu} send={send} />;
}
