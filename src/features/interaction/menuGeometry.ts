export const menuOffsetKey = 'mochi.menu.offset';
export interface Point { x: number; y: number }
export interface MenuFrame {
  origin: Point;
  area: { position: Point; size: { width: number; height: number } };
  scale: number;
  left: number;
  right: number;
  y: number;
}

export function bodyBounds(mask: Uint8Array | null, grid: number, width: number) {
  let lo = grid, hi = -1;
  if (mask) for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    lo = Math.min(lo, i % grid);
    hi = Math.max(hi, i % grid);
  }
  return hi < 0 ? { left: width * .25, right: width * .75 }
    : { left: width * lo / grid, right: width * (hi + 1) / grid };
}

// Physical screen coordinates, including negative origins on secondary displays.
export function placeMenu(frame: MenuFrame, height: number, offset?: Point) {
  const { area: { position, size }, origin, scale, left, right, y } = frame;
  const width = Math.min(size.width, Math.round(194 * scale));
  height = Math.min(size.height, Math.ceil(height * scale));
  const after = origin.x + (right + 10) * scale;
  const before = origin.x + (left - 10) * scale - width;
  const maxX = position.x + size.width - width;
  const maxY = position.y + size.height - height;
  const side = after <= maxX || maxX - after >= before - position.x ? after : before;
  return {
    x: Math.max(position.x, Math.min(maxX, Math.round(offset ? origin.x + offset.x * scale : side))),
    y: Math.max(position.y, Math.min(maxY, Math.round(origin.y + (offset?.y ?? y) * scale))),
    width, height,
  };
}

export function visibleExtensions(settings: Pick<import('../../types/pet').InitialStatePayload,
  'stage' | 'watchEnabled' | 'alarmReportEnabled' | 'captureEnabled' | 'musicDanceEnabled' | 'musicMode'>) {
  const { stage } = settings;
  return {
    ...stage,
    watch: stage.watch && settings.watchEnabled,
    alarm: stage.alarm && settings.alarmReportEnabled,
    capture: stage.capture && settings.captureEnabled,
    rhythm: stage.rhythm && settings.musicDanceEnabled && settings.musicMode !== 'off',
  };
}

export interface MenuData {
  stage: import('../../types/pet').StageOptions;
  captureEnabled: boolean; shortcutSnip: string; shortcutHide: string;
  frame: MenuFrame;
  items: ReturnType<typeof import('../skin/poseMenu').poseMenu>;
  active: string | null;
  music: boolean;
  timer: boolean;
  accent: string;
  session: number;
}
