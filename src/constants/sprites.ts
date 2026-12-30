import type { ActionPoseKey, PetStateKey, SvgMood } from '../types/pet';

/** 共享几何基准常量 */
export const SPRITE_CANVAS_SIZE = 600;
export const FOOT_BASELINE_Y = 553;
export const FOOT_BASELINE_RATIO = FOOT_BASELINE_Y / SPRITE_CANVAS_SIZE; // ~0.9217

/** 单张静态精灵视觉缩放与偏移微调（video 资产默认 scale=1.0, offsetY=0） */
export interface SpriteCalibration {
  scale?: number;
  offsetY?: number;
}

export const SPRITE_CALIBRATION: Partial<Record<PetStateKey, SpriteCalibration>> = {
  touch_warn: { scale: 0.95, offsetY: 0 },
  drag_lifted: { scale: 0.93, offsetY: -4 },
  dock_sit: { scale: 0.95, offsetY: 10 },
  sit_phone: { scale: 0.95, offsetY: 10 },
  sit_game: { scale: 0.95, offsetY: 10 },
  edge_peek: { scale: 0.95, offsetY: 0 },
  dock_peek_left: { scale: 0.95, offsetY: 0 },
  work_notebook: { scale: 0.95, offsetY: 0 },
  recite_poem: { scale: 0.95, offsetY: 0 },
  sleepy_yawn: { scale: 0.95, offsetY: 0 },
  idle_yawn: { scale: 0.95, offsetY: 0 },
  wake_pillow: { scale: 0.95, offsetY: 0 },
  privacy_cover: { scale: 0.88, offsetY: 0 },
  dizzy_overload: { scale: 0.95, offsetY: 0 },
  state_overload: { scale: 0.95, offsetY: 0 },
  cook_overload: { scale: 0.95, offsetY: 0 },
  sad_cry: { scale: 0.95, offsetY: 0 },
  mouse_shock: { scale: 0.95, offsetY: 0 },
  proud_hips: { scale: 0.95, offsetY: 0 },
  sweet_reject: { scale: 0.95, offsetY: 0 },
};

/** 随桌宠尺寸动态计算的顶部气泡安全区高度（至少 124px，确保带按钮高气泡绝不削顶） */
export function getTopSafeAreaPx(petSize: number): number {
  return Math.max(124, Math.round(petSize * 0.36));
}

/** 随桌宠尺寸动态等比缩放 UI 元素（气泡 / 复制关闭钮 / 音乐小徽章 / 切歌框） */
export function getUiScale(petSize: number): number {
  return Math.max(0.85, Math.min(1.48, petSize / 260));
}

/** 随桌宠尺寸动态计算的单行胶囊聊天条高度（严格对齐 Rust chat_bar_height_for） */
export function getChatBarHeightPx(petSize: number): number {
  return Math.round(64 * getUiScale(petSize));
}

const STATE_KEYS = new Set<string>([
  'idle_stand',
  'idle_stand_blink',
  'walk_step',
  'touch_happy',
  'wave_hello_hd',
  'wave_hello',
  'eat_rice',
  'open_arms',
  'star_eyes',
  'hold_face_star',
  'pose_catloaf_lie',
  'pose_sleep_hug_tail',
  'pose_drink_boba',
  'pose_work_laptop',
  'type_left',
  'type_right',
  'pose_music_chill',
  'music_groove',
  'pose_music_drums',
  'pose_edge_peek',
  'pose_angry_tantrum',
  'pose_angry_hiss',
  'touch_angry',
  'drag_lifted',
  'dizzy_overload',
  'state_overload',
  'cook_overload',
  'sad_cry',
  'mouse_shock',
  'edge_peek',
  'dock_peek_left',
  'privacy_cover',
  'touch_warn',
  'proud_hips',
  'sweet_reject',
  'dock_sit',
  'sit_phone',
  'sit_game',
  'work_notebook',
  'recite_poem',
  'sleepy_yawn',
  'idle_yawn',
  'wake_pillow',
]);

/** 兼容校验：判断字符串是否为合法 PetStateKey */
export function isValidPetStateKey(key: string): key is PetStateKey {
  return STATE_KEYS.has(key);
}

/** 动作姿态键集合（用于热区与交互锁定判断） */
export const ACTION_POSE_KEYS = new Set<ActionPoseKey>([
  'pose_catloaf_lie',
  'pose_edge_peek',
  'pose_drink_boba',
  'pose_work_laptop',
  'pose_sleep_hug_tail',
  'pose_music_chill',
  'pose_music_drums',
  'pose_angry_tantrum',
  'pose_angry_hiss',
]);

export function isActionPoseKey(key: PetStateKey): key is ActionPoseKey {
  return ACTION_POSE_KEYS.has(key as ActionPoseKey);
}

/** 轻量姿态布局元信息（供气泡定位与矮姿态点击热区自适应使用，彻底替代 poses_meta.json） */
export interface PoseLayoutMeta {
  contentBBox: [number, number, number, number];
  headZoneY: number;
  tailZone?: [number, number, number, number];
}

const POSE_LAYOUT_META: Partial<Record<ActionPoseKey, PoseLayoutMeta>> = {
  pose_catloaf_lie: { contentBBox: [0.16, 0.36, 0.84, 0.92], headZoneY: 0.62 },
  pose_sleep_hug_tail: { contentBBox: [0.14, 0.4, 0.86, 0.92], headZoneY: 0.66 },
  pose_edge_peek: { contentBBox: [0.18, 0.38, 0.82, 0.96], headZoneY: 0.72 },
  pose_music_drums: { contentBBox: [0.1, 0.14, 0.9, 0.94], headZoneY: 0.48 },
};

export function getPoseMetaSync(pose: string): PoseLayoutMeta | null {
  return POSE_LAYOUT_META[pose as ActionPoseKey] ?? null;
}

/** 需贴画布左边缘对齐的精灵键集合 */
export const LEFT_ALIGNED_KEYS = new Set<PetStateKey>(['dock_peek_left', 'edge_peek']);

/** 当完全无可用素材时，将逻辑状态映射到内置 SVG 的 4 种表情 */
export function resolveSvgMood(state: PetStateKey): SvgMood {
  if (state === 'drag_lifted' || state === 'mouse_shock') return 'lifted';
  if (
    state === 'touch_angry' ||
    state === 'touch_warn' ||
    state === 'pose_angry_tantrum' ||
    state === 'pose_angry_hiss' ||
    state === 'state_overload' ||
    state === 'cook_overload' ||
    state === 'dizzy_overload'
  ) {
    return 'angry';
  }
  if (
    state === 'touch_happy' ||
    state === 'hold_face_star' ||
    state === 'star_eyes' ||
    state === 'wave_hello_hd' ||
    state === 'open_arms' ||
    state === 'proud_hips' ||
    state === 'recite_poem'
  ) {
    return 'happy';
  }
  return 'idle';
}
