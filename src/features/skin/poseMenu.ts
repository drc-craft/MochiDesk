import type { SkinManifest } from './skinTypes';

const order = { core: 0, signature: 1, easter_egg: 2 };

export function poseMenu(skin?: SkinManifest, failed?: ReadonlySet<string>) {
  return Object.entries(skin?.poses ?? {})
    .filter(([key, pose]) => pose.menuVisible !== false && !failed?.has(key))
    .sort(([, a], [, b]) => order[a.category ?? 'core'] - order[b.category ?? 'core'])
    .map(([key, pose]) => ({
      key,
      ...(pose.category ? { category: pose.category } : {}),
      label: pose.label?.trim() || key.replace(/[_-]+/g, ' ').replace(/\b[a-z]/g, c => c.toUpperCase()),
    }));
}
