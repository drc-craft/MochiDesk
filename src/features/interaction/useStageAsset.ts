import { motionAction } from './lifeRhythm';
import { resolveAction, type Life, type Action } from './lifeDirector';
import { useCallback, useState } from 'react';
import { resolveZones } from '../skin/zones';
import { dockPose, flipEncounter, flipWalk, resolvePose } from '../skin/resolvePose';
import { describe } from '../skin/skinAssets';
import type { SkinPack } from '../skin/skinTypes';
import type { ActionPoseKey, DockMode, PetStateKey, StageAssetDescriptor } from '../../types/pet';
import {
  LEFT_ALIGNED_KEYS,
  SPRITE_CALIBRATION,
  isActionPoseKey,
} from '../../constants/sprites';

const emptyFailures = new Set<string>();

// Preview keys belong to the pack and need not be engine state names.
export function useStageAsset(
  pack: SkinPack | null, revision: number, activeState: PetStateKey,
  preview: string | null, dockMode: DockMode, docking: boolean,
  life?: Life, action?: Action, roam?: { mode: 'walk' | 'pause' | 'perch'; facingLeft: boolean }, facingLeft?: boolean,
) {
  const [failed, setFailed] = useState({ revision, keys: new Set<string>() });
  const requested = preview ?? activeState;
  const failedKeys = failed.revision === revision ? failed.keys : emptyFailures;
  const perching = roam?.mode === 'perch';
  const dock = pack && (docking || perching) ? dockPose(pack.manifest, perching ? 'window_top' : dockMode, failedKeys) : null;
  const walking = roam?.mode === 'walk' && dockMode === 'free';
  const stride = walking && life ? motionAction(life, ['walk_move', 'walk_step']) : undefined;
  const directWalk = walking && pack && !stride
    ? ['walk_move', 'walk_step'].find(id => pack.manifest.poses[id] && !failedKeys.has(id)) : undefined;
  if (perching && life) action = motionAction(life, ['window_sit', 'window_sit_kick']) ?? action;
  else if (roam && life && dockMode === 'free') action = stride ?? life.reactions.idle;
  const chosen = dock || preview ? null : pack && life && action && action.intent === 'sleep' && !life.intents.sleep
    ? resolvePose(pack.manifest, 'pose_sleep_hug_tail', failedKeys)
    : pack && life && action ? resolveAction(life, action,
    id => Object.hasOwn(pack.manifest.poses, id) && !failedKeys.has(id), pack.manifest.defaultPose) : null;
  const key = directWalk ?? (chosen ? (failedKeys.has(chosen) ? null : chosen)
    : dock?.key ?? (pack && resolvePose(pack.manifest, requested, failedKeys)));
  const anchor = key ? pack?.manifest.poses[key].anchor : undefined;
  const previewAnchor = dock?.anchor ?? anchor ?? (key && key === preview
    ? key === 'edge_peek' ? 'left_edge' : 'center'
    : undefined);
  const useSvgFallback = !key;
  const stageAsset: StageAssetDescriptor = pack && key ? describe(pack, key)
    : { kind: 'static', key: 'svg', src: '', hitMaskSrc: '' };
  const semantic = (id?: string): ActionPoseKey | null => {
    if (!id) return null;
    if (isActionPoseKey(id as PetStateKey)) return id as ActionPoseKey;
    switch (id) {
      case 'bottom_edge_peek': case 'peek_bottom': return 'pose_edge_peek';
      case 'music_groove': case 'music_chill': return 'pose_music_chill';
      case 'sleep_cushion': case 'sleep': case 'sleepy_yawn': return 'pose_sleep_hug_tail';
      case 'tantrum_sit_thump': case 'tsundere_half_forgive':
      case 'bubble_blow_sit': case 'squat_whale_spout':
      case 'catloaf_calm': case 'catloaf_playful': case 'tail_hug_shy_sit': return 'pose_catloaf_lie';
      case 'think_r1': case 'thinking':
      case 'work_notebook': case 'work_typing': return 'pose_work_laptop';
      case 'drink_boba': case 'snack_drink': return 'pose_drink_boba';
      default: return null;
    }
  };
  const activeActionPose = previewAnchor === 'bottom_edge' ? 'pose_edge_peek'
    : semantic(stageAsset.key) ?? semantic(action?.intent) ?? semantic(activeState);

  const spriteCal = preview || docking ? undefined : SPRITE_CALIBRATION[activeState];
  const visualScale = stageAsset.kind === 'static' ? (spriteCal?.scale ?? 1.0) : 1.0;
  const visualOffsetY = stageAsset.kind === 'static' ? (spriteCal?.offsetY ?? 0) : 0;

  const isEdgeRight = dock?.anchor === 'right_edge';
  const pose = key ? pack?.manifest.poses[key] : undefined;
  const shouldFlipX = dock?.flip ?? (facingLeft != null
    ? flipEncounter(pose?.facing, facingLeft)
    : walking && flipWalk(pack?.manifest.id, key, roam.facingLeft, pose));
  const isLeftAligned = previewAnchor === 'left_edge' || (!dock && LEFT_ALIGNED_KEYS.has(activeState));

  const handleImageError = useCallback(() => {
    if (key) setFailed(prev => ({
      revision,
      keys: new Set(prev.revision === revision ? prev.keys : []).add(key),
    }));
  }, [key, revision]);

  return {
    zones: pack && key ? resolveZones(pack.manifest, key) : undefined,
    failedKeys,
    stageAsset,
    activeActionPose,
    useSvgFallback,
    handleImageError,
    visualScale,
    visualOffsetY,
    isEdgeRight,
    docking,
    shouldFlipX,
    previewAnchor,
    isLeftAligned,
  };
}
