import type * as Pet from '../types/pet';
import type { EffectiveLife, Life, Overrides } from '../features/interaction/lifeDirector';
import type { SkinPack } from '../features/skin/skinTypes';
import { invoke as call } from '@tauri-apps/api/core';

export type LoopNote = { text: string; topic: string; expires_at: number };
export type Episode = { text: string; mood: string; keywords: string[] };
export interface Notebook {
  skin: string;
  mind: { about_user: string; our_bond: string; open_loops: LoopNote[] };
  cards: (Episode & { id: string; pinned: boolean; at: number })[];
}
export type NoteEdit = { kind: 'read' | 'reflect' } | { kind: 'about' | 'bond'; text: string }
  | { kind: 'loops'; items: LoopNote[] } | { kind: 'add'; card: Episode }
  | { kind: 'pin' | 'delete'; id: string };

export const CMD = {
  bridge_leased: 'bridge_leased',
  bridge_status: 'bridge_status',
  reset_bridge_token: 'reset_bridge_token',
  take_nudge: 'take_nudge',
  notebook: 'notebook',
  observe_main: 'observe_main',
  note_event: 'note_event',
  offline_turn: 'offline_turn',
  watch_peek_once: 'watch_peek_once',
  toggle_watch_current_window: 'toggle_watch_current_window',
  get_screen_watch_status: 'get_screen_watch_status',
  watch_finished: 'watch_finished',
  add_memory: 'add_memory',
  add_reminder_manual: 'add_reminder_manual',
  add_shelf_item: 'add_shelf_item',
  ai_chat_ready: 'ai_chat_ready',
  ai_chat_stream: 'ai_chat_stream',
  batch_delete_memories: 'batch_delete_memories',
  begin_drag: 'begin_drag',
  cancel_screen_snip: 'cancel_screen_snip',
  clear_chat_history: 'clear_chat_history',
  clear_shelf: 'clear_shelf',
  clear_tts_cache: 'clear_tts_cache',
  clear_unpinned_memories: 'clear_unpinned_memories',
  complete_screen_snip: 'complete_screen_snip',
  compress_image_file: 'compress_image_file',
  dedup_memories_with_ai: 'dedup_memories_with_ai',
  delete_custom_voice: 'delete_custom_voice',
  delete_memory: 'delete_memory',
  delete_reminder: 'delete_reminder',
  end_drag: 'end_drag',
  generate_daily_report: 'generate_daily_report',
  fetch_ai_models: 'fetch_ai_models',
  get_ai_config: 'get_ai_config',
  get_chitchat_context: 'get_chitchat_context',
  get_clipboard_history: 'get_clipboard_history',
  get_daily_stats: 'get_daily_stats',
  export_json_file: 'export_json_file',
  get_full_settings: 'get_full_settings',
  stop_theatre: 'stop_theatre', play_theatre: 'play_theatre', theatre_ack: 'theatre_ack',
  actor_cast: 'actor_cast', change_actor_preset: 'change_actor_preset',
  list_actors: 'list_actors',
  summon_actor: 'summon_actor',
  change_actor_skin: 'change_actor_skin',
  dismiss_actor: 'dismiss_actor',
  hide_actors: 'hide_actors',
  get_initial_state: 'get_initial_state',
  get_media_info: 'get_media_info',
  get_memories: 'get_memories',
  get_reminders: 'get_reminders',
  get_shelf_items: 'get_shelf_items',
  get_life: 'get_life',
  save_life_overrides: 'save_life_overrides',
  reset_life_overrides: 'reset_life_overrides',
  ptt_start: 'ptt_start',
  ptt_stop_and_transcribe: 'ptt_stop_and_transcribe',
  ptt_cancel: 'ptt_cancel',
  test_stt_ready: 'test_stt_ready',
  life_roam: 'life_roam',
  get_skin: 'get_skin',
  inspect_dropped_file: 'inspect_dropped_file',
  is_shift_pressed: 'is_shift_pressed',
  list_custom_voices: 'list_custom_voices',
  import_mochipack: 'import_mochipack',
  list_skins: 'list_skins',
  media_control: 'media_control',
  notify_user_activity: 'notify_user_activity',
  open_hub_window: 'open_hub_window',
  open_snipper_window: 'open_snipper_window',
  popup_context_menu: 'popup_context_menu',
  read_skin_mask: 'read_skin_mask',
  remove_image_solid_bg: 'remove_image_solid_bg',
  remove_shelf_item: 'remove_shelf_item',
  resize_pet_by_delta: 'resize_pet_by_delta',
  save_ai_config_cmd: 'save_ai_config_cmd',
  set_menu_layout: 'set_menu_layout',
  set_chat_bar_open: 'set_chat_bar_open',
  set_dock_mode: 'set_dock_mode',
  set_dragging: 'set_dragging',
  set_interactive_lock: 'set_interactive_lock',
  set_peek_preview_dock: 'set_peek_preview_dock',
  set_pet_size: 'set_pet_size',
  set_skin: 'set_skin',
  set_tts_speaking: 'set_tts_speaking',
  step_taskbar_walk: 'step_taskbar_walk',
  summon_to_bottom_right: 'summon_to_bottom_right',
  synthesize_speech: 'synthesize_speech',
  test_ai_connection: 'test_ai_connection',
  toggle_memory_pin: 'toggle_memory_pin',
  toggle_pomodoro: 'toggle_pomodoro',
  toggle_tts_enabled: 'toggle_tts_enabled',
  try_add_natural_reminder: 'try_add_natural_reminder',
  update_drag: 'update_drag',
  update_hit_mask: 'update_hit_mask',
  update_memory: 'update_memory',
  update_overlay_hit_rects: 'update_overlay_hit_rects',
  set_hub_theme: 'set_hub_theme',
  update_settings: 'update_settings',
  upload_custom_voice: 'upload_custom_voice',
  write_clipboard_text: 'write_clipboard_text',
} as const;

// 第一项是调用参数元组，第二项是 Rust 命令的成功返回值。
interface Contracts {
  bridge_leased: [[], boolean];
  bridge_status: [[], string | null];
  reset_bridge_token: [[], void];
  ptt_start: [[args?: { test?: Pet.SttConfig }], void];
  ptt_stop_and_transcribe: [[], void];
  ptt_cancel: [[], void];
  test_stt_ready: [[args: { cfg: Pet.SttConfig }], string];
  take_nudge: [[args: { skin: string }], string | null];
  notebook: [[args: { skin: string; edit: NoteEdit }], Notebook];
  observe_main: [[args: { moment: 'angry' | 'comfort' | 'happy' | 'feed' }], void];
  note_event: [[args: { kind: 'poke' | 'head' | 'comfort' | 'angry' | 'feed' }], void];
  offline_turn: [[args: { user: string; reply: string }], string];
  add_memory: [[args: { content: string }], Pet.MemoryItem];
  add_reminder_manual: [[args: { triggerAtUnix: number; text: string }], Pet.ReminderItem];
  add_shelf_item: [[args: { kind: string; title: string; content: string }], Pet.ShelfItem];
  ai_chat_ready: [[], boolean];
  ai_chat_stream: [[args: { toolMode?: boolean; text: string; requestId: string; imageDataUrl?: string | null; lifeContext?: string; lifePersona?: string; bufferQuiet?: boolean; saveToHistory?: boolean | null }], Pet.AiStreamDonePayload];
  batch_delete_memories: [[args: { ids: string[] }], number];
  begin_drag: [[args: { offset: [number, number] }], [number, number]];
  cancel_screen_snip: [[], void];
  clear_chat_history: [[], void];
  clear_shelf: [[], void];
  clear_tts_cache: [[], number];
  clear_unpinned_memories: [[], number];
  complete_screen_snip: [[args: { x: number; y: number; width: number; height: number }], void];
  compress_image_file: [[args: { path: string }], string];
  dedup_memories_with_ai: [[], Pet.MemoryItem[]];
  delete_custom_voice: [[args: { apiKey: string; baseUrl: string; uri: string }], void];
  delete_memory: [[args: { id: string }], void];
  delete_reminder: [[args: { id: string }], void];
  end_drag: [[], void];
  generate_daily_report: [[], string];
  get_ai_config: [[], Pet.AiConfig];
  get_chitchat_context: [[], Pet.ChitchatContextPayload];
  get_clipboard_history: [[], Pet.ClipboardEntry[]];
  get_daily_stats: [[], Pet.DailyStatsPayload];
  watch_peek_once: [[], void];
  toggle_watch_current_window: [[], void];
  get_screen_watch_status: [[], {locked:boolean;target:string;status:string;busy:boolean;enabled:boolean}];
  watch_finished: [[args:{id:string;played:boolean}], void];
  export_json_file: [[args: { name: string; data: string }], string];
  get_full_settings: [[], Pet.AppConfig];
  stop_theatre: [[],void];
  play_theatre: [[],void];
  theatre_ack: [[args:{id:string;index:number}],void];
  actor_cast: [[], CastMember[]];
  change_actor_preset: [[args: {label:string; id:string; preset:string}], void];
  list_actors: [[], [string, string][]];
  summon_actor: [[args: { id: string }], void];
  change_actor_skin: [[args: { label: string; id: string }], void];
  dismiss_actor: [[args: { label?: string }], void];
  hide_actors: [[], void];
  get_initial_state: [[], Pet.InitialStatePayload];
  get_media_info: [[], Pet.MediaInfoPayload | null];
  get_memories: [[], Pet.MemoryItem[]];
  get_reminders: [[], Pet.ReminderItem[]];
  get_shelf_items: [[], Pet.ShelfItem[]];
  get_life: [[], EffectiveLife];
  save_life_overrides: [[args: { skinId: string; overrides: Overrides | Life }], EffectiveLife];
  reset_life_overrides: [[args: { skinId: string }], EffectiveLife];
  life_roam: [[args: { cancel: boolean; quietIde: boolean; cooldownMinutes?: number }], void];
  get_skin: [[args: { id?: string | null }], SkinPack];
  inspect_dropped_file: [[args: { path: string }], Pet.DroppedFileInfo];
  is_shift_pressed: [[], boolean];
  list_custom_voices: [[args: { apiKey: string; baseUrl: string }], Pet.CustomVoiceItem[]];
  import_mochipack: [[args: { path?: string }], string | null];
  list_skins: [[], [string, string][]];
  media_control: [[args: { action: string }], boolean];
  notify_user_activity: [[], void];
  open_hub_window: [[args?: {tab?: "alarm"}], void];
  open_snipper_window: [[], void];
  popup_context_menu: [[], void];
  read_skin_mask: [[args: { id: string; pose: string }], string];
  remove_image_solid_bg: [[args: { path: string }], string];
  remove_shelf_item: [[args: { id: string }], void];
  resize_pet_by_delta: [[args: { delta: number }], void];
  save_ai_config_cmd: [[args: { cfg: Pet.AiConfig }], void];
  set_menu_layout: [[args: { open: boolean }], void];
  set_chat_bar_open: [[args: { open: boolean }], void];
  set_dock_mode: [[args: { mode: Pet.DockMode }], void];
  set_dragging: [[args: { dragging: boolean }], void];
  set_interactive_lock: [[args: { locked: boolean }], void];
  set_peek_preview_dock: [[args: { active: boolean; edge?: string }], void];
  set_pet_size: [[args: { size: number }], void];
  set_skin: [[args: { id: string }], void];
  set_tts_speaking: [[args: { speaking: boolean; bridgeOwn?: boolean }], void];
  step_taskbar_walk: [[args: { dxLogical: number }], boolean];
  summon_to_bottom_right: [[], void];
  synthesize_speech: [[args: { text: string; emotionPrompt?: string | null; profile?: Pet.TtsProfile; theatreVoice?:string; commentaryProfileId?: string | null; speed?: number | null; priority?: boolean; isPreview?: boolean }], {audio:string;mime:string} | {text:string;voice:string;speed:number}];
  fetch_ai_models: [[args: {baseUrl:string;apiKey:string}],string[]];
  test_ai_connection: [[args: { baseUrl: string; apiKey: string; model: string }], string];
  toggle_memory_pin: [[args: { id: string }], boolean];
  toggle_pomodoro: [[args?: {action: "pause" | "reset"}], boolean];
  toggle_tts_enabled: [[], boolean];
  try_add_natural_reminder: [[args: { input: string }], Pet.ReminderItem | null];
  update_drag: [[], Pet.DragUpdatePayload];
  update_hit_mask: [[args: { width: number; height: number; maskBase64: string }], void];
  update_memory: [[args: { id: string; content: string }], void];
  update_overlay_hit_rects: [[args: { rects: [number, number, number, number][] }], void];
  set_hub_theme: [[args: { theme: NonNullable<Pet.AppConfig['hubTheme']> }], void];
  update_settings: [[args: { cfg: Pet.AppConfig }], string[]];
  upload_custom_voice: [[args: { apiKey: string; baseUrl: string; model: string; customName: string; referenceText: string; audioFilePath?: string | null; audioBase64?: string | null; audioFileName?: string | null }], string];
  write_clipboard_text: [[args: { text: string }], void];
}

export function invoke<K extends keyof Contracts>(cmd: K, ...args: Contracts[K][0]) {
  return call<Contracts[K][1]>(cmd, args[0]);
}

export interface CastMember { label:string; id:string; preset:string; options:[string,string][] }
