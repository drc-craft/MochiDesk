import type { BubbleTone, DialogueCategory } from '../../types/pet';
import type { ZoneKey } from '../skin/skinTypes';
import type { LifeDirector, TouchLines } from './lifeDirector';

export type TouchZone = ZoneKey | 'body';

type LifeTouch = {
  result: ReturnType<LifeDirector['touch']>;
  lines?: TouchLines;
  quiet: boolean;
  grudge: boolean;
};

function dialogueFor(touch: LifeTouch, zone: TouchZone, purr: boolean): DialogueCategory | undefined {
  if (touch.result === 'angry') return 'touch_angry';
  if (touch.result === 'warn') return 'touch_poke_warn';
  if (touch.result === 'comfort') return 'touch_soothe';
  if (touch.result === 'half' || touch.result === 'reluctant') return 'touch_poke_warn';
  if (touch.grudge) return 'touch_angry';
  if (purr) return 'pet_rub';
  if (zone === 'special') return 'touch_special';
  return zone === 'head' || zone === 'tail' ? 'touch_head' : 'poke_body';
}

export interface LifeTouchBridge {
  displayedPose?: string;
  onLifeTouch?: (gentle: boolean, zone: TouchZone) => LifeTouch | undefined;
  onLifePurr: (rubbing: boolean) => void;
  onReplayJelly: () => void;
}

export function applyLifeTouch(
  bridge: LifeTouchBridge, gentle: boolean, zone: TouchZone, protectedBubble: boolean,
  say: (line: DialogueCategory, tone: BubbleTone, custom?: string, fixed?: boolean) => void,
) {
  // 被隐私、预览等状态拦截时没有快照；普通轻点有快照但没有阈值反应。
  const touch = bridge.onLifeTouch?.(gentle, zone);
  if (!touch) return;
  const purr = gentle && !touch.grudge;
  if (purr) bridge.onLifePurr(false);
  else bridge.onReplayJelly();

  // 只消费本次触摸快照，记仇期间不启动旧版惹毛计时器。
  const line = !protectedBubble && dialogueFor(touch, zone, purr);
  if (line) {
    const tone = line === 'touch_angry' ? 'angry'
      : line === 'touch_poke_warn' || line === 'poke_body' ? 'poke' : 'happy';
    const lines = touch.lines;
    const reaction = touch.result ?? (touch.grudge ? 'grudge' : undefined);
    const zoneLine = zone !== 'body' && lines?.[zone]?.trim();
    const custom = reaction === 'half' ? '哼……只原谅你一半，再摸一下试试？'
      : reaction === 'reluctant' ? '让我再缓一会儿，好嘛？'
      : reaction === 'happy' ? zoneLine || undefined
      : reaction ? lines?.[reaction] : zoneLine || lines?.poke;
    // Quiet presets keep their short replies even when the pose has a dialogue pool.
    say(line, tone, custom?.trim() || undefined, touch.quiet || reaction === 'half' || reaction === 'reluctant');
  }
  return purr;
}
