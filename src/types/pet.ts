export type PetStateKey =
  | 'idle_stand'
  | 'idle_stand_blink'
  | 'music_groove'
  | 'type_left'
  | 'type_right'
  | 'drag_lifted'
  | 'privacy_cover'
  | 'touch_happy'
  | 'touch_warn'
  | 'touch_angry'
  | 'wave_hello_hd'
  | 'wave_hello'
  | 'walk_step'
  | 'dock_sit'
  | 'sit_phone'
  | 'sit_game'
  | 'eat_rice'
  | 'cook_overload'
  | 'work_notebook'
  | 'thinking'
  | 'open_arms'
  | 'proud_hips'
  | 'sad_cry'
  | 'idle_yawn'
  | 'sleepy_yawn'
  | 'wake_pillow'
  | 'mouse_shock'
  | 'state_overload'
  | 'dizzy_overload'
  | 'star_eyes'
  | 'sweet_reject'
  | 'dock_peek_left'
  | 'edge_peek'
  | 'hold_face_star'
  | 'recite_poem'
  | 'pose_catloaf_lie'
  | 'pose_edge_peek'
  | 'pose_drink_boba'
  | 'pose_work_laptop'
  | 'pose_sleep_hug_tail'
  | 'pose_music_chill'
  | 'pose_music_drums'
  | 'pose_angry_tantrum'
  | 'pose_angry_hiss';

export type ActionPoseKey =
  | 'pose_catloaf_lie'
  | 'pose_edge_peek'
  | 'pose_drink_boba'
  | 'pose_work_laptop'
  | 'pose_sleep_hug_tail'
  | 'pose_music_chill'
  | 'pose_music_drums'
  | 'pose_angry_tantrum'
  | 'pose_angry_hiss';

export type StageAssetKind = 'video' | 'static';

export interface StageAssetDescriptor {
  loop?: boolean;
  kind: StageAssetKind;
  key: string;
  src: string;
  hitMaskSrc: string;
}

export type IdleTier = 'active' | 'rest' | 'deep_sleep';

export type MusicMode = 'auto' | 'chill_only' | 'off';
export type MusicBadgeMode = 'hover' | 'always' | 'hidden';
export type PokeTolerance = 'gentle' | 'standard' | 'feisty';

export type SvgMood = 'idle' | 'lifted' | 'happy' | 'angry';

export type DockMode = 'free' | 'taskbar' | 'edge_left' | 'edge_right' | 'window_top';

export type BubbleTone = 'happy' | 'angry' | 'poke' | 'privacy' | 'system' | 'sleep';

export interface BubbleMessage {
  offline?: boolean;
  watchId?: string;
  id: number;
  text: string;
  tone: BubbleTone;
  isAi?: boolean;
  isThinking?: boolean;
  isStreaming?: boolean;
  imageActionsPath?: string;
  // 保护标记：AI 回复、翻译/解读、拖图工具、闹钟提醒开启期间严禁被摸头闲聊顶掉
  protected?: boolean;
}

export interface Appearance {
  hubTheme?: import('../features/hub/hubTheme').HubTheme;
  cursorOverride?: import('../features/skin/skinTypes').CursorOverride;
  bubbleScale?: number;
  showChatButton?: boolean;
}

export interface InitialStatePayload extends Appearance {
  stage: StageOptions; watchEnabled: boolean; alarmReportEnabled: boolean; captureEnabled: boolean; shortcutSnip: string; shortcutHide: string;
  playbackPaused: boolean;
  ghostMode: boolean;
  logicalSize: number;
  privacyMode: boolean;
  gravityEnabled: boolean;
  doubleCopyEnabled: boolean;
  musicDanceEnabled: boolean;
  ttsEnabled: boolean;
  ttsSpeed: number;
  ttsVolume: number;
  ttsMuteWhenMusic: boolean;
  autoChatEnabled: boolean;
  mouseFollowEnabled: boolean;
  hideOnFullscreen: boolean;
  musicMode: MusicMode;
  drumBpmThreshold: number;
  musicEntryDelaySecs: number;
  motionIntensity: number;
  globalScale: number;
  showHwCapsule: boolean;
  musicBadgeMode: MusicBadgeMode;
  idleRestMins: number;
  idleSleepMins: number;
  lateNightSleepEnabled: boolean;
  ideFocusEnabled: boolean;
  ideFocusDelaySecs: number;
  pokeTolerance: PokeTolerance;
  ambientVfxEnabled: boolean;
  dockMode: DockMode;
  cpu: number;
  ram: number;
}

export interface ScreenWatchConfig {
  enabled: boolean;
  mode: 'companion' | 'caster';
  intervalSecs: number;
  casterGapSecs: number;
  casterStylePrompt: string;
  dualFrameDiff: boolean;
  visionProfileId: string | null;
  commentaryTtsProfileId: string | null;
  casterIgnoreMusicMute: boolean;
  allowlistKeywords: string[];
  privacyOcrGuard: boolean;
  shortcutWatch: string;
}
export interface SttConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  language: string;
  shortcutPtt: string;
  autoSend: boolean;
}

export interface AppConfig extends Appearance {
  bridge: { enabled: boolean; port: number };
  stt: SttConfig;
  stage: StageOptions;
  captureEnabled: boolean;
  alarmReportEnabled: boolean;
  screenWatch: ScreenWatchConfig;
  activeSkinId: string;
  useSkinVoice: boolean;
  logicalSize: number;
  windowX: number | null;
  windowY: number | null;
  dockMode: DockMode;
  gravityEnabled: boolean;
  doubleCopyEnabled: boolean;
  musicDanceEnabled: boolean;
  ttsEnabled: boolean;
  ttsRate: number;
  ttsSpeed: number;
  ttsVolume: number;
  ttsMuteWhenMusic: boolean;
  autoChatEnabled: boolean;
  mouseFollowEnabled: boolean;
  hideOnFullscreen: boolean;
  musicMode: MusicMode;
  drumBpmThreshold: number;
  musicEntryDelaySecs: number;
  motionIntensity: number;
  globalScale: number;
  showHwCapsule: boolean;
  musicBadgeMode: MusicBadgeMode;
  idleRestMins: number;
  idleSleepMins: number;
  lateNightSleepEnabled: boolean;
  ideFocusEnabled: boolean;
  ideFocusDelaySecs: number;
  pokeTolerance: PokeTolerance;
  ambientVfxEnabled: boolean;
  ttsProfiles: Profiles<TtsProfile>;
  shortcutChat: string;
  shortcutSnip: string;
  shortcutPrivacy: string;
  shortcutGhost: string;
  shortcutHide: string;
  privacyKeywords: string[];
}

export interface Profiles<T> {
  active: string;
  bindings: Record<string,string>;
  items: T[];
}

export interface Connection {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
}
export interface AiProfile extends Connection { isVisionModel: boolean }
export interface TtsProfile extends Connection {
  driver: 'web_speech' | 'openai_compat' | 'siliconflow' | 'custom_http';
  voice: string;
  method: string;
  extra: string;
}
export interface AiConfig {
  profiles: Profiles<AiProfile>;
  customPersona: string;
}

export interface MemoryItem {
  id: string;
  content: string;
  createdAt: number;
  pinned?: boolean;
}

export interface ReminderItem {
  id: string;
  text: string;
  triggerAtUnix: number;
  createdAtUnix: number;
}

export interface ShelfItem {
  id: string;
  kind: 'file' | 'text' | string;
  title: string;
  content: string;
  createdAt: number;
}

export interface ClipboardEntry {
  id: number;
  text: string;
  timeMs: number;
}

export interface AudioBeatPayload {
  isPlaying: boolean;
  rawActive?: boolean;
  rmsEnergy: number;
  highEnergy: number;
  beatDensityBpm: number;
  bpm?: number;
  intensityTier: 'chill' | 'rock';
  grooveConfidence?: number;
  percussiveRatio?: number;
}

export interface MediaInfoPayload {
  title: string;
  artist: string;
  isPlaying: boolean;
}

export interface SnipResultPayload {
  mode: 'ocr' | 'vision' | string;
  text: string;
  imageDataUrl: string | null;
}

export interface CustomVoiceItem {
  model: string;
  customName: string;
  text: string;
  uri: string;
}

export interface ChitchatContextPayload {
  timePeriod: string;
  windowCategory: string;
  randomMemories: string[];
}

export interface CursorFollowPayload {
  nx: number;
  ny: number;
  active: boolean;
}

export interface AiStreamChunkPayload {
  requestId: string;
  text: string;
}

export interface AiStreamDonePayload {
  requestId: string;
  fullText: string;
  mood: string | null;
  savedMemories: string[];
  createdReminder: string | null;
}

export interface DailyStatsPayload {
  pomodoroCount: number;
  codingMins: number;
  slackingMins: number;
  cpu: number;
  ram: number;
}

export interface PrivacyModePayload {
  active: boolean;
  manual: boolean;
  autoWindow: boolean;
}

export interface KeyPulsePayload {
  totalKeys: number;
}

export interface HardwareStatsPayload {
  cpu: number;
  ram: number;
  overloaded: boolean;
  reason: 'cpu' | 'ram' | null;
  alertTriggered: boolean;
}

export interface PomodoroTickPayload {
  paused?: boolean;
  active: boolean;
  remainingSecs: number;
}

export interface DragUpdatePayload {
  dragging: boolean;
  logicalDx: number;
  logicalDy: number;
}

export interface DroppedFileInfo {
  kind: 'image' | 'code' | 'other';
  name: string;
  sizeText: string;
  width?: number;
  height?: number;
  lines?: number;
  chars?: number;
}

export type DialogueCategory =
  | 'startup_greeting'
  | 'touch_head'
  | 'touch_special'
  | 'touch_angry'
  | 'poke_body'
  | 'privacy_on'
  | 'combo_milestone'
  | 'cpu_high'
  | 'ram_high'
  | 'slacking_caught'
  | 'coding_cheer'
  | 'meal_time'
  | 'late_night'
  | 'wake_up'
  | 'agy_thinking'
  | 'agy_coding'
  | 'agy_running'
  | 'agy_done'
  | 'agy_error'
  | 'edge_peek'
  | 'pomodoro_start'
  | 'pomodoro_done'
  | 'feed_hover'
  | 'feed_drop'
  | 'sedentary_care'
  | 'pet_rub'
  | 'dizzy_shake'
  | 'reminder_set'
  | 'shelf_saved'
  | 'touch_poke_warn'
  | 'touch_soothe'
  | 'idle_peek'
  | 'work_companion';

export type LifeEvent = 'morning' | 'afternoon' | 'evening' | 'night' | 'late' | 'back'
  | 'peek_caught' | 'startle' | 'missed' | 'stretch' | 'rest' | 'media' | 'game';
export type DialogueBook = Record<DialogueCategory, string[]> & Partial<Record<`pose_touch:${string}` | `life_${LifeEvent}`, string[]>>;

export interface StageOptions { alwaysOnTop:boolean; theatreVoice:boolean; rhythm:boolean; watch:boolean; capture:boolean; alarm:boolean }
