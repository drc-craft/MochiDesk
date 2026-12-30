import { CMD, invoke } from '../../services/commands';
interface PomodoroRingProps {
  paused?: boolean;
  remainingSecs: number;
  totalSecs?: number;
}

const DEFAULT_TOTAL_SECS = 25 * 60;

/**
 * 番茄专注迷你星芒进度环：向内收拢紧贴右侧角色斜上方，消除孤立悬浮感。
 */
export function PomodoroRing({ paused, remainingSecs, totalSecs = DEFAULT_TOTAL_SECS }: PomodoroRingProps) {
  const ratio = Math.max(0, Math.min(1, remainingSecs / Math.max(totalSecs, 1)));
  const r = 10.5;
  const c = 2 * Math.PI * r;
  const dashOffset = c * (1 - ratio);
  const remainMin = Math.ceil(remainingSecs / 60);

  return (
    <button data-pomodoro type="button"
      onPointerDown={e => e.stopPropagation()} onPointerUp={e => e.stopPropagation()}
      onClick={() => void invoke(CMD.toggle_pomodoro, { action: 'pause' })}
      onContextMenu={e => {
        e.preventDefault();
        e.stopPropagation();
        void invoke(CMD.toggle_pomodoro, { action: 'reset' });
      }}
      title={(paused ? '点击继续' : '点击暂停') + ' · 右键重置番茄钟'}
      className="pointer-events-auto cursor-pointer absolute top-[11%] right-[19%] z-30 w-7 h-7 flex items-center justify-center drop-shadow-[0_0_5px_var(--skin-glow)]"
      aria-pressed={!!paused}
    >
      <svg viewBox="0 0 28 28" className="w-full h-full -rotate-90">
        <circle
          cx="14"
          cy="14"
          r={r}
          fill="var(--skin-panel)"
          stroke="rgba(255,255,255,0.22)"
          strokeWidth="2.4"
        />
        <circle
          cx="14"
          cy="14"
          r={r}
          fill="none"
          stroke="var(--skin-accent)"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={dashOffset}
        />
      </svg>
      <span className="absolute text-[8.5px] font-black text-white leading-none tabular-nums">
        {paused ? 'Ⅱ' : remainMin}
      </span>
    </button>
  );
}
