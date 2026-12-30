import { motionAction } from './lifeRhythm.ts';
import type { TouchZone } from './lifeTouch';

export type Mood = 'calm' | 'warned' | 'angry';
export type Foreground = 'ide' | 'browser' | 'media' | 'game' | 'other';
type Period = 'morning' | 'afternoon' | 'evening' | 'night';
type When = Partial<{ foreground: Foreground; period: Period; mood: Mood }>;
export type Action = { intent: string; pose_id?: string };
export type TouchLines = Partial<Record<'poke' | 'warn' | 'angry' | 'grudge' | 'comfort' | 'head' | 'belly' | 'tail' | 'special', string>>;
export type Example = { user: string; assistant: string };
export interface Preset {
  greeting_enabled?: boolean;
  break_reminders?: boolean;
  daily_rhythm?: boolean;
  presence_enabled?: boolean;
  example_dialogues?: Example[];
  persona_prompt: string;
  touch_lines: TouchLines;
  allow_roam: boolean;
  late_night_sleep: boolean;
  name: string;
  idle_wait_seconds: number;
  poke_window_seconds: number;
  warn_hits: number;
  angry_hits: number;
  grudge_minutes: number;
  head_pat_comfort: boolean;
  roam_cooldown_minutes: number;
  ide_do_not_disturb: boolean;
  ai_proactive: boolean;
  ai_interval_minutes: number;
  mute_audio: boolean;
  stay_quiet: boolean;
}
interface Routine {
  name: string;
  when: When;
  cooldown_minutes: number;
  steps: { action: Action; duration_seconds: number; line?: string }[];
}
export type CodexEntry = {
  title: string;
  triggers: string[];
  content: string;
  enabled?: boolean;
  suggest?: Action;
};
export interface Life {
  codex?: CodexEntry[];
  version: 1;
  active_preset: string;
  presets: Record<string, Preset>;
  intents: Record<string, { description: string; pose_ids: string[] }>;
  reactions: Record<'idle' | 'warn' | 'angry' | 'comfort', Action>;
  routines: Routine[];
  lorebook: { when: When; note: string; suggest?: Action }[];
}
export type Overrides = Partial<Pick<Life, 'active_preset' | 'routines' | 'lorebook' | 'codex'>> & {
  presets?: Record<string, Partial<Preset>>;
};
export type EffectiveLife = { session_preset?: string; skin_name: string; base: Life; skin_id: string; foreground: Foreground; source: 'skin' | 'default'; overrides: Overrides | Life; life: Life };

// Editing only the offline switches on a legacy skin must not opt it into AI or roaming.
export function usesLegacyStage(config: EffectiveLife) {
  if (config.session_preset || config.source !== 'default') return false;
  const patch = config.overrides;
  const switches = ['greeting_enabled', 'daily_rhythm', 'presence_enabled', 'break_reminders'];
  return Object.keys(patch).every(key => key === 'presets') &&
    Object.values(patch.presets ?? {}).every(p => Object.keys(p).every(key => switches.includes(key)));
}

export function resolveAction(life: Life, action: Action, available: (id: string) => boolean, fallback: string) {
  const pool = life.intents[action.intent]?.pose_ids ?? [];
  if (action.pose_id && pool.includes(action.pose_id) && available(action.pose_id)) return action.pose_id;
  return pool.find(available) ?? fallback;
}

export function period(hour: number): Period {
  return hour < 6 || hour >= 22 ? 'night' : hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening';
}

interface Context {
  foreground: Foreground;
  hour: number;
  blocked?: boolean;
  docked?: boolean;
  seated?: boolean;
  releaseDue?: boolean;
  sleepEnabled?: boolean;
}
type Veto = 'drag' | 'privacy' | 'preview' | 'dizzy' | 'menu' | 'pause' | 'focus';
type Decision = { reaction?: boolean; action?: Action; roam?: boolean; line?: string; duration?: number; stepChanged?: boolean };
type Residue = { windowEnd: number; angryEnd: number; hits: number; last: string; warnHits: number };

export function lifeSnapshot(state: Readonly<Residue>, now: number, ctx: Context) {
  const remaining = Math.max(0, state.angryEnd - now);
  const mood: Mood = remaining ? 'angry'
    : now < state.windowEnd && state.hits >= state.warnHits ? 'warned' : 'calm';
  return { mood, grudge: remaining > 0, minutesLeft: Math.ceil(remaining / 60000),
    foreground: ctx.foreground, period: period(ctx.hour), last: state.last } as const;
}

// All deadlines use the caller's monotonic clock. Local wall time is only used for period.
export class LifeDirector {
  readonly life: Life;
  readonly preset: Preset;
  private residue: Residue;
  private readyAt = 0;
  private roamAt = 0;
  private moving = false;
  private readonly sleep: Action = { intent: 'sleep' };
  private sleeping = false;
  private readonly sit: Action = { intent: 'window_sit' };
  private aiAt: number;
  private cooldowns = new Map<string, number>();
  private chain?: { routine: Routine; index: number; until: number };
  private halfForgiven = false;
  private reaction?: { action: Action; until: number };
  private blocked = false;

  constructor(life: Life, now: number) {
    this.life = life;
    this.preset = life.presets[life.active_preset];
    this.residue = { hits: 0, windowEnd: 0, angryEnd: 0, last: '', warnHits: this.preset.warn_hits };
    this.aiAt = now + this.preset.ai_interval_minutes * 60000;
    this.wait(now);
  }

  snapshot(now: number, ctx: Context) { return lifeSnapshot(this.residue, now, ctx); }

  private wait(now: number) { this.readyAt = now + this.preset.idle_wait_seconds * 1000; }

  interrupt(now: number, reason: Veto) {
    this.chain = undefined;
    this.reaction = undefined;
    this.moving = false;
    this.residue.last = reason;
    this.wait(now);
    if (reason === 'drag' || reason === 'preview' || reason === 'privacy') this.clearHits();
  }

  private clearHits() {
    this.residue.hits = 0;
    this.residue.windowEnd = 0;
  }

  touch(now: number, gentle: boolean, zone: TouchZone) {
    // Keep the visible reaction until its replacement is ready.
    this.chain = undefined;
    this.moving = false;
    this.wait(now);
    const s = this.residue, p = this.preset;
    const react = (key: 'warn' | 'angry' | 'comfort', action = this.life.reactions[key]) => {
      s.last = key;
      const duration = key === 'angry' ? 4500 : key === 'warn' ? 2800 : 2200;
      this.reaction = { action, until: now + duration };
      return key;
    };
    const head = zone === 'head';
    if (!gentle && (head || zone === 'tail' || zone === 'special')) {
      if (now >= s.angryEnd) {
        react('comfort');
        return 'happy' as const;
      }
      if (!head || !p.head_pat_comfort) {
        react('angry');
        return 'reluctant' as const;
      }
      if (!this.halfForgiven) {
        this.halfForgiven = true;
        const half = motionAction(this.life, ['tsundere_half_forgive', 'proud_hips']);
        react('warn', half);
        return 'half' as const;
      }
      s.angryEnd = 0;
      return react('comfort');
    }
    if (gentle) {
      s.last = 'pat';
      if (!head) return react('comfort');
      if (!p.head_pat_comfort) return;
      this.clearHits();
      s.angryEnd = 0;
      return react('comfort');
    }
    s.last = 'poke';
    if (now < s.angryEnd) {
      react('angry');
      return; // 留给 lifeTouch 选用记仇台词。
    }
    if (now >= s.windowEnd) {
      s.hits = 0;
      s.windowEnd = now + p.poke_window_seconds * 1000;
    }
    s.hits++;
    if (s.hits >= p.angry_hits) {
      this.clearHits();
      this.halfForgiven = false;
      s.angryEnd = now + p.grudge_minutes * 60000;
      return react('angry');
    }
    if (s.hits >= p.warn_hits) return react('warn');
  }

  get busy() { return !!(this.chain || this.reaction || this.moving); }
  get napping() { return this.sleeping; }

  finishRoam() { this.moving = false; }

  noteChat(now: number) { this.aiAt = now + this.preset.ai_interval_minutes * 60000; }

  allowChat(now: number, sent = true) {
    if (this.sleeping || this.blocked || this.chain || this.reaction || this.moving || now < Math.max(this.readyAt, this.aiAt)
        || !this.preset.ai_proactive || this.preset.stay_quiet) return false;
    if (sent) this.noteChat(now);
    return true;
  }

  tick(now: number, ctx: Context): Decision {
    const p = this.preset;
    this.sleeping = false;
    const focus = p.ide_do_not_disturb && ctx.foreground === 'ide';
    if (ctx.blocked || focus) {
      if (!this.blocked) {
        this.chain = undefined;
        this.moving = false;
      }
      this.blocked = true;
    } else if (this.blocked) {
      this.blocked = false;
      this.wait(now);
    }
    if (this.reaction && now < this.reaction.until) return { action: this.reaction.action, reaction: true };
    this.reaction = undefined;
    if (this.blocked || now < this.readyAt) return {};
    const snapshot = this.snapshot(now, ctx);
    const matches = (w: When) => (!w.foreground || w.foreground === ctx.foreground)
      && (!w.period || w.period === snapshot.period) && (!w.mood || w.mood === snapshot.mood);
    const start = (routine: Routine, index: number): Decision => {
      const step = routine.steps[index];
      const duration = step.duration_seconds * 1000;
      this.chain = { routine, index, until: now + duration };
      this.residue.last = routine.name + ' / ' + step.action.intent;
      return { action: step.action, line: p.stay_quiet ? undefined : step.line, duration, stepChanged: true };
    };
    if (ctx.seated) this.chain = undefined;
    if (this.chain) {
      const { routine, index, until } = this.chain;
      if (now < until) return { action: routine.steps[index].action };
      this.chain = undefined;
      if (matches(routine.when) && index + 1 < routine.steps.length) return start(routine, index + 1);
      return { stepChanged: true };
    }
    const idle = ctx.seated && this.life.intents.window_sit ? this.sit : this.life.reactions.idle;
    if (this.moving) return { action: idle };
    for (const r of ctx.seated ? [] : this.life.routines) {
      if (now < (this.cooldowns.get(r.name) ?? 0) || !matches(r.when)) continue;
      this.cooldowns.set(r.name, now + r.cooldown_minutes * 60000);
      return start(r, 0);
    }
    if (!ctx.seated && p.late_night_sleep && ctx.sleepEnabled !== false && ctx.hour < 5) {
      this.sleeping = true;
      return { action: this.sleep };
    }
    if (p.allow_roam !== false && (!ctx.docked || (ctx.seated && ctx.releaseDue)) && now >= this.roamAt) {
      this.roamAt = now + p.roam_cooldown_minutes * 60000;
      this.moving = true;
      this.residue.last = 'roam';
      return { roam: true, action: idle };
    }
    return { action: idle };
  }
}
