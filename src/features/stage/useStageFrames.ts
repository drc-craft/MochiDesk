import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { usePetStateMachine } from '../interaction/usePetStateMachine';

type State = ReturnType<typeof usePetStateMachine>;
type Frame = Pick<State, 'zones' | 'docking' | 'activeState' | 'stageAsset' | 'useSvgFallback' | 'previewAnchor'
  | 'visualScale' | 'visualOffsetY' | 'isLeftAligned' | 'isEdgeRight' | 'shouldFlipX'
  | 'handleImageError' | 'activeActionPose'> & { id: string; version: number; slot: number };

type Playback = { current?: Frame; outgoing?: Frame; cushion?: boolean };

const ignore = () => {};

// Keep the decoded element mounted until its successor has a real drawable frame.
// Layout and the body mask follow the visible element, never the pending one.
export function useStageFrames(state: State, version: number, paused: boolean) {
  const { activeState, stageAsset, useSvgFallback, previewAnchor, visualScale, visualOffsetY,
    isLeftAligned, isEdgeRight, shouldFlipX, handleImageError, activeActionPose } = state;
  const id = JSON.stringify([version, stageAsset.key, stageAsset.src, previewAnchor, shouldFlipX]);
  const [playback, setPlayback] = useState<Playback>({});
  const { current: decoded, outgoing } = playback;
  const pending = decoded?.id !== id;
  // A → B → A during a fade must mount a fresh preload, not reuse the retiring A.
  const slot = pending ? (decoded?.slot ?? 0) + 1 : decoded.slot;
  const requested: Frame = { zones: state.zones, docking: state.docking, id, slot, version, activeState, stageAsset, useSvgFallback, previewAnchor,
    visualScale, visualOffsetY, isLeftAligned, isEdgeRight, shouldFlipX, handleImageError, activeActionPose };
  const displayed = pending && decoded ? decoded : requested;

  // Only the latest committed preload can promote itself, once, even for cached media.
  const preload = useRef<{ frame: Frame; ready: () => void } | null>(null);
  const ready = useCallback(() => {
    if (preload.current?.ready !== ready) return;
    const next = preload.current.frame;
    preload.current = null;
    const motion = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    setPlayback(prev => {
      const old = prev.current;
      if (motion && old && !old.useSvgFallback && !next.useSvgFallback
          && old.stageAsset.key !== next.stageAsset.key) {
        return { current: next, outgoing: old, cushion: true };
      }
      return { current: next };
    });
  }, [id, slot]);
  useLayoutEffect(() => {
    preload.current = pending ? { frame: requested, ready } : null;
    return () => { preload.current = null; };
  });

  const finish = useCallback(() => {
    setPlayback(prev => prev.outgoing === outgoing ? { ...prev, outgoing: undefined, cushion: false } : prev);
  }, [outgoing]);
  useLayoutEffect(() => {
    if (!outgoing) return;
    if (pending || paused) {
      finish();
      return;
    }
    const timeout = window.setTimeout(finish, 220);
    return () => window.clearTimeout(timeout);
  }, [outgoing, pending, paused, finish]);

  useLayoutEffect(() => {
    if (pending && useSvgFallback) ready();
  }, [pending, useSvgFallback, ready]);

  useEffect(() => {
    if (!pending || paused || useSvgFallback) return;
    const timeout = window.setTimeout(handleImageError, 5000);
    return () => clearTimeout(timeout);
  }, [pending, paused, useSvgFallback, ready, handleImageError]);

  const fading = !pending && !paused && outgoing;
  const frames = pending && decoded ? [decoded, requested] : fading ? [fading, requested] : [requested];
  return {
    displayed,
    onMissing: displayed.id === id ? handleImageError : ignore,
    frames: frames.map(frame => ({
      ...frame,
      visible: frame.id === decoded?.id,
      dissolve: Boolean(fading),
      cushion: Boolean(playback.cushion && frame.id === decoded?.id),
      onFadeEnd: frame === fading ? finish : undefined,
      onReady: frame.id === id && pending && !useSvgFallback ? ready : undefined,
      onError: frame.id === id ? handleImageError : ignore,
    })),
  };
}
