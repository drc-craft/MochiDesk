import { visibleExtensions } from '../interaction/menuGeometry';
import { companion } from '../../services/windows';
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { invoke, CMD } from '../../services/commands';
import { listen, EVT, type EventName, type Payload } from '../../services/events';
import type {
  AudioBeatPayload,
  BubbleMessage,
  BubbleTone,
  DockMode,
  HardwareStatsPayload,
  IdleTier,
  MusicBadgeMode,
  PetStateKey,
  PokeTolerance,
  PomodoroTickPayload,
} from '../../types/pet';
import { pickDialogue, pickLifeLine } from '../skin/dialogues';
import { useScreenWatch } from '../interaction/useScreenWatch';
import { EMOTION_PROMPTS, mapMoodToEmotionPrompt, ttsPlayer } from '../audio/ttsPlayer';
import type { ShowBubbleOptions } from '../interaction/useBubbleController';
import {
  mapAiMoodToSprite,
  usePetInteractions,
} from '../interaction/usePetInteractions';

const WAKE_DURATION_MS = 2000;
const POMO_DONE_DURATION_MS = 4500;

export interface RuntimeBridge {
  director: ReturnType<typeof import('../interaction/useLifeDirector').useLifeDirector>;
  lifeEnabled: boolean;
  lifeQuiet: boolean;
  dockModeRef: MutableRefObject<DockMode>;
  timedP1Key: PetStateKey | null;
  pokeAnnoyCountRef: MutableRefObject<number>;
  lastInteractTsRef: MutableRefObject<number>;
  setDockMode: (mode: DockMode) => void;
  selectPose: (key: string | null) => void;
  triggerP1: (key: PetStateKey, durationMs: number) => void;
  triggerP4: (key: PetStateKey, durationMs: number) => void;
  triggerHappyPet: (soothe?: boolean) => void;
  pushHitMask: (immediate?: boolean) => void;
  replayJelly: () => void;
  replayHop: () => void;
  replayTap: () => void;
  triggerStarBurst: () => void;
}

interface UsePetRuntimeOptions {
  bubbleRefVal: MutableRefObject<BubbleMessage | null>;
  activeStreamIdRef: MutableRefObject<string | null>;
  activeStreamSourceRef: MutableRefObject<'chat' | 'chitchat'>;
  activeStreamKeepPoseRef: MutableRefObject<boolean>;
  streamTargetTextRef: MutableRefObject<string>;
  showBubble: (text: string, tone: BubbleTone, durationMs: number, opts?: ShowBubbleOptions) => void;
  scheduleBubbleDismiss: (durationMs: number) => void;
  startTypewriterLoop: () => void;
  dismissWatch: (id: string) => void;
  stopTypewriter: () => void;
  bridgeRef: MutableRefObject<RuntimeBridge>;
}

/**
 * 桌宠系统传感器、提醒、音频节拍与运行时事件监听中枢（交互业务流已拆至 usePetInteractions）。
 */
export function usePetRuntime({
  bubbleRefVal,
  activeStreamIdRef,
  activeStreamSourceRef,
  activeStreamKeepPoseRef,
  streamTargetTextRef,
  showBubble,
  scheduleBubbleDismiss,
  startTypewriterLoop,
  stopTypewriter, dismissWatch,
  bridgeRef,
}: UsePetRuntimeOptions) {
  const [ghostMode, setGhostMode] = useState(false);
  const [chatBarOpen, setChatBarOpen] = useState(false);
  const [isHovering, setIsHovering] = useState(false);
  const [isFullscreenPaused, setIsFullscreenPaused] = useState(companion);
  const [privacyActive, setPrivacyActive] = useState(false);
  const [isSleepy, setIsSleepy] = useState(false);
  const [idleTier, setIdleTier] = useState<IdleTier>('active');
  const [workFocused, setWorkFocused] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const [autoChatEnabled, setAutoChatEnabled] = useState(false);
  const [isAiStreaming, setIsAiStreaming] = useState(false);
  const [isAiThinking, setIsAiThinking] = useState(false);
  const [aiMoodSprite, setAiMoodSprite] = useState<PetStateKey | null>(null);

  // 律动与作息调校状态（通过 settings-updated 与控制台实时热同步）
  const [motionIntensity, setMotionIntensity] = useState(1.0);
  const [menuSettings, setMenuSettings] = useState({stage:{alwaysOnTop:true,theatreVoice:false,rhythm:false,watch:false,capture:false,alarm:false},captureEnabled:false, shortcutSnip:'', shortcutHide:''});
  const [appearance, setAppearance] = useState<import('../../types/pet').Appearance>({});
  const [showHwCapsule, setShowHwCapsule] = useState(false);
  const [musicBadgeMode, setMusicBadgeMode] = useState<MusicBadgeMode>('hover');
  const [lateNightSleepEnabled, setLateNightSleepEnabled] = useState(true);
  const [pokeTolerance, setPokeTolerance] = useState<PokeTolerance>('standard');
  const [ambientVfxEnabled, setAmbientVfxEnabled] = useState(true);
  const [musicDanceEnabled, setMusicDanceEnabled] = useState(true);
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [audioTier, setAudioTier] = useState<'chill' | 'rock'>('chill');
  const [windowSize, setWindowSize] = useState(260);
  const [pomodoro, setPomodoro] = useState<PomodoroTickPayload>({
    active: false,
    remainingSecs: 0,
  });
  const [hardwareStats, setHardwareStats] = useState<HardwareStatsPayload>({
    cpu: 0,
    ram: 0,
    overloaded: false,
    reason: null,
    alertTriggered: false,
  });

  const windowSizeRef = useRef(260);
  useEffect(() => {
    windowSizeRef.current = windowSize;
  }, [windowSize]);

  const audioPlayingRef = useRef(false);
  const audioTierRef = useRef<'chill' | 'rock'>('chill');
  const audioBeatRef = useRef<AudioBeatPayload>({
    isPlaying: false,
    rmsEnergy: 0,
    highEnergy: 0,
    beatDensityBpm: 0,
    intensityTier: 'chill',
  });
  useEffect(() => {
    audioPlayingRef.current = audioPlaying;
    ttsPlayer.setMusicPlaying(audioPlaying);
  }, [audioPlaying]);
  useEffect(() => {
    audioTierRef.current = audioTier;
  }, [audioTier]);

  const isSleepyRef = useRef(false);
  useEffect(() => {
    isSleepyRef.current = isSleepy;
  }, [isSleepy]);

  const prevPrivacyRef = useRef(false);
  const aiMoodTimerRef = useRef<number | null>(null);
  const [watchMood, setWatchMood] = useState<PetStateKey | null>(null);
  const watching = useScreenWatch(showBubble, activeStreamIdRef, setWatchMood,
    stopTypewriter, dismissWatch);
  const lastTierUpdateAtRef = useRef<number>(0);

  const stopTts = useCallback(() => {
    ttsPlayer.stop();
  }, []);

  const interactions = usePetInteractions({
    isAiStreaming,
    setIsAiStreaming,
    setIsAiThinking,
    setAiMoodSprite,
    setTtsEnabled,
    setMusicDanceEnabled,
    audioPlayingRef,
    bubbleRefVal,
    activeStreamIdRef,
    activeStreamSourceRef,
    activeStreamKeepPoseRef,
    showBubble,
    stopTts,
    stopTypewriter,
    bridgeRef,
  });

  const { checkBioClock, showDoubleCopyPrompt, triggerChitchat, sendAiPrompt } =
    interactions;

  // 将可能随状态重建的回调收敛到 Ref，确保全局事件监听器整个生命周期只绑定一次
  const runtimeCallbacksRef = useRef({
    showDoubleCopyPrompt,
    triggerChitchat,
    sendAiPrompt,
    showBubble,
    scheduleBubbleDismiss,
    startTypewriterLoop,
    stopTts,
  });
  runtimeCallbacksRef.current = {
    showDoubleCopyPrompt,
    triggerChitchat,
    sendAiPrompt,
    showBubble,
    scheduleBubbleDismiss,
    startTypewriterLoop,
    stopTts,
  };

  // 生物钟彩蛋
  useEffect(() => {
    const run = () => checkBioClock(isFullscreenPaused);
    const id = window.setInterval(run, 60_000);
    run();
    return () => window.clearInterval(id);
  }, [checkBioClock, isFullscreenPaused]);

  // 监听 Rust 后端所有运行时事件（cancelled 标志位防异步清理竞态，空依赖避免重复注册）
  useEffect(() => {
    let cancelled = false;
    const unlisteners: Array<() => void> = [];

    const safeListen = async <K extends EventName,>(event: K, handler: (e: { payload: Payload<K> }) => void) => {
      const fn = await listen(event, handler);
      if (cancelled) {
        fn();
      } else {
        unlisteners.push(fn);
      }
    };

    const syncSettingsFromBackend = () => {
      invoke(CMD.get_initial_state)
        .then((res) => {
          if (cancelled) return;
          setIsFullscreenPaused(res.playbackPaused);
          setGhostMode(res.ghostMode);
          setWindowSize(res.logicalSize);
          setPrivacyActive(res.privacyMode);
          prevPrivacyRef.current = res.privacyMode;
          setTtsEnabled(res.ttsEnabled);
          setAutoChatEnabled(res.autoChatEnabled);
          setMotionIntensity(res.motionIntensity ?? 1.0);
          setMenuSettings({stage:visibleExtensions(res),captureEnabled:res.captureEnabled, shortcutSnip:res.shortcutSnip, shortcutHide:res.shortcutHide});
          setAppearance({ cursorOverride: res.cursorOverride, bubbleScale: res.bubbleScale, showChatButton: res.showChatButton });
          setShowHwCapsule(Boolean(res.showHwCapsule));
          setMusicBadgeMode(res.musicBadgeMode ?? 'hover');
          setLateNightSleepEnabled(res.lateNightSleepEnabled ?? true);
          setPokeTolerance(res.pokeTolerance ?? 'standard');
          setAmbientVfxEnabled(res.ambientVfxEnabled ?? true);
          setMusicDanceEnabled(res.musicDanceEnabled && res.musicMode !== 'off');
          ttsPlayer.configure({
            enabled: res.ttsEnabled,
            volume: res.ttsVolume,
            muteWhenMusic: res.ttsMuteWhenMusic,
          });
          bridgeRef.current.setDockMode(res.dockMode);
          setHardwareStats((prev) => ({ ...prev, cpu: res.cpu, ram: res.ram }));
        })
        .catch(() => {});
    };

    const unsubSpeaking = ttsPlayer.subscribeSpeaking((speaking) => {
      if (cancelled || companion) return;
      setIsSpeaking(speaking);
      void invoke(CMD.set_tts_speaking, { speaking, bridgeOwn: ttsPlayer.ownsBridgeSpeech() }).catch(() => {});
    });

    const bind = async () => {
      const cb = () => runtimeCallbacksRef.current;
      await Promise.all([
        safeListen(EVT.settings_updated, syncSettingsFromBackend),
        safeListen(EVT.force_resync_mask, () => {
          window.requestAnimationFrame(() => bridgeRef.current.pushHitMask(true));
          window.setTimeout(() => bridgeRef.current.pushHitMask(true), 80);
        }),
        safeListen(EVT.hover_state, (e) => setIsHovering(e.payload)),
        safeListen(EVT.ghost_mode_changed, (e) => {
          setGhostMode(e.payload);
          if (!e.payload) {
            window.requestAnimationFrame(() => bridgeRef.current.pushHitMask(true));
          }
        }),
        safeListen(EVT.fullscreen_paused, (e) => setIsFullscreenPaused(e.payload)),
        safeListen(EVT.chat_bar_changed, (e) => setChatBarOpen(e.payload)),
        safeListen(EVT.snip_started, () => setIsAiThinking(true)),
        safeListen(EVT.snip_cancelled, () => setIsAiThinking(false)),
        safeListen(EVT.privacy_mode_changed, (e) => {
          setPrivacyActive(e.payload.active);
          if (!bridgeRef.current.lifeQuiet && e.payload.active && !prevPrivacyRef.current && !bubbleRefVal.current?.protected) {
            cb().showBubble(pickDialogue('privacy_on'), 'privacy', 3200);
          }
          prevPrivacyRef.current = e.payload.active;
        }),
        safeListen(EVT.tray_set_state, (e) => {
          const key = e.payload;
          bridgeRef.current.selectPose(key === 'auto' ? null : key.replace(/^pose:/, ''));
        }),
        safeListen(EVT.size_changed, (e) => setWindowSize(e.payload)),
        safeListen(EVT.hardware_stats, (e) => {
          setHardwareStats(e.payload);
          if (!bridgeRef.current.lifeQuiet && e.payload.alertTriggered && e.payload.reason && !bubbleRefVal.current?.protected) {
            if (e.payload.reason === 'cpu') {
              cb().showBubble(pickDialogue('cpu_high', { cpu: e.payload.cpu }), 'angry', 5200);
            } else {
              cb().showBubble(pickDialogue('ram_high', { ram: e.payload.ram }), 'angry', 5200);
            }
          }
        }),
        safeListen(EVT.idle_sleep_state, (e) => {
          if (e.payload) {
            setIsSleepy(true);
          } else if (isSleepyRef.current && !bridgeRef.current.lifeEnabled) {
            setIsSleepy(false);
            bridgeRef.current.triggerP1('wake_pillow', WAKE_DURATION_MS);
            if (!bubbleRefVal.current?.protected) {
              const line = pickDialogue('wake_up');
              cb().showBubble(line, 'sleep', 2800);
              if (!companion) {
                void ttsPlayer.speak(line, {
                  emotionPrompt: EMOTION_PROMPTS.sleepy,
                  source: 'passive',
                });
              }
            }
          } else {
            setIsSleepy(false);
          }
        }),
        safeListen(EVT.menu_pet_cat, () => {
          const b = bridgeRef.current;
          const wasAnnoyedOrAngry =
            b.pokeAnnoyCountRef.current > 0 || b.timedP1Key === 'touch_angry';
          b.triggerHappyPet(wasAnnoyedOrAngry);
        }),
        safeListen(EVT.menu_chitchat, () => {
          void cb().triggerChitchat();
        }),
        safeListen(EVT.work_focus_state, (e) => setWorkFocused(e.payload)),
        safeListen(EVT.idle_tier_changed, (e) => setIdleTier(e.payload)),
        safeListen(EVT.work_companion_cheer, () => {
          if (bridgeRef.current.lifeQuiet || bridgeRef.current.director.available) return;
          if (!bubbleRefVal.current?.protected) {
            cb().showBubble(pickDialogue('work_companion'), 'happy', 4600);
          }
        }),
        safeListen(EVT.slacking_caught, () => {
          if (bridgeRef.current.lifeQuiet || bridgeRef.current.director.available) return;
          bridgeRef.current.triggerP4('work_notebook', 5000);
          if (!bubbleRefVal.current?.protected) {
            cb().showBubble(pickDialogue('slacking_caught'), 'system', 5200);
          }
        }),
        safeListen(EVT.sedentary_reminder, () => {
          if (bridgeRef.current.lifeQuiet || bridgeRef.current.director.available) return;
          bridgeRef.current.triggerP4(Math.random() < 0.5 ? 'wave_hello_hd' : 'eat_rice', 6000);
          cb().showBubble(pickDialogue('sedentary_care'), 'system', 6500, { protected: true });
        }),
        safeListen(EVT.pomodoro_tick, (e) => setPomodoro(e.payload)),
        safeListen(EVT.pomodoro_started, () => {
          cb().showBubble(pickDialogue('pomodoro_start'), 'system', 3400);
        }),
        safeListen(EVT.pomodoro_finished, () => {
          bridgeRef.current.triggerP1('open_arms', POMO_DONE_DURATION_MS);
          bridgeRef.current.replayHop();
          bridgeRef.current.triggerStarBurst();
          cb().showBubble(pickDialogue('pomodoro_done'), 'happy', 6000, { protected: true });
        }),
        safeListen(EVT.ai_mood_changed, (e) => {
          const id = activeStreamIdRef.current;
          if (!id || activeStreamKeepPoseRef.current || (id.startsWith('life-') && !id.startsWith('life-chat-'))) return;
          const sprite = mapAiMoodToSprite(e.payload);
          if (sprite) {
            if (aiMoodTimerRef.current) window.clearTimeout(aiMoodTimerRef.current);
            setAiMoodSprite(sprite);
            if (id.startsWith('life-chat-')) setIsAiThinking(false);
            bridgeRef.current.replayTap();
          }
        }),
        safeListen(EVT.ai_stream_chunk, (e) => {
          if (e.payload.requestId !== activeStreamIdRef.current) return;
          if (!e.payload.text) return;
          // A chunk can precede the mood tag. Keep thinking until a pose or completion arrives.
          if (!e.payload.requestId.startsWith('life-chat-')) setIsAiThinking(false);
          streamTargetTextRef.current = e.payload.text;
          cb().startTypewriterLoop();
        }),
        safeListen(EVT.ai_stream_done, (e) => {
          if (e.payload.requestId !== activeStreamIdRef.current) return;
          const source = activeStreamSourceRef.current;
          const keepPose = activeStreamKeepPoseRef.current;
          setIsAiStreaming(false);
          setIsAiThinking(false);
          activeStreamIdRef.current = null;
          activeStreamKeepPoseRef.current = false;
          if (e.payload.requestId.startsWith('life-care-') && !bridgeRef.current.director.canShowCare()) return;
          const directed = e.payload.requestId.startsWith('life-');
          const text = directed
            ? bridgeRef.current.director.perform(e.payload.fullText, source === 'chitchat')
            : e.payload.fullText;
          if (text) {
            if (source === 'chitchat') cb().showBubble('', 'happy', 0, { isAi: true, isStreaming: true, protected: true });
            if (directed && !keepPose && e.payload.mood) setAiMoodSprite(mapAiMoodToSprite(e.payload.mood));
            streamTargetTextRef.current = text;
            cb().startTypewriterLoop();
            const readMs = Math.max(6000, Math.min(10000, 4500 + text.length * 140));
            cb().scheduleBubbleDismiss(readMs);
            const emotionPrompt =
              source === 'chitchat'
                ? EMOTION_PROMPTS.chitchat
                : mapMoodToEmotionPrompt(e.payload.mood);
            void ttsPlayer.speak(text, {
              emotionPrompt,
              source: source === 'chitchat' ? 'chitchat' : 'chat',
            });
          }
          if (!text && source !== 'chitchat') cb().scheduleBubbleDismiss(1);
          if (!keepPose) {
            if (aiMoodTimerRef.current) window.clearTimeout(aiMoodTimerRef.current);
            aiMoodTimerRef.current = window.setTimeout(() => setAiMoodSprite(null), 5000);
          }
        }),
        safeListen(EVT.ptt_state, ({payload}) => {
          if (payload.phase !== 'recording' || payload.ms === undefined) {
            ttsPlayer.setRecording(payload.phase === 'recording');
          }
        }),
        safeListen(EVT.tts_stop, () => cb().stopTts()),
        safeListen(EVT.double_copy_detected, (e) => {
          cb().showDoubleCopyPrompt(e.payload.text);
        }),
        safeListen(EVT.snip_result, (e) => {
          setIsAiThinking(false);
          if (e.payload.mode === 'vision' && e.payload.imageDataUrl) {
            void cb().sendAiPrompt(
              '请帮我解读这张截图里的重点内容（如果是报错请给出排查建议）：',
              e.payload.imageDataUrl, true, { toolMode: true }
            );
          } else if (e.payload.text) {
            void cb().sendAiPrompt(
              `这是我框选屏幕 OCR 识别出的文字，请帮我解读、翻译或排查问题：\n${e.payload.text}`, undefined, true, { toolMode: true }
            );
          } else {
            cb().showBubble('这张截图里好像没识别出文字哦，换个更清晰的区域试试～', 'poke', 3600);
          }
        }),
        // WASAPI Loopback 实时音频律动：高频帧仅写 Ref，状态跳变经防抖后再触发 React setState
        safeListen(EVT.audio_startle, () => {
          const b = bridgeRef.current;
          if (watching.current || !b.director.canStartle() || b.timedP1Key || activeStreamIdRef.current) return;
          b.replayHop();
          if (b.lifeQuiet) return;
          b.triggerP1('mouse_shock', 1600);
          if (!bubbleRefVal.current?.protected) {
            cb().showBubble(pickLifeLine('startle') ?? '呀！刚刚好大一声。', 'poke', 2400);
          }
        }),
        safeListen(EVT.audio_beat, (e) => {
          const p = e.payload;
          audioBeatRef.current = p;
          if (p.isPlaying !== audioPlayingRef.current) {
            audioPlayingRef.current = p.isPlaying;
            setAudioPlaying(p.isPlaying);
          }
          if (p.intensityTier !== audioTierRef.current) {
            const now = performance.now();
            if (now - lastTierUpdateAtRef.current >= 220) {
              lastTierUpdateAtRef.current = now;
              audioTierRef.current = p.intensityTier;
              setAudioTier(p.intensityTier);
            }
          }
        }),
        safeListen(EVT.reminder_fired, (e) => {
          bridgeRef.current.triggerP1('wave_hello_hd', 5500);
          bridgeRef.current.replayHop();
          bridgeRef.current.triggerStarBurst();
          const msg = `提醒时间到啦！${e.payload.text}`;
          cb().showBubble(`⏰ ${msg}`, 'system', 14_000, {
            isAi: true,
            protected: true,
          });
          void ttsPlayer.speak(msg, {
            emotionPrompt: EMOTION_PROMPTS.alarm,
            source: 'alarm',
          });
        }),
      ]);
    };

    void bind().then(() => { if (!cancelled) syncSettingsFromBackend(); });
    return () => {
      cancelled = true;
      unsubSpeaking();
      for (const unlisten of unlisteners) unlisten();
      unlisteners.length = 0;
      if (aiMoodTimerRef.current) window.clearTimeout(aiMoodTimerRef.current);
    };
  }, [
    activeStreamIdRef,
    activeStreamKeepPoseRef,
    activeStreamSourceRef,
    bridgeRef,
    bubbleRefVal,
    streamTargetTextRef,
  ]);

  return {
    ...interactions,
    ghostMode,
    chatBarOpen,
    isHovering,
    isFullscreenPaused,
    privacyActive,
    isSleepy,
    idleTier,
    workFocused,
    isSpeaking,
    ttsEnabled,
    setTtsEnabled,
    autoChatEnabled,
    isAiStreaming,
    isAiThinking,
    aiMoodSprite: isAiStreaming || isAiThinking ? aiMoodSprite : watchMood ?? aiMoodSprite,
    motionIntensity,
    menuSettings, appearance,
    showHwCapsule,
    musicBadgeMode,
    lateNightSleepEnabled,
    pokeTolerance,
    ambientVfxEnabled,
    musicDanceEnabled,
    setMusicDanceEnabled,
    audioPlaying,
    audioTier,
    audioPlayingRef,
    audioTierRef,
    audioBeatRef,
    windowSize,
    windowSizeRef,
    pomodoro,
    hardwareStats,
    stopTts,
  };
}
