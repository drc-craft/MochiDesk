import { useEffect, useLayoutEffect, useRef } from 'react';
import { emitTo } from '@tauri-apps/api/event';
import { EVT, listen } from '../../services/events';
import { ttsPlayer } from '../audio/ttsPlayer';
import type { useBubbleController } from '../interaction/useBubbleController';
import { canPerform, interrupted } from './bridgePolicy';

type Stage = Parameters<typeof canPerform>[0] & {
  actor: string;
  bubble: ReturnType<typeof useBubbleController>;
  setPose: (pose: string | null) => void;
};

export function useMochiBridge(stage: Stage, enabled = true) {
  const latest = useRef(stage);
  const voice = useRef<{ id: string; stop: () => void } | null>(null);
  const act = useRef<{ bubbleId?: number; finish: () => void } | null>(null);
  const foreignBubble = (b: Stage['bubble']) => {
    const shown = b.bubbleRefVal.current;
    return !!shown && shown.id !== act.current?.bubbleId;
  };
  useLayoutEffect(() => {
    if (interrupted(stage) || latest.current.skin !== stage.skin) act.current?.finish();
    if (interrupted(stage)) voice.current?.stop();
    latest.current = stage;
  });

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const interrupt = () => { act.current?.finish(); voice.current?.stop(); };
    window.addEventListener('pointerdown', interrupt, true);
    const subscriptions = [
      listen(EVT.bridge_cancel, interrupt),
      listen(EVT.bridge_voice, ({ payload: { id, text, ms } }) => {
        const current = latest.current;
        if (!alive || current.actor !== 'main') return;
        if (!text) {
          if (voice.current?.id === id) voice.current.stop();
          return;
        }
        if (voice.current || interrupted(current) || current.speaking || ttsPlayer.busy() ||
          current.bubble.activeStreamIdRef.current || foreignBubble(current.bubble)) return;
        const stop = ttsPlayer.speakBridge(text, true);
        if (!stop) return;
        const timer = window.setTimeout(() => voice.current?.id === id && voice.current.stop(), ms);
        voice.current = { id, stop: () => { clearTimeout(timer); stop(); voice.current = null; } };
      }),
      listen(EVT.bridge_perform, ({ payload }) => {
        const current = latest.current;
        const b = current.bubble;
        if (!alive || payload.actor !== current.actor) return;
        const ownSpeech = act.current && ttsPlayer.ownsBridgeSpeech();
        const speaking = !ownSpeech && (current.speaking || ttsPlayer.busy());
        if (!canPerform({ ...current, speaking }, payload,
          !!b.activeStreamIdRef.current, foreignBubble(b))) return;
        act.current?.finish();
        let id: number | undefined;
        let stopSpeech: (() => void) | undefined;
        if (payload.pose) current.setPose(payload.pose);
        if (payload.text) {
          id = b.showBubble(payload.text, payload.tone ?? 'happy', payload.ms);
          if (payload.speak) {
            if (current.actor === 'main') {
              if (!voice.current) stopSpeech = ttsPlayer.speakBridge(payload.text);
            }
            else {
              const key = crypto.randomUUID();
              const relay = (text?: string) => void emitTo('main', EVT.bridge_voice,
                { id: key, text, ms: payload.ms }).catch(console.error);
              relay(payload.text);
              stopSpeech = () => relay();
            }
          }
        }
        const finish = () => {
          if (act.current?.finish !== finish) return;
          clearTimeout(timer);
          act.current = null;
          if (payload.pose) current.setPose(null);
          if (payload.text) {
            if (b.bubbleRefVal.current?.id === id) b.dismissBubble();
            stopSpeech?.();
          }
        };
        const timer = window.setTimeout(finish, payload.ms);
        act.current = { bubbleId: id, finish };
      }),
    ];
    return () => {
      alive = false;
      window.removeEventListener('pointerdown', interrupt, true);
      interrupt();
      subscriptions.forEach(sub => void sub.then(off => off()));
    };
  }, [enabled]);
}
