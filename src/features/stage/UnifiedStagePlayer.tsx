import { useEffect, useLayoutEffect, useRef, type MutableRefObject, type RefObject } from 'react';
import './stageTransition.css';
import { resolveSvgMood } from '../../constants/sprites';
import type { AudioBeatPayload, PetStateKey, StageAssetDescriptor } from '../../types/pet';
import { MochiFallbackSvg } from './MochiFallbackSvg';

export interface UnifiedStagePlayerProps {
  /** Keep the outgoing pose on its own baseline throughout the crossfade. */
  frameTop: number;
  onVideoReady?: (id: string, seconds: number, loop: boolean) => void;
  asset: StageAssetDescriptor;
  activeState: PetStateKey;
  assetVersion: number;
  windowSize: number;
  isFullscreenPaused: boolean;
  useSvgFallback: boolean;
  isLeftAligned: boolean;
  isEdgeRight: boolean;
  shouldFlipX: boolean;
  visualScale: number;
  visualOffsetY: number;
  shouldBreathe: boolean;
  swinging: boolean;
  swingRef: RefObject<HTMLDivElement | null>;
  anchor?: string;
  squashPhase: 'none' | 'down' | 'up';
  audioBeatRef: MutableRefObject<AudioBeatPayload>;
  hopLayerRef: RefObject<HTMLDivElement | null>;
  jellyLayerRef: RefObject<HTMLDivElement | null>;
  tapLayerRef: RefObject<HTMLDivElement | null>;
  svgRef: RefObject<SVGSVGElement | null>;
  visible: boolean;
  dissolve: boolean;
  cushion: boolean;
  onFadeEnd?: () => void;
  onReady?: () => void;
  onImgError: () => void;
}

/** 统一单引擎舞台播放器：VP9 透明视频 / 瞬时静态 PNG / SVG 回退 */
export function UnifiedStagePlayer(p: UnifiedStagePlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const layerRef = useRef<HTMLDivElement | null>(null);

  // Establish opacity zero even for cached media ready before first paint.
  useLayoutEffect(() => {
    if (layerRef.current) void getComputedStyle(layerRef.current).opacity;
  }, []);

  const suffix = p.assetVersion > 0 ? `?v=${p.assetVersion}` : '';
  const isVideo = !p.useSvgFallback && p.asset.kind === 'video';
  const isStatic = !p.useSvgFallback && p.asset.kind === 'static';
  const isMusicVideo = isVideo && (
    ['music_chill', 'music_groove', 'pose_music_chill', 'pose_music_drums'].includes(p.asset.key) ||
    p.activeState === 'pose_music_chill' || p.activeState === 'music_groove' || p.activeState === 'pose_music_drums'
  );

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !isMusicVideo || p.isFullscreenPaused) return;
    const timer = window.setInterval(() => {
      const { isPlaying, bpm = 0, grooveConfidence = 0 } = p.audioBeatRef.current;
      const weight = isPlaying && Number.isFinite(bpm) && bpm > 0 && grooveConfidence > 0.3
        ? Math.min(1, (grooveConfidence - 0.3) / 0.5) : 0;
      const target = weight ? 1 + weight * (Math.max(0.85, Math.min(1.28, bpm / 115)) - 1) : 1;
      const delta = target - video.playbackRate;
      if (delta !== 0) video.playbackRate = Math.abs(delta) < 0.001 ? target : video.playbackRate + delta * 0.25;
    }, 200);
    return () => {
      window.clearInterval(timer);
      video.playbackRate = 1;
    };
  }, [isMusicVideo, p.audioBeatRef, p.isFullscreenPaused]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || !isVideo) return;
    v.src = p.asset.src + suffix;
    v.load();
    return () => {
      v.pause();
      v.removeAttribute('src');
      v.load();
    };
  }, [isVideo, p.asset.src, suffix]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || !isVideo) return;
    if (p.isFullscreenPaused) v.pause();
    else void v.play().catch(() => {});
  }, [p.asset.src, p.isFullscreenPaused, isVideo, suffix]);

  const staticTransform = [
    p.shouldFlipX ? 'scaleX(-1)' : '',
    p.visualScale !== 1 ? `scale(${p.visualScale})` : '',
    p.visualOffsetY !== 0 ? `translateY(${p.visualOffsetY}px)` : '',
  ].filter(Boolean).join(' ') || undefined;

  return (
    <div
      ref={layerRef}
      className="stage-media absolute inset-0 w-full h-full flex items-end justify-center transition-transform duration-300 ease-out"
      data-current={p.visible || undefined}
      data-anchor={p.anchor}
      data-dissolve={p.dissolve || undefined}
      style={{ opacity: p.visible ? 1 : 0, top: p.frameTop }}
      onTransitionEnd={p.onFadeEnd && (event => {
        if (event.target === event.currentTarget && event.propertyName === 'opacity') p.onFadeEnd?.();
      })}
    >
      <div className={p.cushion ? 'w-full h-full stage-cushion' : 'w-full h-full'}>
        <div ref={p.visible && p.swinging ? p.swingRef : null} className="w-full h-full flex items-end justify-center"
          style={{ transformOrigin: p.swinging ? '50% 15%' : '50% 92.19%', willChange: 'transform' }}>
          <div ref={p.visible ? p.hopLayerRef : null} className="w-full h-full flex items-end justify-center">
            <div ref={p.visible ? p.jellyLayerRef : null} className="w-full h-full flex items-end justify-center" style={{ transformOrigin: '50% 92.19%' }}>
              <div ref={p.visible ? p.tapLayerRef : null} style={{ transformOrigin: '50% 92.19%' }} className={`relative w-full h-full flex items-end justify-center ${p.squashPhase === 'down' ? 'animate-pose-squash' : p.squashPhase === 'up' ? 'animate-pose-bounce' : ''}`}>
                <video
                  ref={videoRef}
                  onLoadedData={e => {
                    const video = e.currentTarget;
                    p.onVideoReady?.(p.asset.key, video.duration, video.loop);
                    p.onReady?.();
                  }}
                  muted
                  loop={p.asset.loop ?? true}
                  onError={isVideo ? p.onImgError : undefined}
                  playsInline
                  preload="auto"
                  style={{ transform: p.shouldFlipX ? 'scaleX(-1)' : undefined }}
                  className={`absolute inset-0 w-full h-full object-contain object-bottom pointer-events-none select-none bg-transparent ${isVideo ? 'visible' : 'invisible'}`}
                />
                {(isStatic || p.useSvgFallback) && (
                  <div className={`relative w-full h-full flex items-end ${p.isLeftAligned && !p.isEdgeRight ? 'justify-start' : p.isEdgeRight ? 'justify-end' : 'justify-center'} ${p.shouldBreathe ? 'animate-breathe' : ''}`}>
                    {p.useSvgFallback ? (
                      <MochiFallbackSvg ref={p.svgRef} mood={resolveSvgMood(p.activeState)} />
                    ) : (
                      <img onLoad={p.onReady} src={`${p.asset.src}${suffix}`} alt={p.activeState} draggable={false} onError={p.onImgError} style={{ transformOrigin: '50% 92.2%', transform: staticTransform }} className={`w-full h-full object-contain pointer-events-none select-none ${p.isEdgeRight || p.isLeftAligned ? 'object-left-bottom' : 'object-bottom'}`} />
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
