import { forwardRef } from 'react';
import type { SvgMood } from '../../types/pet';

export const MochiFallbackSvg = forwardRef<SVGSVGElement, { mood?: SvgMood }>(
  ({ mood = 'idle' }, ref) => (
    <svg ref={ref} viewBox="0 0 100 100" width="100%" height="100%" aria-hidden="true"
      xmlns="http://www.w3.org/2000/svg" className="pointer-events-none">
      <path d="M6 63C6 36 24 14 50 14S94 36 94 63Q94 88 50 88T6 63Z"
        fill="#fffdf8" stroke="#344153" strokeWidth="4" />
      <path d="M10 65Q50 90 90 65Q87 86 50 86T10 65" fill="#dbe9f0" />
      <g fill="var(--skin-accent, #4abdb4)" opacity=".75">
        <ellipse cx="23" cy="63" rx="8" ry="4.5" />
        <ellipse cx="77" cy="63" rx="8" ry="4.5" />
      </g>
      <g stroke="#344153" strokeWidth="4" strokeLinecap="round" fill="none">
        {mood === 'happy' ? <path d="M26 54q5-9 10 0m28 0q5-9 10 0" />
          : <path strokeWidth="7" d="M31 50v5m38-5v5" />}
        {mood === 'angry' && <path d="M25 40l10 4m30 0 10-4" />}
        {mood === 'lifted' ? <circle cx="50" cy="61" r="4" />
          : <path d="M42 59q8 10 16 0" />}
      </g>
    </svg>
  )
);
