export function isCompanion(label: string) {
  return /^pet-[234]$/.test(label);
}

export function menuChannel(label: string) {
  const owner = label.replace(/^menu-/, '');
  return isCompanion(owner) ? 'mochi-menu-' + owner : 'mochi-menu';
}

// Opt in to stage signals only. New chat, voice and automation events stay on main.
const stageSignals = new Set([
  'bridge-perform', 'bridge-cancel', 'bridge-lease',
  'ensemble-line', 'theatre-stop',
  'audio-beat', 'audio-startle', 'behavior-context', 'roam-state', 'dock-mode-changed',
  'drag-ended', 'force-resync-mask', 'fullscreen-paused', 'ghost-mode-changed',
  'gravity-landed', 'hardware-stats', 'hover-state', 'idle-sleep-state', 'idle-tier-changed',
  'privacy-mode-changed', 'settings-updated', 'size-changed', 'life-changed',
  'skin-changed', 'hot-reload-assets', 'work-focus-state', 'pomodoro-tick',
]);

export function eventTarget(label: string, event: string) {
  return isCompanion(label) && !stageSignals.has(event) ? null : label;
}
