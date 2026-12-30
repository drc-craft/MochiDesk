import { sensedPose, stagePlan } from './stagePlan';
import { useLifeDirector, type LifeIO } from './useLifeDirector';
import { useBehaviorDirector } from './useBehaviorDirector';
import { directorPose, supportsDirector } from '../skin/resolvePose';
import { useSkin } from '../skin/SkinProvider';
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { useStageAsset } from './useStageAsset';
import type {
  DockMode,
  IdleTier,
  PetStateKey,
} from '../../types/pet';

export interface TimedState {
  key: PetStateKey;
  priority: 'P1' | 'P4';
}

/** 一次性开心互动反馈态（播 idle_playful.webm），约 3.8 秒无新交互自动回落 idle_stand */
const ONE_SHOT_HAPPY_STATES = new Set<PetStateKey>([
  'touch_happy',
  'wave_hello',
  'wave_hello_hd',
  'star_eyes',
  'open_arms',
  'hold_face_star',
]);
const ONE_SHOT_HAPPY_FALLBACK_MS = 3800;

interface UsePetStateMachineOptions {
  leased: boolean;
  bridgePose: string | null;
  ensemblePose?: string;
  facingLeft?: boolean;
  lifeIO: LifeIO;
  isDragging: boolean;
  isDizzy: boolean;
  privacyActive: boolean;
  isSpeaking: boolean;
  isAiStreaming: boolean;
  isAiThinking: boolean;
  isFeedHovering: boolean;
  aiMoodSprite: PetStateKey | null;
  dockMode: DockMode;
  dockModeRef: MutableRefObject<DockMode>;
  audioPlaying: boolean;
  audioTier: 'chill' | 'rock';
  hardwareOverloaded: boolean;
  workFocused: boolean;
  idleTier: IdleTier;
  lateNightSleepEnabled: boolean;
  isSleepy: boolean;
}

/**
 * 统一优先级自主生活状态机：
 * 负责日常休闲多姿态自主轮换、音乐高低档姿态仲裁、150ms 微蹲软弹过渡与防抖冷却、
 * 手动预览锁定及单引擎 StageAssetDescriptor 解析。
 */
export function usePetStateMachine(opts: UsePetStateMachineOptions) {
  const {
    isDragging,
    isDizzy,
    privacyActive,
    isSpeaking,
    isAiStreaming,
    isAiThinking,
    isFeedHovering,
    aiMoodSprite,
    dockMode,
    dockModeRef,
    audioPlaying,
    hardwareOverloaded,
    idleTier,
    lateNightSleepEnabled,
  } = opts;

  const [manualPreview, setManualPreview] = useState<string | null>(null);
  const [timedP1, setTimedP1] = useState<TimedState | null>(null);
  const [timedP4, setTimedP4] = useState<TimedState | null>(null);
  const [poseEntryNonce, setPoseEntryNonce] = useState(0);
  const [squashPhase, setSquashPhase] = useState<'none' | 'down' | 'up'>('none');
  const [idleRotationPose, setIdleRotationPose] = useState<PetStateKey>('pose_catloaf_lie');
  const { pack, revision } = useSkin();
  const sensed = sensedPose(opts);
  const fast = useLifeDirector(pack?.life, {
    ...opts.lifeIO, paused: opts.leased || opts.lifeIO.paused, sensing: !!sensed, music: audioPlaying,
    sleepEnabled: lateNightSleepEnabled, drag: isDragging, privacy: privacyActive,
    chat: opts.lifeIO.chat,
    centered: id => !!pack?.manifest.poses[id] && (pack.manifest.poses[id].anchor ?? 'center') === 'center', preview: !!manualPreview || !!opts.bridgePose || !!opts.ensemblePose, dizzy: isDizzy, dock: dockMode });
  const directed = useMemo(() => !fast.life && !!pack && supportsDirector(pack.manifest), [pack, fast.life]);
  const dock = dockMode === 'window_top' ? 'dock_sit' : dockMode === 'taskbar' ? 'peek_bottom'
    : dockMode === 'free' ? undefined : 'dock_peek_left';
  const director = useBehaviorDirector(directed && !opts.leased && !manualPreview ? pack?.manifest.id : undefined, {
    audio: audioPlaying, dragging: isDragging, privacy: privacyActive,
    thinking: isAiThinking,
    busy: hardwareOverloaded, dizzy: isDizzy, dock,
    deepSleep: idleTier === 'deep_sleep', quiet: isSpeaking || isAiStreaming,
    feedback: (timedP1?.key === 'wake_pillow' ? undefined : timedP1?.key)
      ?? (isFeedHovering ? 'idle_happy' : aiMoodSprite ?? timedP4?.key),
  });

  const p1TimerRef = useRef<number | null>(null);
  const p4TimerRef = useRef<number | null>(null);
  const squashTimer1Ref = useRef<number | null>(null);
  const squashTimer2Ref = useRef<number | null>(null);
  const cooldownSwitchTimerRef = useRef<number | null>(null);
  const happyFallbackTimerRef = useRef<number | null>(null);
  const lastAutoSwitchAtRef = useRef<number>(0);
  const manualSwitchBypassRef = useRef<boolean>(false);
  const timedP1Ref = useRef<TimedState | null>(null);
  const [happyInteractNonce, setHappyInteractNonce] = useState(0);
  useEffect(() => {
    timedP1Ref.current = timedP1;
  }, [timedP1]);

  const triggerP1 = useCallback((key: PetStateKey, durationMs: number) => {
    if (p1TimerRef.current) window.clearTimeout(p1TimerRef.current);
    const effectiveMs = ONE_SHOT_HAPPY_STATES.has(key)
      ? Math.min(durationMs, ONE_SHOT_HAPPY_FALLBACK_MS)
      : durationMs;
    setTimedP1({ key, priority: 'P1' });
    if (ONE_SHOT_HAPPY_STATES.has(key)) setHappyInteractNonce((n) => n + 1);
    p1TimerRef.current = window.setTimeout(() => {
      setTimedP1(null);
    }, effectiveMs);
  }, []);

  const triggerP4 = useCallback((key: PetStateKey, durationMs: number) => {
    if (p4TimerRef.current) window.clearTimeout(p4TimerRef.current);
    const effectiveMs = ONE_SHOT_HAPPY_STATES.has(key)
      ? Math.min(durationMs, ONE_SHOT_HAPPY_FALLBACK_MS)
      : durationMs;
    setTimedP4({ key, priority: 'P4' });
    if (ONE_SHOT_HAPPY_STATES.has(key)) setHappyInteractNonce((n) => n + 1);
    p4TimerRef.current = window.setTimeout(() => {
      setTimedP4(null);
    }, effectiveMs);
  }, []);

  const selectPose = useCallback((key: string | null) => {
    manualSwitchBypassRef.current = true;
    if (key === null) {
      setManualPreview(null);
      setTimedP1(null);
      setTimedP4(null);
    } else {
      setTimedP1(null);
      setManualPreview(key);
    }
  }, []);

  // 日常休闲多姿态自主轮换
  useEffect(() => {
    if (opts.leased || fast.life || directed || idleTier !== 'rest' || audioPlaying || manualPreview || isAiThinking || isAiStreaming) {
      return;
    }
    let cancelled = false;
    let timerId: number;
    let current = idleRotationPose;
    const scheduleNext = (delayMs: number) => {
      timerId = window.setTimeout(() => {
        if (cancelled) return;
        const canPeek = dockModeRef.current === 'taskbar' && current !== 'pose_edge_peek';
        const pool: PetStateKey[] = ['pose_catloaf_lie', 'pose_drink_boba', 'idle_stand'];
        const choices = pool.filter((k) => k !== current);
        current = canPeek && Math.random() < 0.25
          ? 'pose_edge_peek'
          : choices[Math.floor(Math.random() * choices.length)] ?? 'pose_catloaf_lie';
        setIdleRotationPose(current);
        scheduleNext(current === 'pose_edge_peek' ? 30_000 : 150_000 + Math.random() * 90_000);
      }, delayMs);
    };
    scheduleNext(150_000 + Math.random() * 90_000);
    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
  }, [opts.leased, fast.life, directed, audioPlaying, dockModeRef, idleTier, isAiStreaming, isAiThinking, manualPreview]);

  const isLateNightClock = (() => {
    const now = new Date();
    const mins = now.getHours() * 60 + now.getMinutes();
    return mins >= 23 * 60 + 30 || mins < 7 * 60;
  })();

  const plan = stagePlan(opts, timedP1?.key, fast, sensed);
  const bridgePose = isDragging || privacyActive || timedP1 || isAiThinking || isAiStreaming ||
    isDizzy || isFeedHovering || opts.lifeIO.paused || fast.layer === 'reaction' ? null : opts.bridgePose;
  const preview = opts.ensemblePose ?? manualPreview ?? bridgePose ?? (directed && !opts.leased && pack && !plan.action && !plan.state ? directorPose(pack.manifest, director.pose) : null);
  const action = preview ? undefined : plan.action;
  const legacyIdle = idleTier === 'rest'
    ? lateNightSleepEnabled && isLateNightClock ? 'pose_sleep_hug_tail' : idleRotationPose
    : timedP4?.key ?? 'idle_stand';
  const baseState: PetStateKey = preview ? 'idle_stand' : plan.state ?? (fast.life || opts.leased ? 'idle_stand' : legacyIdle);

  // 150ms 微蹲软弹过渡 + 日常非紧急状态防抖冷却（确保临时互动态回落绝不被吞掉）
  const [displayedState, setDisplayedState] = useState<PetStateKey>(baseState);
  const displayedStateRef = useRef<PetStateKey>(baseState);

  const commitDisplayedState = useCallback((nextState: PetStateKey) => {
    lastAutoSwitchAtRef.current = Date.now();
    if (squashTimer1Ref.current) window.clearTimeout(squashTimer1Ref.current);
    if (squashTimer2Ref.current) window.clearTimeout(squashTimer2Ref.current);

    if (nextState === 'drag_lifted') {
      displayedStateRef.current = nextState;
      setDisplayedState(nextState);
      setSquashPhase('none');
      return;
    }

    setSquashPhase('down');
    squashTimer1Ref.current = window.setTimeout(() => {
      displayedStateRef.current = nextState;
      setDisplayedState(nextState);
      setSquashPhase('up');
      squashTimer2Ref.current = window.setTimeout(() => {
        setSquashPhase('none');
      }, 95);
    }, 55);
  }, []);

  useEffect(() => {
    if (cooldownSwitchTimerRef.current) {
      window.clearTimeout(cooldownSwitchTimerRef.current);
      cooldownSwitchTimerRef.current = null;
    }
    const bypass = manualSwitchBypassRef.current;
    if (bypass) manualSwitchBypassRef.current = false;
    if (bypass || manualPreview || fast.life || plan.state) {
      if (squashTimer1Ref.current) window.clearTimeout(squashTimer1Ref.current);
      if (squashTimer2Ref.current) window.clearTimeout(squashTimer2Ref.current);
      displayedStateRef.current = baseState;
      setDisplayedState(baseState);
      setSquashPhase('none');
      return;
    }
    if (baseState === displayedStateRef.current) return;
    const isUrgent =
      baseState === 'dock_sit' ||
      baseState === 'drag_lifted' ||
      displayedStateRef.current === 'dock_sit' ||
      displayedStateRef.current === 'edge_peek' ||
      displayedStateRef.current === 'pose_edge_peek' ||
      baseState === 'dizzy_overload' ||
      baseState === 'privacy_cover' ||
      baseState === 'idle_stand' ||
      ONE_SHOT_HAPPY_STATES.has(baseState) ||
      ONE_SHOT_HAPPY_STATES.has(displayedStateRef.current) ||
      baseState === 'pose_angry_tantrum' ||
      baseState === 'pose_angry_hiss' ||
      displayedStateRef.current === 'pose_angry_tantrum' ||
      displayedStateRef.current === 'pose_angry_hiss' ||
      baseState === 'pose_work_laptop' ||
      baseState === 'pose_music_drums' ||
      baseState === 'pose_music_chill' ||
      displayedStateRef.current === 'drag_lifted';

    const elapsed = Date.now() - lastAutoSwitchAtRef.current;
    if (!isUrgent && elapsed < 6000) {
      // 冷却期内的非紧急状态延迟补切，绝不永久丢弃
      cooldownSwitchTimerRef.current = window.setTimeout(() => {
        cooldownSwitchTimerRef.current = null;
        if (baseState !== displayedStateRef.current) {
          commitDisplayedState(baseState);
        }
      }, 6000 - elapsed);
      return;
    }

    commitDisplayedState(baseState);
  }, [baseState, commitDisplayedState, manualPreview, fast.life, plan.state]);

  // 一次性开心互动反馈态兜底：3.8 秒无新交互则自动回落至 idle_stand，避免无限循环
  useEffect(() => {
    if (happyFallbackTimerRef.current) {
      window.clearTimeout(happyFallbackTimerRef.current);
      happyFallbackTimerRef.current = null;
    }
    if (
      ONE_SHOT_HAPPY_STATES.has(displayedState) &&
      manualPreview === null &&
      !isFeedHovering
    ) {
      happyFallbackTimerRef.current = window.setTimeout(() => {
        happyFallbackTimerRef.current = null;
        if (ONE_SHOT_HAPPY_STATES.has(displayedStateRef.current)) {
          commitDisplayedState('idle_stand');
        }
      }, ONE_SHOT_HAPPY_FALLBACK_MS);
    }
    return () => {
      if (happyFallbackTimerRef.current) {
        window.clearTimeout(happyFallbackTimerRef.current);
        happyFallbackTimerRef.current = null;
      }
    };
  }, [commitDisplayedState, displayedState, happyInteractNonce, isFeedHovering, manualPreview]);

  useEffect(() => { setManualPreview(null); }, [pack?.manifest.id]);


  useEffect(() => {
    return () => {
      if (p1TimerRef.current) window.clearTimeout(p1TimerRef.current);
      if (p4TimerRef.current) window.clearTimeout(p4TimerRef.current);
      if (squashTimer1Ref.current) window.clearTimeout(squashTimer1Ref.current);
      if (squashTimer2Ref.current) window.clearTimeout(squashTimer2Ref.current);
      if (cooldownSwitchTimerRef.current) window.clearTimeout(cooldownSwitchTimerRef.current);
      if (happyFallbackTimerRef.current) window.clearTimeout(happyFallbackTimerRef.current);
    };
  }, []);

  const activeState: PetStateKey = preview ? 'idle_stand' : fast.life ? baseState : displayedState;
  const docking = !action && !!dock && !preview &&
    (baseState === 'dock_sit' || baseState === 'edge_peek' || baseState === 'pose_edge_peek');
  const asset = useStageAsset(pack, revision, activeState, preview, dockMode, docking, pack?.life?.life, action,
    action && fast.layer === 'daily' ? fast.roam : undefined, opts.facingLeft);

  useEffect(() => {
    if (manualPreview && (asset.failedKeys.has(manualPreview) ||
        (pack && !pack.manifest.poses[manualPreview] && !pack.manifest.fallbacks?.[manualPreview]))) {
      setManualPreview(null);
    }
  }, [asset.failedKeys, manualPreview, pack]);

  return {
    baseState,
    activeState,
    ...asset,
    fast,
    squashPhase,
    poseEntryNonce,
    setPoseEntryNonce,
    manualPreview,
    autoPeek: directed && !manualPreview && director.peeking && asset.stageAsset.key === preview,
    onBodyTouch: directed ? director.touch : undefined,
    timedP1,
    timedP1Ref,
    setTimedP4,
    triggerP1,
    triggerP4,
    selectPose,
    manualSwitchBypassRef,
  };
}
