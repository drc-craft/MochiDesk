import { CardTitle } from './HubIcon';
import type {
  AppConfig,
  AudioBeatPayload,
  MusicBadgeMode,
  MusicMode,
} from '../../types/pet';
import { RHYTHM_DEFAULTS, type SaveAppFn } from './hubShared';

interface RhythmTabProps {
  appCfg: AppConfig;
  setAppCfg: (cfg: AppConfig) => void;
  liveBeat: AudioBeatPayload;
  saveApp: SaveAppFn;
}

const MUSIC_MODES: ReadonlyArray<[MusicMode, string]> = [
  ['auto', '智能自动换挡 (Chill / 高能律动)'],
  ['chill_only', '始终安静听歌'],
  ['off', '关闭听歌联动'],
];

const BADGE_MODES: ReadonlyArray<[MusicBadgeMode, string]> = [
  ['hover', '仅悬停浮现'],
  ['always', '听歌常驻'],
  ['hidden', '隐藏'],
];

const chipCls = (active: boolean) =>
  `px-2.5 py-1 rounded-lg border text-[11px] transition cursor-pointer ${
    active ? 'hub-border hub-tint hub-text' : 'hub-border hub-card hub-text hub-hover'
  }`;

export default function RhythmTab({ appCfg, setAppCfg, liveBeat, saveApp }: RhythmTabProps) {
  return (
    <div className="space-y-3.5 text-xs">
      <div className="flex items-center justify-between">
        <div className="text-[11px] hub-muted">
          调节后自动保存，听歌时可预览节拍与能量。
        </div>
        <button
          type="button"
          onClick={() => {
            void saveApp({ ...RHYTHM_DEFAULTS, musicDanceEnabled: true });
          }}
          className="px-2.5 py-1 rounded-lg border hub-border hub-card hub-hover text-[11px] hub-text cursor-pointer whitespace-nowrap"
        >
          ↺ 恢复默认
        </button>
      </div>

      {/* 卡片 A：音乐律动与自动换挡 */}
      <div className="rounded-2xl border hub-border hub-card p-4 space-y-3.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <CardTitle icon="rhythm">音乐律动与自动换挡</CardTitle>
          <div className="flex items-center gap-2 rounded-full border hub-border hub-card px-3 py-1 text-[11px]">
            <span
              className={`w-2 h-2 rounded-full ${
                !liveBeat.rawActive && !liveBeat.isPlaying
                  ? 'bg-slate-500'
                  : liveBeat.intensityTier === 'rock'
                    ? 'bg-rose-400 shadow-[0_0_8px_#fb7185]'
                    : 'hub-primary hub-shadow'
              }`}
            />
            <span className="tabular-nums hub-text">
              实时 <strong>{Math.round(liveBeat.beatDensityBpm)}</strong> BPM
            </span>
            <span className="hub-muted">|</span>
            <span className="tabular-nums hub-link">能量 {Math.round(liveBeat.rmsEnergy * 100)}%</span>
            <div className="w-14 h-1.5 rounded-full hub-card overflow-hidden">
              <div
                className="h-full rounded-full hub-primary transition-all duration-75"
                style={{ width: `${Math.min(100, Math.round(liveBeat.rmsEnergy * 100))}%` }}
              />
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="hub-muted">听歌模式策略</span>
          <div className="flex flex-wrap gap-1.5">
            {MUSIC_MODES.map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => void saveApp({ musicMode: val, musicDanceEnabled: val !== 'off' })}
                aria-pressed={(appCfg.musicDanceEnabled ? appCfg.musicMode : 'off') === val}
                className={chipCls((appCfg.musicDanceEnabled ? appCfg.musicMode : 'off') === val)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <label className="flex flex-col gap-1.5">
            <div className="flex justify-between">
              <span>高能律动切换阈值</span>
              <span className="hub-link font-semibold tabular-nums">{appCfg.drumBpmThreshold} BPM</span>
            </div>
            <input
              type="range"
              min={90}
              max={200}
              step={5}
              value={appCfg.drumBpmThreshold}
              onChange={(e) => setAppCfg({ ...appCfg, drumBpmThreshold: Number(e.target.value) })}
              onPointerUp={e => void saveApp({ drumBpmThreshold: +e.currentTarget.value })}
              onKeyUp={e => void saveApp({ drumBpmThreshold: +e.currentTarget.value })}
            />
            <span className="text-[10.5px] hub-muted">超过阈值时自动切换高能律动视频</span>
          </label>

          <label className="flex flex-col gap-1.5">
            <div className="flex justify-between">
              <span>听歌入场等待时长</span>
              <span className="hub-link font-semibold tabular-nums">
                {appCfg.musicEntryDelaySecs.toFixed(1)} 秒
              </span>
            </div>
            <input
              type="range"
              min={2}
              max={12}
              step={0.5}
              value={appCfg.musicEntryDelaySecs}
              onChange={(e) => setAppCfg({ ...appCfg, musicEntryDelaySecs: Number(e.target.value) })}
              onPointerUp={e => void saveApp({ musicEntryDelaySecs: +e.currentTarget.value })}
              onKeyUp={e => void saveApp({ musicEntryDelaySecs: +e.currentTarget.value })}
            />
            <span className="text-[10.5px] hub-muted">连续出声达该时长才切入听歌，彻底过滤通知提示音</span>
          </label>
        </div>

        <div className="flex items-center gap-2 flex-wrap pt-1 border-t hub-border">
          <span className="hub-muted">听歌音符悬浮球：</span>
          {BADGE_MODES.map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => void saveApp({ musicBadgeMode: val })}
              aria-pressed={appCfg.musicBadgeMode === val}
              className={chipCls(appCfg.musicBadgeMode === val)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

    </div>
  );
}
