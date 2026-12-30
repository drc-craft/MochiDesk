import type { BubbleMessage } from '../../types/pet';

export function blocksTouch(bubble?: BubbleMessage | null) {
  return !!(bubble?.isThinking || bubble?.isStreaming || bubble?.imageActionsPath);
}
