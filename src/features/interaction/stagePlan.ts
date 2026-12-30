import type { DockMode, IdleTier, PetStateKey } from '../../types/pet';
import type { Action } from './lifeDirector';

type Senses = {
  dockMode: DockMode; audioPlaying: boolean; audioTier: 'chill' | 'rock';
  hardwareOverloaded: boolean; workFocused: boolean; idleTier: IdleTier; isSleepy: boolean;
};

export function sensedPose(s: Senses): PetStateKey | undefined {
  if (s.dockMode === 'edge_left' || s.dockMode === 'edge_right') return 'edge_peek';
  if (s.dockMode === 'taskbar') return 'pose_edge_peek';
  if (s.audioPlaying) return s.audioTier === 'rock' ? 'pose_music_drums' : 'pose_music_chill';
  if (s.hardwareOverloaded) return 'dizzy_overload';
  if (s.workFocused) return 'pose_work_laptop';
  if (s.idleTier === 'deep_sleep' || s.isSleepy) return 'pose_sleep_hug_tail';
}

type Input = {
  isDragging: boolean; isDizzy: boolean; privacyActive: boolean; isFeedHovering: boolean;
  isAiThinking: boolean; aiMoodSprite: PetStateKey | null; dockMode: DockMode;
};

// Manual preview is resolved separately because its key belongs to the skin.
export function stagePlan(s: Input, timed: PetStateKey | undefined,
  fast: { action?: Action; layer?: 'performance' | 'reaction' | 'daily' },
  sensed?: PetStateKey): { state?: PetStateKey; action?: Action } {
  if (s.isDragging) return { state: 'drag_lifted' };
  if (s.isDizzy) return { state: 'dizzy_overload' };
  if (s.privacyActive) return { state: 'privacy_cover' };
  if (timed) return { state: timed };
  if (s.isFeedHovering) return { state: 'touch_happy' };
  if (s.isAiThinking) return { state: 'thinking' };
  if (fast.action && (fast.layer === 'performance' || fast.layer === 'reaction')) return { action: fast.action };
  if (s.aiMoodSprite) return { state: s.aiMoodSprite };
  if (sensed) return { state: sensed };
  if (s.dockMode === 'window_top') return { state: 'dock_sit' };
  return fast.action ? { action: fast.action } : {};
}
