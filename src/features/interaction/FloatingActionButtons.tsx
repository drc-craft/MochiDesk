import { MenuIcon } from './MenuIcon';
import type { RefObject } from 'react';
import { useDraggableOrb } from './useDraggableOrb';
import type {
  ActionPoseKey,
  HardwareStatsPayload,
  MusicBadgeMode,
  PetStateKey,
  PomodoroTickPayload,
  ShelfItem,
} from '../../types/pet';
import { DropShelf } from './DropShelf';
import { MusicOverlay } from '../audio/MusicOverlay';
import { PomodoroRing } from './PomodoroRing';
import { StarParticles } from '../stage/StarParticles';

function formatMMSS(totalSecs: number): string {
  const m = Math.floor(totalSecs / 60);
  const s = totalSecs % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

interface FloatingActionButtonsProps {
  windowSize: number;
  uiScale: number;
  activeHeadTopRatio: number;
  activeBodyRightRatio: number;
  activeActionPose: ActionPoseKey | null;
  baseState: PetStateKey;
  audioPlaying: boolean;
  hasBubble: boolean;
  musicBadgeMode: MusicBadgeMode;
  floatControlsVisible: boolean;
  ambientVfxEnabled: boolean;
  toggleChat: () => void;
  showChatButton: boolean;
  chatBarOpen: boolean;
  isDragging: boolean;
  contextMenuOpen: boolean;
  pomodoro: PomodoroTickPayload;
  shelfItems: ShelfItem[];
  rubHeartsKey: number;
  isDizzy: boolean;
  starBurstKey: number;
  hardwareStats: HardwareStatsPayload;
  showHwCapsule: boolean;
  musicBadgeRef: RefObject<HTMLButtonElement | null>;
  musicCardRef: RefObject<HTMLDivElement | null>;
  musicBridgeRef: RefObject<HTMLDivElement | null>;
  chatFloatBtnRef: RefObject<HTMLButtonElement | null>;
  chatFloatBridgeRef: RefObject<HTMLDivElement | null>;
  shelfBtnRef: RefObject<HTMLButtonElement | null>;
  shelfDrawerRef: RefObject<HTMLDivElement | null>;
  footPillRef: RefObject<HTMLDivElement | null>;
  onMusicBadgeVisibilityChange: (visible: boolean) => void;
  onMusicCardVisibilityChange: (open: boolean) => void;
  onFloatBtnMouseEnter: () => void;
  onFloatBtnMouseLeave: () => void;
  onShelfLayoutChange: (open: boolean) => void;
  onRefreshShelf: () => void;
  onNotify: (msg: string) => void;
  onOrbLayoutChange?: () => void;
}

/** 角色周边悬浮控件与状态氛围层：番茄环、音符悬浮球、聊天圆钮、小挎包、特效与脚底硬件胶囊 */
export function FloatingActionButtons({
  windowSize,
  uiScale,
  activeHeadTopRatio,
  activeBodyRightRatio,
  activeActionPose,
  baseState,
  audioPlaying,
  hasBubble,
  musicBadgeMode,
  floatControlsVisible,
  ambientVfxEnabled, showChatButton, toggleChat,
  chatBarOpen,
  isDragging,
  contextMenuOpen,
  pomodoro,
  shelfItems,
  rubHeartsKey,
  isDizzy,
  starBurstKey,
  hardwareStats,
  showHwCapsule,
  musicBadgeRef,
  musicCardRef,
  musicBridgeRef,
  chatFloatBtnRef,
  chatFloatBridgeRef,
  shelfBtnRef,
  shelfDrawerRef,
  footPillRef,
  onMusicBadgeVisibilityChange,
  onMusicCardVisibilityChange,
  onFloatBtnMouseEnter,
  onFloatBtnMouseLeave,
  onShelfLayoutChange,
  onRefreshShelf,
  onNotify,
  onOrbLayoutChange,
}: FloatingActionButtonsProps) {
  const showChatFloatBtn = showChatButton && (floatControlsVisible || chatBarOpen) && !isDragging && !contextMenuOpen;
  const chatBtnSize = Math.round(28 * uiScale);
  const defaultChatLeft = Math.min(
    windowSize - chatBtnSize - 4,
    Math.max(Math.round(windowSize * 0.56), Math.round(windowSize * activeBodyRightRatio - 6 * uiScale))
  );
  const defaultChatTop = Math.round(windowSize * Math.max(0.26, activeHeadTopRatio + 0.14));
  const chatOrb = useDraggableOrb({
    orbId: 'chat',
    stageSize: windowSize,
    orbSize: chatBtnSize,
    defaultPos: { left: defaultChatLeft, top: defaultChatTop },
    onPositionCommit: onOrbLayoutChange,
  });

  return (
    <>
      {pomodoro.active && <PomodoroRing paused={pomodoro.paused} remainingSecs={pomodoro.remainingSecs} />}

      {/* 可拖拽音符悬浮球与媒体控制条（头顶有气泡时自动隐藏防重叠） */}
      <MusicOverlay
        playing={audioPlaying} blocked={hasBubble}
        uiScale={uiScale}
        petSize={windowSize}
        contentTopRatio={activeHeadTopRatio}
        badgeMode={musicBadgeMode}
        petHovered={floatControlsVisible}
        badgeRef={musicBadgeRef}
        cardRef={musicCardRef}
        bridgeRef={musicBridgeRef}
        onBadgeVisibilityChange={onMusicBadgeVisibilityChange}
        onCardVisibilityChange={onMusicCardVisibilityChange}
        onOrbLayoutChange={onOrbLayoutChange}
      />

      {/* 可拖拽 聊天悬浮圆钮（默认贴近角色右侧，支持自由拖拽与双击复位） */}
      {showChatFloatBtn && (
        <div
          onMouseEnter={onFloatBtnMouseEnter}
          onMouseLeave={onFloatBtnMouseLeave}
          style={{
            top: `${chatOrb.top}px`,
            left: `${Math.max(0, chatOrb.left - 10)}px`,
          }}
          className="pet-orb pointer-events-auto absolute z-30 flex items-center"
        >
          {/* 左侧 10px 隐形防穿透桥接热区 */}
          <div
            ref={chatFloatBridgeRef} style={{width: Math.min(10, chatOrb.left)}}
            className="pointer-events-auto h-7 bg-transparent"
            aria-hidden="true"
          />
          <button
            ref={chatFloatBtnRef}
            type="button"
            title={chatBarOpen ? '收起聊天框 · 拖动调整位置 · 双击复位' : '找桌宠聊聊 · 拖动调整位置 · 双击复位'}
            {...chatOrb.bind}
            onClick={chatOrb.single(toggleChat)}
            style={{
              borderColor: 'var(--skin-accent)',
              backgroundColor: chatBarOpen ? 'color-mix(in srgb, var(--skin-accent) 70%, var(--skin-panel))' : undefined,
              width: `${chatBtnSize}px`,
              height: `${chatBtnSize}px`,
              fontSize: `${Math.round(13 * uiScale)}px`,
            }}
            className={`pointer-events-auto rounded-full border backdrop-blur-md flex items-center justify-center transition ${
              chatOrb.isDragging ? 'cursor-grabbing scale-110' : 'cursor-grab hover:scale-105'
            } ${
              chatBarOpen
                ? 'border-[var(--skin-glow)] bg-[var(--skin-hover)] text-white shadow-[0_0_12px_var(--skin-glow)]'
                : 'border-[var(--skin-glow)] bg-[var(--skin-panel)] text-slate-50 shadow-[0_3px_10px_rgba(0,0,0,0.38)] hover:bg-[var(--skin-hover)]'
            }`}
          >
            <MenuIcon name="chat" />
          </button>
        </div>
      )}

      <DropShelf
        items={shelfItems}
        btnRef={shelfBtnRef}
        drawerRef={shelfDrawerRef}
        onLayoutChange={onShelfLayoutChange}
        onRefresh={onRefreshShelf}
        onNotify={onNotify}
      />

      {/* 摸头 / 中键呼噜噜粉色上升小爱心 */}
      {ambientVfxEnabled && rubHeartsKey > 0 && (
        <div key={rubHeartsKey} className="pointer-events-none absolute top-[14%] left-1/2 -translate-x-1/2 z-30">
          <span className="animate-heart-rise absolute -left-5 text-[color:var(--skin-accent)] text-[15px]" style={{ ['--hx' as string]: '-12px' }}>
            ♥
          </span>
          <span className="animate-heart-rise absolute left-0 -top-2 text-rose-400 text-[17px]" style={{ ['--hx' as string]: '4px', animationDelay: '0.15s' }}>
            ♥
          </span>
          <span className="animate-heart-rise absolute left-5 text-[color:var(--skin-accent)] text-[14px]" style={{ ['--hx' as string]: '16px', animationDelay: '0.3s' }}>
            ♥
          </span>
        </div>
      )}

      {ambientVfxEnabled && isDizzy && (
        <svg
          viewBox="0 0 36 36"
          className="animate-dizzy-spin pointer-events-none absolute top-[2%] left-1/2 -translate-x-1/2 z-30 w-9 h-9"
        >
          <path
            d="M18 18 m-2 0 a2 2 0 1 0 4 0 a5 5 0 1 0 -10 0 a8 8 0 1 0 16 0 a11 11 0 1 0 -22 0"
            fill="none"
            stroke="var(--skin-accent)"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        </svg>
      )}

      {ambientVfxEnabled && <StarParticles burstKey={starBurstKey} />}

      {ambientVfxEnabled && (baseState === 'idle_yawn' || activeActionPose === 'pose_sleep_hug_tail') && (
        <div
          className="pointer-events-none absolute top-[12%] right-[16%] z-20 font-bold skin-accent select-none"
          aria-hidden="true"
        >
          <span className="animate-zzz-1 absolute text-[11px]">z</span>
          <span className="animate-zzz-2 absolute text-[14px] left-1 -top-2">Z</span>
          <span className="animate-zzz-3 absolute text-[17px] left-2 -top-4">Z</span>
        </div>
      )}

      {/* 脚底下方极小巧半透明星夜硬件胶囊（默认关闭；pose_edge_peek 下强制隐藏防糊嘴） */}
      <div
        ref={footPillRef}
        className={`pointer-events-none absolute bottom-[3px] left-1/2 -translate-x-1/2 z-30 px-2 py-0.5 rounded-full backdrop-blur-md border text-[9px] font-semibold tracking-tight whitespace-nowrap transition-all duration-200 shadow-[0_3px_8px_rgba(0,0,0,0.3)] ${
          hardwareStats.overloaded
            ? 'bg-rose-900/80 text-rose-100 border-rose-300/75'
            : 'bg-[var(--skin-panel)] text-slate-50 border-[var(--skin-glow)]'
        } ${
          showHwCapsule && activeActionPose !== 'pose_edge_peek'
            ? 'opacity-100 translate-y-0'
            : 'opacity-0 translate-y-1'
        }`}
      >
        CPU {hardwareStats.cpu}% · RAM {hardwareStats.ram}%
        {pomodoro.active && ` · ${formatMMSS(pomodoro.remainingSecs)}`}
      </div>
    </>
  );
}
