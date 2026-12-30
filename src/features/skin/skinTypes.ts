import type { DialogueBook } from '../../types/pet';

export type CursorPreset = 'default' | 'cat_paw' | 'water_bubble' | 'sparkles';
export type CursorOverride = 'skin' | CursorPreset;

export type ZoneKey = 'head' | 'belly' | 'tail' | 'special';
export type ZoneRect = [number, number, number, number];
export type Zones = Partial<Record<ZoneKey, ZoneRect | null>>;

export type Pose = {
  facing?: 'left' | 'right';
  zones?: Zones;
  loop?: boolean;
  tags?: string[];
  label?: string | null;
  category?: 'core' | 'signature' | 'easter_egg' | null;
  menuVisible?: boolean;
  anchor?: 'center' | 'left_edge' | 'right_edge' | 'bottom_edge' | null;
} & (
  | { kind?: 'video'; video: string; hitmask: string }
  | { kind: 'static'; image: string }
);

export interface SkinManifest {
  interaction?: { zones?: Zones };
  theme?: { badgeIcon?: string | null; accentColor?: string | null; cursor?: string | null; particlePreset?: string | null };
  id: string;
  name?: string;
  version?: string;
  author?: string;
  canvasSize?: [number, number];
  defaultPose: string;
  persona?: { systemPrompt: string; ttsVoiceUri: string; ttsSpeed: number };
  poses: Record<string, Pose>;
  fallbacks?: Record<string, string>;
}

export interface SkinPack {
  life?: import('../interaction/lifeDirector').EffectiveLife;
  root: string;
  manifest: SkinManifest;
  dialogues: Partial<DialogueBook> | null;
}
