import { previewShift } from './previewAnchor';
import { invoke, CMD } from '../../services/commands';
import { FOOT_BASELINE_RATIO } from '../../constants/sprites';

export const HIT_MASK_SIZE = 256;
// 兼顾紧贴实色描边与细猫耳尖/呆毛不丢失（alpha >= 135）
const ALPHA_THRESHOLD = 135;
const PACKED_BYTES_LEN = Math.ceil((HIT_MASK_SIZE * HIT_MASK_SIZE) / 8);

export interface NormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

// 仅复用唯一 256×256 离屏 Canvas 供首次按需提取静态掩码，日常播放期间零 getImageData
let sharedCanvas: HTMLCanvasElement | null = null;
let sharedCtx: CanvasRenderingContext2D | null = null;
const maskCache = new Map<string, Uint8Array>();
const maskImgCache = new Map<string, HTMLImageElement>();
let maskGeneration = 0;
let lastBasePetMask: Uint8Array | null = null;
let lastSentPacked: Uint8Array | null = null;
let lastOverlayRectsSig = '';

function getSharedCtx(): CanvasRenderingContext2D | null {
  if (sharedCtx) return sharedCtx;
  sharedCanvas = document.createElement('canvas');
  sharedCanvas.width = HIT_MASK_SIZE;
  sharedCanvas.height = HIT_MASK_SIZE;
  sharedCtx = sharedCanvas.getContext('2d', { willReadFrequently: true });
  return sharedCtx;
}

/** 热刷新素材时清空静态掩码缓存 */
export function clearHitMaskCache(): void {
  ++maskGeneration;
  maskCache.clear();
  maskImgCache.clear();
  lastSentPacked = null;
  lastBasePetMask = null;
  lastOverlayRectsSig = '';
}

/** 同步判断指针是否悬停于猫猫本体像素上（排除空白区与外部悬浮按钮） */
export function isPointOnPetBody(
  clientX: number,
  clientY: number,
  containerEl: HTMLElement | null
): boolean {
  if (!lastBasePetMask || !containerEl) return false;
  const cRect = containerEl.getBoundingClientRect();
  if (cRect.width <= 0 || cRect.height <= 0) return false;
  const nx = (clientX - cRect.left) / cRect.width;
  const ny = (clientY - cRect.top) / cRect.height;
  if (nx < 0 || ny < 0 || nx >= 1 || ny >= 1) return false;
  const mx = Math.min(HIT_MASK_SIZE - 1, Math.max(0, Math.floor(nx * HIT_MASK_SIZE)));
  const my = Math.min(HIT_MASK_SIZE - 1, Math.max(0, Math.floor(ny * HIT_MASK_SIZE)));
  return lastBasePetMask[my * HIT_MASK_SIZE + mx] === 1;
}

function isElementVisible(el: HTMLElement | SVGElement): boolean {
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  if (parseFloat(style.opacity || '1') <= 0.01) return false;
  return true;
}

/** 将悬浮按钮/桥接区的 CSS 坐标按 devicePixelRatio 换算为物理像素免穿透矩形上报 Rust */
export function syncOverlayPhysicalRects(
  elements: (HTMLElement | null)[],
  containerEl: HTMLElement | null,
  padCssPx = 4
): void {
  if (!containerEl) return;
  const cRect = containerEl.getBoundingClientRect();
  if (cRect.width <= 0 || cRect.height <= 0) return;
  const dpr = window.devicePixelRatio || 1;
  const rects: [number, number, number, number][] = [];
  for (const el of elements) {
    if (!el || !isElementVisible(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    const pad = el.hasAttribute("data-bubble") ? 12 : padCssPx;
    const x = Math.floor((r.left - cRect.left - pad) * dpr);
    const y = Math.floor((r.top - cRect.top - pad) * dpr);
    const w = Math.ceil((r.width + pad * 2) * dpr);
    const h = Math.ceil((r.height + pad * 2) * dpr);
    if (w > 0 && h > 0) rects.push([x, y, w, h]);
  }
  const sig = rects.map((r) => r.join(',')).join('|');
  if (sig === lastOverlayRectsSig) return;
  lastOverlayRectsSig = sig;
  void invoke(CMD.update_overlay_hit_rects, { rects }).catch(() => {});
}

function packMaskToBits(mask: Uint8Array): Uint8Array {
  const packed = new Uint8Array(PACKED_BYTES_LEN);
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) packed[i >> 3] |= 1 << (i & 7);
  }
  return packed;
}

function bytesEqual(a: Uint8Array | null, b: Uint8Array): boolean {
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < b.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** 字节级去重后单次同步 1-bit 掩码给 Rust hit_test */
function sendMaskIfChanged(mask: Uint8Array): void {
  const packed = packMaskToBits(mask);
  if (bytesEqual(lastSentPacked, packed)) return;
  lastSentPacked = packed;
  void invoke(CMD.update_hit_mask, {
    width: HIT_MASK_SIZE,
    height: HIT_MASK_SIZE,
    maskBase64: uint8ToBase64(packed),
  }).catch(() => {});
}

/** 将元素相对主容器的 DOMRect 转为 [0, 1] 归一化矩形（自动过滤不可见元素） */
export function getNormalizedElementRect(
  el: HTMLElement | SVGElement | null,
  containerEl: HTMLElement | null
): NormalizedRect | null {
  if (!el || !containerEl || !isElementVisible(el)) return null;
  const cRect = containerEl.getBoundingClientRect();
  if (cRect.width <= 0 || cRect.height <= 0) return null;
  const eRect = el.getBoundingClientRect();
  if (eRect.width <= 0 || eRect.height <= 0) return null;
  return {
    x: (eRect.left - cRect.left) / cRect.width,
    y: (eRect.top - cRect.top) / cRect.height,
    w: eRect.width / cRect.width,
    h: eRect.height / cRect.height,
  };
}

function mergeRectsIntoMask(mask: Uint8Array, rects: (NormalizedRect | null)[]): void {
  for (const r of rects) {
    if (!r) continue;
    const x0 = Math.max(0, Math.floor(r.x * HIT_MASK_SIZE));
    const y0 = Math.max(0, Math.floor(r.y * HIT_MASK_SIZE));
    const x1 = Math.min(HIT_MASK_SIZE - 1, Math.ceil((r.x + r.w) * HIT_MASK_SIZE));
    const y1 = Math.min(HIT_MASK_SIZE - 1, Math.ceil((r.y + r.h) * HIT_MASK_SIZE));
    for (let y = y0; y <= y1; y++) {
      const rowOffset = y * HIT_MASK_SIZE;
      for (let x = x0; x <= x1; x++) {
        mask[rowOffset + x] = 1;
      }
    }
  }
}

function canvasToMask(ctx: CanvasRenderingContext2D): Uint8Array {
  const { data } = ctx.getImageData(0, 0, HIT_MASK_SIZE, HIT_MASK_SIZE);
  const total = HIT_MASK_SIZE * HIT_MASK_SIZE;
  const mask = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    mask[i] = data[i * 4 + 3] >= ALPHA_THRESHOLD ? 1 : 0;
  }
  return mask;
}

function loadStaticMaskImage(url: string, generation: number): Promise<HTMLImageElement | null> {
  const cached = maskImgCache.get(url);
  if (cached) return Promise.resolve(cached);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      if (generation === maskGeneration) maskImgCache.set(url, img);
      resolve(img);
    };
    img.onerror = () => resolve(null);
    if (url.startsWith('/')) {
      img.src = url;
    } else {
      const [id, pose] = url.split('?')[0].split('/');
      void invoke(CMD.read_skin_mask, { id, pose })
        .then(data => { img.src = 'data:image/png;base64,' + data; })
        .catch(() => resolve(null));
    }
  });
}

/**
 * 静态资产按需单次提取 256×256 碰撞掩码并缓存：
 * - 优先基于舞台正方形 DOM 的真实 getBoundingClientRect() 映射到全窗口 256×256 子区域，舞台外留白区保持 0（可穿透）；
 * - 当 flipX 为 true 时（如贴右屏探头），围绕舞台子区域水平翻转掩码，与视频 scaleX(-1) 完全重合。
 */
export async function syncHitMaskFromAsset(
  assetKey: string,
  hitMaskUrl: string,
  options: {
    containerEl?: HTMLElement | null;
    stageEl?: HTMLElement | null;
    topSafePx: number;
    petSize: number;
    totalHeight: number;
    leftAlign?: boolean;
    flipX?: boolean;
    visualScale?: number;
    offsetY?: number;
    onMissing: () => void;
    overlayRects: (NormalizedRect | null)[];
  }
): Promise<void> {
  const generation = ++maskGeneration;
  const cRect = options.containerEl?.getBoundingClientRect();
  const winW = cRect && cRect.width > 0 ? cRect.width : window.innerWidth || options.petSize;
  const winH = cRect && cRect.height > 0 ? cRect.height : window.innerHeight || options.totalHeight;
  if (winW <= 0 || winH <= 0) return;

  const leftAlign = Boolean(options.leftAlign);
  const flipX = Boolean(options.flipX);
  const vScale = options.visualScale ?? 1;
  const offY = options.offsetY ?? 0;

  const img = await loadStaticMaskImage(hitMaskUrl, generation);
  if (generation !== maskGeneration) return;
  if (!img || img.naturalWidth === 0) return options.onMissing();

  const sRect = options.stageEl?.getBoundingClientRect();
  const stageLeft = sRect && cRect && sRect.width > 0 ? sRect.left - cRect.left : 0;
  const stageTop = sRect && cRect && sRect.height > 0 ? sRect.top - cRect.top : options.topSafePx;
  const stageW = sRect && sRect.width > 0 ? sRect.width : options.petSize;
  const stageH = sRect && sRect.height > 0 ? sRect.height : options.petSize;

  const containScale = Math.min(stageW / img.naturalWidth, stageH / img.naturalHeight);
  const baseW = img.naturalWidth * containScale;
  const baseH = img.naturalHeight * containScale;
  const frame = options.stageEl?.querySelector<HTMLElement>('.stage-media[data-current]');
  const shift = previewShift(frame, img, stageW, flipX);
  const baseX = (flipX ? -shift.x : shift.x) + stageLeft + (leftAlign && !frame?.dataset.anchor ? 0 : (stageW - baseW) * 0.5);
  const baseY = shift.y + stageTop + (stageH - baseH);

  const originX = stageLeft + (leftAlign ? 0 : stageW * 0.5);
  const originY = stageTop + stageH * FOOT_BASELINE_RATIO;
  const drawLogicalX = originX + (baseX - originX) * vScale;
  const drawLogicalY = originY + (baseY - originY) * vScale + offY;
  const drawLogicalW = baseW * vScale;
  const drawLogicalH = baseH * vScale;

  const dx = (drawLogicalX / winW) * HIT_MASK_SIZE;
  const dy = (drawLogicalY / winH) * HIT_MASK_SIZE;
  const dw = (drawLogicalW / winW) * HIT_MASK_SIZE;
  const dh = (drawLogicalH / winH) * HIT_MASK_SIZE;
  const stageMaskLeft = (stageLeft / winW) * HIT_MASK_SIZE;
  const stageMaskW = (stageW / winW) * HIT_MASK_SIZE;

  const cacheKey = `${assetKey}|${hitMaskUrl}|${leftAlign ? 1 : 0}|${flipX ? 1 : 0}|${Math.round(vScale * 100)}|${Math.round(offY)}|${Math.round(dx * 2)}|${Math.round(dy * 2)}|${Math.round(dw * 2)}|${Math.round(dh * 2)}|${Math.round(stageMaskLeft * 2)}|${Math.round(stageMaskW * 2)}`;
  let baseMask = maskCache.get(cacheKey);
  if (!baseMask) {
    const ctx = getSharedCtx();
    if (!ctx) return;
    ctx.clearRect(0, 0, HIT_MASK_SIZE, HIT_MASK_SIZE);
    ctx.globalAlpha = 1;
    ctx.save();
    if (flipX) {
      // 围绕舞台子矩形水平中轴镜像，确保与 <video> transform: scaleX(-1) 逐像素重合
      ctx.translate(stageMaskLeft * 2 + stageMaskW, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.restore();
    baseMask = canvasToMask(ctx);
    if (maskCache.size >= 48) {
      const oldestKey = maskCache.keys().next().value;
      if (oldestKey !== undefined) maskCache.delete(oldestKey);
    }
    maskCache.set(cacheKey, baseMask);
  }

  lastBasePetMask = baseMask;
  const combined = new Uint8Array(baseMask);
  mergeRectsIntoMask(combined, options.overlayRects);
  sendMaskIfChanged(combined);
}

/** 极端兜底：内置 SVG 栅格化同步 */
export async function syncHitMaskFromSvg(
  svgEl: SVGSVGElement,
  options: {
    containerEl?: HTMLElement | null;
    stageEl?: HTMLElement | null;
    topSafePx: number;
    petSize: number;
    totalHeight: number;
    overlayRects: (NormalizedRect | null)[];
  }
): Promise<void> {
  const generation = ++maskGeneration;
  const cRect = options.containerEl?.getBoundingClientRect();
  const winW = cRect && cRect.width > 0 ? cRect.width : window.innerWidth || options.petSize;
  const winH = cRect && cRect.height > 0 ? cRect.height : window.innerHeight || options.totalHeight;
  if (winW <= 0 || winH <= 0) return;

  const svgStr = new XMLSerializer().serializeToString(svgEl);
  const url = URL.createObjectURL(new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const temp = new Image();
      temp.onload = () => resolve(temp);
      temp.onerror = () => reject(new Error('SVG 栅格化失败'));
      temp.src = url;
    });
    if (generation !== maskGeneration) return;
    const ctx = getSharedCtx();
    if (!ctx) return;
    ctx.clearRect(0, 0, HIT_MASK_SIZE, HIT_MASK_SIZE);
    ctx.globalAlpha = 1;
    const sRect = options.stageEl?.getBoundingClientRect();
    const stageLeft = sRect && cRect && sRect.width > 0 ? sRect.left - cRect.left : 0;
    const stageTop = sRect && cRect && sRect.height > 0 ? sRect.top - cRect.top : options.topSafePx;
    const stageW = sRect && sRect.width > 0 ? sRect.width : options.petSize;
    const stageH = sRect && sRect.height > 0 ? sRect.height : options.petSize;
    const boxX = (stageLeft / winW) * HIT_MASK_SIZE;
    const boxY = (stageTop / winH) * HIT_MASK_SIZE;
    const boxW = (stageW / winW) * HIT_MASK_SIZE;
    const boxH = (stageH / winH) * HIT_MASK_SIZE;
    ctx.drawImage(img, boxX, boxY, boxW, boxH);
    const mask = canvasToMask(ctx);
    lastBasePetMask = new Uint8Array(mask);
    mergeRectsIntoMask(mask, options.overlayRects);
    sendMaskIfChanged(mask);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const petMask = () => lastBasePetMask;
