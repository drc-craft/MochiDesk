export type BridgeGate = {
  privacy: boolean; paused: boolean; dragging: boolean; menu: boolean; chat: boolean; occupied: boolean;
};

export function interrupted(g: BridgeGate) {
  return g.privacy || g.paused || g.dragging || g.menu || g.chat || g.occupied;
}

export function canPerform(g: BridgeGate & {
  skin?: string; poses?: object; failed: ReadonlySet<string>; speaking: boolean;
}, request: { skin: string; ms: number; pose?: string }, streaming: boolean, bubble: boolean) {
  return !interrupted(g) && !g.speaking && !streaming && !bubble && g.skin === request.skin &&
    request.ms >= 500 && request.ms <= 10000 && (request.pose === undefined ||
      (!!g.poses && Object.hasOwn(g.poses, request.pose) && !g.failed.has(request.pose)));
}
