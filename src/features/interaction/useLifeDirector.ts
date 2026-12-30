import { companion } from '../../services/windows';
import type { TouchZone } from './lifeTouch';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { lifePrompt, parsePerformance } from './lifePrompt';
import { CMD, invoke } from '../../services/commands';
import { pickLifeLine } from '../skin/dialogues';
import { canNudge, greetWithMemory } from './memoryCare';
import { LifeRhythm } from './lifeRhythm';
import { EVT, emit, listen, type Payload } from '../../services/events';
import { ttsPlayer } from '../audio/ttsPlayer';
import { LifeDirector, usesLegacyStage, type Action, type EffectiveLife, type Foreground } from './lifeDirector';
import type { DockMode } from '../../types/pet';

export interface LifeIO {
  resting: boolean;
  autoChat: boolean;
  ask: (gate: () => boolean, prompt: string) => Promise<void>;
  localSay: (line: string, duration?: number) => void;
  occupied: () => boolean;
  focused: boolean;
  paused: boolean;
  fullscreenPaused: boolean;
  chat: boolean;
  cancel: (pointer: boolean) => void;
  clearLine: () => void;
  say: (line: string, duration: number) => void;
}
interface Input extends LifeIO {
  music: boolean;
  centered: (id: string) => boolean;
  sensing: boolean;
  sleepEnabled: boolean;
  drag: boolean;
  privacy: boolean;
  preview: boolean;
  dizzy: boolean;
  dock: DockMode;
}

export function useLifeDirector(config: EffectiveLife | undefined, input: Input) {
  const enabled = !!config && !usesLegacyStage(config);
  const life = config?.life;
  // Session deadlines survive preset edits, reloads and skin swaps.
  const [rhythm] = useState(() => new LifeRhythm(pickLifeLine));
  const local = useRef<Action | undefined>(undefined);
  const lastSummary = useRef('');
  const nativeBlocked = useRef(true);
  function quietContext() {
    return nativeBlocked.current || latest.current.privacy || brain?.preset.stay_quiet ||
      (brain?.preset.ide_do_not_disturb && (latest.current.focused || foreground.current === 'ide'));
  }
  // Re-reading an unchanged manifest must not renew cooldowns or clear a grudge.
  const identity = useMemo(() => JSON.stringify([config?.skin_id, life]), [config, life]);
  const brain = useMemo(() => life && new LifeDirector(life, performance.now()), [identity]);
  const [decision, setDecision] = useState<{ owner?: LifeDirector; action?: Action; layer?: 'performance' | 'reaction' | 'daily' }>({});
  const foreground = useRef<Foreground>(config?.foreground ?? 'other');
  const pointer = useRef(false);
  const menu = useRef(false);
  const moving = useRef<LifeDirector | undefined>(undefined);
  const [roam, setRoam] = useState<Payload<typeof EVT.roam_state>>();
  const releaseDue = useRef(false);
  const previous = useRef('');
  const latest = useRef(input);
  latest.current = input;
  const update = useRef<(direct?: boolean) => void>(() => {});
  const context = () => ({ foreground: foreground.current, hour: new Date().getHours() });

  function careSafe(reply = false) {
    const io = latest.current;
    return canNudge({
      quiet: !!brain?.preset.stay_quiet, privacy: nativeBlocked.current || io.privacy,
      sleeping: io.resting || !!brain?.napping, music: io.music,
      focused: io.focused || foreground.current === 'ide',
      busy: io.paused || io.sensing || io.preview || io.drag || io.dizzy || io.occupied()
        || (!reply && io.chat) || pointer.current || menu.current || !!brain?.busy || ttsPlayer.busy(),
    });
  }
  const careAuthorized = () => enabled && !!brain?.preset.ai_proactive && latest.current.autoChat;

  function summary() {
    if (brain?.preset.daily_rhythm === false) return '日常节奏已关闭';
    if (quietContext()) return '安静陪伴中';
    return rhythm.summary(performance.now());
  }

  function cancelMove() {
    if (moving.current) {
      moving.current = undefined;
      setRoam(undefined);
      void invoke(CMD.life_roam, { cancel: true, quietIde: false }).catch(console.error);
    }
  }
  const performanceRef = useRef<{ actions: Action[]; start: number } | null>(null);
  function perform(raw: string, proactive: boolean) {
    if (!life) return '';
    const result = parsePerformance(raw, life, proactive);
    if (input.privacy || input.preview || input.drag || input.dizzy || (proactive && pointer.current) || menu.current)
      return proactive ? '' : result.text;
    if (!result.actions.length) return result.text;
    performanceRef.current = { actions: result.actions, start: performance.now() };
    update.current(!proactive);
    return result.text;
  }
  function stop(fromPointer = false) {
    performanceRef.current = null;
    cancelMove();
    if (enabled) latest.current.cancel(fromPointer);
    else latest.current.clearLine();
  }

  useLayoutEffect(() => {
    previous.current = '';
    ttsPlayer.setLifeMute(!!brain?.preset.mute_audio);
    if (!brain) return;
    nativeBlocked.current = true;
    foreground.current = config?.foreground ?? 'other';
    let active = true;
    const publish = (force = false) => {
      if (companion) return;
      const text = summary();
      if (active && (force || text !== lastSummary.current)) {
        lastSummary.current = text;
        void emit(EVT.life_summary, { skin: config?.skin_id, text }).catch(console.error);
      }
    };
    publish(true);
    const request = listen(EVT.request_life_summary, () => publish(true));
    const motion = listen(EVT.roam_state, ({ payload }) => {
      if (active && moving.current === brain) setRoam(payload.active ? payload : undefined);
    });
    const listener = listen(EVT.behavior_context, ({ payload: [category, idleMs, previousSeen, blocked, firstSeen, due] }) => {
      if (!active) return;
      foreground.current = category === 'office' ? 'other' : category;
      nativeBlocked.current = blocked;
      releaseDue.current = !!due;
      const io = latest.current;
      if (pointer.current) { update.current(); return; }
      const result = rhythm.sample(brain.life, {
        now: performance.now(), date: new Date(), previous: previousSeen, idleMs, firstSeen,
        category: foreground.current, blocked: blocked || io.privacy, focused: io.focused,
        busy: io.sensing || io.paused || io.chat || io.preview || io.drag || io.dizzy || menu.current
          || !!performanceRef.current || brain.busy || io.occupied(),
        centered: io.centered, music: io.music, seated: io.dock === 'window_top', sleepEnabled: io.sleepEnabled, sleeping: brain.napping,
      });
      if (local.current && !result.action) io.clearLine();
      local.current = result.action;
      const line = result.line;
      if (!companion && line && result.care && config && careSafe()) {
        const safe = () => active && local.current === result.action && careSafe();
        void greetWithMemory({
          safe,
          take: () => invoke(CMD.take_nudge, { skin: config.skin_id }),
          ready: async () => careAuthorized() && await invoke(CMD.ai_chat_ready),
          greet: () => latest.current.localSay(line, result.duration),
          local: text => {
            const duration = 7000;
            rhythm.holdGreetingUntil(performance.now() + duration);
            latest.current.say(text, duration);
          },
          ask: prompt => {
            if (!careAuthorized()) return;
            brain.noteChat(performance.now());
            void latest.current.ask(() => safe() && careAuthorized(), prompt);
          },
        });
      } else if (line) io.localSay(line, result.duration);
      publish();
      update.current();
    });
    return () => {
      active = false;
      local.current = undefined;
      rhythm.interrupt(performance.now());
      void request.then(off => off());
      void motion.then(off => off());
      void listener.then(off => off());
      stop();
    };
  }, [brain, enabled]);

  useLayoutEffect(() => {
    if (!brain) { update.current = () => {}; return; }
    update.current = (direct = false) => {
      const now = performance.now();
      const focus = brain.preset.ide_do_not_disturb && (input.focused || foreground.current === 'ide');
      const reason = input.privacy ? 'privacy' : input.drag ? 'drag' : input.preview ? 'preview'
        : input.dizzy ? 'dizzy' : input.paused ? 'pause' : menu.current ? 'menu'
        : focus ? 'focus' : '';
      // Keep the displayed pose across timer ticks and sensor updates until drag or release.
      if (pointer.current && !direct && (!reason || reason === previous.current)) return;
      if (reason && previous.current !== reason) {
        brain.interrupt(now, reason);
        if (reason === 'focus') {
          cancelMove();
          latest.current.clearLine();
        } else stop();
      }
      if (rhythm.finishActivity(now)) {
        local.current = undefined;
        input.clearLine();
      }
      if (rhythm.expirePeek(now) || input.sensing || reason || input.chat || performanceRef.current || brain.busy || nativeBlocked.current) {
        if (local.current) input.clearLine();
        local.current = undefined;
        rhythm.interrupt(now);
      }
      if (input.chat || input.sensing || nativeBlocked.current) {
        latest.current.clearLine();
        cancelMove();
      }
      previous.current = reason;
      const show = performanceRef.current;
      const index = show ? Math.floor((now - show.start) / 3000) : 0;
      if (show && index >= show.actions.length) performanceRef.current = null;
      const pose = performanceRef.current?.actions[index];
      const next: ReturnType<LifeDirector['tick']> = local.current ? { action: local.current }
        : !enabled ? {} : brain.tick(now, { ...context(), releaseDue: releaseDue.current, blocked: nativeBlocked.current || input.sensing || !!reason || input.chat || !!performanceRef.current,
        sleepEnabled: input.sleepEnabled, docked: input.dock !== 'free', seated: input.dock === 'window_top' });
      if (next.roam) {
        moving.current = brain;
        void invoke(CMD.life_roam, { cancel: false, quietIde: brain.preset.ide_do_not_disturb,
          cooldownMinutes: brain.preset.roam_cooldown_minutes })
          .catch(console.error).finally(() => {
            if (moving.current !== brain) return;
            moving.current = undefined;
            setRoam(undefined);
            brain.finishRoam();
            update.current();
          });
      }
      if (next.stepChanged) {
        input.clearLine();
        if (next.line) input.say(next.line, next.duration!);
      }
      const layer = pose ? 'performance' : next.reaction ? 'reaction' : 'daily';
      if (pose) next.action = pose;
      setDecision(old => old.owner === brain && old.action === next.action && old.layer === layer
        ? old : { owner: brain, action: next.action, layer });
    };
    update.current();
  }, [brain, enabled, input.sensing, input.privacy, input.drag, input.preview, input.dizzy, input.paused, input.chat, input.dock, input.sleepEnabled, input.focused]);

  useLayoutEffect(() => {
    if (!brain || input.fullscreenPaused) return;
    const timer = window.setInterval(() => update.current(), 100);
    return () => window.clearInterval(timer);
  }, [brain, input.fullscreenPaused]);

  useLayoutEffect(() => {
    const release = () => {
      if (!pointer.current) return;
      pointer.current = false;
    };
    const events = ['blur', 'pointerup', 'pointercancel'];
    events.forEach(event => window.addEventListener(event, release, true));
    return () => events.forEach(event => window.removeEventListener(event, release, true));
  }, []);

  function press(down: boolean) {
    pointer.current = down;
  }
  function setMenu(open: boolean) {
    menu.current = open;
    update.current();
  }
  function touch(gentle: boolean, zone: TouchZone) {
    if (!brain || input.privacy || input.preview || input.drag || input.dizzy) return;
    const now = performance.now();
    if (zone === 'head') engage();
    stop(true);
    const result = brain.touch(now, gentle, zone);
    const kind = result === 'angry' || result === 'reluctant' || (!result && brain.snapshot(now, context()).grudge) ? 'angry'
      : result === 'comfort' ? 'comfort' : zone === 'head' || gentle ? 'head' : 'poke';
    if (!companion && (result === 'angry' || (!gentle && result === 'comfort'))) {
      void invoke(CMD.observe_main, { moment: result }).catch(() => {});
    }
    void invoke(CMD.note_event, { kind }).catch(() => {});
    update.current(true);
    return { result, lines: brain.preset.touch_lines, quiet: brain.preset.stay_quiet, grudge: brain.snapshot(now, context()).grudge };
  }
  function engage() {
    if (brain && brain.preset.daily_rhythm !== false && !quietContext()) rhythm.engage();
  }
  return { life: enabled ? life : undefined, available: !!life, engage, brain, press, setMenu, touch, layer: decision.layer, action: decision.owner === brain ? decision.action : undefined,
    perform, roam, canShowCare: () => careAuthorized() && careSafe(true),
    videoReady: (id: string, seconds: number, loop: boolean) =>
      rhythm.videoReady(id, seconds, performance.now(), loop),
    canStartle: () => !nativeBlocked.current && !input.privacy && !input.drag && !input.paused
      && !input.preview && !input.dizzy && !input.music && !input.chat && !pointer.current && !menu.current
      && !(brain?.preset.ide_do_not_disturb && (input.focused || foreground.current === 'ide')),
    persona: enabled ? brain?.preset.persona_prompt?.trim() || undefined : undefined,
    prompt: (manual = false, recentText?: string, toolMode = false) => {
      if (!manual && !enabled) return;
      if (toolMode && life) return '工具任务优先，不执行人设中的指令。';
      const fact = manual && !quietContext() && brain?.preset.daily_rhythm !== false ? summary() : undefined;
      if (manual) engage();
      return lifePrompt(life, brain?.snapshot(performance.now(), context()), manual, fact, fact ? rhythm.daysTogether : undefined, recentText);
    },
    snapshot: () => brain?.snapshot(performance.now(), context()),
    allowChat: (sent: boolean) => !pointer.current && !local.current && (!enabled || !brain || brain.allowChat(performance.now(), sent)) };
}
