import { windowLabel } from './windows';
import { eventTarget } from './actorRouting';
import type * as Pet from '../types/pet';
import { listen as subscribe, type EventCallback, type Options } from '@tauri-apps/api/event';
export { emit } from '@tauri-apps/api/event';

export type PttEvent =
  | { phase: 'recording'; level?: number; ms?: number }
  | { phase: 'transcribing' | 'cancelled' }
  | { phase: 'error'; message: string }
  | { phase: 'done'; text: string; autoSend: boolean };

export const EVT = {
  ensemble_line: 'ensemble-line',
  theatre_stop: 'theatre-stop',
  theatre_audio: 'theatre-audio',
  actors_changed: 'actors-changed',
  bridge_lease: 'bridge-lease',
  bridge_voice: 'bridge-voice',
  bridge_perform: 'bridge-perform',
  bridge_cancel: 'bridge-cancel',
  ptt_state: 'ptt-state',
  watch_cancel: 'watch-cancel',
  watch_line: 'watch-line',
  watch_notice: 'watch-notice',
  watch_stopped: 'watch-stopped',
  ai_mood_changed: 'ai-mood-changed',
  ai_stream_chunk: 'ai-stream-chunk',
  ai_stream_done: 'ai-stream-done',
  behavior_context: 'behavior-context',
  audio_startle: 'audio-startle',
  roam_state: 'roam-state',
  audio_beat: 'audio-beat',
  chat_history_cleared: 'chat-history-cleared',
  chat_bar_changed: 'chat-bar-changed',
  dock_mode_changed: 'dock-mode-changed',
  double_copy_detected: 'double-copy-detected',
  drag_ended: 'drag-ended',
  force_resync_mask: 'force-resync-mask',
  fullscreen_paused: 'fullscreen-paused',
  ghost_mode_changed: 'ghost-mode-changed',
  gravity_landed: 'gravity-landed',
  hardware_stats: 'hardware-stats',
  hot_reload_assets: 'hot-reload-assets',
  hover_state: 'hover-state',
  idle_sleep_state: 'idle-sleep-state',
  idle_tier_changed: 'idle-tier-changed',
  memories_updated: 'memories-updated',
  menu_chitchat: 'menu-chitchat',
  menu_pet_cat: 'menu-pet-cat',
  orb_positions_reset: 'orb-positions-reset',
  pomodoro_finished: 'pomodoro-finished',
  pomodoro_started: 'pomodoro-started',
  pomodoro_tick: 'pomodoro-tick',
  privacy_mode_changed: 'privacy-mode-changed',
  reminder_fired: 'reminder-fired',
  reminders_updated: 'reminders-updated',
  sedentary_reminder: 'sedentary-reminder',
  hub_alarm: 'hub-alarm',
  settings_updated: 'settings-updated',
  size_changed: 'size-changed',
  life_summary: 'life-summary',
  request_life_summary: 'request-life-summary',
  life_changed: 'life-changed',
  skin_changed: 'skin-changed',
  slacking_caught: 'slacking-caught',
  snip_cancelled: 'snip-cancelled',
  snip_result: 'snip-result',
  snip_started: 'snip-started',
  tray_set_state: 'tray-set-state',
  tts_stop: 'tts-stop',
  work_companion_cheer: 'work-companion-cheer',
  work_focus_state: 'work-focus-state',
} as const;

interface EventPayloads {
  [EVT.ensemble_line]: { greeting?: boolean | null; observer?: boolean; id?:string; pose?:string; left?:boolean; text:string; ms:number };
  [EVT.theatre_stop]: string;
  [EVT.theatre_audio]: { id:string; index:number; text:string; voice:string };
  [EVT.bridge_lease]: boolean;
  [EVT.bridge_voice]: { id: string; text?: string; ms: number };
  [EVT.bridge_perform]: { actor: string; skin: string; ms: number; pose?: string;
    text?: string; tone?: Pet.BubbleTone; speak?: boolean };
  [EVT.ptt_state]: PttEvent;
  [EVT.life_summary]: { skin: string; text: string };
  [EVT.life_changed]: void;
  [EVT.watch_notice]: string;
  [EVT.watch_line]: {id:string;text:string;mood:string;caster:boolean;ignoreMusic:boolean;profile:string|null;done:boolean};
  [EVT.behavior_context]: [import('../features/interaction/behaviorDirector').Foreground, number, number, boolean, number?, boolean?];
  [EVT.audio_startle]: null;
  [EVT.roam_state]: { active: boolean; mode: 'walk' | 'perch' | 'pause'; facingLeft: boolean };
  [EVT.ai_mood_changed]: string;
  [EVT.ai_stream_chunk]: Pet.AiStreamChunkPayload;
  [EVT.ai_stream_done]: Pet.AiStreamDonePayload;
  [EVT.audio_beat]: Pet.AudioBeatPayload;
  [EVT.chat_bar_changed]: boolean;
  [EVT.dock_mode_changed]: Pet.DockMode;
  [EVT.double_copy_detected]: { text: string };
  [EVT.fullscreen_paused]: boolean;
  [EVT.ghost_mode_changed]: boolean;
  [EVT.hardware_stats]: Pet.HardwareStatsPayload;
  [EVT.hot_reload_assets]: number;
  [EVT.hover_state]: boolean;
  [EVT.idle_sleep_state]: boolean;
  [EVT.idle_tier_changed]: Pet.IdleTier;
  [EVT.pomodoro_tick]: Pet.PomodoroTickPayload;
  [EVT.privacy_mode_changed]: Pet.PrivacyModePayload;
  [EVT.reminder_fired]: { id: string; text: string };
  [EVT.size_changed]: number;
  [EVT.snip_result]: Pet.SnipResultPayload;
  [EVT.tray_set_state]: string;
  [EVT.work_focus_state]: boolean;
}

export type EventName = typeof EVT[keyof typeof EVT];
export type Payload<K extends EventName> = K extends keyof EventPayloads ? EventPayloads[K] : void;

export function listen<K extends EventName>(event: K, handler: EventCallback<Payload<K>>, options?: Options) {
  const target = eventTarget(windowLabel(), event);
  if (!target) return Promise.resolve(() => {});
  return subscribe<Payload<K>>(event, handler, { ...options, target });
}
