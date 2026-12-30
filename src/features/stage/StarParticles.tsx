import { useSkin } from '../skin/SkinProvider';
import type { CSSProperties } from 'react';

interface StarParticlesProps {
  burstKey: number;
}

const STAR_PRESETS: Array<{ x: number; y: number; color: string; size: number; delay: number }> = [
  { x: -58, y: -42, color: 'var(--skin-accent)', size: 15, delay: 0 },
  { x: 58, y: -38, color: 'color-mix(in srgb, var(--skin-accent), white 35%)', size: 14, delay: 40 },
  { x: -34, y: -68, color: 'color-mix(in srgb, var(--skin-accent), white 35%)', size: 13, delay: 80 },
  { x: 32, y: -64, color: 'var(--skin-accent)', size: 16, delay: 20 },
  { x: -66, y: -6, color: 'color-mix(in srgb, var(--skin-accent), white 35%)', size: 12, delay: 60 },
  { x: 66, y: -12, color: 'var(--skin-accent)', size: 13, delay: 90 },
  { x: 0, y: -78, color: '#FFFFFF', size: 14, delay: 10 },
];

/** 整百/整千 Combo 里程碑爆发四角星小粒子 */
export function StarParticles({ burstKey }: StarParticlesProps) {
  const bubbles = useSkin().pack?.manifest.theme?.particlePreset === 'bubbles';
  if (burstKey <= 0) return null;

  return (
    <div
      key={burstKey}
      className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center overflow-visible"
      aria-hidden="true"
    >
      {STAR_PRESETS.map((p, idx) => {
        const style = {
          '--tx': `${p.x}px`,
          '--ty': `${p.y}px`,
          animationDelay: `${p.delay}ms`,
          width: `${p.size}px`,
          height: `${p.size}px`,
        } as CSSProperties;

        return (
          <svg
            key={idx}
            viewBox="0 0 24 24"
            style={style}
            className="star-burst-particle absolute"
          >
            {bubbles ? <g>
              <circle cx="12" cy="12" r="9" fill="var(--skin-accent)" fillOpacity=".4" stroke="#cffafe" />
              <circle cx="9" cy="9" r="2" fill="white" />
            </g> : <path
              d="M12 1 L14.8 9.2 L23 12 L14.8 14.8 L12 23 L9.2 14.8 L1 12 L9.2 9.2 Z"
              fill={p.color}
              stroke="rgba(255,255,255,0.9)"
              strokeWidth="0.9"
            />}
          </svg>
        );
      })}
    </div>
  );
}
