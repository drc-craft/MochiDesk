import type { DockMode } from '../../types/pet';

// CSS pixels. The native window stays anchored at the seated hip (79%).
export function perchOffset(mode: DockMode, key: string, size: number) {
  if (mode !== 'window_top' || key === 'window_sit' || key === 'window_sit_kick' || key === 'dock_sit' || key === 'static_dock_sit') return 0;
  return -0.13 * size;
}

// Compute transparent padding once per loaded mask. Never sample the video.
const insets = new WeakMap<HTMLImageElement, { left: number; right: number; bottom: number }>();

export function previewShift(stage: HTMLElement | null | undefined, mask: HTMLImageElement, size: number, flipX = false) {
  const edge = stage?.dataset.anchor;
  if (stage && (!edge || edge === 'center')) {
    stage.style.removeProperty('--preview-x');
    stage.style.removeProperty('--preview-y');
  }
  if (!stage || !edge || edge === 'center') return { x: 0, y: 0 };
  let padding = insets.get(mask);
  if (!padding) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    const ratio = Math.min(256 / mask.naturalWidth, 256 / mask.naturalHeight);
    const w = mask.naturalWidth * ratio;
    const h = mask.naturalHeight * ratio;
    ctx.drawImage(mask, (256 - w) / 2, 256 - h, w, h);
    const data = ctx.getImageData(0, 0, 256, 256).data;
    let left = 256, right = 256, bottom = 256;
    for (let i = 0; i < 65536; i++) {
      if (data[4 * i + 3] < 135) continue;
      left = Math.min(left, i % 256);
      right = Math.min(right, 255 - i % 256);
      bottom = Math.min(bottom, 255 - (i >> 8));
    }
    padding = left === 256 ? { left: 0, right: 0, bottom: 0 } : { left, right, bottom };
    insets.set(mask, padding);
  }
  const x = (edge === 'left_edge' ? -padding.left : edge === 'right_edge' ? (flipX ? padding.left : padding.right) : 0) * size / 256;
  const y = edge === 'bottom_edge' ? padding.bottom * size / 256 : 0;
  stage.style.setProperty('--preview-x', x + 'px');
  stage.style.setProperty('--preview-y', y + 'px');
  return { x, y };
}
