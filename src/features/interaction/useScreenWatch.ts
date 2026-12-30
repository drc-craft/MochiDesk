import { useEffect, useRef, type MutableRefObject } from 'react';
import { CMD, invoke } from '../../services/commands';
import { EVT, listen } from '../../services/events';
import type { BubbleTone, PetStateKey } from '../../types/pet';
import { ttsPlayer, mapMoodToEmotionPrompt } from '../audio/ttsPlayer';
import { mapAiMoodToSprite } from './usePetInteractions';
import type { ShowBubbleOptions } from './useBubbleController';

export function useScreenWatch(
  show: (text:string,tone:BubbleTone,ms:number,opts?:ShowBubbleOptions)=>void,
  chat: MutableRefObject<string|null>,
  pose: (key:PetStateKey|null)=>void,
  stopTypewriter: () => void, dismiss: (id: string) => void,
) {
  const active = useRef(false);
  useEffect(() => {
    let current = '';
    let disposed = false;
    let timeout: number | undefined;
    const clear = () => {
      if (!current) return;
      window.clearTimeout(timeout);
      ttsPlayer.stopWatch();
      dismiss(current);
      pose(null);
      current = '';
      active.current = false;
    };
    const subscriptions = [
      listen(EVT.watch_notice, ({payload}) => {
        if (!disposed && !chat.current) show(payload,'system',4500);
      }),
      listen(EVT.watch_cancel, clear),
      listen(EVT.watch_stopped, clear),
      listen(EVT.privacy_mode_changed, ({payload}) => {
        if (payload.active) clear();
      }),
      listen(EVT.fullscreen_paused, ({payload}) => {
        if (payload) clear();
      }),
      listen(EVT.watch_line, async ({payload:p}) => {
        if (disposed) return;
        let played = false;
        try {
          if (chat.current) { clear(); return; }
          stopTypewriter();
          window.clearTimeout(timeout);
          active.current = true;
          show(p.text,p.mood==='angry'?'angry':'happy',0,{
            watchId: p.id,
            keepExistingId:current===p.id, isStreaming:!p.done, protected:true,
          });
          current = p.id;
          const sprite = mapAiMoodToSprite(p.mood);
          pose(sprite ?? null);
          if (p.done) {
            played = await ttsPlayer.commentary(p.text,{
              commentaryProfileId:p.profile, ignoreMusic:p.ignoreMusic,
              emotionPrompt:p.caster?'请用兴奋激动的赛事解说语气，节奏紧凑，重音鲜明':mapMoodToEmotionPrompt(p.mood),
            });
          }
        } finally {
          if (p.done) {
            if (!disposed && current === p.id) timeout = window.setTimeout(clear, played ? 1400 : 5200);
            await invoke(CMD.watch_finished,{id:p.id,played});
          }
        }
      }),
    ];
    return () => {
      disposed = true;
      clear();
      subscriptions.forEach(sub=>void sub.then(off=>off()));
    };
  }, [show,chat,pose,dismiss,stopTypewriter]);
  return active;
}
