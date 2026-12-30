import { useState } from 'react';
import { MochiFallbackSvg } from '../stage/MochiFallbackSvg';
import { useSkin } from './SkinProvider';
import { assetUrl } from './skinAssets';

export function SkinBadgeIcon({ size = 18 }: { size?: number }) {
  const { pack, revision } = useSkin();
  const badge = pack?.manifest.theme?.badgeIcon;
  const [failed, setFailed] = useState('');
  const src = pack && badge?.endsWith('.png') && !badge.includes('..')
    ? assetUrl(pack, badge) + '?v=' + revision : '';
  const shape = badge === 'cat_paw' ? <g>
    <path d="M4 17Q12 3 20 17Q22 23 12 21Q2 23 4 17" />
    {[[4, 10], [9, 5], [15, 5], [20, 10]].map(([x, y]) =>
      <circle key={x} cx={x} cy={y} r="2.9" />)}
  </g> : badge === 'whale_water' ? <g>
    <path d="M2 14C2 6 15 4 17 14Q20 14 19 9L23 11Q22 22 10 22Q2 21 2 14Z" />
    <circle cx="9" cy="4" r="2" /><circle cx="14" cy="2" r="1" />
    <circle cx="6" cy="14" r="1" fill="#19374a" stroke="none" />
  </g> : badge === 'star_sparkle' ? <path d="M12 1Q14 10 23 12Q14 14 12 23Q10 14 1 12Q10 10 12 1Z" /> : null;

  return <span aria-hidden className="inline-flex align-middle pointer-events-none" style={{ width: size, height: size }}>
    {src && failed !== src ? <img alt="" src={src} onError={() => setFailed(src)} />
      : shape ? <svg viewBox="0 0 24 24" fill="var(--skin-accent)" stroke="white" strokeWidth=".9">{shape}</svg>
        : <MochiFallbackSvg />}
  </span>;
}
