import type { CursorOverride, SkinPack } from './skinTypes';
import { assetUrl } from './skinAssets';

const paw = `<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32' viewBox='0 0 32 32'><ellipse cx='16' cy='20.5' rx='7.2' ry='5.8' fill='#fce7f3' stroke='ACCENT' stroke-width='2'/>
<ellipse cx='16' cy='20.8' rx='4.4' ry='3.2' fill='ACCENT'/>
<circle cx='8.5' cy='12.8' r='3.1' fill='#fce7f3' stroke='ACCENT' stroke-width='1.8'/>
<circle cx='8.5' cy='12.8' r='1.5' fill='ACCENT'/>
<circle cx='13.2' cy='8.8' r='3.2' fill='#fce7f3' stroke='ACCENT' stroke-width='1.8'/>
<circle cx='13.2' cy='8.8' r='1.5' fill='ACCENT'/>
<circle cx='18.8' cy='8.8' r='3.2' fill='#fce7f3' stroke='ACCENT' stroke-width='1.8'/>
<circle cx='18.8' cy='8.8' r='1.5' fill='ACCENT'/>
<circle cx='23.5' cy='12.8' r='3.1' fill='#fce7f3' stroke='ACCENT' stroke-width='1.8'/>
<circle cx='23.5' cy='12.8' r='1.5' fill='ACCENT'/>
</svg>`;

function icon(body: string) {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32">' + body + '</svg>';
  return 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '") 16 16, default';
}

const presets = {
  default: 'default',
  cat_paw: icon(paw),
  water_bubble: icon(`
    <defs><radialGradient id="sea" cx=".3" cy=".25" r=".8">
      <stop stop-color="#f0fdff"/><stop offset=".65" stop-color="ACCENT" stop-opacity=".68"/>
      <stop offset="1" stop-color="ACCENT"/></radialGradient></defs>
    <circle cx="15" cy="17" r="11" fill="url(#sea)" stroke="#cffafe" stroke-width="2"/>
    <path d="M8 15Q9 10 14 10" stroke="white" stroke-width="3" stroke-linecap="round" fill="none"/>
    <circle cx="26" cy="5" r="3" fill="ACCENT" stroke="white"/>`),
  sparkles: icon(`
    <path d="M15 3Q17 14 28 16Q17 18 15 29Q13 18 2 16Q13 14 15 3Z" fill="#fde68a" stroke="ACCENT" stroke-width="2"/>
    <path d="M26 1L27 5L31 6L27 7L26 11L25 7L21 6L25 5Z" fill="#fff" stroke="ACCENT"/>`),
};

export function skinCursor(pack: SkinPack | null, override: CursorOverride = 'skin') {
  const accent = pack?.manifest.theme?.accentColor;
  const color = accent && /^#[a-f0-9]{6}$/i.test(accent) ? accent : '#56c4bd';
  const value = override === 'skin' ? pack?.manifest.theme?.cursor ?? 'default' : override;
  if (Object.hasOwn(presets, value)) return presets[value as keyof typeof presets].replaceAll('ACCENT', encodeURIComponent(color));
  if (!pack || override !== 'skin' || !/\.(png|webp|cur)$/i.test(value)) return 'default';
  return 'url(' + JSON.stringify(assetUrl(pack, value)) + ') 16 16, default';
}
