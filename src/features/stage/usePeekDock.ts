import { useEffect, useRef } from 'react';
import { CMD, invoke } from '../../services/commands';

// Follow the decoded frame. Dragging revokes the anchor until this scene ends.
export function usePeekDock(anchor: string | undefined, size: number, chat: boolean, dragging: boolean) {
  const detached = useRef<string | undefined>(undefined);
  const edge = anchor === 'left_edge' || anchor === 'right_edge' || anchor === 'bottom_edge' ? anchor : undefined;
  useEffect(() => {
    if (dragging) {
      detached.current = edge;
      return;
    }
    if (edge && detached.current === edge) return;
    detached.current = undefined;
    void invoke(CMD.set_peek_preview_dock, { active: !!edge, edge }).catch(console.warn);
  }, [edge, size, chat, dragging]);
}
