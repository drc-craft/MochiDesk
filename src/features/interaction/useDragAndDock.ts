import { companion } from '../../services/windows';
import { blocksTouch } from './touchGuard';
import { useCallback, useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import { invoke, CMD } from '../../services/commands';
import { listen, EVT, type EventName, type Payload } from '../../services/events';
import { getPoseMetaSync } from '../../constants/sprites';
import type {
  ActionPoseKey,
  BubbleMessage,
  BubbleTone,
  DockMode,
  PetStateKey,
  PokeTolerance,
} from '../../types/pet';
import { applyLifeTouch, type LifeTouchBridge, type TouchZone } from './lifeTouch';
import { relativeY } from './behaviorDirector';
import type { Zones } from '../skin/skinTypes';
import { hitZone, legacyHappyZone, legacyTouchZone, visibleMediaPoint } from '../skin/zones';
import { isPointOnPetBody, petMask, HIT_MASK_SIZE } from '../stage/hitMask';
import { pickDialogue } from '../skin/dialogues';
import { EMOTION_PROMPTS, ttsPlayer } from '../audio/ttsPlayer';
import type { ShowBubbleOptions } from './useBubbleController';

const MAX_SWING_DEG = 18;
const POKE_WARN_DURATION_MS = 2800;
const ANGRY_DURATION_MS = 6000;
const POKE_ANNOY_RESET_MS = 8000;
const DIZZY_DURATION_MS = 3000;
const CLICK_DRAG_THRESHOLD_PX = 7;
const RESIZE_THROTTLE_MS = 70;
const RESIZE_MASK_SETTLE_MS = 150;
const MIN_PET_SIZE = 160;
const MAX_PET_SIZE = 560;

export interface DragPoseBridge extends LifeTouchBridge {
  activeActionPose: ActionPoseKey | null;
  shouldFlipX: boolean;
  zones?: Zones;
  mediaLayer: RefObject<HTMLDivElement | null>;
  manualPreview: string | null;
  timedP1Key: PetStateKey | null;
  pokeTolerance: PokeTolerance;
  ghostMode: boolean;
  chatBarOpen: boolean;
  onBodyTouch?: (input: boolean | number) => string;
  onClearTimedP4: () => void;
  onTriggerP1: (key: PetStateKey, durationMs: number) => void;
  onTriggerPurrEnjoy: () => void;
  onTriggerHappyPet: (soothe?: boolean, special?: boolean) => void;
  onIncrementPoseEntryNonce: () => void;
  onUpdateOverPetBody: (x: number, y: number) => void;
  onPushHitMask: (immediate?: boolean) => void;
}

interface UseDragAndDockOptions {
  containerRef: RefObject<HTMLDivElement | null>;
  petBoxRef: RefObject<HTMLDivElement | null>;
  windowSizeRef: MutableRefObject<number>;
  bubbleRefVal: MutableRefObject<BubbleMessage | null>;
  lastInteractTsRef: MutableRefObject<number>;
  pokeAnnoyCountRef: MutableRefObject<number>;
  pokeResetTimerRef: MutableRefObject<number | null>;
  bridgeRef: MutableRefObject<DragPoseBridge>;
  showBubble: (text: string, tone: BubbleTone, durationMs: number, opts?: ShowBubbleOptions) => void;
}

/**
 * 窗口拎起拖拽速度/加速度物理惯性追踪、松手归零、摇晃眩晕、
 * `drag-ended` / `dock-mode-changed` / `gravity-landed` 同步、
 * Shift+左键揉搓、点击部位热区与傲娇耐戳度惹毛，以及 Ctrl+滚轮缩放互斥节流。
 */
export function useDragAndDock({
  containerRef,
  petBoxRef,
  windowSizeRef,
  bubbleRefVal,
  lastInteractTsRef,
  pokeAnnoyCountRef,
  pokeResetTimerRef,
  bridgeRef,
  showBubble,
}: UseDragAndDockOptions) {
  const [isDragging, setIsDragging] = useState(false);
  const [isDizzy, setIsDizzy] = useState(false);
  const [dockMode, setDockMode] = useState<DockMode>('free');
  const swingRef = useRef<HTMLDivElement>(null);

  const dockModeRef = useRef<DockMode>('free');
  useEffect(() => {
    dockModeRef.current = dockMode;
  }, [dockMode]);

  const angleRef = useRef(0);
  const pointerDownRef = useRef(false);
  const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);
  const dragStartedRef = useRef(false);
  const draggedPastThresholdRef = useRef(false);
  const shiftRubbingRef = useRef(false);
  const shiftRubAccumRef = useRef(0);
  const shiftRubLastXRef = useRef<number | null>(null);
  const lastDragDxRef = useRef(0);
  const lastDragVxRef = useRef(0);
  const lastMoveTimeRef = useRef(0);
  const dragIdleTimerRef = useRef<number | null>(null);
  const dragShakeAccumRef = useRef(0);
  const dragDirRef = useRef(0);
  const dragFlipCountRef = useRef(0);
  const dragStartTsRef = useRef(0);

  const dragRafRef = useRef<number | null>(null);
  const dizzyTimerRef = useRef<number | null>(null);

  // Ctrl+滚轮缩放互斥锁与节流（根除并发 set_size 引发 WebView2 死锁）
  const isResizingRef = useRef(false);
  const pendingWheelSizeRef = useRef<number | null>(null);
  const resizeThrottleTimerRef = useRef<number | null>(null);
  const resizeSettleTimerRef = useRef<number | null>(null);

  const resetSwing = useCallback(() => {
    angleRef.current = 0;
    if (swingRef.current) swingRef.current.style.transform = '';
  }, []);

  const scheduleDragStep = useCallback(() => {
    if (dragRafRef.current !== null) return;
    dragRafRef.current = window.requestAnimationFrame(async () => {
      dragRafRef.current = null;
      if (!pointerDownRef.current) return;
      try {
        const res = await invoke(CMD.update_drag);
        if (!pointerDownRef.current) return;
        if (res.dragging && !draggedPastThresholdRef.current) {
          draggedPastThresholdRef.current = true;
          dragStartTsRef.current = performance.now();
          dragShakeAccumRef.current = 0;
          dragFlipCountRef.current = 0;
          dragDirRef.current = 0;
        }
        if (res.dragging) {
          const now = performance.now();
          const dt = Math.max((now - lastMoveTimeRef.current) / 1000, 0.012);
          const dxStep = res.logicalDx - lastDragDxRef.current;
          const vx = dxStep / dt;
          const ax = (vx - lastDragVxRef.current) / dt;
          lastDragVxRef.current = vx;
          lastDragDxRef.current = res.logicalDx;
          lastMoveTimeRef.current = now;

          if (Math.abs(dxStep) > 10) {
            const dir = dxStep > 0 ? 1 : -1;
            if (dragDirRef.current !== 0 && dir !== dragDirRef.current) {
              dragFlipCountRef.current += 1;
            }
            dragDirRef.current = dir;
            dragShakeAccumRef.current += Math.abs(dxStep);
          }

          // 拎起物理挂件惯性：结合水平速度与加速度，松手立即归零
          const targetAngle = Math.max(
            -MAX_SWING_DEG,
            Math.min(MAX_SWING_DEG, -vx * 0.030 - ax * 0.00055)
          );
          const next = angleRef.current * 0.62 + targetAngle * 0.38;
          angleRef.current = next;
          if (swingRef.current) swingRef.current.style.transform = 'rotate(' + next.toFixed(2) + 'deg)';
        }
      } catch {
        // ignore
      }
    });
  }, [bridgeRef]);

  // 全局拖拽兜底复位：窗口失焦、取消或右键打断时绝不卡死在 drag_lifted 静态图
  const abortActiveDrag = useCallback(() => {
    const hadDrag = pointerDownRef.current || dragStartedRef.current || draggedPastThresholdRef.current;
    pointerDownRef.current = false;
    pointerDownPosRef.current = null;
    dragStartedRef.current = false;
    draggedPastThresholdRef.current = false;
    shiftRubbingRef.current = false;
    shiftRubLastXRef.current = null;
    shiftRubAccumRef.current = 0;
    if (dragIdleTimerRef.current) {
      window.clearTimeout(dragIdleTimerRef.current);
      dragIdleTimerRef.current = null;
    }
    if (dragRafRef.current !== null) {
      window.cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
    if (hadDrag) {
      setIsDragging(false);
      void invoke(CMD.end_drag).catch(() => {
        void invoke(CMD.set_dragging, { dragging: false }).catch(() => {});
      });
      resetSwing();
    }
  }, [resetSwing]);

  // 订阅松手、重力落地与停靠状态事件（cancelled 标志位防异步卸载竞态泄漏）
  useEffect(() => {
    let cancelled = false;
    const unlisteners: Array<() => void> = [];
    const safeListen = async <K extends EventName,>(event: K, handler: (e: { payload: Payload<K> }) => void) => {
      const fn = await listen(event, handler);
      if (cancelled) fn();
      else unlisteners.push(fn);
    };
    void Promise.all([
      safeListen(EVT.gravity_landed, () => bridgeRef.current.onReplayJelly()),
      safeListen(EVT.drag_ended, () => {
        pointerDownRef.current = false;
        dragStartedRef.current = false;
        draggedPastThresholdRef.current = false;
        setIsDragging(false);
        resetSwing();
      }),
      safeListen(EVT.dock_mode_changed, (e) => {
        const mode = e.payload;
        setDockMode(mode);
        if (mode !== 'free') {
          resetSwing();
          bridgeRef.current.onClearTimedP4();
        }
      }),
    ]);
    return () => {
      cancelled = true;
      for (const u of unlisteners) u();
      unlisteners.length = 0;
    };
  }, [bridgeRef, resetSwing]);

  useEffect(() => {
    const onBlur = () => abortActiveDrag();
    const onCancel = () => abortActiveDrag();
    window.addEventListener('blur', onBlur);
    window.addEventListener('pointercancel', onCancel);
    return () => {
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('pointercancel', onCancel);
    };
  }, [abortActiveDrag]);

  const reportedRub = useRef(false);
  const lifeRubbing = useRef(false);
  const pressedBody = useRef(false);
  const pressedPose = useRef<string | undefined>(undefined);
  const handleLifeTouch = useCallback((bridge: DragPoseBridge, gentle: boolean, zone: TouchZone) => {
    const locked = blocksTouch(bubbleRefVal.current);
    const purr = applyLifeTouch(bridge, gentle, zone, locked, (line, tone, custom, fixed) => {
      const text = fixed && custom ? custom : pickDialogue(line, undefined, custom, pressedPose.current);
      showBubble(text, tone, tone === 'angry' ? ANGRY_DURATION_MS : POKE_WARN_DURATION_MS);
      if (line !== 'poke_body') {
        void ttsPlayer.speak(text, {
          emotionPrompt: tone === 'happy' ? EMOTION_PROMPTS.happy : EMOTION_PROMPTS.angry,
          source: 'touch',
        });
      }
    });
    if (purr !== undefined) lastInteractTsRef.current = Date.now();
    lifeRubbing.current = !!purr;
  }, [bubbleRefVal, lastInteractTsRef, showBubble]);

  // 按下仅记录起点，移动超过阈值后才开始拖拽。
  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const bridge = bridgeRef.current;
      if (bridge.ghostMode) return;

      if (e.button === 1) {
        e.preventDefault();
        void invoke(CMD.notify_user_activity).catch(() => {});
        if (!companion) void invoke(CMD.set_chat_bar_open, { open: !bridge.chatBarOpen }).catch(() => {});
        return;
      }

      if (e.button !== 0) return;

      pressedPose.current = bridge.displayedPose;
      pressedBody.current = isPointOnPetBody(e.clientX, e.clientY, containerRef.current);
      if (e.shiftKey) {
        reportedRub.current = false;
        lifeRubbing.current = false;
        if (!pressedBody.current) return;
        if (bridge.onLifeTouch) {
          const box = petBoxRef.current?.getBoundingClientRect();
          if (box) {
            const point = visibleMediaPoint(bridge.mediaLayer.current, e.clientX, e.clientY, bridge.shouldFlipX);
            const ry = (e.clientY - box.top) / Math.max(1, box.height);
            const rx = (e.clientX - box.left) / Math.max(1, box.width);
            const zone = hitZone(bridge.zones, point?.x ?? rx,
              point?.y ?? ry, bridge.shouldFlipX);
            const meta = bridge.activeActionPose ? getPoseMetaSync(bridge.activeActionPose) : null;
            handleLifeTouch(bridge, true, zone ?? legacyTouchZone(rx, ry, bridge.shouldFlipX, meta));
          }
        }
        shiftRubbingRef.current = true;
        shiftRubAccumRef.current = 0;
        shiftRubLastXRef.current = e.clientX;
        e.currentTarget.setPointerCapture(e.pointerId);
        void invoke(CMD.notify_user_activity).catch(() => {});
        return;
      }

      pointerDownRef.current = true;
      pointerDownPosRef.current = { x: e.clientX, y: e.clientY };
      dragStartedRef.current = false;
      draggedPastThresholdRef.current = false;
      lastDragDxRef.current = 0;
      lastMoveTimeRef.current = performance.now();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    },
    [bridgeRef, handleLifeTouch, containerRef, petBoxRef]
  );

  // 位移 >= 7px 时才懒启动窗口拖拽；无按键绝不触发摸头
  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const bridge = bridgeRef.current;
      bridge.onUpdateOverPetBody(e.clientX, e.clientY);

      if (shiftRubbingRef.current) {
        if (shiftRubLastXRef.current !== null) {
          const dx = Math.abs(e.clientX - shiftRubLastXRef.current);
          if (dx >= 2) {
            shiftRubAccumRef.current += dx;
            if (shiftRubAccumRef.current >= 42) {
              shiftRubAccumRef.current = 0;
              if (!companion && !reportedRub.current && (!bridge.onLifeTouch || lifeRubbing.current)) {
                reportedRub.current = true;
                void invoke(CMD.observe_main, { moment: 'happy' }).catch(() => {});
              }
              if (!bridge.onLifeTouch) {
                if (!lifeRubbing.current) {
                  void invoke(CMD.note_event, { kind: 'head' }).catch(() => {});
                  lifeRubbing.current = true;
                }
                bridge.onTriggerPurrEnjoy();
              } else if (lifeRubbing.current) bridge.onLifePurr(true);
            }
          }
        }
        shiftRubLastXRef.current = e.clientX;
        return;
      }
      if (!pointerDownRef.current) return;

      const start = pointerDownPosRef.current;
      if (!dragStartedRef.current && start) {
        const dist = Math.hypot(e.clientX - start.x, e.clientY - start.y);
        if (dist < CLICK_DRAG_THRESHOLD_PX) return;
        dragStartedRef.current = true;
        setIsDragging(true);
        void invoke(CMD.begin_drag, { offset: [e.clientX - start.x, e.clientY - start.y] })
          .then(() => {
            if (pointerDownRef.current) scheduleDragStep();
          })
          .catch(() => {
            void invoke(CMD.set_dragging, { dragging: true }).catch(() => {});
          });
        return;
      }

      scheduleDragStep();
      // 150ms 停止移动兜底：若物理左键已松开（e.buttons === 0），立即结束拖拽防卡死
      if (dragIdleTimerRef.current) window.clearTimeout(dragIdleTimerRef.current);
      dragIdleTimerRef.current = window.setTimeout(() => {
        if (pointerDownRef.current && (e.buttons & 1) === 0) {
          abortActiveDrag();
        }
      }, 150);
    },
    [abortActiveDrag, bridgeRef, scheduleDragStep]
  );

  // 纯同步 pointerup 判定：绝不在 await 后读取 e.currentTarget，彻底根除单击崩溃吞事件！
  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (dragIdleTimerRef.current !== null) {
        window.clearTimeout(dragIdleTimerRef.current);
        dragIdleTimerRef.current = null;
      }
      if (shiftRubbingRef.current) {
        shiftRubbingRef.current = false;
        shiftRubLastXRef.current = null;
        shiftRubAccumRef.current = 0;
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        return;
      }

      if (!pointerDownRef.current) return;
      pointerDownRef.current = false;
      if (dragRafRef.current !== null) {
        window.cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }

      const startPos = pointerDownPosRef.current;
      pointerDownPosRef.current = null;
      const moveDist = startPos ? Math.hypot(e.clientX - startPos.x, e.clientY - startPos.y) : 0;
      const wasDragged = dragStartedRef.current || draggedPastThresholdRef.current;
      dragStartedRef.current = false;
      draggedPastThresholdRef.current = false;

      if (wasDragged || moveDist >= CLICK_DRAG_THRESHOLD_PX) {
        const dragDurationMs = performance.now() - dragStartTsRef.current;
        const wasShakenHard =
          wasDragged &&
          dragDurationMs >= 1800 &&
          dragFlipCountRef.current >= 4 &&
          dragShakeAccumRef.current >= 360;
        setIsDragging(false);
        void invoke(CMD.end_drag).catch(() => {
          void invoke(CMD.set_dragging, { dragging: false }).catch(() => {});
        });
        resetSwing();
        if (wasShakenHard) {
          setIsDizzy(true);
          if (!blocksTouch(bubbleRefVal.current)) {
            showBubble(pickDialogue('dizzy_shake'), 'angry', DIZZY_DURATION_MS);
          }
          if (dizzyTimerRef.current) window.clearTimeout(dizzyTimerRef.current);
          dizzyTimerRef.current = window.setTimeout(() => setIsDizzy(false), DIZZY_DURATION_MS);
        }
        return;
      }

      // Overlay rectangles also receive pointer events. Only solid mask pixels count as touches.
      if (e.type !== 'pointerup' || !pressedBody.current) return;
      void invoke(CMD.notify_user_activity).catch(() => {});
      const boxRect = (petBoxRef.current ?? containerRef.current)?.getBoundingClientRect();
      if (!boxRect) return;

      const bridge = bridgeRef.current;
      const rx = Math.max(0, Math.min(1, (e.clientX - boxRect.left) / Math.max(boxRect.width, 1)));
      // ry 允许 < 0（伸入 topSafePx 的猫耳尖/呆毛同样精准判定为头部开心区）
      const ry = (e.clientY - boxRect.top) / Math.max(boxRect.height, 1);
      const point = bridge.zones && visibleMediaPoint(
        bridge.mediaLayer.current, e.clientX, e.clientY, bridge.shouldFlipX);
      const zone = hitZone(bridge.zones, point?.x ?? rx, point?.y ?? ry, bridge.shouldFlipX);
      const positive = zone === 'special' || zone === 'head' || zone === 'tail';
      if (bridge.onLifeTouch) {
        const meta = bridge.activeActionPose ? getPoseMetaSync(bridge.activeActionPose) : null;
        const fallback = legacyTouchZone(rx, ry, bridge.shouldFlipX, meta);
        handleLifeTouch(bridge, false, zone ?? fallback);
        return;
      }
      const report = (kind: 'angry' | 'comfort' | 'head' | 'poke') => {
        if (!bridge.manualPreview) void invoke(CMD.note_event, { kind }).catch(() => {});
      };
      if (bridge.onBodyTouch) {
        if (bridge.manualPreview) return;
        let input: boolean | number = positive;
        if (!zone) {
          const rect = containerRef.current?.getBoundingClientRect();
          input = rect?.height
            ? relativeY(petMask(), HIT_MASK_SIZE, (e.clientY - rect.top) / rect.height, ry) : ry;
        }
        const key = bridge.onBodyTouch(input);
        report(key === 'tantrum_sit_thump' ? 'angry' : key === 'tsundere_half_forgive' ? 'comfort'
          : positive || (!zone && ry < 0.45) ? 'head' : 'poke');
        if (!companion && key === 'tantrum_sit_thump') void invoke(CMD.observe_main, { moment: 'angry' }).catch(() => {});
        lastInteractTsRef.current = Date.now();
        if (key === 'idle_happy' || key === 'tsundere_half_forgive') {
          bridge.onTriggerHappyPet(key === 'tsundere_half_forgive', zone === 'special');
        } else {
          bridge.onReplayJelly();
          if (!blocksTouch(bubbleRefVal.current)) {
            const angry = key === 'tantrum_sit_thump';
            showBubble(pickDialogue(angry ? 'touch_angry' : 'poke_body'), angry ? 'angry' : 'poke', 2200);
          }
        }
        return;
      }
      const isHappyZone = zone ? positive : legacyHappyZone(rx, ry, bridge.shouldFlipX,
        bridge.activeActionPose ? getPoseMetaSync(bridge.activeActionPose) : null);

      // 手动预览或打鼓态锁定防单次左键打断
      const poseLocked = bridge.manualPreview !== null || bridge.activeActionPose === 'pose_music_drums';
      if (isHappyZone || poseLocked) {
        const wasAnnoyedOrAngry =
          pokeAnnoyCountRef.current > 0 ||
          bridge.timedP1Key === 'touch_angry' ||
          bridge.timedP1Key === 'pose_angry_tantrum' ||
          bridge.timedP1Key === 'pose_angry_hiss';
        report(wasAnnoyedOrAngry ? 'comfort' : 'head');
        bridge.onTriggerHappyPet(wasAnnoyedOrAngry, zone === 'special');
        return;
      }

      // 傲娇耐戳度驱动的两段式渐进惹毛机制（8 秒无戳击自动归零）
      lastInteractTsRef.current = Date.now();
      const nextCount = pokeAnnoyCountRef.current + 1;
      pokeAnnoyCountRef.current = nextCount;
      if (pokeResetTimerRef.current) window.clearTimeout(pokeResetTimerRef.current);

      const tantrumAt = bridge.pokeTolerance === 'gentle' ? 3 : 1;
      const hissAt = bridge.pokeTolerance === 'gentle' ? 5 : bridge.pokeTolerance === 'feisty' ? 2 : 3;

      report(nextCount >= hissAt ? 'angry' : 'poke');
      if (nextCount < tantrumAt) {
        pokeResetTimerRef.current = window.setTimeout(() => {
          pokeAnnoyCountRef.current = 0;
          pokeResetTimerRef.current = null;
        }, POKE_ANNOY_RESET_MS);
        if (!blocksTouch(bubbleRefVal.current)) {
          showBubble(pickDialogue('poke_body'), 'poke', 2200);
        }
      } else if (nextCount < hissAt) {
        pokeResetTimerRef.current = window.setTimeout(() => {
          pokeAnnoyCountRef.current = 0;
          pokeResetTimerRef.current = null;
        }, POKE_ANNOY_RESET_MS);
        bridge.onIncrementPoseEntryNonce();
        bridge.onTriggerP1('pose_angry_tantrum', POKE_WARN_DURATION_MS);
        if (!blocksTouch(bubbleRefVal.current)) {
          const line = pickDialogue('touch_poke_warn');
          showBubble(line, 'poke', 2800);
          void ttsPlayer.speak(line, {
            emotionPrompt: EMOTION_PROMPTS.angry,
            source: 'touch',
          });
        }
      } else {
        pokeResetTimerRef.current = window.setTimeout(() => {
          pokeAnnoyCountRef.current = 0;
          pokeResetTimerRef.current = null;
        }, ANGRY_DURATION_MS);
        bridge.onIncrementPoseEntryNonce();
        bridge.onTriggerP1('pose_angry_hiss', ANGRY_DURATION_MS);
        if (!companion && nextCount === hissAt) void invoke(CMD.observe_main, { moment: 'angry' }).catch(() => {});
        if (!blocksTouch(bubbleRefVal.current)) {
          const line = pickDialogue('touch_angry');
          showBubble(line, 'angry', ANGRY_DURATION_MS);
          void ttsPlayer.speak(line, {
            emotionPrompt: EMOTION_PROMPTS.angry,
            source: 'touch',
          });
        }
      }
    },
    [bridgeRef, bubbleRefVal, containerRef, lastInteractTsRef, petBoxRef, pokeAnnoyCountRef, pokeResetTimerRef, showBubble, resetSwing, handleLifeTouch]
  );

  // Ctrl + 滚轮缩放：70ms 节流合并 + isResizing Promise 互斥锁，稳定 150ms 后重算 hitMask
  const flushResize = useCallback(() => {
    if (isResizingRef.current) return;
    const nextSize = pendingWheelSizeRef.current;
    if (nextSize === null || nextSize === windowSizeRef.current) {
      pendingWheelSizeRef.current = null;
      return;
    }
    pendingWheelSizeRef.current = null;
    isResizingRef.current = true;
    invoke(CMD.set_pet_size, { size: nextSize })
      .catch(() => {})
      .finally(() => {
        isResizingRef.current = false;
        if (pendingWheelSizeRef.current !== null) {
          flushResize();
        } else {
          if (resizeSettleTimerRef.current) window.clearTimeout(resizeSettleTimerRef.current);
          resizeSettleTimerRef.current = window.setTimeout(() => {
            bridgeRef.current.onPushHitMask(true);
          }, RESIZE_MASK_SETTLE_MS);
        }
      });
  }, [bridgeRef, windowSizeRef]);

  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      const bridge = bridgeRef.current;
      if (!e.ctrlKey || bridge.ghostMode) return;
      e.preventDefault();
      const base = pendingWheelSizeRef.current ?? windowSizeRef.current;
      const delta = e.deltaY < 0 ? 20 : -20;
      pendingWheelSizeRef.current = Math.max(MIN_PET_SIZE, Math.min(MAX_PET_SIZE, base + delta));

      if (resizeThrottleTimerRef.current === null) {
        resizeThrottleTimerRef.current = window.setTimeout(() => {
          resizeThrottleTimerRef.current = null;
          flushResize();
        }, RESIZE_THROTTLE_MS);
      }
    },
    [bridgeRef, flushResize, windowSizeRef]
  );

  useEffect(() => {
    return () => {
      if (dizzyTimerRef.current) window.clearTimeout(dizzyTimerRef.current);
      if (dragIdleTimerRef.current) window.clearTimeout(dragIdleTimerRef.current);
      if (resizeThrottleTimerRef.current) window.clearTimeout(resizeThrottleTimerRef.current);
      if (resizeSettleTimerRef.current) window.clearTimeout(resizeSettleTimerRef.current);
      if (dragRafRef.current !== null) window.cancelAnimationFrame(dragRafRef.current);
    };
  }, []);

  return {
    isDragging,
    isDizzy,
    dockMode,
    setDockMode,
    dockModeRef,
    swingRef,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handleWheel,
    abortActiveDrag,
  };
}
