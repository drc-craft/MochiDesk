import type { CSSProperties } from 'react';

export const presets = {
  ocean: ['深海冰蓝', '#0c1929', '#38bdf8'],
  night: ['星辰暗夜', '#191328', '#c084fc'],
  clay: ['暖阳陶橘', '#271c1a', '#ff916f'],
  mint: ['薄荷森语', '#102320', '#5eddb3'],
  graphite: ['石墨琥珀', '#1c2026', '#efbd72'],
  porcelain: ['青瓷春雨', '#edf5f1', '#146956'],
  glacier: ['初雪湖蓝', '#eef4fd', '#235eac'],
  bloom: ['浅樱雾粉', '#faf0f2', '#96395b'],
  mist: ['暮紫信笺', '#f3f0fb', '#654599'],
  cream: ['奶油麻薯', '#faf4e9', '#a64928'],
} as const;
const bases = { ink: '#101318', gray: '#343942', cream: '#faf4e9' };

export interface HubTheme {
  mode: 'skin' | 'preset' | 'custom';
  preset: keyof typeof presets;
  base: keyof typeof bases;
  accent: string;
  radius: number;
  opacity: number;
  density: 'compact' | 'standard' | 'cozy';
  fontScale: number;
  background: string;
  blur: number;
}

export const defaults: HubTheme = {
  density: 'standard', fontScale: 100, background: '', blur: 8,
  mode: 'skin', preset: 'ocean', base: 'ink', accent: '#38bdf8', radius: 14, opacity: 82,
};

const imagePrefix = 'data:image/jpeg;base64,';
function localImage(s: unknown): s is string {
  return typeof s === 'string' && s.length <= 240000 && s.startsWith(imagePrefix)
    && /^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(s.slice(imagePrefix.length));
}

export function parseTheme(input: unknown): HubTheme {
  if (!input || typeof input !== 'object' || !('mode' in input) ||
      Object.keys(input).some(k => !Object.hasOwn(defaults, k))) throw Error('请选择控制台主题 JSON');
  const t = { ...defaults, ...input } as HubTheme;
  const range = (x: number, min: number, max: number) => Number.isInteger(x) && x >= min && x <= max;
  if (!['custom', 'preset', 'skin'].includes(t.mode) || typeof t.base !== 'string' || !Object.hasOwn(bases, t.base)
      || typeof t.preset !== 'string' || !Object.hasOwn(presets, t.preset)
      || typeof t.accent !== 'string' || !/^#[a-f0-9]{6}$/i.test(t.accent)
      || !range(t.radius, 0, 24) || !range(t.opacity, 10, 100) || !range(t.fontScale, 85, 125)
      || !range(t.blur, 0, 20) || !['compact','standard','cozy'].includes(t.density)
      || (t.background !== '' && !localImage(t.background))) throw Error('主题颜色、尺寸或背景数据不合法');
  return t;
}

function luminance(hex: string) {
  return [1, 3, 5].reduce((sum, start, i) => {
    const c = parseInt(hex.slice(start, start + 2), 16) / 255;
    return sum + [.2126, .7152, .0722][i] * (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
  }, 0);
}

export function hubStyle(config: HubTheme = defaults, skin?: string | null) {
  const custom = config.mode === 'custom';
  const preset = Object.hasOwn(presets, config.preset) ? presets[config.preset] : presets.ocean;
  const base = custom && Object.hasOwn(bases, config.base) ? bases[config.base]
    : config.mode === 'preset' ? preset[1] : '#111822';
  const color = custom ? config.accent : config.mode === 'preset' ? preset[2] : skin;
  const accent = color && /^#[0-9a-f]{6}$/i.test(color) ? color : '#56c4bd';
  const light = luminance(base) > .45;
  const alpha = custom ? Math.min(100, Math.max(10, config.opacity)) : defaults.opacity;
  const l = luminance(accent);
  return {
    '--spacing': config.density === 'compact' ? '3px' : config.density === 'cozy' ? '5px' : '4px',
    '--hub-font': (config.fontScale ?? 100) / 100,
    '--hub-image': localImage(config.background) ? 'url("' + config.background + '")' : 'none',
    '--hub-blur': (config.blur ?? 8) + 'px',
    colorScheme: light ? 'light' : 'dark',
    '--hub-bg': base,
    '--hub-text': light ? '#32291f' : '#f6f8fc',
    '--hub-text-muted': light ? '#65584a' : '#c3cbd8',
    '--hub-accent': accent,
    '--hub-on-accent': l > .179 ? '#000' : '#fff',
    '--hub-link': light ? (l < .14 ? accent : '#573c2b') : (l > .48 ? accent : '#f1f5fb'),
    '--hub-danger': light ? '#a32c39' : '#ffb2bc',
    '--hub-border': light ? '#d9cbbb' : 'color-mix(in srgb, var(--hub-text) 19%, transparent)',
    '--hub-surface': light ? 'rgb(255 255 255 / ' + alpha + '%)'
      : 'color-mix(in srgb, color-mix(in srgb, var(--hub-bg), white 8%) ' + alpha + '%, transparent)',
    '--hub-radius': (custom ? Math.min(24, config.radius) : defaults.radius) + 'px',
  } as CSSProperties;
}
