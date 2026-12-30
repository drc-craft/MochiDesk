import {
  FOOT_BASELINE_RATIO, getChatBarHeightPx, getPoseMetaSync, getTopSafeAreaPx, getUiScale,
} from '../constants/sprites';
import type { ActionPoseKey } from '../types/pet';

// Only the outer height depends on chat visibility. All offsets are CSS pixels.
export function stageLayout(size: number, chat: boolean, pose: ActionPoseKey | null, percent = 100) {
  const topSafePx = getTopSafeAreaPx(size);
  const uiScale = getUiScale(size);
  const bounds = pose ? getPoseMetaSync(pose)?.contentBBox : undefined;
  const activeHeadTopRatio = bounds?.[1] ?? 0.086;
  const bubbleBottomOffsetPx = -Math.max(4, Math.round(size * activeHeadTopRatio - 10 * uiScale));
  return {
    topSafePx,
    uiScale,
    totalHeightPx: topSafePx + size + (chat ? getChatBarHeightPx(size) : 0),
    activeHeadTopRatio,
    activeBodyRightRatio: bounds?.[2] ?? 0.78,
    bubbleScale: Math.max(80, Math.min(150, percent)) / 100,
    bubbleBottomOffsetPx,
    bubbleAvailHeight: topSafePx - 8 - Math.abs(bubbleBottomOffsetPx),
    compactChatTopPx: topSafePx + Math.round(size * FOOT_BASELINE_RATIO) + Math.round(12 * uiScale),
  };
}
