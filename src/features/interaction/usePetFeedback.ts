import { blocksTouch } from './touchGuard';
import { useCallback, useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import type { BubbleMessage, BubbleTone, DockMode, PetStateKey } from '../../types/pet';
import { pickDialogue } from '../skin/dialogues';
import { EMOTION_PROMPTS, ttsPlayer } from '../audio/ttsPlayer';
import type { ShowBubbleOptions } from './useBubbleController';

const HAPPY_DURATION_MS = 3800;
const PURR_DURATION_MS = 2800;

interface UsePetFeedbackOptions {
  jellyLayerRef: RefObject<HTMLDivElement | null>;
  bubbleRefVal: MutableRefObject<BubbleMessage | null>;
  lastInteractTsRef: MutableRefObject<number>;
  pokeAnnoyCountRef: MutableRefObject<number>;
  pokeResetTimerRef: MutableRefObject<number | null>;
  showBubble: (text: string, tone: BubbleTone, durationMs: number, opts?: ShowBubbleOptions) => void;
}

/** 管理 摸头与揉搓反馈、星芒特效、悬停胶囊与闲置主动搭话 */
export function usePetFeedback({
  jellyLayerRef,
  bubbleRefVal,
  lastInteractTsRef,
  pokeAnnoyCountRef,
  pokeResetTimerRef,
  showBubble,
}: UsePetFeedbackOptions) {
  const [starBurstKey, setStarBurstKey] = useState(0);
  const [rubHeartsKey, setRubHeartsKey] = useState(0);

  const heartsTimerRef = useRef<number | null>(null);
  const lastEdgePeekToastRef = useRef(0);

  const replayCssAnim = useCallback((el: HTMLElement | null, className: string) => {
    if (!el) return;
    // 互清重力落地 Q 弹与轻柔微倾，防止后定义的样式覆盖前者导致重力 Q 弹失效
    el.classList.remove('animate-jelly', 'animate-happy-nuzzle');
    void el.offsetWidth;
    el.classList.add(className);
  }, []);

  const purrHearts = useCallback(() => {
    setRubHeartsKey(k => k + 1);
    if (heartsTimerRef.current) window.clearTimeout(heartsTimerRef.current);
    heartsTimerRef.current = window.setTimeout(() => setRubHeartsKey(0), 2200);
  }, []);

  const triggerPurrEnjoy = useCallback(
    (triggerP1?: (key: PetStateKey, durationMs: number) => void) => {
      purrHearts();
      triggerP1?.('touch_happy', PURR_DURATION_MS);
      if (!blocksTouch(bubbleRefVal.current)) {
        const line = pickDialogue('pet_rub');
        showBubble(line, 'happy', PURR_DURATION_MS);
        void ttsPlayer.speak(line, { emotionPrompt: EMOTION_PROMPTS.happy, source: 'touch' });
      }
    },
    [bubbleRefVal, showBubble, purrHearts]
  );

  const triggerHappyPet = useCallback(
    (
      soothe: boolean,
      lockedPose: boolean,
      triggerP1: (key: PetStateKey, durationMs: number) => void,
      special = false
    ) => {
      lastInteractTsRef.current = Date.now();
      pokeAnnoyCountRef.current = 0;
      if (pokeResetTimerRef.current) {
        window.clearTimeout(pokeResetTimerRef.current);
        pokeResetTimerRef.current = null;
      }
      if (!lockedPose) {
        triggerP1('touch_happy', HAPPY_DURATION_MS);
      }
      replayCssAnim(jellyLayerRef.current, 'animate-happy-nuzzle');
      setRubHeartsKey((k) => k + 1);
      if (heartsTimerRef.current) window.clearTimeout(heartsTimerRef.current);
      heartsTimerRef.current = window.setTimeout(() => setRubHeartsKey(0), 1700);
      if (!blocksTouch(bubbleRefVal.current)) {
        const line = pickDialogue(special ? 'touch_special' : soothe ? 'touch_soothe' : 'touch_head');
        showBubble(line, 'happy', 6500);
        void ttsPlayer.speak(line, { emotionPrompt: EMOTION_PROMPTS.happy, source: 'touch' });
      }
    },
    [
      bubbleRefVal,
      jellyLayerRef,
      lastInteractTsRef,
      pokeAnnoyCountRef,
      pokeResetTimerRef,
      replayCssAnim,
      showBubble,
    ]
  );

  const useAmbientEffects = (params: {
    quiet: boolean;
    isHovering: boolean;
    isDragging: boolean;
    isFullscreenPaused: boolean;
    privacyActive: boolean;
    isAiStreaming: boolean;
    autoChatEnabled: boolean;
    dockMode: DockMode;
    directedChat?: (sent: boolean) => boolean;
    triggerChitchat: (gate?: (sent: boolean) => boolean) => Promise<void>;
  }) => {
    const {
      isHovering,
      isDragging,
      isFullscreenPaused,
      privacyActive,
      isAiStreaming,
      autoChatEnabled,
      dockMode,
      triggerChitchat,
    } = params;

    useEffect(() => {
      if (
        !params.quiet && isHovering &&
        !isDragging &&
        !isFullscreenPaused &&
        !bubbleRefVal.current &&
        (dockMode === 'edge_left' || dockMode === 'edge_right') &&
        Date.now() - lastEdgePeekToastRef.current > 25_000
      ) {
        lastEdgePeekToastRef.current = Date.now();
        showBubble(pickDialogue('edge_peek'), 'happy', 2600);
      }
    }, [params.quiet, dockMode, isDragging, isFullscreenPaused, isHovering]);

    const authorized = useRef(autoChatEnabled);
    authorized.current = autoChatEnabled;
    const chatGate = useRef(params.directedChat);
    chatGate.current = params.directedChat;
    useEffect(() => {
      if (!autoChatEnabled) return;
      const id = window.setInterval(() => {
        if (
          isFullscreenPaused ||
          privacyActive ||
          isDragging ||
          isAiStreaming ||
          bubbleRefVal.current?.protected
        ) {
          return;
        }
        if (chatGate.current ? chatGate.current(false) : Date.now() - lastInteractTsRef.current >= 30 * 60 * 1000) {
          void triggerChitchat(sent => authorized.current && (chatGate.current?.(sent) ?? true));
        }
      }, 60_000);
      return () => window.clearInterval(id);
    }, [
      autoChatEnabled,
      isAiStreaming,
      isDragging,
      isFullscreenPaused,
      privacyActive,
      triggerChitchat,
    ]);
  };

  useEffect(
    () => () => {
      if (heartsTimerRef.current) window.clearTimeout(heartsTimerRef.current);
    },
    []
  );

  return {
    starBurstKey,
    setStarBurstKey,
    rubHeartsKey,
    replayCssAnim,
    purrHearts,
    triggerPurrEnjoy,
    triggerHappyPet,
    useAmbientEffects,
  };
}
