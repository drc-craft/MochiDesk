import { greetingFor } from './greetings';
import { useEffect, useRef, useState } from 'react';
import { CMD, invoke } from '../../services/commands';
import { EVT, listen } from '../../services/events';
import { ttsPlayer } from '../audio/ttsPlayer';
import type { SkinPack } from '../skin/skinTypes';
import type { useBubbleController } from './useBubbleController';

type Cue = { id?: string; pose?: string; left?: boolean; bubble?: number };

export function useEnsemble(bubbles: ReturnType<typeof useBubbleController>, pack: SkinPack | null, blocked: boolean) {
  const [cue, setCue] = useState<Cue>();
  const current = useRef({ bubbles, pack, blocked });
  current.current = { bubbles, pack, blocked };
  const clear = useRef<() => void>(() => {});
  useEffect(() => {
    let active: Cue | undefined;
    let audio: string | undefined;
    let timer = 0;
    let disposed = false;
    const reset = () => {
      window.clearTimeout(timer);
      const b = current.current.bubbles;
      if (active?.bubble != null && b.bubbleRefVal.current?.id === active.bubble) b.dismissBubble();
      active = undefined;
      setCue(undefined);
    };
    const stopAudio = () => {
      if (audio) ttsPlayer.stopTheatre();
      audio = undefined;
    };
    clear.current = () => { reset(); stopAudio(); };
    const listeners = [
      listen(EVT.ensemble_line, ({payload: line}) => {
        const { bubbles: b, pack, blocked } = current.current;
        if (disposed || blocked || (!line.id && (active?.id || b.bubbleRefVal.current?.protected))) return;
        if (!line.id && !line.text && line.greeting == null && active?.bubble != null) return;
        const life = pack?.life?.life;
        const preset = life?.presets[life.active_preset];
        if (!line.id && (preset?.stay_quiet || (!line.observer && preset?.greeting_enabled === false))) return;
        const centered = (key: string) => {
          const pose = pack?.manifest.poses[key];
          return !!pose && (pose.anchor ?? 'center') === 'center';
        };
        if (line.observer && (!line.pose || !centered(line.pose))) return;
        const text = line.greeting == null ? line.text : greetingFor(life?.active_preset ?? 'classic', line.greeting);
        const pose = line.pose ?? (text && !line.id
          ? life?.intents[life.reactions.comfort.intent]?.pose_ids.find(centered) : undefined);
        reset();
        const bubble = text ? b.showBubble(text, 'happy', line.ms, {protected: !!line.id}) : undefined;
        active = {id: line.id, left: line.left, pose, bubble};
        setCue(active);
        timer = window.setTimeout(reset, line.ms);
      }),
      listen(EVT.theatre_audio, async ({payload: {id,index,text,voice}}) => {
        if (disposed) return;
        if (!current.current.blocked) {
          audio = id;
          await ttsPlayer.theatre(text,voice);
          if (audio === id) audio = undefined;
        }
        await invoke(CMD.theatre_ack,{id,index}).catch(() => {});
      }),
      listen(EVT.theatre_stop, ({payload: id}) => {
        if (active?.id === id) reset();
        if (audio === id) stopAudio();
      }),
    ];
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      stopAudio();
      listeners.forEach(p => void p.then(off => off()));
    };
  }, []);
  useEffect(() => { if (blocked) clear.current(); }, [blocked]);
  return blocked ? undefined : cue;
}
