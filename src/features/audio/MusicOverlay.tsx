import { MenuIcon } from '../interaction/MenuIcon';
import { useEffect, useRef, useState } from 'react';
import { invoke, CMD } from '../../services/commands';
import { useDraggableOrb } from '../interaction/useDraggableOrb';
import type { MediaInfoPayload, MusicBadgeMode } from '../../types/pet';

interface MusicOverlayProps {
  blocked: boolean;
  playing: boolean;
  uiScale: number;
  petSize: number;
  /** 当前姿态内容顶边在画布内的归一化 Y（0..1） */
  contentTopRatio: number;
  /** 显隐策略：hover=悬停浮现 / always=听歌常驻 / hidden=隐藏 */
  badgeMode: MusicBadgeMode;
  petHovered: boolean;
  badgeRef: React.RefObject<HTMLButtonElement | null>;
  cardRef: React.RefObject<HTMLDivElement | null>;
  bridgeRef?: React.RefObject<HTMLDivElement | null>;
  onBadgeVisibilityChange?: (visible: boolean) => void;
  onCardVisibilityChange?: (visible: boolean) => void;
  onOrbLayoutChange?: () => void;
}

/**
 * 可拖拽音符悬浮球与媒体控制条：
 * - 默认停靠在猫头左上方以避开头顶呆毛，支持自由拖拽与双击复位；
 * - 根据当前纵坐标自动向上或向下展开媒体控制条。
 */
export function MusicOverlay({
  blocked, playing,
  uiScale,
  petSize,
  contentTopRatio,
  badgeMode,
  petHovered,
  badgeRef,
  cardRef,
  bridgeRef,
  onBadgeVisibilityChange,
  onCardVisibilityChange,
  onOrbLayoutChange,
}: MusicOverlayProps) {
  const [showCard, setShowCard] = useState(false);
  const [badgeSticky, setBadgeSticky] = useState(false);
  const [mediaInfo, setMediaInfo] = useState<MediaInfoPayload | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const badgeHideTimerRef = useRef<number | null>(null);

  const request = useRef(0);
  const [revision, setRevision] = useState(0);
  const controlTimer = useRef<number | undefined>(undefined);
  const controlSeq = useRef(0);
  useEffect(() => () => { controlSeq.current++; clearTimeout(controlTimer.current); }, []);
  const [error, setError] = useState('');
  const badgeVisible =
    !blocked && (playing || showCard || mediaInfo?.isPlaying === false) &&
    badgeMode !== 'hidden' &&
    (badgeMode === 'always' || petHovered || showCard || badgeSticky);

  const cancelHide = () => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  };

  const cancelBadgeHide = () => {
    if (badgeHideTimerRef.current !== null) {
      window.clearTimeout(badgeHideTimerRef.current);
      badgeHideTimerRef.current = null;
    }
  };

  // 为悬浮球增加 450ms 延迟淡出缓冲，消除靠近就穿透消失
  useEffect(() => {
    if (!playing || badgeMode === 'hidden') {
      cancelBadgeHide();
      setBadgeSticky(false);
      return;
    }
    if (petHovered || showCard || badgeMode === 'always') {
      cancelBadgeHide();
      setBadgeSticky(true);
    } else {
      cancelBadgeHide();
      badgeHideTimerRef.current = window.setTimeout(() => {
        setBadgeSticky(false);
        badgeHideTimerRef.current = null;
      }, 450);
    }
    return () => cancelBadgeHide();
  }, [badgeMode, petHovered, playing, showCard]);

  const hover = useRef(false);
  const handleEnter = () => {
    hover.current = true;
    cancelHide();
    cancelBadgeHide();
    setBadgeSticky(true);
    setShowCard(true);
  };

  const handleLeave = () => {
    hover.current = false;
    cancelHide();
    hideTimerRef.current = window.setTimeout(() => {
      setShowCard(false);
    }, 450);
  };

  useEffect(() => {
    return () => {
      cancelHide();
      cancelBadgeHide();
    };
  }, []);

  useEffect(() => {
    if (blocked || badgeMode === 'hidden') { hover.current = false; setShowCard(false); }
  }, [blocked, badgeMode]);

  useEffect(() => {
    onBadgeVisibilityChange?.(badgeVisible);
  }, [badgeVisible, onBadgeVisibilityChange]);

  useEffect(() => {
    onCardVisibilityChange?.(showCard && badgeVisible);
  }, [badgeVisible, showCard, onCardVisibilityChange]);

  useEffect(() => {
    if (!showCard && (!playing || blocked)) return;
    setError("");
    const refresh = async () => {
      const token = ++request.current;
      try {
        const info = await invoke(CMD.get_media_info);
        if (showCard && request.current === token) setMediaInfo(info);
      } catch (err) {
        if (request.current === token) setError(String(err));
      }
    };
    void refresh();
    const timer = setInterval(refresh, showCard ? 10_000 : 30_000);
    return () => { clearInterval(timer); request.current++; };
  }, [showCard, revision, playing, blocked]);

  useEffect(() => { if (showCard) onOrbLayoutChange?.(); }, [mediaInfo, error]);

  const badgePx = Math.round(26 * uiScale);
  const titleFontPx = Math.round(9.5 * uiScale);
  const btnFontPx = Math.round(12 * uiScale);
  const maxCtrlWidth = Math.min(petSize - 8, Math.round(168 * uiScale));

  // 默认避开头顶正中呆毛，落位在头顶左上方舒适区
  const headTopPx = Math.max(0, Math.min(petSize * 0.88, contentTopRatio * petSize));
  const orb = useDraggableOrb({
    orbId: 'music',
    stageSize: petSize,
    orbSize: badgePx,
    defaultPos: {
      left: Math.round(petSize * 0.18),
      top: Math.max(6, Math.round(headTopPx + 4 * uiScale)),
    },
    onPositionCommit: onOrbLayoutChange,
  });

  if (!badgeVisible) return null;

  const ctrl = async (action: 'prev' | 'toggle' | 'next') => {
    setError('');
    const ticket = ++controlSeq.current;
    clearTimeout(controlTimer.current);
    try {
      const accepted = await invoke(CMD.media_control, { action });
      if (ticket !== controlSeq.current) return;
      if (!accepted) return setError('播放器未响应');
      // SMTC publishes the updated metadata asynchronously after transport commands.
      controlTimer.current = window.setTimeout(() => setRevision(v => v + 1), 300);
    } catch (err) { if (ticket === controlSeq.current) setError(String(err)); }
  };

  const anchorBelow = orb.top < Math.max(74, Math.round(68 * uiScale));

  return (
    <div
      className="pointer-events-none absolute z-30 flex flex-col items-center"
      style={{ left: `${orb.left}px`, top: `${orb.top}px` }}
    >
      {/* 展开的媒体控制条：根据当前球体高度自动向上或向下展开 */}
      {badgeVisible && showCard && !orb.isDragging && (
        <div
          ref={cardRef}
          onMouseEnter={handleEnter}
          onMouseLeave={handleLeave}
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          className={`pointer-events-auto absolute rounded-xl border border-[var(--skin-glow)] bg-[var(--skin-panel)] backdrop-blur-md shadow-[0_4px_12px_rgba(0,0,0,0.4)] flex flex-col gap-1 box-border ${
            anchorBelow ? 'top-full mt-1.5' : 'bottom-full mb-1.5'
          }`}
          style={{
            padding: `${Math.round(5 * uiScale)}px ${Math.round(10 * uiScale)}px`,
            left: Math.max(4 - orb.left, Math.min((badgePx - maxCtrlWidth) / 2, petSize - maxCtrlWidth - 4 - orb.left)),
            width: maxCtrlWidth,
            maxWidth: `${maxCtrlWidth}px`,
            minWidth: `${Math.round(112 * uiScale)}px`,
          }}
        >
          {error && <span className="truncate text-xs text-rose-200" title={error}>{error}</span>}
          {mediaInfo?.title && (
            <span
              key={mediaInfo.title + mediaInfo.artist} className="chat-rise font-semibold text-slate-50 truncate leading-tight text-center"
              style={{ fontSize: `${titleFontPx}px` }}
            >
              {mediaInfo.title}
              <span className="block truncate font-normal text-slate-300">{mediaInfo.artist || '未知歌手'}</span>
            </span>
          )}
          <div
            className="flex items-center justify-center gap-3 text-[color:var(--skin-accent)] leading-none"
            style={{ fontSize: `${btnFontPx}px` }}
          >
            <button
              type="button"
              onClick={() => ctrl('prev')}
              className="p-0.5 hover:text-white hover:scale-110 transition cursor-pointer"
              title="上一曲"
            >
              <MenuIcon name="prev" />
            </button>
            <button
              type="button"
              onClick={() => ctrl('toggle')}
              className="p-0.5 hover:text-white hover:scale-110 transition cursor-pointer"
              title={mediaInfo?.isPlaying ? "暂停" : "播放"}
            >
              <MenuIcon name={mediaInfo?.isPlaying ? "pause" : "play"} />
            </button>
            <button
              type="button"
              onClick={() => ctrl('next')}
              className="p-0.5 hover:text-white hover:scale-110 transition cursor-pointer"
              title="下一曲"
            >
              <MenuIcon name="next" />
            </button>
          </div>
        </div>
      )}

      {/* 紧凑 可拖拽圆形悬浮球 + 隐形防穿透桥区 */}
      {badgeVisible && (
        <div
          onMouseEnter={handleEnter}
          onMouseLeave={handleLeave}
          className="pet-orb pointer-events-auto relative flex flex-col items-center"
        >
          <button
            ref={badgeRef}
            type="button"
            title="点击展开音乐控制 · 拖动调整位置 · 双击复位"
            {...orb.bind}
            onClick={orb.single(() => { if (hover.current) setShowCard(v => !v); })}
            aria-label="音乐控制"
            style={{
              width: `${badgePx}px`,
              height: `${badgePx}px`,
              fontSize: `${Math.round(12 * uiScale)}px`,
            }}
            className={`pointer-events-auto rounded-full border border-[var(--skin-glow)] bg-[var(--skin-panel)] backdrop-blur-md shadow-[0_3px_8px_rgba(0,0,0,0.34)] flex items-center justify-center text-[color:var(--skin-accent)] hover:bg-[var(--skin-hover)] transition ${
              orb.isDragging ? 'cursor-grabbing scale-110' : 'cursor-grab hover:scale-105'
            }`}
          >
            <span className={showCard && mediaInfo?.isPlaying ? "animate-pulse" : ""}><MenuIcon name="music" /></span>
          </button>
          <div
            ref={bridgeRef}
            className={"absolute pointer-events-auto w-8 h-2 bg-transparent " + (anchorBelow ? "top-full" : "bottom-full")}
            aria-hidden="true"
          />
        </div>
      )}
    </div>
  );
}
