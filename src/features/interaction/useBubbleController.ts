import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { BubbleMessage, BubbleTone } from '../../types/pet';

export interface ShowBubbleOptions {
  offline?: boolean;
  watchId?: string;
  isAi?: boolean;
  isThinking?: boolean;
  isStreaming?: boolean;
  keepExistingId?: boolean;
  imageActionsPath?: string;
  protected?: boolean;
}

/** 管理顶部对话气泡生命周期、流式平滑打字机、悬停暂停与 Esc 关闭 */
export function useBubbleController(bubbleTextRef: RefObject<HTMLDivElement | null>) {
  const [bubble, renderBubble] = useState<BubbleMessage | null>(null);
  const [bubbleFading, setBubbleFading] = useState(false);

  const bubbleRefVal = useRef<BubbleMessage | null>(null);
  // Pointer events and director ticks can run before React commits a render.
  const setBubble = useCallback((update: React.SetStateAction<BubbleMessage | null>) => {
    const next = typeof update === 'function' ? update(bubbleRefVal.current) : update;
    bubbleRefVal.current = next;
    renderBubble(next);
  }, []);

  const interruptRef = useRef<() => void>(() => {});
  const bubbleSeqRef = useRef(1);
  const bubbleTimerRef = useRef<number | null>(null);
  const bubbleFadeTimerRef = useRef<number | null>(null);
  const bubbleRemainingMsRef = useRef<number>(0);
  const bubbleStartTsRef = useRef<number>(0);
  const bubbleHoveredRef = useRef<boolean>(false);

  const activeStreamIdRef = useRef<string | null>(null);
  const activeStreamSourceRef = useRef<'chat' | 'chitchat'>('chat');
  const activeStreamKeepPoseRef = useRef<boolean>(false);
  const streamTargetTextRef = useRef<string>('');
  const streamDisplayedLenRef = useRef<number>(0);
  const typewriterTimerRef = useRef<number | null>(null);

  const stopTypewriter = useCallback(() => {
    if (typewriterTimerRef.current !== null) {
      window.clearInterval(typewriterTimerRef.current);
      typewriterTimerRef.current = null;
    }
    streamTargetTextRef.current = '';
    streamDisplayedLenRef.current = 0;
  }, []);

  const dismissWatch = useCallback((id: string) => {
    setBubble(prev => prev?.watchId === id ? null : prev);
  }, []);

  const dismissBubble = useCallback(() => {
    stopTypewriter();
    if (bubbleTimerRef.current) {
      window.clearTimeout(bubbleTimerRef.current);
      bubbleTimerRef.current = null;
    }
    if (bubbleFadeTimerRef.current) {
      window.clearTimeout(bubbleFadeTimerRef.current);
      bubbleFadeTimerRef.current = null;
    }
    bubbleRemainingMsRef.current = 0;
    bubbleHoveredRef.current = false;
    setBubbleFading(false);
    setBubble(null);
  }, [stopTypewriter]);

  const scheduleBubbleDismiss = useCallback((durationMs: number) => {
    if (bubbleTimerRef.current) {
      window.clearTimeout(bubbleTimerRef.current);
      bubbleTimerRef.current = null;
    }
    if (bubbleFadeTimerRef.current) {
      window.clearTimeout(bubbleFadeTimerRef.current);
      bubbleFadeTimerRef.current = null;
    }
    setBubbleFading(false);
    bubbleRemainingMsRef.current = durationMs;
    if (durationMs > 0 && !bubbleHoveredRef.current) {
      bubbleStartTsRef.current = Date.now();
      const fadeLead = Math.min(280, durationMs);
      bubbleTimerRef.current = window.setTimeout(() => {
        setBubbleFading(true);
        bubbleFadeTimerRef.current = window.setTimeout(() => {
          bubbleTimerRef.current = null;
          bubbleFadeTimerRef.current = null;
          bubbleRemainingMsRef.current = 0;
          setBubbleFading(false);
          setBubble(null);
        }, fadeLead);
      }, Math.max(0, durationMs - fadeLead));
    }
  }, []);

  const showBubble = useCallback(
    (text: string, tone: BubbleTone, durationMs: number, opts?: ShowBubbleOptions) => {
      setBubbleFading(false);
      setBubble((prev) => ({
        id: opts?.keepExistingId && prev ? prev.id : bubbleSeqRef.current++,
        text,
        tone,
        offline: opts?.offline,
        watchId: opts?.watchId,
        isAi: opts?.isAi,
        isThinking: opts?.isThinking,
        isStreaming: opts?.isStreaming,
        imageActionsPath: opts?.imageActionsPath,
        protected: opts?.protected ?? Boolean(opts?.isAi || opts?.imageActionsPath),
      }));
      scheduleBubbleDismiss(durationMs);
      return bubbleRefVal.current!.id;
    },
    [scheduleBubbleDismiss]
  );

  // 真流式平滑打字机推进器（18ms 节拍追赶 SSE 最新文本，绝不丢字且支持柔和撑开）
  const startTypewriterLoop = useCallback(() => {
    if (typewriterTimerRef.current !== null) return;
    typewriterTimerRef.current = window.setInterval(() => {
      const target = streamTargetTextRef.current;
      const curLen = streamDisplayedLenRef.current;
      if (curLen >= target.length) {
        if (!activeStreamIdRef.current) {
          setBubble(prev => prev?.isAi ? { ...prev, text: target, isThinking: false, isStreaming: false } : prev);
          stopTypewriter();
        }
        return;
      }
      const gap = target.length - curLen;
      const step = gap > 36 ? 6 : gap > 18 ? 4 : gap > 8 ? 2 : 1;
      const nextLen = Math.min(target.length, curLen + step);
      streamDisplayedLenRef.current = nextLen;
      const slice = target.slice(0, nextLen);
      setBubble((prev) =>
        prev?.isAi
          ? {
              ...prev,
              text: slice,
              isThinking: false,
              isStreaming: Boolean(activeStreamIdRef.current) || nextLen < target.length,
            }
          : prev
      );
      if (bubbleTextRef.current) {
        bubbleTextRef.current.scrollTop = bubbleTextRef.current.scrollHeight;
      }
    }, 18);
  }, [bubbleTextRef, stopTypewriter]);

  // 悬停气泡暂停消失倒计时
  const handleBubbleMouseEnter = useCallback(() => {
    bubbleHoveredRef.current = true;
    if (bubbleFadeTimerRef.current !== null) {
      window.clearTimeout(bubbleFadeTimerRef.current);
      bubbleFadeTimerRef.current = null;
    }
    setBubbleFading(false);
    if (bubbleTimerRef.current) {
      window.clearTimeout(bubbleTimerRef.current);
      bubbleTimerRef.current = null;
      const elapsed = Date.now() - bubbleStartTsRef.current;
      bubbleRemainingMsRef.current = Math.max(800, bubbleRemainingMsRef.current - elapsed);
    }
  }, []);

  const handleBubbleMouseLeave = useCallback(() => {
    bubbleHoveredRef.current = false;
    if (bubbleRemainingMsRef.current > 0 && !bubbleTimerRef.current) {
      scheduleBubbleDismiss(bubbleRemainingMsRef.current);
    }
  }, [scheduleBubbleDismiss]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing && e.keyCode !== 229 &&
          (bubble || (activeStreamIdRef.current && activeStreamSourceRef.current === 'chitchat'))) {
        interruptRef.current();
        dismissBubble();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [bubble, dismissBubble]);

  useEffect(() => {
    return () => {
      if (bubbleTimerRef.current) window.clearTimeout(bubbleTimerRef.current);
      if (bubbleFadeTimerRef.current) window.clearTimeout(bubbleFadeTimerRef.current);
      if (typewriterTimerRef.current !== null) window.clearInterval(typewriterTimerRef.current);
    };
  }, []);

  return {
    bubble,
    interruptRef, bubbleFading,
    bubbleRefVal,
    activeStreamIdRef,
    activeStreamSourceRef,
    activeStreamKeepPoseRef,
    streamTargetTextRef,
    showBubble,
    dismissBubble,
    dismissWatch,
    scheduleBubbleDismiss,
    startTypewriterLoop,
    stopTypewriter,
    handleBubbleMouseEnter,
    handleBubbleMouseLeave,
  };
}
