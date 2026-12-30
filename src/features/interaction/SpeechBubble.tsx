import { MenuIcon } from './MenuIcon';
import { SkinBadgeIcon } from '../skin/SkinBadgeIcon';
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { invoke, CMD } from '../../services/commands';
import type { BubbleMessage } from '../../types/pet';

interface SpeechBubbleProps {
  ambientVfxEnabled: boolean;
  topSafePx: number;
  uiScale: number;
  windowSize: number;
  bubbleBottomOffsetPx: number;
  bubbleAvailHeight: number;
  bubble: BubbleMessage | null;
  bubbleFading: boolean;
  isSpeaking: boolean;
  imgToolBusy: boolean;
  doubleCopyPrompt: string | null;
  bubbleRef: RefObject<HTMLDivElement | null>;
  doubleCopyRef: RefObject<HTMLDivElement | null>;
  bubbleTextRef: RefObject<HTMLDivElement | null>;
  onDismissBubble: () => void;
  onBubbleMouseEnter: () => void;
  onBubbleMouseLeave: () => void;
  onStopTts: () => void;
  onRunImageTool: (action: 'compress' | 'remove_bg', path: string) => void;
  onDoubleCopyMouseEnter: () => void;
  onDoubleCopyMouseLeave: () => void;
  onDoubleCopyAction: (action: 'translate' | 'explain' | 'summarize', text: string) => void;
}

/** 顶部透明气泡安全区：承载对话气泡、流式打字展示、自动淡出与划词速递浮标 */
export function SpeechBubble({
  ambientVfxEnabled, topSafePx,
  uiScale,
  windowSize,
  bubbleBottomOffsetPx,
  bubbleAvailHeight,
  bubble,
  bubbleFading,
  isSpeaking,
  imgToolBusy,
  doubleCopyPrompt,
  bubbleRef,
  doubleCopyRef,
  bubbleTextRef,
  onDismissBubble,
  onBubbleMouseEnter,
  onBubbleMouseLeave,
  onStopTts,
  onRunImageTool,
  onDoubleCopyMouseEnter,
  onDoubleCopyMouseLeave,
  onDoubleCopyAction,
}: SpeechBubbleProps) {
  const [copiedBubble, setCopiedBubble] = useState(false);
  const [bubbleNeedsScroll, setBubbleNeedsScroll] = useState(false);
  const prevBubbleIdRef = useRef<number | null>(null);

  if (bubble && bubble.id !== prevBubbleIdRef.current) {
    prevBubbleIdRef.current = bubble.id;
    if (copiedBubble) setCopiedBubble(false);
  }

  // 统一皮肤主题半透毛玻璃气泡 + 收紧投影消除窗口边缘雾框
  const bubbleTheme = useMemo(() => {
    switch (bubble?.tone) {
      case 'angry':
        return {
          border: 'border-rose-300/65',
          tail: 'text-rose-300/65',
        };
      case 'system':
        return {
          border: 'border-amber-300/65',
          tail: 'text-amber-300/65',
        };
      case 'sleep':
        return {
          border: 'border-sky-300/60',
          tail: 'text-sky-300/60',
        };
      default:
        return {
          border: 'border-[color:var(--skin-accent)]',
          tail: 'text-[color:var(--skin-accent)]',
        };
    }
  }, [bubble?.tone]);

  // 气泡顶部至少留 8px 安全留白，确保带 3 颗操作按钮的高气泡绝不削顶
  const bubbleTextMaxHeight = Math.max(
    46,
    Math.min(Math.round(138 * uiScale), bubbleAvailHeight - (bubble?.imageActionsPath ? 46 : 16) - Math.round(14 * uiScale))
  );

  useLayoutEffect(() => {
    const el = bubbleTextRef.current;
    if (!el || !bubble) {
      setBubbleNeedsScroll(false);
      return;
    }
    setBubbleNeedsScroll(el.scrollHeight > bubbleTextMaxHeight + 2);
  }, [bubble, bubbleTextMaxHeight, bubbleTextRef, windowSize]);

  const copyBubbleText = async () => {
    if (!bubble?.text) return;
    await invoke(CMD.write_clipboard_text, { text: bubble.text }).catch(() => {});
    setCopiedBubble(true);
    window.setTimeout(() => setCopiedBubble(false), 1500);
  };

  return (
    <div
      className="relative z-30 w-full shrink-0 pointer-events-none flex items-end justify-center pt-[8px] overflow-visible"
      style={{ height: `${topSafePx}px` }}
    >
      {doubleCopyPrompt && !bubble && (
        <div
          ref={doubleCopyRef}
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onMouseEnter={onDoubleCopyMouseEnter}
          onMouseLeave={onDoubleCopyMouseLeave}
          style={{
            fontSize: `${Math.round(10 * uiScale)}px`,
            bottom: `${bubbleBottomOffsetPx}px`,
          }}
          className="pointer-events-auto absolute left-1/2 -translate-x-1/2 flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--skin-panel)] border border-[var(--skin-glow)] shadow-[0_4px_12px_rgba(0,0,0,0.4)] backdrop-blur-md text-white whitespace-nowrap"
        >
          <button
            type="button"
            onClick={() => onDoubleCopyAction('translate', doubleCopyPrompt)}
            className="px-1.5 py-0.5 rounded-full hover:bg-[var(--skin-hover)] cursor-pointer"
          >
            翻译
          </button>
          <button
            type="button"
            onClick={() => onDoubleCopyAction('explain', doubleCopyPrompt)}
            className="px-1.5 py-0.5 rounded-full hover:bg-[var(--skin-hover)] cursor-pointer"
          >
            解释
          </button>
          <button
            type="button"
            onClick={() => onDoubleCopyAction('summarize', doubleCopyPrompt)}
            className="px-1.5 py-0.5 rounded-full hover:bg-sky-500/50 cursor-pointer"
          >
            总结
          </button>
        </div>
      )}

      {bubble && (
        <div
          key={bubble.id}
          ref={bubbleRef} data-bubble
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onWheel={(e) => e.stopPropagation()}
          onMouseEnter={onBubbleMouseEnter}
          onMouseLeave={onBubbleMouseLeave}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onDismissBubble();
          }}
          style={{
            fontSize: `${(11 * uiScale).toFixed(1)}px`,
            padding: `${Math.round(7 * uiScale)}px ${Math.round(12 * uiScale)}px`,
            minWidth: `${Math.round(Math.min(windowSize * 0.86, 170 * uiScale))}px`,
            maxHeight: `${Math.max(58, bubbleAvailHeight)}px`,
            bottom: `${bubbleBottomOffsetPx}px`,
            backgroundColor: 'var(--skin-panel)',
          }}
          className={`group pointer-events-auto absolute left-1/2 w-max max-w-[92%] rounded-2xl border backdrop-blur-[10px] text-slate-50 shadow-[0_4px_10px_rgba(0,0,0,0.35)] font-medium leading-snug ${
            bubbleFading ? 'animate-comic-bubble-out' : 'animate-comic-bubble'
          } ${bubbleTheme.border}`}
        >
          {ambientVfxEnabled && <>
          {/* 气泡弹出瞬间边角 3 颗轻盈上浮渐隐星光小粒子 */}
          <span
            className="animate-bubble-sparkle pointer-events-none absolute -top-1 left-2 text-[9px] text-[color:var(--skin-accent)]"
            style={{ ['--sx' as string]: '-8px', ['--sy' as string]: '-16px' }}
            aria-hidden="true"
          >
            •
          </span>
          <span
            className="animate-bubble-sparkle pointer-events-none absolute -top-1 right-4 text-[8px] skin-accent"
            style={{ ['--sx' as string]: '6px', ['--sy' as string]: '-19px', animationDelay: '90ms' }}
            aria-hidden="true"
          >
            •
          </span>
          <span
            className="animate-bubble-sparkle pointer-events-none absolute bottom-2 -right-2 text-[8px] skin-accent"
            style={{ ['--sx' as string]: '10px', ['--sy' as string]: '-12px', animationDelay: '160ms' }}
            aria-hidden="true"
          >
            •
          </span>

          </>}
          <span className="pointer-events-none absolute -top-2 -left-1.5">
            <SkinBadgeIcon size={Math.round(18 * uiScale)} />
          </span>

          <div
            className={`absolute -top-2.5 -right-1.5 flex items-center gap-0.5 rounded-full border border-[var(--skin-glow)] bg-[var(--skin-panel)] px-1 py-0.5 shadow-[0_2px_6px_rgba(0,0,0,0.35)] transition-opacity duration-150 ${
              isSpeaking ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
            }`}
          >
            {isSpeaking && (
              <button
                type="button"
                onClick={onStopTts}
                title="点击静音 / 打断朗读"
                className="flex items-center px-0.5 cursor-pointer"
              >
                <MenuIcon name="volume" />
              </button>
            )}
            {!bubble.isStreaming && !bubble.isThinking && (
              <button
                type="button"
                onClick={() => void copyBubbleText()}
                title="复制内容"
                className="leading-none px-0.5 text-[10px] text-slate-50 hover:text-white cursor-pointer"
              >
                <MenuIcon name={copiedBubble ? "check" : "copy"} />
              </button>
            )}
            <button
              type="button"
              onClick={onDismissBubble}
              title="关闭气泡 (Esc / 右键)"
              className="leading-none px-1 text-[10px] text-[color:var(--skin-accent)] hover:text-rose-300 font-bold cursor-pointer"
            >
              <MenuIcon name="close" />
            </button>
          </div>

          <div
            ref={bubbleTextRef}
            className={`text-center cursor-default select-text ${
              bubbleNeedsScroll ? 'thin-scroll overflow-y-auto pr-1 text-left' : 'overflow-hidden'
            }`}
            style={{ maxHeight: `${bubbleTextMaxHeight}px` }}
          >
            {bubble.isThinking ? (
              <span className="inline-flex items-center justify-center gap-2 py-0.5 text-[color:var(--skin-accent)] font-bold tracking-widest">
                <span className="animate-star-breathe" style={{ animationDelay: '0ms' }}>•</span>
                <span className="animate-star-breathe skin-accent" style={{ animationDelay: '220ms' }}>•</span>
                <span className="animate-star-breathe skin-accent" style={{ animationDelay: '440ms' }}>•</span>
              </span>
            ) : (
              <>
                {bubble.text}
                {bubble.offline && <small className="block mt-1 text-gray-500 font-normal">离线模式 · 配置 API 可解锁自由对话</small>}
                {bubble.isStreaming && (
                  <span className="animate-stream-cursor ml-1 text-[color:var(--skin-accent)] text-[0.9em]">•</span>
                )}
              </>
            )}
          </div>

          {bubble.imageActionsPath && (
            <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1">
              <button
                type="button"
                disabled={imgToolBusy}
                onClick={() => onRunImageTool('compress', bubble.imageActionsPath!)}
                className="px-2 py-0.5 rounded-full bg-[var(--skin-hover)] hover:bg-[var(--skin-hover)] border border-[var(--skin-glow)] text-[9.5px] text-slate-50 disabled:opacity-50 transition cursor-pointer whitespace-nowrap"
              >
                <MenuIcon name="compress" /> 轻量压缩
              </button>
              <button
                type="button"
                disabled={imgToolBusy}
                onClick={() => onRunImageTool('remove_bg', bubble.imageActionsPath!)}
                className="px-2 py-0.5 rounded-full bg-sky-500/30 hover:bg-sky-500/55 border border-sky-300/45 text-[9.5px] text-sky-50 disabled:opacity-50 transition cursor-pointer whitespace-nowrap"
              >
                <MenuIcon name="cut" /> 抠除纯色底
              </button>
            </div>
          )}

          <span
            style={{ backgroundColor: 'var(--skin-panel)' }}
            className={`comic-tail pointer-events-none ${bubbleTheme.tail}`}
          />
        </div>
      )}
    </div>
  );
}
