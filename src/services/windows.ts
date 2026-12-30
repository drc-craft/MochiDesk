import { isCompanion } from './actorRouting';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

export const WINDOW = { main: 'main', hub: 'hub', snipper: 'snipper' } as const;
export function windowLabel() {
  if (isTauri()) return getCurrentWindow().label;
  const view = new URLSearchParams(location.search).get('view');
  return view === 'hub' ? WINDOW.hub : view === 'snipper' ? WINDOW.snipper : WINDOW.main;
}

export const companion = isCompanion(windowLabel());
