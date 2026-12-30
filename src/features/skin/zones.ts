import type { SkinManifest, ZoneKey, ZoneRect, Zones } from './skinTypes';

const priority: ZoneKey[] = ['special', 'tail', 'head', 'belly'];

export function resolveZones(skin: SkinManifest, pose: string): Zones | undefined {
  const defaults = skin.interaction?.zones;
  const overrides = skin.poses[pose]?.zones;
  if (!defaults && !overrides) return;
  const zones: Zones = {};
  for (const source of [defaults, overrides]) {
    for (const key of priority) {
      const rect = source?.[key];
      if (rect === null) zones[key] = null;
      else if (Array.isArray(rect) && rect.length === 4 && rect.every(Number.isFinite)) {
        const [x, y, right, bottom] = rect;
        if (0 <= x && x < right && right <= 1 && 0 <= y && y < bottom && bottom <= 1) {
          zones[key] = rect;
        }
      }
    }
  }
  return Object.keys(zones).length ? zones : undefined;
}

// undefined delegates to legacy geometry. Explicitly disabled zones still count as configured.
export function hitZone(zones: Zones | undefined, rx: number, ry: number, shouldFlipX: boolean) {
  if (!zones) return;
  const x = shouldFlipX ? 1 - rx : rx;
  return priority.find(key => {
    const r = zones[key];
    return r && x >= r[0] && x <= r[2] && ry >= r[1] && ry <= r[3];
  }) ?? 'body';
}

// CSS object-fit: contain, bottom aligned. DOMRect includes stage translation and CSS transforms.
export function mediaPoint(box: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
  width: number, height: number, clientX: number, clientY: number, alignX = 0.5) {
  const scale = Math.min(box.width / width, box.height / height);
  const w = width * scale, h = height * scale;
  return {
    x: (clientX - box.left - (box.width - w) * alignX) / w,
    y: (clientY - box.top - (box.height - h)) / h,
  };
}

export function visibleMediaPoint(layer: HTMLElement | null, x: number, y: number, flip: boolean) {
  const media = layer?.querySelector('video.visible, img, canvas');
  if (!media) return;
  const [width, height] = media instanceof HTMLVideoElement ? [media.videoWidth, media.videoHeight]
    : media instanceof HTMLImageElement ? [media.naturalWidth, media.naturalHeight]
    : media instanceof HTMLCanvasElement ? [media.width, media.height] : [0, 0];
  if (!width || !height) return;
  const left = getComputedStyle(media).objectPosition.startsWith('0%');
  return mediaPoint(media.getBoundingClientRect(), width, height, x, y, left ? Number(flip) : 0.5);
}

// Old packs only define head and tail. Reserve the central torso for belly dialogue.
export function legacyTouchZone(rx: number, ry: number, flip: boolean,
  meta: { headZoneY?: number; tailZone?: ZoneRect } | null): ZoneKey | 'body' {
  if (ry < (meta?.headZoneY ?? 0.48)) return 'head';
  if (legacyHappyZone(rx, ry, flip, meta)) return 'tail';
  return rx >= .3 && rx <= .7 && ry >= .5 && ry <= .8 ? 'belly' : 'body';
}

export function legacyHappyZone(rx: number, ry: number, flip: boolean,
  meta: { headZoneY?: number; tailZone?: ZoneRect } | null) {
  if (ry < (meta?.headZoneY ?? 0.48)) return true;
  const x = flip ? 1 - rx : rx;
  const tail = meta?.tailZone;
  return tail
    ? x >= tail[0] && x <= tail[2] && ry >= tail[1] && ry <= tail[3]
    : x > 0.56 && ry >= 0.52 && ry <= 0.86;
}
