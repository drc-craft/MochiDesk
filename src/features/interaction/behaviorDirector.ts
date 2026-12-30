export type Foreground = 'office' | import('./lifeDirector').Foreground;
export interface Signals {
  foreground: Foreground;
  idleMs: number;
  audio: boolean;
  dragging: boolean;
  thinking: boolean;
  privacy: boolean;
  busy: boolean;
  feedback?: string;
  dock?: string;
  dizzy?: boolean;
  deepSleep?: boolean;
  quiet?: boolean;
}
type Scene = { key: string; until: number };

export function sleeping(idleMs: number, minute: number) {
  return idleMs >= 600_000 || ((minute >= 1410 || minute < 390) && idleMs >= 150_000);
}

export function weights(minute: number, audio: boolean) {
  const meal = [[690, 795], [1050, 1155], [1320, 1395]].some(([a,b]) => minute >= a && minute < b);
  return {
    happy_tail_hug: 10, music_chill: audio ? 36 : 8, float_tube_chill: 10,
    squat_whale_spout: 10, bubble_blow_sit: 10, big_rice_feast: meal ? 32 : 1,
  };
}

export function daily(minute: number, audio: boolean, random = Math.random) {
  const roll = random();
  const play = (key: string, seconds: number, jitter = 0) =>
    ({ key, ms: (seconds + jitter * random()) * 1000 });
  if (roll < .025) return play('whip_gyro_spin', 6);
  if (roll < .065) return play('think_r1', 12);
  const pool = Object.entries(weights(minute, audio));
  let ticket = random() * pool.reduce((total, [,weight]) => total + weight, 0);
  for (const [key, weight] of pool) {
    ticket -= weight;
    if (ticket < 0) return play(key, 15, 10);
  }
  return play('happy_tail_hug', 15);
}

export function relativeY(mask: Uint8Array | null, size: number, y: number, fallback: number) {
  const first = mask?.indexOf(1) ?? -1;
  if (!mask || first < 0) return fallback;
  const top = Math.floor(first / size);
  const bottom = Math.floor(mask.lastIndexOf(1) / size) + 1;
  return (y * size - top) / (bottom - top);
}

export class BehaviorDirector {
  private pokes: number[] = [];
  private emotion?: Scene;
  private routine?: Scene;
  private drawAt = 0;
  private peekUntil = 0;
  private peeked = false;
  private shyUntil = 0;
  private wakeUntil = 0;
  private asleep = false;
  private random: () => number;
  constructor(random = Math.random) { this.random = random; }


  touch(now: number, input: number | boolean) {
    const positive = typeof input === 'number' ? input <= .45 : input;
    const current = this.emotion && this.emotion.until > now ? this.emotion.key : null;
    const angry = current === 'tantrum_sit_thump';
    const react = (key: string, duration: number) => {
      this.emotion = { key, until: now + duration };
      this.pokes = [];
      return key;
    };
    if (this.asleep) {
      this.asleep = false;
      return react('idle_happy', 12000);
    }
    if (positive) {
      return angry ? react('tsundere_half_forgive', 9000) : react('idle_happy', 12000);
    }
    if (current === 'whip_gyro_spin' || current === 'bow_503_kneel') return current;
    if (!current) this.pokes = [];
    this.pokes = this.pokes.filter(t => now - t <= (angry ? 5000 : 6000));
    this.pokes.push(now);
    if (angry) {
      if (this.pokes.length < 5) return current;
      return this.random() < .5 ? react('whip_gyro_spin', 7000) : react('bow_503_kneel', 8000);
    }
    if (this.pokes.length >= 3) return react('tantrum_sit_thump', 18000);
    this.emotion = { key: 'tail_hug_shy_sit', until: now + 8000 };
    return this.emotion.key;
  }

  private priority(now: number, minute: number, s: Signals) {
    if (s.dragging) {
      this.peekUntil = 0;
      return 'drag_lifted';
    }
    if (s.privacy) return 'privacy_cover';
    if (s.dock && !(this.emotion && now < this.emotion.until)) return s.dock;
    if (s.thinking) return 'think_r1';
    if (this.emotion && now < this.emotion.until) return this.emotion.key;
    if (s.deepSleep || sleeping(s.idleMs, minute)) {
      this.asleep = true;
      return 'sleep_cushion';
    }
    if (this.asleep) {
      this.asleep = false;
      this.wakeUntil = now + 3000;
    }
    if (now < this.wakeUntil) return 'idle_calm';
    if (s.feedback === 'sad_cry') return 'bow_503_kneel';
    if (s.dizzy) return 'whip_gyro_spin';
    if (s.busy) return 'busy_overload';
    if (s.feedback) return s.feedback;
    if (s.quiet) return 'idle_calm';
    if (s.idleMs >= 120_000 && !this.peeked) {
      this.peeked = true;
      this.peekUntil = now + 12_000;
    }
    if (now < this.peekUntil) return 'idle_peek';
    if (now < this.shyUntil) return 'tail_hug_shy_sit';
    if (s.foreground === 'office' || s.foreground === 'ide') {
      if (s.idleMs < 35000) return 'work_focus';
      if (s.idleMs <= 90000) return 'think_r1';
    }
    if (s.audio && s.idleMs < 35000) return 'music_chill';
    return null;
  }

  step(now: number, minute: number, s: Signals): string {
    if (s.idleMs < 5000 && this.peeked) {
      if (now < this.peekUntil) this.shyUntil = now + 3000;
      this.peekUntil = 0;
      this.peeked = false;
    }
    const override = this.priority(now, minute, s);
    if (override) {
      this.drawAt = 0;
      this.routine = undefined;
      return override;
    }
    if (this.routine && now < this.routine.until) return this.routine.key;
    if (!this.drawAt) this.drawAt = now + 40000 + this.random() * 45000;
    if (now < this.drawAt) return 'idle_calm';
    const {key, ms} = daily(minute, s.audio, this.random);
    this.routine = { key, until: now + ms };
    this.drawAt = 0;
    return key;
  }
}
