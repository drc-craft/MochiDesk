import { useEffect, useRef, useState } from 'react';
import { invoke, CMD } from '../services/commands';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * 全屏透明十字准星框选截图遮罩（完成或按 Esc/右键立即销毁释放内存）。
 */
export default function SnipperWindow() {
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const [rect, setRect] = useState<Rect | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        void invoke(CMD.cancel_screen_snip);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button === 2) {
      void invoke(CMD.cancel_screen_snip);
      return;
    }
    if (e.button !== 0) return;
    startRef.current = { x: e.clientX, y: e.clientY };
    setRect({ x: e.clientX, y: e.clientY, w: 0, h: 0 });
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!startRef.current) return;
    const x = Math.min(startRef.current.x, e.clientX);
    const y = Math.min(startRef.current.y, e.clientY);
    const w = Math.abs(e.clientX - startRef.current.x);
    const h = Math.abs(e.clientY - startRef.current.y);
    setRect({ x, y, w, h });
  };

  const handleUp = () => {
    if (!startRef.current || !rect) {
      void invoke(CMD.cancel_screen_snip);
      return;
    }
    startRef.current = null;
    if (rect.w < 12 || rect.h < 12) {
      void invoke(CMD.cancel_screen_snip);
      return;
    }
    const dpr = window.devicePixelRatio || 1;
    const screenX = (window.screenX + rect.x) * dpr;
    const screenY = (window.screenY + rect.y) * dpr;
    void invoke(CMD.complete_screen_snip, {
      x: Math.round(screenX),
      y: Math.round(screenY),
      width: Math.round(rect.w * dpr),
      height: Math.round(rect.h * dpr),
    }).catch(() => {
      void invoke(CMD.cancel_screen_snip);
    });
  };

  return (
    <div
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={handleUp}
      onContextMenu={(e) => {
        e.preventDefault();
        void invoke(CMD.cancel_screen_snip);
      }}
      className="fixed inset-0 bg-slate-950/35 cursor-crosshair select-none overflow-hidden"
    >
      <div className="pointer-events-none fixed top-4 left-1/2 -translate-x-1/2 px-4 py-1.5 rounded-full bg-[#12202e]/90 border border-slate-300/50 text-slate-50 text-xs shadow-xl backdrop-blur-md">
        拖拽框选需要桌宠识别解读的区域 · 右键或 Esc 取消
      </div>

      {rect && rect.w > 2 && rect.h > 2 && (
        <div
          style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
          className="pointer-events-none fixed border-2 border-cyan-400 bg-cyan-300/10 shadow-[0_0_0_9999px_rgba(10,6,22,0.45)]"
        >
          <span className="absolute -top-6 left-0 px-1.5 py-0.5 rounded bg-slate-900/90 text-white text-[10px] tabular-nums">
            {Math.round(rect.w)} × {Math.round(rect.h)}
          </span>
        </div>
      )}
    </div>
  );
}
