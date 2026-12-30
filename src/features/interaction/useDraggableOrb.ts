import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { emit, listen, EVT } from '../../services/events';

export type OrbId = 'music' | 'chat';

interface OrbRatio {
  xRatio: number;
  yRatio: number;
}

const ORB_STORAGE_KEY = 'mochidesk_orb_positions_v1';
const ORB_RESET_EVENT = EVT.orb_positions_reset;
const DRAG_THRESHOLD_PX = 5;

function readAllOrbPositions(): Partial<Record<OrbId, OrbRatio>> {
  try {
    let raw = window.localStorage.getItem(ORB_STORAGE_KEY);
    if (!raw) {
      raw = window.localStorage.getItem('starcat_orb_positions_v1');
      if (raw) {
        window.localStorage.setItem(ORB_STORAGE_KEY, raw);
        window.localStorage.removeItem('starcat_orb_positions_v1');
      }
    }
    const parsed = raw ? (JSON.parse(raw) as Partial<Record<OrbId, OrbRatio>>) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveOrbPosition(orbId: OrbId, ratio: OrbRatio | null): void {
  try {
    const all = readAllOrbPositions();
    if (ratio) all[orbId] = ratio;
    else delete all[orbId];
    if (Object.keys(all).length === 0) window.localStorage.removeItem(ORB_STORAGE_KEY);
    else window.localStorage.setItem(ORB_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // 忽略存储受限异常
  }
}

/** 清空所有悬浮球自定义坐标并通知主窗口复位 */
export function resetAllOrbPositions(): void {
  try {
    window.localStorage.removeItem(ORB_STORAGE_KEY);
  } catch {
    // ignore
  }
  void emit(ORB_RESET_EVENT).catch(() => {});
}

interface UseDraggableOrbOptions {
  orbId: OrbId;
  stageSize: number;
  orbSize: number;
  defaultPos: { left: number; top: number };
  onPositionCommit?: () => void;
}

/**
 * 悬浮圆球通用拖拽 Hook：
 * - 位移 < 5px 走原点击，>= 5px 进入拖拽并在松手时拦截 click；
 * - 以舞台比例 { xRatio, yRatio } 持久化并 clamp 在安全边距内；
 * - 松手 / 双击复位 / 控制台重置后触发免穿透白名单刷新。
 */
export function useDraggableOrb({
  orbId,
  stageSize,
  orbSize,
  defaultPos,
  onPositionCommit,
}: UseDraggableOrbOptions) {
  const [customRatio, setCustomRatio] = useState<OrbRatio | null>(() => readAllOrbPositions()[orbId] ?? null);
  const [dragPos, setDragPos] = useState<{ left: number; top: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const dragRef = useRef<{
    pointerId: number; startX: number; startY: number; originLeft: number; originTop: number; moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const onCommitRef = useRef(onPositionCommit);
  onCommitRef.current = onPositionCommit;

  const clampPos = (left: number, top: number) => {
    const pad = 4;
    const max = Math.max(pad, stageSize - orbSize - pad);
    return { left: Math.round(Math.min(max, Math.max(pad, left))), top: Math.round(Math.min(max, Math.max(pad, top))) };
  };

  const notifyCommit = () => window.requestAnimationFrame(() => onCommitRef.current?.());

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === ORB_STORAGE_KEY) {
        setCustomRatio(readAllOrbPositions()[orbId] ?? null);
        setDragPos(null);
        notifyCommit();
      }
    };
    window.addEventListener('storage', onStorage);
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    void listen(ORB_RESET_EVENT, () => {
      setCustomRatio(null);
      setDragPos(null);
      notifyCommit();
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      window.removeEventListener('storage', onStorage);
      unlisten?.();
    };
  }, [orbId]);

  const pos = dragPos
    ?? (customRatio
      ? clampPos(customRatio.xRatio * stageSize, customRatio.yRatio * stageSize)
      : clampPos(defaultPos.left, defaultPos.top));

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    clearTimeout(clickTimer.current);
    e.currentTarget.setPointerCapture(e.pointerId);
    suppressClickRef.current = false;
    dragRef.current = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, originLeft: pos.left, originTop: pos.top, moved: false };
  };

  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
      d.moved = true;
      setIsDragging(true);
    }
    if (d.moved) setDragPos(clampPos(d.originLeft + dx, d.originTop + dy));
  };

  const finishDrag = (e: PointerEvent<HTMLElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    e.stopPropagation();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    dragRef.current = null;
    if (!d.moved) return;
    const finalPos = clampPos(d.originLeft + (e.clientX - d.startX), d.originTop + (e.clientY - d.startY));
    const ratio: OrbRatio = {
      xRatio: Number((finalPos.left / Math.max(1, stageSize)).toFixed(4)),
      yRatio: Number((finalPos.top / Math.max(1, stageSize)).toFixed(4)),
    };
    saveOrbPosition(orbId, ratio);
    setCustomRatio(ratio);
    setDragPos(null);
    setIsDragging(false);
    suppressClickRef.current = true;
    window.setTimeout(() => { suppressClickRef.current = false; }, 120);
    notifyCommit();
  };

  const onClickCapture = (e: MouseEvent<HTMLElement>) => {
    if (!suppressClickRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    suppressClickRef.current = false;
  };

  const clickTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(clickTimer.current), []);
  const single = (action: () => void) => (event: MouseEvent<HTMLElement>) => {
    clearTimeout(clickTimer.current);
    if (!event.detail) action();
    else if (event.detail === 1) clickTimer.current = window.setTimeout(action, 500);
  };
  const onDoubleClick = (e: MouseEvent<HTMLElement>) => {
    e.stopPropagation();
    clearTimeout(clickTimer.current);
    saveOrbPosition(orbId, null);
    setCustomRatio(null);
    setDragPos(null);
    notifyCommit();
  };

  return {
    single, left: pos.left,
    top: pos.top,
    isDragging,
    isCustom: customRatio !== null,
    bind: { onPointerDown, onPointerMove, onPointerUp: finishDrag, onPointerCancel: finishDrag, onClickCapture, onDoubleClick },
  };
}
