import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { invoke, CMD } from '../../services/commands';
import type { ActionPoseKey, BubbleMessage, StageAssetDescriptor } from '../../types/pet';
import {
  getNormalizedElementRect,
  isPointOnPetBody,
  syncHitMaskFromAsset,
  syncHitMaskFromSvg,
  syncOverlayPhysicalRects,
} from './hitMask';

export interface UseHitMaskSyncOptions {
  isHovering: boolean;
  isDragging: boolean;
  showChatButton: boolean;
  chatBarOpen: boolean;
  musicCardOpen: boolean;
  musicBadgeVisible: boolean;
  contextMenuOpen: boolean;
  chatPopoverMode: 'none' | 'wand' | 'history';
  timerActive: boolean;
  shelfItemsCount: number;
  shelfOpen: boolean;
  showHwCapsule: boolean;
  bubble: BubbleMessage | null;
  doubleCopyPrompt: string | null;
  stageAsset: StageAssetDescriptor;
  onMissing: () => void;
  activeActionPose: ActionPoseKey | null;
  useSvgFallback: boolean;
  previewAnchor?: string;
  isLeftAligned: boolean;
  shouldFlipX: boolean;
  visualScale: number;
  visualOffsetY: number;
  topSafePx: number;
  windowSize: number;
  totalHeightPx: number;
  assetVersion: number;
  refs: {
    containerRef: RefObject<HTMLDivElement | null>;
    stageRef: RefObject<HTMLDivElement | null>;
    svgRef: RefObject<SVGSVGElement | null>;
    bubbleRef: RefObject<HTMLDivElement | null>;
    doubleCopyRef: RefObject<HTMLDivElement | null>;
    musicBadgeRef: RefObject<HTMLButtonElement | null>;
    musicCardRef: RefObject<HTMLDivElement | null>;
    musicBridgeRef: RefObject<HTMLDivElement | null>;
    chatFloatBtnRef: RefObject<HTMLButtonElement | null>;
    chatFloatBridgeRef: RefObject<HTMLDivElement | null>;
    shelfBtnRef: RefObject<HTMLButtonElement | null>;
    shelfDrawerRef: RefObject<HTMLDivElement | null>;
    chatPillRef: RefObject<HTMLDivElement | null>;
    chatPopoverRef: RefObject<HTMLDivElement | null>;
    footPillRef: RefObject<HTMLDivElement | null>;
  };
}

/**
 * 静态按需掩码同步 Hook：
 * 仅在当前渲染资产 key / 窗口尺寸 / 悬浮 DOM 变更时单次同步 1-bit 掩码与物理免穿透矩形，
 * 日常视频播放与打鼓切帧期间零像素读取、零高频 IPC。
 */
export function useHitMaskSync(opts: UseHitMaskSyncOptions) {
  const {
    isHovering,
    isDragging,
    showChatButton,
    chatBarOpen,
    musicCardOpen,
    musicBadgeVisible,
    contextMenuOpen,
    chatPopoverMode,
    shelfItemsCount,
    shelfOpen,
    showHwCapsule,
    bubble,
    doubleCopyPrompt,
    stageAsset,
    onMissing,
    activeActionPose,
    useSvgFallback,
    isLeftAligned,
    shouldFlipX,
    visualScale,
    visualOffsetY,
    topSafePx,
    windowSize,
    totalHeightPx,
    assetVersion,
    refs,
  } = opts;

  const [floatControlsVisible, setFloatControlsVisible] = useState(false);
  const [isOverPetBody, setIsOverPetBody] = useState(false);
  const floatHideTimerRef = useRef<number | null>(null);
  const floatBtnHoveredRef = useRef(false);
  const isOverPetBodyRef = useRef(false);
  const resizeDebounceTimerRef = useRef<number | null>(null);
  const lastSizeRef = useRef({ windowSize, totalHeightPx });

  // 全窗口交互锁：聊天框 / 展开音乐条打开时暂停 Rust 透明穿透
  useEffect(() => {
    const locked = chatBarOpen || musicCardOpen;
    void invoke(CMD.set_interactive_lock, { locked }).catch(() => {});
  }, [chatBarOpen, musicCardOpen]);

  // 悬浮按钮 450ms 延迟淡出缓冲
  useEffect(() => {
    if (isHovering || floatBtnHoveredRef.current || chatBarOpen || musicCardOpen) {
      if (floatHideTimerRef.current !== null) {
        window.clearTimeout(floatHideTimerRef.current);
        floatHideTimerRef.current = null;
      }
      setFloatControlsVisible(true);
    } else {
      if (floatHideTimerRef.current !== null) window.clearTimeout(floatHideTimerRef.current);
      floatHideTimerRef.current = window.setTimeout(() => {
        setFloatControlsVisible(false);
        floatHideTimerRef.current = null;
      }, 450);
    }
    return () => {
      if (floatHideTimerRef.current !== null) {
        window.clearTimeout(floatHideTimerRef.current);
        floatHideTimerRef.current = null;
      }
    };
  }, [chatBarOpen, isHovering, musicCardOpen]);

  const clearOverPetBody = useCallback(() => {
    if (isOverPetBodyRef.current) {
      isOverPetBodyRef.current = false;
      setIsOverPetBody(false);
    }
  }, []);

  const updateOverPetBody = useCallback(
    (clientX: number, clientY: number) => {
      if (!isDragging && !contextMenuOpen) {
        const overBody = isPointOnPetBody(clientX, clientY, refs.containerRef.current);
        if (overBody !== isOverPetBodyRef.current) {
          isOverPetBodyRef.current = overBody;
          setIsOverPetBody(overBody);
        }
      } else {
        clearOverPetBody();
      }
    },
    [clearOverPetBody, contextMenuOpen, isDragging, refs.containerRef]
  );

  useEffect(() => {
    if (!isHovering) clearOverPetBody();
  }, [clearOverPetBody, isHovering]);

  const handleFloatBtnMouseEnter = useCallback(() => {
    floatBtnHoveredRef.current = true;
    if (floatHideTimerRef.current !== null) {
      window.clearTimeout(floatHideTimerRef.current);
      floatHideTimerRef.current = null;
    }
    setFloatControlsVisible(true);
    clearOverPetBody();
  }, [clearOverPetBody]);

  const handleFloatBtnMouseLeave = useCallback(() => {
    floatBtnHoveredRef.current = false;
    if (!isHovering && !chatBarOpen && !musicCardOpen) {
      if (floatHideTimerRef.current !== null) window.clearTimeout(floatHideTimerRef.current);
      floatHideTimerRef.current = window.setTimeout(() => {
        setFloatControlsVisible(false);
        floatHideTimerRef.current = null;
      }, 450);
    }
  }, [chatBarOpen, isHovering, musicCardOpen]);

  useEffect(() => {
    const root = refs.containerRef.current;
    const refresh = (e: Event) => {
      if (e.target === refs.bubbleRef.current || e.target === refs.footPillRef.current
        || e.target === refs.chatPillRef.current?.parentElement) pushHitMaskRef.current();
    };
    root?.addEventListener('animationend', refresh);
    root?.addEventListener('transitionend', refresh);
    return () => {
      root?.removeEventListener('animationend', refresh);
      root?.removeEventListener('transitionend', refresh);
    };
  }, [refs]);

  const hasBubble = Boolean(bubble);
  const pushHitMask = useCallback(() => {
    const container = refs.containerRef.current;
    const chatBtnActive = showChatButton && (floatControlsVisible || chatBarOpen) && !isDragging && !contextMenuOpen;
    const overlayRects = [
      hasBubble ? getNormalizedElementRect(refs.bubbleRef.current, container) : null,
      doubleCopyPrompt && !hasBubble ? getNormalizedElementRect(refs.doubleCopyRef.current, container) : null,
      musicBadgeVisible && !hasBubble ? getNormalizedElementRect(refs.musicBadgeRef.current, container) : null,
      musicBadgeVisible && !hasBubble ? getNormalizedElementRect(refs.musicBridgeRef.current, container) : null,
      musicCardOpen && !hasBubble ? getNormalizedElementRect(refs.musicCardRef.current, container) : null,
      chatBtnActive ? getNormalizedElementRect(refs.chatFloatBtnRef.current, container) : null,
      chatBtnActive ? getNormalizedElementRect(refs.chatFloatBridgeRef.current, container) : null,
      shelfItemsCount > 0 || shelfOpen ? getNormalizedElementRect(refs.shelfBtnRef.current, container) : null,
      shelfOpen ? getNormalizedElementRect(refs.shelfDrawerRef.current, container) : null,
      chatBarOpen ? getNormalizedElementRect(refs.chatPillRef.current, container) : null,
      chatBarOpen && chatPopoverMode !== 'none'
        ? getNormalizedElementRect(refs.chatPopoverRef.current, container)
        : null,
      showHwCapsule && activeActionPose !== 'pose_edge_peek'
        ? getNormalizedElementRect(refs.footPillRef.current, container)
        : null,
    ];

    syncOverlayPhysicalRects(
      [
        refs.bubbleRef.current, refs.doubleCopyRef.current,
        refs.shelfBtnRef.current, refs.shelfDrawerRef.current,
        showHwCapsule && activeActionPose !== 'pose_edge_peek' ? refs.footPillRef.current : null,
        container?.querySelector<HTMLElement>('[data-pomodoro]') ?? null,
        musicBadgeVisible && !hasBubble ? refs.musicBadgeRef.current : null,
        musicBadgeVisible && !hasBubble ? refs.musicBridgeRef.current : null,
        musicCardOpen && !hasBubble ? refs.musicCardRef.current : null,
        chatBtnActive ? refs.chatFloatBtnRef.current : null,
        chatBtnActive ? refs.chatFloatBridgeRef.current : null,
        chatBarOpen ? refs.chatPillRef.current : null,
        chatBarOpen && chatPopoverMode !== 'none' ? refs.chatPopoverRef.current : null,
      ],
      container,
      4
    );

    if (useSvgFallback && refs.svgRef.current) {
      void syncHitMaskFromSvg(refs.svgRef.current, {
        containerEl: container,
        stageEl: refs.stageRef.current,
        topSafePx,
        petSize: windowSize,
        totalHeight: totalHeightPx,
        overlayRects,
      });
      return;
    }

    const suffix = assetVersion > 0 ? `?v=${assetVersion}` : '';
    const isStatic = stageAsset.kind === 'static';
    void syncHitMaskFromAsset(stageAsset.key, `${stageAsset.hitMaskSrc}${suffix}`, {
      containerEl: container,
      stageEl: refs.stageRef.current,
      topSafePx,
      petSize: windowSize,
      totalHeight: totalHeightPx,
      leftAlign: isLeftAligned,
      flipX: shouldFlipX,
      visualScale: isStatic ? visualScale : 1,
      offsetY: isStatic ? visualOffsetY : 0,
      onMissing,
      overlayRects,
    });
  }, [
    activeActionPose,
    showChatButton,
    assetVersion,
    hasBubble,
    chatBarOpen,
    chatPopoverMode,
    contextMenuOpen,
    doubleCopyPrompt,
    floatControlsVisible,
    isDragging,
    isLeftAligned,
    musicBadgeVisible,
    musicCardOpen,
    refs,
    shelfItemsCount,
    shelfOpen,
    shouldFlipX,
    showHwCapsule,
    onMissing,
    stageAsset.hitMaskSrc,
    stageAsset.key,
    stageAsset.kind,
    topSafePx,
    totalHeightPx,
    useSvgFallback,
    visualOffsetY,
    visualScale,
    windowSize,
  ]);

  const pushHitMaskRef = useRef(pushHitMask);
  pushHitMaskRef.current = pushHitMask;

  // 打字机逐字更新时，仅在气泡实际换行或尺寸改变后重算热区。
  useEffect(() => {
    const el = refs.bubbleRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => pushHitMaskRef.current());
    observer.observe(el);
    return () => observer.disconnect();
  }, [bubble?.id, refs.bubbleRef]);

  // 窗口 resize 事件 250ms 防抖同步掩码，防止快速缩放时触发 Win32 WM_SIZE 与 IPC 重入死锁
  useEffect(() => {
    const onResize = () => {
      if (resizeDebounceTimerRef.current !== null) {
        window.clearTimeout(resizeDebounceTimerRef.current);
      }
      resizeDebounceTimerRef.current = window.setTimeout(() => {
        resizeDebounceTimerRef.current = null;
        pushHitMaskRef.current();
      }, 250);
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      if (resizeDebounceTimerRef.current !== null) {
        window.clearTimeout(resizeDebounceTimerRef.current);
        resizeDebounceTimerRef.current = null;
      }
    };
  }, []);

  // 仅当渲染资产 key、布局尺寸或悬浮 UI 状态变更时同步；若为窗口尺寸变化则走 250ms 防抖
  const maskId = JSON.stringify([stageAsset.key, stageAsset.hitMaskSrc, assetVersion, useSvgFallback, opts.previewAnchor, shouldFlipX]);
  const lastMaskId = useRef(maskId);
  useLayoutEffect(() => {
    const sizeChanged =
      lastSizeRef.current.windowSize !== windowSize ||
      lastSizeRef.current.totalHeightPx !== totalHeightPx;
    lastSizeRef.current = { windowSize, totalHeightPx };

    // A newly displayed pose takes priority over resize debouncing and the next paint.
    if (lastMaskId.current !== maskId) {
      lastMaskId.current = maskId;
      pushHitMask();
      return;
    }

    if (sizeChanged) {
      if (resizeDebounceTimerRef.current !== null) {
        window.clearTimeout(resizeDebounceTimerRef.current);
      }
      resizeDebounceTimerRef.current = window.setTimeout(() => {
        resizeDebounceTimerRef.current = null;
        pushHitMaskRef.current();
      }, 250);
      return;
    }

    const id = window.requestAnimationFrame(() => pushHitMask());
    return () => window.cancelAnimationFrame(id);
  }, [
    stageAsset.key,
    maskId,
    opts.previewAnchor,
    onMissing,
    stageAsset.hitMaskSrc,
    opts.timerActive, bubble?.id,
    bubble?.isThinking,
    doubleCopyPrompt,
    floatControlsVisible,
    isHovering,
    musicBadgeVisible,
    musicCardOpen,
    shelfItemsCount,
    shelfOpen,
    chatBarOpen,
    chatPopoverMode,
    windowSize,
    totalHeightPx,
    useSvgFallback,
    shouldFlipX,
    assetVersion,
    pushHitMask,
  ]);

  return {
    floatControlsVisible,
    isOverPetBody,
    pushHitMask,
    updateOverPetBody,
    clearOverPetBody,
    handleFloatBtnMouseEnter,
    handleFloatBtnMouseLeave,
  };
}
