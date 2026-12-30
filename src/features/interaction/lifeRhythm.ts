import type { Action, Foreground, Life } from './lifeDirector';
import type { LifeEvent } from '../../types/pet';
import { localLine } from './lifeLines.ts';

const minute = 60_000;
type Presence = 'rest' | 'game' | 'media';
type Sample = {
  firstSeen?: number; now: number; date: Date; previous: number; idleMs: number; category: Foreground;
  blocked?: boolean; busy?: boolean; focused?: boolean; music?: boolean;
  centered?: (id: string) => boolean;
  seated?: boolean; sleepEnabled?: boolean; sleeping?: boolean;
};

// Compare civil dates, so a local midnight counts even on a 23/25-hour day.
const dayIndex = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
export function daysSince(firstSeen: number | undefined, date: Date) {
  if (!firstSeen || firstSeen * 1000 > date.getTime()) return undefined;
  return dayIndex(date) - dayIndex(new Date(firstSeen * 1000)) + 1;
}

function calendarLine(date: Date, days?: number) {
  if (days && [7, 30, 100].includes(days)) return `今天是我们认识的第 ${days} 天，给你留个小小的纪念座位！`;
  const hour = date.getHours();
  if (date.getDay() === 5 && hour >= 17 && hour < 22) return '星期五的晚风来了，今晚想怎么过？';
  if ([0, 6].includes(date.getDay()) && hour >= 6 && hour < 12) return '周末早呀，今天可以慢吞吞地醒。';
}

export function greeting(previous: number, date: Date) {
  const hour = date.getHours();
  const gap = date.getTime() - previous * 1000;
  if (previous && gap > 48 * 60 * minute) return 'missed';
  if (hour < 6) return 'late';
  if (previous && gap >= 0 && date.toDateString() === new Date(previous * 1000).toDateString()) return 'back';
  return hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : hour < 22 ? 'evening' : 'night';
}

const slots = {
  snack: ['snack_drink', 'drink_boba', 'eat_rice', 'big_rice_feast'],
  chill: ['float_tube_chill', 'bubble_blow_sit', 'squat_whale_spout', 'sit_phone', 'catloaf_playful', 'happy_tail_hug'],
  walk: ['walk_move', 'walk_step', 'walk'],
  sit: ['window_sit', 'window_sit_kick', 'dock_sit'],
  nap: ['sleep', 'sleep_cushion', 'sleepy_yawn'],
  hello: ['wave_hello', 'wave_hello_hd', 'idle_happy', 'idle_playful', 'comfort'],
};
type Activity = keyof typeof slots;
const facts = {
  snack: ['正在吃点心', '刚吃完点心'],
  chill: ['在悠闲发呆', '刚摸了会儿鱼'],
  walk: ['正在溜达', '刚溜达回来'],
  sit: ['在窗沿晃腿', '刚在窗沿晃完腿'],
  nap: ['正在打盹', '刚睡醒'],
  hello: ['在跟你打招呼', '刚打过招呼'],
};

export function activityAction(life: Life, kind: Activity) {
  return motionAction(life, slots[kind]) ?? life.reactions.idle;
}

export function motionAction(life: Life, candidates: string[]) {
  const idle = life.reactions.idle;
  const idlePose = idle.pose_id ?? life.intents[idle.intent]?.pose_ids[0];
  for (const intent of candidates) {
    const pool = life.intents[intent]?.pose_ids;
    const pose_id = pool?.find(id => id !== idlePose);
    if (pose_id) return { intent, pose_id };
    // A v1 pack can group the canonical pose under an author-defined intent.
    const alias = Object.entries(life.intents).find(([, value]) => value.pose_ids.includes(intent));
    if (alias && intent !== idlePose) return { intent: alias[0], pose_id: intent };
  }
}

// Sample at the native monitor cadence. No wall-clock deltas for activity or cooldowns.
export class LifeRhythm {
  private resolveLine?: (event: LifeEvent) => string | undefined;

  constructor(resolveLine?: (event: LifeEvent) => string | undefined) {
    this.resolveLine = resolveLine;
  }

  daysTogether?: number;
  private today?: number;
  private peeked = false;
  private nextPeek = 0;
  private peek?: { action: Action; until: number; caught: boolean };
  private started = false;
  private last?: number;
  private wall?: number;
  private lastPresent?: number;
  private active = 0;
  private category?: Foreground;
  private since = 0;
  private pending?: Presence;
  private cooldowns = new Map<Presence, number>();
  private nextLine = 0;
  private nextPlay = 0;
  private idleDelay = 35_000;
  private sleepy = 0;
  private interest = 0;
  private lastPose?: string;
  private recent = '';
  private expires = 0;
  private playing?: { kind: Activity; action: Action; until: number; loops?: number };
  private listening = false;
  private skinLife?: Life;
  private asleep = false;
  private seated = false;

  engage() { this.interest = Math.min(1, this.interest + 0.6); }

  private remember(now: number, fact: string) {
    this.recent = fact;
    this.expires = now + 10 * minute;
  }

  videoReady(id: string, seconds: number, now: number, loop: boolean) {
    const play = this.playing;
    if (!play?.loops || play.action.pose_id !== id || !Number.isFinite(seconds) || seconds <= 0) return;
    play.until = now + seconds * 1000 * (loop ? play.loops : 1);
    play.loops = undefined;
  }

  holdGreetingUntil(until: number) {
    if (this.playing?.kind === 'hello') this.playing.until = Math.max(this.playing.until, until);
  }

  finishActivity(now: number) {
    if (!this.playing || this.playing.until > now) return false;
    const { kind } = this.playing;
    if (kind === 'nap') this.sleepy = 0;
    if (kind !== 'hello') this.remember(now, facts[kind][1]);
    this.playing = undefined;
    return true;
  }

  expirePeek(now: number) {
    if (!this.peek || now < this.peek.until) return false;
    this.peek = undefined;
    return true;
  }

  interrupt(now: number) {
    this.peek = undefined;
    if (this.playing?.kind === 'nap' || this.asleep) {
      this.remember(now, '刚从打盹被叫醒');
      this.sleepy = 0;
    }
    this.asleep = false;
    this.playing = undefined;
    this.nextPlay = now + this.idleDelay;
  }

  summary(now: number) {
    const kind = this.playing?.kind;
    const mood = this.asleep || kind === 'nap' || this.sleepy >= .8 ? '有点犯困'
      : this.interest > .4 ? '兴致正高' : '悠闲自在';
    const doing = this.asleep ? '正在打盹' : kind ? facts[kind][0]
      : this.seated ? '在窗口顶沿发呆' : '安静待机';
    return [mood, doing, now < this.expires ? this.recent : ''].filter(Boolean).join(' · ');
  }

  sample(life: Life, s: Sample, random = Math.random): { action?: Action; line?: string; duration?: number; care?: boolean } {
    const { now, category, date } = s;
    const p = life.presets[life.active_preset];
    const delay = () => p.idle_wait_seconds > 90 ? p.idle_wait_seconds * 1000
      : 35_000 + Math.round(random() * 55_000);
    this.daysTogether = daysSince(s.firstSeen, date);
    if (this.today !== dayIndex(date)) {
      this.today = dayIndex(date);
      this.started = false;
    }
    if (s.idleMs < 5000) this.peeked = false;
    if (this.skinLife !== life) {
      this.skinLife = life;
      this.peek = undefined;
      this.idleDelay = delay();
      this.nextPlay = now + this.idleDelay;
      this.lastPose = undefined;
      this.playing = undefined;
      this.pending = undefined;
      this.seated = this.asleep = false;
      this.recent = '';
    }
    if (!s.blocked && s.idleMs < 5000) {
      if (this.lastPresent !== undefined && date.getTime() - this.lastPresent >= 12 * 60 * minute)
        this.started = false;
      this.lastPresent = date.getTime();
    }
    const delta = this.last === undefined ? 0 : now - this.last;
    const gap = delta > 15_000 || (this.wall !== undefined && date.getTime() - this.wall > 15_000);
    this.last = now;
    this.wall = date.getTime();
    if (gap || s.blocked || s.idleMs >= 5 * minute) {
      this.category = this.pending = undefined;
      this.active = 0;
      this.seated = false;
      this.interrupt(now);
      if (s.blocked || s.idleMs >= 5 * minute) return {};
    }
    const elapsed = gap ? 0 : delta;
    const daily = p.daily_rhythm !== false;
    if (category !== this.category) {
      const leaving = this.category === 'ide' && now - this.since >= 20 * minute;
      this.pending = leaving ? 'rest' : this.category && (category === 'game' || category === 'media')
        && random() < .45 ? category : undefined;
      this.since = now;
      this.category = category;
    }
    if (p.presence_enabled === false) this.pending = undefined;
    const ide = category === 'ide' || s.focused;
    const mayPeek = daily && !s.busy && !s.music && !s.sleeping && !s.seated
      && !this.playing && !(ide && p.ide_do_not_disturb);
    if (!mayPeek || (this.peek && now >= this.peek.until)) this.peek = undefined;
    if (this.peek) {
      if (!this.peek.caught && s.idleMs < 5000) {
        const action = motionAction(life, ['shy', 'tail_hug_shy_sit', 'tsundere_half_forgive', 'catloaf_playful'])
          ?? life.reactions.comfort;
        const duration = 4500;
        this.peek = { action, until: now + duration, caught: true };
        const line = p.stay_quiet ? undefined
          : this.resolveLine?.('peek_caught') ?? '呀，你回来啦。我就悄悄看一眼。';
        return { action, line, duration };
      }
      return { action: this.peek.action };
    }
    if (mayPeek && !this.peeked && s.idleMs >= 2 * minute && now >= this.nextPeek) {
      const action = ['screen_squish_peek', 'idle_peek', 'look_around', 'idle_playful']
        .map(intent => motionAction(life, [intent]))
        .find(a => a?.pose_id && !['edge_peek', 'peek_bottom', 'bottom_edge_peek'].includes(a.pose_id)
          && (!s.centered || s.centered(a.pose_id)));
      if (action) {
        this.peeked = true;
        this.nextPeek = now + 15 * minute;
        this.nextPlay = now + this.idleDelay;
        this.peek = { action, until: now + 12000, caught: false };
        return { action };
      }
    }
    if (p.stay_quiet) {
      this.started = true;
      this.active = 0;
      this.pending = undefined;
      this.interrupt(now);
      return {};
    }
    this.active = p.break_reminders === false ? 0 : this.active + elapsed;
    if (s.busy || (ide && p.ide_do_not_disturb)) {
      this.interrupt(now);
      return {};
    }
    if (daily) {
      if (s.music && !this.listening) this.engage();
      this.listening = !!s.music;
      if (this.seated && !s.seated) this.remember(now, '刚才在窗口顶沿发呆');
      this.seated = !!s.seated;
      this.asleep = !!s.sleeping;
      this.interest = Math.max(0, this.interest - elapsed / (20 * minute));
      const night = date.getHours() < 6 || date.getHours() >= 22;
      this.sleepy = this.asleep ? 0 : Math.min(1, this.sleepy + elapsed / ((night ? 15 : 90) * minute));
    }
    if (!s.seated && this.playing?.kind === 'sit') this.interrupt(now);
    if ((s.music || s.focused || !daily) && this.playing && this.playing.kind !== 'hello') this.interrupt(now);
    this.finishActivity(now);
    if (this.playing) return { action: this.playing.action };
    const play = (kind: Activity, line?: string, action: Action = activityAction(life, kind)) => {
      this.idleDelay = delay();
      this.nextPlay = now + this.idleDelay;
      if (line) this.nextLine = now + 5 * minute;
      if (line || action !== life.reactions.idle) {
        // Static media and videos without duration metadata use a four-second cycle.
        const loops = line || kind === 'nap' ? undefined : random() < .5 ? 1 : 2;
        const duration = loops ? loops * 4000 : line ? 5000 : 45_000;
        this.playing = { kind, action, loops, until: now + duration };
      }
      return { action, line };
    };
    const say = (event: Parameters<typeof localLine>[1]) => play('hello', this.resolveLine?.(event) ?? localLine(life.active_preset, event));
    if (!this.started && !ide) {
      this.started = true;
      this.nextPlay = now + this.idleDelay;
      const event = greeting(s.previous, date);
      if (p.greeting_enabled !== false && this.pending !== 'rest') {
        this.remember(now, '今天刚重逢');
        const sameDay = s.previous && dayIndex(new Date(s.previous * 1000)) === this.today;
        const special = !sameDay && calendarLine(date, this.daysTogether);
        return { ...(special ? play('hello', special) : say(event)), care: true };
      }
    }
    if (!ide && now >= this.nextLine) {
      if (this.active >= 90 * minute) {
        this.active = 0;
        this.remember(now, '刚伸了个懒腰');
        return say('stretch');
      }
      const event = this.pending;
      if (event && now - this.since >= 6000
          && now - this.since < minute && now >= (this.cooldowns.get(event) ?? 0)) {
        this.pending = undefined;
        this.cooldowns.set(event, now + 20 * minute);
        return event === 'rest' ? { ...say(event), care: true } : say(event);
      }
    }
    if (!daily || !this.started || s.focused || s.music || this.asleep || now < this.nextPlay) return {};
    if (this.sleepy >= 1 && s.sleepEnabled !== false && (date.getHours() >= 6 || p.late_night_sleep)) {
      if (activityAction(life, 'nap') !== life.reactions.idle) return play('nap');
      this.sleepy = 0;
    }
    const kinds: Activity[] = s.seated ? ['sit'] : ['snack', 'chill', 'walk'];
    const pool = new Map<string, { kind: Activity; action: Action }>();
    for (const kind of kinds) {
      for (const slot of slots[kind]) {
        const action = motionAction(life, [slot]);
        if (action?.pose_id) pool.set(action.pose_id, { kind, action });
      }
    }
    if (pool.size > 1 && this.lastPose) pool.delete(this.lastPose);
    const pick = [...pool.values()][Math.min(pool.size - 1, Math.floor(random() * pool.size))];
    if (pick) {
      this.lastPose = pick.action.pose_id;
      return play(pick.kind, undefined, pick.action);
    }
    this.nextPlay = now + delay();
    return {};
  }
}
