import { convertFileSrc, isTauri } from '@tauri-apps/api/core';
import { CMD, invoke } from '../../services/commands';
import type { StageAssetDescriptor } from '../../types/pet';
import type { SkinPack } from './skinTypes';

export async function getSkin(id?: string): Promise<SkinPack> {
  if (isTauri()) return invoke(CMD.get_skin, { id: id ?? null });
  // 仅供 Vite 浏览器调试，不导入或打包皮肤。
  const root = '/skins/gemini_classic';
  const [manifest, dialogues] = await Promise.all(['skin', 'dialogues'].map(async name => {
    const res = await fetch(root + '/' + name + '.json', { cache: 'no-store' });
    return res.json();
  }));
  return { root, manifest, dialogues };
}

export function assetUrl(pack: SkinPack, file: string) {
  const root = pack.root.replace(/^\\\\\?\\/, '').replaceAll('\\', '/');
  return isTauri() ? convertFileSrc(root + '/' + file) : root + '/' + file;
}

export function describe(pack: SkinPack, key: string): StageAssetDescriptor {
  const pose = pack.manifest.poses[key];
  const file = pose.kind === 'static' ? pose.image : pose.video;
  const src = assetUrl(pack, file);
  const root = pack.root;
  const hitMaskSrc = isTauri() ? pack.manifest.id + '/' + key
    : root + '/' + (pose.kind === 'static' ? pose.image : pose.hitmask);
  return { key, kind: pose.kind ?? 'video', src, hitMaskSrc, loop: pose.loop ?? true };
}

export function preloadDefault(pack: SkinPack): Promise<void> {
  const asset = describe(pack, pack.manifest.defaultPose);
  return new Promise((resolve, reject) => {
    const media = asset.kind === 'video' ? document.createElement('video') : new Image();
    const timeout = window.setTimeout(() => finish(false), 10000);
    function finish(ok: boolean) {
      clearTimeout(timeout);
      media.onload = media.onerror = null;
      if (media instanceof HTMLVideoElement) {
        media.onloadeddata = null;
        media.removeAttribute('src');
        media.load();
      }
      if (ok) resolve();
      else reject(new Error('默认动作无法播放，保留原皮肤'));
    }
    media.onerror = () => finish(false);
    if (media instanceof HTMLVideoElement) {
      media.muted = true;
      media.preload = 'auto';
      media.onloadeddata = () => finish(true);
    } else media.onload = () => finish(true);
    media.src = asset.src;
  });
}
