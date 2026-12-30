import { windowLabel } from '../../services/windows';
import { useLayoutEffect, useRef, type PointerEvent } from 'react';
import { getCurrentWindow, PhysicalPosition, PhysicalSize } from '@tauri-apps/api/window';
import { menuOffsetKey, placeMenu, type MenuFrame, type Point } from './menuGeometry';

const key = windowLabel() === 'menu' ? menuOffsetKey : menuOffsetKey + windowLabel();

function readOffset(): Point | undefined {
  try {
    const p = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (Number.isFinite(p?.x) && Number.isFinite(p?.y)) return p;
  } catch { /* Ignore invalid preferences. */ }
}

export function useDraggableMenu(frame: MenuFrame) {
  const panel = useRef<HTMLDivElement>(null);
  const offset = useRef<Point | undefined>(undefined);
  const drag = useRef<Point | null>(null);
  const pos = useRef(placeMenu(frame, 320, offset.current));
  const win = getCurrentWindow();

  useLayoutEffect(() => {
    offset.current = readOffset();
    let disposed = false;
    const el = panel.current!;
    async function layout(first: boolean) {
      const next = placeMenu(frame, el.offsetHeight, offset.current);
      pos.current = next;
      await win.setPosition(new PhysicalPosition(next.x, next.y));
      if (disposed) return;
      await win.setSize(new PhysicalSize(next.width, next.height));
      if (first && !disposed) {
        await win.show();
        if (!disposed) await win.setFocus();
      }
    }
    void layout(true);
    const observer = new ResizeObserver(() => void layout(false));
    observer.observe(el);
    return () => { disposed = true; observer.disconnect(); };
  }, [frame]);

  function move(e: PointerEvent) {
    if (!drag.current) return;
    const { scale, origin } = frame;
    const next = placeMenu(frame, panel.current!.offsetHeight, {
      x: e.screenX - drag.current.x, y: e.screenY - drag.current.y,
    });
    pos.current = next;
    offset.current = { x: (next.x - origin.x) / scale, y: (next.y - origin.y) / scale };
    void win.setPosition(new PhysicalPosition(next.x, next.y));
  }

  function reset() {
    offset.current = undefined;
    localStorage.removeItem(key);
    const next = placeMenu(frame, panel.current!.offsetHeight);
    pos.current = next;
    void win.setPosition(new PhysicalPosition(next.x, next.y));
  }

  return { panel, reset, grip: {
    onPointerDown(e: PointerEvent) {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = {
        x: e.screenX - (pos.current.x - frame.origin.x) / frame.scale,
        y: e.screenY - (pos.current.y - frame.origin.y) / frame.scale,
      };
    },
    onPointerMove: move,
    onDoubleClick: reset,
    onLostPointerCapture() {
      drag.current = null;
      if (offset.current) localStorage.setItem(key, JSON.stringify(offset.current));
    },
  } };
}
