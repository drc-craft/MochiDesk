import { companion, windowLabel } from '../services/windows';
import { useBridgeLease } from '../features/stage/useBridgeLease';
import { useMochiBridge } from '../features/stage/useMochiBridge';
import { blocksTouch } from '../features/interaction/touchGuard';
import { ttsPlayer } from '../features/audio/ttsPlayer';
import { useLayoutEffect } from 'react';
import { pickDialogue } from '../features/skin/dialogues';
import { usePeekDock } from '../features/stage/usePeekDock';
import { useStageFrames } from '../features/stage/useStageFrames';
import { perchOffset } from '../features/stage/previewAnchor';
import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke, CMD } from '../services/commands';
import { ChatBar } from '../features/interaction/ChatBar';
import { skinCursor } from '../features/skin/skinCursor';
import { useEnsemble } from '../features/interaction/useEnsemble';
import { useStageMenu } from '../features/interaction/useStageMenu';
import { poseMenu } from '../features/skin/poseMenu';
import { FloatingActionButtons } from '../features/interaction/FloatingActionButtons';
import { SpeechBubble } from '../features/interaction/SpeechBubble';
import { UnifiedStagePlayer } from '../features/stage/UnifiedStagePlayer';
import { stageLayout } from './stageLayout';
import { useBubbleController } from '../features/interaction/useBubbleController';
import { useDragAndDock, type DragPoseBridge } from '../features/interaction/useDragAndDock';
import { isPointOnPetBody } from '../features/stage/hitMask';
import { useHitMaskSync } from '../features/stage/useHitMaskSync';
import { usePetFeedback } from '../features/interaction/usePetFeedback';
import { usePetRuntime, type RuntimeBridge } from '../features/stage/usePetRuntime';
import { usePetStateMachine } from '../features/interaction/usePetStateMachine';

import { SkinProvider, useSkin } from '../features/skin/SkinProvider';

export default function PetStageWindow() {
  return <SkinProvider><Stage /></SkinProvider>;
}

function Stage() {
  const { pack, revision } = useSkin();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const petBoxRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  const doubleCopyRef = useRef<HTMLDivElement | null>(null);
  const bubbleTextRef = useRef<HTMLDivElement | null>(null);
  const musicBadgeRef = useRef<HTMLButtonElement | null>(null);
  const musicCardRef = useRef<HTMLDivElement | null>(null);
  const musicBridgeRef = useRef<HTMLDivElement | null>(null);
  const chatFloatBtnRef = useRef<HTMLButtonElement | null>(null);
  const chatFloatBridgeRef = useRef<HTMLDivElement | null>(null);
  const shelfBtnRef = useRef<HTMLButtonElement | null>(null);
  const shelfDrawerRef = useRef<HTMLDivElement | null>(null);
  const chatPillRef = useRef<HTMLDivElement | null>(null);
  const chatPopoverRef = useRef<HTMLDivElement | null>(null);
  const footPillRef = useRef<HTMLDivElement | null>(null);
  const tapLayerRef = useRef<HTMLDivElement | null>(null);
  const jellyLayerRef = useRef<HTMLDivElement | null>(null);
  const hopLayerRef = useRef<HTMLDivElement | null>(null);

  const [musicCardOpen, setMusicCardOpen] = useState(false);
  const [musicBadgeVisible, setMusicBadgeVisible] = useState(false);
  const [shelfOpen, setShelfOpen] = useState(false);
  const [chatPopoverMode, setChatPopoverMode] = useState<'none' | 'wand' | 'history'>('none');

  const pokeAnnoyCountRef = useRef(0);
  const pokeResetTimerRef = useRef<number | null>(null);
  const lastInteractTsRef = useRef<number>(Date.now());

  const bubbleCtrl = useBubbleController(bubbleTextRef);
  const previousRevision = useRef(revision);
  useEffect(() => {
    if (previousRevision.current !== revision) {
      previousRevision.current = revision;
      if (!pack?.life?.life.presets[pack.life.life.active_preset].stay_quiet && !bubbleCtrl.bubbleRefVal.current) {
        bubbleCtrl.showBubble('素材与台词库已热刷新完成！', 'system', 2600);
      }
    }
  }, [revision, bubbleCtrl.showBubble]);
  const fb = usePetFeedback({
    jellyLayerRef,
    bubbleRefVal: bubbleCtrl.bubbleRefVal,
    lastInteractTsRef,
    pokeAnnoyCountRef,
    pokeResetTimerRef,
    showBubble: bubbleCtrl.showBubble,
  });

  const runtimeBridgeRef = useRef<RuntimeBridge>({} as RuntimeBridge);
  const dragBridgeRef = useRef<DragPoseBridge>({} as DragPoseBridge);

  const runtime = usePetRuntime({
    bubbleRefVal: bubbleCtrl.bubbleRefVal,
    activeStreamIdRef: bubbleCtrl.activeStreamIdRef,
    activeStreamSourceRef: bubbleCtrl.activeStreamSourceRef,
    activeStreamKeepPoseRef: bubbleCtrl.activeStreamKeepPoseRef,
    streamTargetTextRef: bubbleCtrl.streamTargetTextRef,
    showBubble: bubbleCtrl.showBubble,
    scheduleBubbleDismiss: bubbleCtrl.scheduleBubbleDismiss,
    startTypewriterLoop: bubbleCtrl.startTypewriterLoop,
    stopTypewriter: bubbleCtrl.stopTypewriter,
    dismissWatch: bubbleCtrl.dismissWatch,
    bridgeRef: runtimeBridgeRef,
  });

  const previousSkin = useRef(pack?.manifest.id);
  useLayoutEffect(() => {
    if (previousSkin.current === pack?.manifest.id) return;
    previousSkin.current = pack?.manifest.id;
    runtime.cancelChitchat(true);
    runtime.stopTts();
    bubbleCtrl.dismissBubble();
  }, [pack?.manifest.id]);

  const [performing, setPerforming] = useState(false);
  const stopSpeech = () => {
    if (performing) void invoke(CMD.stop_theatre);
    runtime.stopTts();
  };
  const interrupt = () => {
    stopSpeech();
    if (!bubbleCtrl.activeStreamIdRef.current || bubbleCtrl.activeStreamSourceRef.current === 'chitchat') runtime.cancelChitchat();
  };
  bubbleCtrl.interruptRef.current = interrupt;
  const report = (err: unknown) => bubbleCtrl.showBubble(String(err), 'system', 3800);
  const snip = () => runtime.menuSettings.captureEnabled
    ? invoke(CMD.open_snipper_window).catch(report)
    : report('请先在控制台扩展中心开启划词与截屏');
  const drag = useDragAndDock({
    containerRef,
    petBoxRef,
    windowSizeRef: runtime.windowSizeRef,
    bubbleRefVal: bubbleCtrl.bubbleRefVal,
    lastInteractTsRef,
    pokeAnnoyCountRef,
    pokeResetTimerRef,
    bridgeRef: dragBridgeRef,
    showBubble: bubbleCtrl.showBubble,
  });

  const line = useRef<number | undefined>(undefined);
  const clearLine = () => {
    if (!line.current) return;
    if (bubbleCtrl.bubbleRefVal.current?.id === line.current) bubbleCtrl.dismissBubble();
    line.current = undefined;
    ttsPlayer.stopPassive();
  };
  const leased = useBridgeLease();
  const [bridgePose, setBridgePose] = useState<string | null>(null);
  const ensemble = useEnsemble(bubbleCtrl, pack, drag.isDragging || runtime.privacyActive ||
    runtime.isFullscreenPaused || runtime.chatBarOpen || runtime.isAiStreaming || runtime.isAiThinking);
  const sm = usePetStateMachine({
    leased, bridgePose, ensemblePose: ensemble?.pose,
    facingLeft: ensemble?.left,
    lifeIO: {
      resting: runtime.idleTier !== 'active',
      autoChat: !leased && !performing && runtime.autoChatEnabled,
      ask: runtime.triggerChitchat,
      occupied: () => !!bubbleCtrl.bubbleRefVal.current && bubbleCtrl.bubbleRefVal.current.id !== line.current,
      localSay: (text, duration = 5000) => {
        if (bubbleCtrl.bubbleRefVal.current && bubbleCtrl.bubbleRefVal.current.id !== line.current) return;
        line.current = bubbleCtrl.showBubble(text, 'happy', duration);
      },
      fullscreenPaused: runtime.isFullscreenPaused,
      paused: runtime.isFullscreenPaused || runtime.ghostMode || runtime.chatBarOpen || shelfOpen,
      chat: runtime.isFeedHovering || runtime.isAiStreaming || runtime.isAiThinking,
      focused: runtime.workFocused,
      cancel: fromPointer => {
        // 点击可以替换已经结束的回复；自主行为仍须避让。
        if (blocksTouch(bubbleCtrl.bubbleRefVal.current)) return;
        if (!fromPointer && bubbleCtrl.bubbleRefVal.current?.protected) return;
        clearLine();
        if (bubbleCtrl.bubbleRefVal.current?.isAi) {
          bubbleCtrl.dismissBubble();
        }
        runtime.cancelChitchat();
        // Entering bridge preview interrupts daily life, but owns the new voice.
        if (!bridgePose || fromPointer) runtime.stopTts();
      },
      clearLine,
      say: (text, duration) => {
        if (bubbleCtrl.bubbleRefVal.current?.protected) return;
        if (bubbleCtrl.bubbleRefVal.current && bubbleCtrl.bubbleRefVal.current.id !== line.current) return;
        line.current = bubbleCtrl.showBubble(text, 'happy', duration);
        if (!companion) void ttsPlayer.speak(text, { source: 'passive' });
      },
    },
    isDragging: drag.isDragging,
    isDizzy: drag.isDizzy,
    privacyActive: runtime.privacyActive,
    isSpeaking: runtime.isSpeaking,
    isAiStreaming: runtime.isAiStreaming,
    isAiThinking: runtime.isAiThinking,
    isFeedHovering: runtime.isFeedHovering,
    aiMoodSprite: runtime.aiMoodSprite,
    dockMode: drag.dockMode,
    dockModeRef: drag.dockModeRef,
    audioPlaying: runtime.audioPlaying,
    audioTier: runtime.audioTier,
    hardwareOverloaded: runtime.hardwareStats.overloaded,
    workFocused: runtime.workFocused,
    idleTier: runtime.idleTier,
    lateNightSleepEnabled: runtime.lateNightSleepEnabled,
    isSleepy: runtime.isSleepy,
  });

  const showChatButton = runtime.appearance.showChatButton ?? true;
  const { frames, displayed, onMissing } = useStageFrames(sm, revision, runtime.isFullscreenPaused);
  const {
    topSafePx, uiScale, totalHeightPx, activeHeadTopRatio, activeBodyRightRatio,
    bubbleBottomOffsetPx, bubbleAvailHeight, compactChatTopPx, bubbleScale,
  } = stageLayout(runtime.windowSize, runtime.chatBarOpen, displayed.activeActionPose, runtime.appearance.bubbleScale);
  const accent = pack?.manifest.theme?.accentColor ?? '';

  const cursor = useMemo(() => skinCursor(pack, runtime.appearance.cursorOverride), [pack, runtime.appearance.cursorOverride]);
  const menuItems = useMemo(() => poseMenu(pack?.manifest, sm.failedKeys), [pack, sm.failedKeys]);
  const contextMenu = useStageMenu(runtime.windowSize, runtime.chatBarOpen, runtime.ghostMode || runtime.isFullscreenPaused, {
    ...runtime.menuSettings, items: menuItems, active: sm.manualPreview,
    timer: runtime.pomodoro.active, music: runtime.musicDanceEnabled, accent,
  }, {
    pose: sm.selectPose,
    theatre: async () => {
      if (performing || companion || runtime.isAiStreaming || runtime.isAiThinking) return;
      setPerforming(true);
      try { await invoke(CMD.play_theatre); }
      catch (error) { report(error); }
      finally { setPerforming(false); }
    },
    dismiss: () => invoke(CMD.dismiss_actor, { label: windowLabel() }).catch(report),
    chat: () => invoke(CMD.set_chat_bar_open, { open: true }),
    talk: () => runtime.triggerChitchat(),
    snip,
    notice: report,
    watch: () => invoke(CMD.toggle_watch_current_window).catch(report),
    peek: () => invoke(CMD.watch_peek_once).catch(report),
    reminder: value => runtime.handleQuickReminder(Number(value)),
    timer: () => invoke(CMD.toggle_pomodoro),
    music: runtime.handleToggleMusic,
    hub: value => invoke(CMD.open_hub_window, { tab: value === 'alarm' ? 'alarm' : undefined }).catch(report),
    hide: runtime.handleHideToTray,
  });

  useLayoutEffect(() => {
    sm.fast.setMenu(contextMenu.open);
  }, [contextMenu.open]);

  useMochiBridge({
    actor: windowLabel(), skin: pack?.manifest.id, poses: pack?.manifest.poses, failed: sm.failedKeys,
    privacy: runtime.privacyActive, paused: runtime.isFullscreenPaused,
    dragging: drag.isDragging, menu: contextMenu.open,
    chat: runtime.isAiStreaming || runtime.isAiThinking || runtime.chatBarOpen,
    occupied: performing || !!sm.manualPreview || !!sm.timedP1 || sm.fast.layer === 'reaction' ||
      runtime.ghostMode || shelfOpen || runtime.isFeedHovering || drag.isDizzy,
    speaking: runtime.isSpeaking, bubble: bubbleCtrl, setPose: setBridgePose,
  });

  const hitMaskRefs = useMemo(() => ({
    containerRef, stageRef: petBoxRef, svgRef, bubbleRef, doubleCopyRef,
    musicBadgeRef, musicCardRef, musicBridgeRef,
    chatFloatBtnRef, chatFloatBridgeRef,
    shelfBtnRef, shelfDrawerRef, chatPillRef, chatPopoverRef, footPillRef,
  }), []);

  usePeekDock(!leased && !displayed.docking ? displayed.previewAnchor : undefined,
    runtime.windowSize, runtime.chatBarOpen, drag.isDragging);
  const autoPeek = sm.autoPeek
    && sm.stageAsset.key === displayed.stageAsset.key;
  const peekShown = useRef(false);
  useEffect(() => {
    const entering = autoPeek && !peekShown.current;
    peekShown.current = autoPeek;
    if (entering && !sm.fast.brain?.preset.stay_quiet && !runtime.isFullscreenPaused && !runtime.chatBarOpen && !runtime.ghostMode
        && !bubbleCtrl.bubbleRefVal.current) {
      bubbleCtrl.showBubble(pickDialogue('idle_peek'), 'sleep', 4200);
    }
  }, [autoPeek, runtime.isFullscreenPaused, runtime.chatBarOpen, runtime.ghostMode, bubbleCtrl]);
  const chatAbove = runtime.chatBarOpen && !displayed.docking && displayed.previewAnchor === 'bottom_edge';
  // Move the measured petBox itself so mask projection and pointer coordinates agree.
  const offsetFor = (key: string) => drag.isDragging ? 0 : perchOffset(drag.dockMode, key, runtime.windowSize);
  const displayedOffset = offsetFor(displayed.stageAsset.key);
  const stageTop = (chatAbove ? totalHeightPx - runtime.windowSize : topSafePx) + displayedOffset;
  const hitMask = useHitMaskSync({
    isHovering: runtime.isHovering,
    isDragging: drag.isDragging,
    chatBarOpen: runtime.chatBarOpen,
    musicCardOpen,
    musicBadgeVisible,
    showChatButton,
    contextMenuOpen: contextMenu.open,
    chatPopoverMode,
    timerActive: runtime.pomodoro.active,
    shelfItemsCount: runtime.shelfItems.length,
    shelfOpen,
    showHwCapsule: runtime.showHwCapsule,
    bubble: bubbleCtrl.bubble,
    doubleCopyPrompt: runtime.doubleCopyPrompt,
    stageAsset: displayed.stageAsset,
    onMissing,
    activeActionPose: displayed.activeActionPose,
    useSvgFallback: displayed.useSvgFallback,
    previewAnchor: displayed.previewAnchor,
    isLeftAligned: displayed.isLeftAligned,
    shouldFlipX: displayed.shouldFlipX,
    visualScale: displayed.visualScale,
    visualOffsetY: displayed.visualOffsetY,
    topSafePx: stageTop,
    windowSize: runtime.windowSize,
    totalHeightPx,
    assetVersion: displayed.version,
    refs: hitMaskRefs,
  });

  const handleHappyPet = (soothe = false, special = false) => {
    const lockedPose =
      sm.manualPreview !== null ||
      (runtime.audioPlayingRef.current && runtime.audioTierRef.current === 'rock');
    fb.triggerHappyPet(soothe, lockedPose, sm.triggerP1, special);
  };

  runtimeBridgeRef.current = {
    director: sm.fast,
    lifeEnabled: !!sm.fast.life,
    lifeQuiet: leased || !!sm.fast.brain?.preset.stay_quiet,
    dockModeRef: drag.dockModeRef,
    timedP1Key: sm.timedP1Ref.current?.key ?? null,
    pokeAnnoyCountRef,
    lastInteractTsRef,
    setDockMode: drag.setDockMode,
    selectPose: sm.selectPose,
    triggerP1: sm.triggerP1,
    triggerP4: sm.triggerP4,
    triggerHappyPet: handleHappyPet,
    pushHitMask: hitMask.pushHitMask,
    replayJelly: () => fb.replayCssAnim(jellyLayerRef.current, 'animate-jelly'),
    replayHop: () => fb.replayCssAnim(hopLayerRef.current, 'animate-cheer-hop'),
    replayTap: () => fb.replayCssAnim(tapLayerRef.current, 'animate-type-tap'),
    triggerStarBurst: () => fb.setStarBurstKey((k) => k + 1),
  };

  dragBridgeRef.current = {
    displayedPose: displayed.stageAsset.key,
    activeActionPose: displayed.activeActionPose,
    zones: displayed.zones,
    mediaLayer: tapLayerRef,
    shouldFlipX: displayed.shouldFlipX,
    manualPreview: sm.manualPreview,
    timedP1Key: sm.timedP1Ref.current?.key ?? null,
    pokeTolerance: runtime.pokeTolerance,
    ghostMode: runtime.ghostMode,
    chatBarOpen: runtime.chatBarOpen,
    onLifeTouch: sm.fast.life ? sm.fast.touch : undefined,
    onBodyTouch: sm.onBodyTouch,
    onClearTimedP4: () => sm.setTimedP4(null),
    onTriggerP1: sm.triggerP1,
    onLifePurr: rubbing => {
      // 持续搓揉等破冰台词消失再呼噜，姿态始终交给导演。
      if (rubbing && !bubbleCtrl.bubbleRefVal.current) {
        fb.triggerPurrEnjoy();
      } else {
        fb.purrHearts();
      }
      fb.replayCssAnim(jellyLayerRef.current, 'animate-happy-nuzzle');
    },
    onTriggerPurrEnjoy: () => { sm.fast.engage(); fb.triggerPurrEnjoy(sm.triggerP1); },
    onTriggerHappyPet: (...args) => { sm.fast.engage(); handleHappyPet(...args); },
    onIncrementPoseEntryNonce: () => sm.setPoseEntryNonce((n) => n + 1),
    onUpdateOverPetBody: hitMask.updateOverPetBody,
    onPushHitMask: hitMask.pushHitMask,
    onReplayJelly: () => fb.replayCssAnim(jellyLayerRef.current, 'animate-jelly'),
  };

  fb.useAmbientEffects({
    quiet: leased || !!sm.fast.brain?.preset.stay_quiet,
    isHovering: runtime.isHovering,
    isDragging: drag.isDragging,
    isFullscreenPaused: runtime.isFullscreenPaused,
    privacyActive: runtime.privacyActive,
    isAiStreaming: runtime.isAiStreaming,
    autoChatEnabled: !leased && runtime.autoChatEnabled,
    dockMode: drag.dockMode,
    directedChat: sm.fast.life ? sm.fast.allowChat : undefined,
    triggerChitchat: runtime.triggerChitchat,
  });

  useEffect(() => () => {
    if (pokeResetTimerRef.current) window.clearTimeout(pokeResetTimerRef.current);
  }, []);

  const closeChat = () => {
    const bar = chatPillRef.current;
    const close = () => void invoke(CMD.set_chat_bar_open, {open:false}).catch(err => {
      bar?.getAnimations().forEach(animation => animation.cancel());
      report(err);
    });
    if (!bar || matchMedia('(prefers-reduced-motion: reduce)').matches) return close();
    const animation = bar.animate([{opacity:1}, {opacity:0, transform:'translateY(4px) scale(.97)'}],
      {duration:110, easing:'ease-in', fill:'forwards'});
    animation.onfinish = close;
  };

  const swinging = drag.isDragging && drag.dockMode === 'free';
  const shouldBreathe =
    sm.stageAsset.kind === 'static' &&
    !displayed.docking &&
    !drag.isDragging &&
    !drag.isDizzy &&
    !sm.timedP1 &&
    sm.activeState !== 'cook_overload' &&
    sm.activeState !== 'state_overload';


  return (
    <div
      ref={containerRef}
      onPointerDownCapture={() => sm.fast.press(true)}
      onPointerUpCapture={() => sm.fast.press(false)}
      onPointerCancelCapture={() => sm.fast.press(false)}
      onLostPointerCapture={() => sm.fast.press(false)}
      onPointerDown={e => {
        if (runtime.chatBarOpen && e.button === 0 && !isPointOnPetBody(e.clientX, e.clientY, containerRef.current)) {
          closeChat();
          return;
        }
        drag.handlePointerDown(e);
      }}
      onPointerMove={drag.handlePointerMove}
      onPointerLeave={hitMask.clearOverPetBody}
      onPointerUp={drag.handlePointerUp}
      onPointerCancel={drag.handlePointerUp}
      onContextMenu={(e) => {
        e.preventDefault();
        sm.fast.press(false);
        drag.abortActiveDrag();
        void contextMenu.show(e.clientY);
      }}
      onWheel={drag.handleWheel}
      onDragOver={companion ? undefined : runtime.handleHtmlDragOver}
      onDragLeave={companion ? undefined : runtime.handleHtmlDragLeave}
      onDrop={companion ? undefined : runtime.handleHtmlDrop}
      style={{
        opacity: runtime.ghostMode ? 0.35 : 1,
        pointerEvents: runtime.ghostMode ? 'none' : 'auto',
        width: runtime.windowSize,
        height: totalHeightPx,

        ['--skin-accent' as string]: /^#[0-9a-f]{6}$/i.test(accent) ? accent : '#56c4bd',
        ['--pet-cursor' as string]: cursor,
        cursor: drag.isDragging ? 'grabbing' : hitMask.isOverPetBody && !contextMenu.open
          ? cursor : 'default',
      }}
      className={`pet-stage relative bg-transparent transition-opacity duration-200 select-none ${runtime.isFullscreenPaused ? 'pet-paused' : ''}`}
    >
      <SpeechBubble ambientVfxEnabled={runtime.ambientVfxEnabled}
        topSafePx={topSafePx} uiScale={uiScale * bubbleScale} windowSize={runtime.windowSize}
        bubbleBottomOffsetPx={bubbleBottomOffsetPx} bubbleAvailHeight={bubbleAvailHeight}
        bubble={bubbleCtrl.bubble} bubbleFading={bubbleCtrl.bubbleFading}
        isSpeaking={runtime.isSpeaking} imgToolBusy={runtime.imgToolBusy}
        doubleCopyPrompt={runtime.doubleCopyPrompt}
        bubbleRef={bubbleRef} doubleCopyRef={doubleCopyRef} bubbleTextRef={bubbleTextRef}
        onDismissBubble={() => { interrupt(); bubbleCtrl.dismissBubble(); }}
        onBubbleMouseEnter={bubbleCtrl.handleBubbleMouseEnter}
        onBubbleMouseLeave={bubbleCtrl.handleBubbleMouseLeave}
        onStopTts={stopSpeech}
        onRunImageTool={(act, path) => void runtime.runImageTool(act, path)}
        onDoubleCopyMouseEnter={runtime.handleDoubleCopyMouseEnter}
        onDoubleCopyMouseLeave={runtime.handleDoubleCopyMouseLeave}
        onDoubleCopyAction={runtime.handleDoubleCopyAction}
      />

      <div
        ref={petBoxRef}
        style={{ top: stageTop, width: runtime.windowSize, height: runtime.windowSize }}
        className="absolute left-0 flex items-end justify-center overflow-visible"
      >
        {!companion && <FloatingActionButtons
          toggleChat={() => runtime.chatBarOpen ? closeChat() : void invoke(CMD.set_chat_bar_open, {open:true}).catch(report)}
          ambientVfxEnabled={runtime.ambientVfxEnabled} showChatButton={showChatButton}
          windowSize={runtime.windowSize} uiScale={uiScale}
          activeHeadTopRatio={activeHeadTopRatio} activeBodyRightRatio={activeBodyRightRatio}
          activeActionPose={displayed.activeActionPose} baseState={sm.baseState}
          audioPlaying={runtime.audioPlaying} hasBubble={Boolean(bubbleCtrl.bubble)}
          musicBadgeMode={runtime.musicBadgeMode} floatControlsVisible={hitMask.floatControlsVisible}
          chatBarOpen={runtime.chatBarOpen} isDragging={drag.isDragging}
          contextMenuOpen={contextMenu.open} pomodoro={runtime.pomodoro}
          shelfItems={runtime.shelfItems} rubHeartsKey={fb.rubHeartsKey}
          isDizzy={drag.isDizzy} starBurstKey={fb.starBurstKey}
          hardwareStats={runtime.hardwareStats} showHwCapsule={runtime.showHwCapsule}
          musicBadgeRef={musicBadgeRef} musicCardRef={musicCardRef} musicBridgeRef={musicBridgeRef}
          chatFloatBtnRef={chatFloatBtnRef} chatFloatBridgeRef={chatFloatBridgeRef}
          shelfBtnRef={shelfBtnRef} shelfDrawerRef={shelfDrawerRef} footPillRef={footPillRef}
          onMusicBadgeVisibilityChange={setMusicBadgeVisible}
          onMusicCardVisibilityChange={setMusicCardOpen}
          onFloatBtnMouseEnter={hitMask.handleFloatBtnMouseEnter}
          onFloatBtnMouseLeave={hitMask.handleFloatBtnMouseLeave}
          onShelfLayoutChange={setShelfOpen} onRefreshShelf={runtime.refreshShelf}
          onNotify={(msg) => bubbleCtrl.showBubble(msg, 'system', 2600)}
          onOrbLayoutChange={hitMask.pushHitMask}
        />}

        {frames.map(frame => <UnifiedStagePlayer
          key={JSON.stringify([frame.slot, frame.id])} visible={frame.visible} onReady={frame.onReady}
          dissolve={frame.dissolve} cushion={frame.cushion} onFadeEnd={frame.onFadeEnd}
          asset={frame.stageAsset} onVideoReady={sm.fast.videoReady}
          frameTop={offsetFor(frame.stageAsset.key) - displayedOffset}
          activeState={frame.activeState}
          assetVersion={frame.version}
          windowSize={runtime.windowSize}
          isFullscreenPaused={runtime.isFullscreenPaused}
          useSvgFallback={frame.useSvgFallback}
          isLeftAligned={frame.isLeftAligned}
          isEdgeRight={frame.isEdgeRight}
          shouldFlipX={frame.shouldFlipX}
          visualScale={frame.visualScale}
          visualOffsetY={frame.visualOffsetY}
          shouldBreathe={shouldBreathe}
          swinging={swinging}
          swingRef={drag.swingRef}
          anchor={frame.previewAnchor}
          squashPhase={sm.squashPhase}
          audioBeatRef={runtime.audioBeatRef}
          hopLayerRef={hopLayerRef}
          jellyLayerRef={jellyLayerRef}
          tapLayerRef={tapLayerRef}
          svgRef={svgRef}
          onImgError={frame.onError}
        />)}
      </div>

      <div
        className="pointer-events-none absolute left-0 right-0 z-40 flex items-center justify-center overflow-visible"
        style={{ top: chatAbove ? topSafePx : compactChatTopPx, height: `${runtime.chatBarOpen ? Math.round(44 * uiScale) : 0}px` }}
      >
        {!companion && <ChatBar
          visible={runtime.chatBarOpen} uiScale={uiScale}
          isStreaming={runtime.isAiStreaming} isSpeaking={runtime.isSpeaking}
          ttsEnabled={runtime.ttsEnabled} pillRef={chatPillRef} popoverRef={chatPopoverRef}
          onPopoverChange={setChatPopoverMode}
          onSend={(t) => void runtime.sendAiPrompt(t, null, true)}
          onQuickAction={(act) => void runtime.handleQuickAction(act)}
          onSnip={snip} captureEnabled={runtime.menuSettings.captureEnabled}
          onStopTts={stopSpeech}
          onToggleTtsEnabled={runtime.handleToggleTtsEnabled}
          onClose={closeChat}
        />}
      </div>


    </div>
  );
}
