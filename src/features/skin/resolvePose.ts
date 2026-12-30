import type { SkinManifest } from './skinTypes';

// The compatibility director needs four distinct reactions. A default-pose fallback
// or one shared warning/soothing sprite cannot express its two-step forgiveness.
export function supportsDirector(skin: SkinManifest) {
  const slots = ['touch_happy', 'touch_warn', 'touch_angry', 'proud_hips'];
  const keys = new Set(slots.map(slot => resolvePose(skin, slot, new Set(), false)));
  return !keys.has(null) && keys.size === slots.length;
}

// Map legacy scene requests to portable slots when the pack uses its own asset names.
const sceneSlots: Record<string, string> = {
  idle_happy: 'touch_happy', tail_hug_shy_sit: 'touch_warn', tantrum_sit_thump: 'touch_angry',
  tsundere_half_forgive: 'proud_hips', idle_peek: 'screen_squish_peek', sleep_cushion: 'sleep',
  think_r1: 'thinking', work_focus: 'pose_work_laptop', busy_overload: 'state_overload',
  bow_503_kneel: 'sad_cry', whip_gyro_spin: 'dizzy_overload', music_chill: 'pose_music_chill',
  big_rice_feast: 'eat_rice', float_tube_chill: 'drink_boba', happy_tail_hug: 'idle_playful',
};

export function directorPose(skin: SkinManifest, scene: string) {
  const slot = sceneSlots[scene];
  if (!slot) return scene;
  const failed = new Set<string>();
  return resolvePose(skin, scene, failed, false) ?? resolvePose(skin, slot, failed, false) ?? scene;
}

// 不依赖 WebView，可用最小皮肤独立测试缺失动作、循环引用与解码失败。
export function resolvePose(skin: SkinManifest, requested: string, failed: ReadonlySet<string>, allowDefault = true) {
  const aliases: Record<string, string> = {
    mouse_shock: 'dizzy_overload', pose_music_drums: 'music_groove', pose_music_chill: 'music_chill',
    pose_sleep_hug_tail: 'sleep', pose_work_laptop: 'thinking', wave_hello_hd: 'wave_hello',
  };
  const fallbacks = skin.fallbacks ?? {};
  const visited = new Set<string>();
  for (const start of [requested, aliases[requested], ...(allowDefault ? [fallbacks.default, skin.defaultPose] : [])]) {
    let key = start;
    while (key && !visited.has(key)) {
      visited.add(key);
      if (Object.hasOwn(skin.poses, key) && !failed.has(key)) return key;
      key = Object.hasOwn(fallbacks, key) ? fallbacks[key] : '';
    }
  }
  return null;
}

/** Resolve explicit docking slots before falling back to the pack's default. */
export function dockPose(skin: SkinManifest, mode: import('../../types/pet').DockMode, failed: ReadonlySet<string>) {
  if (mode === 'free') return null;
  const right = mode === 'edge_right';
  const slots = mode === 'window_top' ? ['window_sit', 'dock_sit', 'window_sit_kick', 'static_dock_sit']
    : mode === 'taskbar' ? ['peek_bottom', 'bottom_edge_peek', 'pose_edge_peek']
    : [...(right ? ['dock_peek_right', 'edge_peek_right',
        ...Object.keys(skin.poses).filter(k => skin.poses[k].anchor === 'right_edge')] : []),
      'dock_peek_left', 'edge_peek'];
  for (const slot of slots) {
    let key = slot;
    const seen = new Set<string>();
    while (key && !seen.has(key)) {
      seen.add(key);
      if (Object.hasOwn(skin.poses, key) && !failed.has(key)) {
        const anchor = mode === 'taskbar' ? 'bottom_edge' : mode === 'window_top' ? 'center'
          : right ? 'right_edge' : 'left_edge';
        const source = skin.poses[key].anchor;
        const flip = right && (source === 'left_edge' ||
          (source !== 'right_edge' && (slot === 'dock_peek_left' || key === 'edge_peek' || key === 'dock_peek_left')));
        return { key, anchor, flip };
      }
      key = skin.fallbacks?.[key] ?? '';
    }
  }
  return null;
}

// Encounter direction only applies to assets with an explicit side view.
export function flipEncounter(facing: 'left' | 'right' | undefined, left: boolean) {
  return facing != null && (facing === 'left') !== left;
}

// The original whale walk clip faces left. Other clips default to right.
export function flipWalk(skinId: string | undefined, key: string | null | undefined, facingLeft: boolean,
  pose?: Pick<SkinManifest['poses'][string], 'facing'>) {
  const sourceFacesLeft = pose?.facing != null ? pose.facing === 'left' : skinId === 'deepseek_whale' && key === 'walk_move';
  return facingLeft !== sourceFacesLeft;
}
