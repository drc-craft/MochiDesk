import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { invoke, CMD } from '../../services/commands';
import { EVT, listen } from '../../services/events';
import { clearHitMaskCache } from '../stage/hitMask';
import { installDialogues } from './dialogues';
import { describe, getSkin } from './skinAssets';
import type { SkinPack } from './skinTypes';

const SkinContext = createContext<{ pack: SkinPack | null; revision: number }>({ pack: null, revision: 0 });
export const useSkin = () => useContext(SkinContext);

export function SkinProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<{ pack: SkinPack | null; revision: number }>();
  useEffect(() => {
    let generation = 0;
    let lifeGeneration = 0;
    let disposed = false;
    async function refresh() {
      const token = ++generation;
      try {
        const pack = await getSkin();
        if (isTauri()) {
          const effective = await invoke(CMD.get_life).catch(console.error);
          if (effective && effective.skin_id === pack.manifest.id) pack.life = effective;
        }
        if (disposed || token !== generation) return;
        installDialogues(pack.dialogues);
        clearHitMaskCache();
        const revision = Date.now();
        for (const [key, pose] of Object.entries(pack.manifest.poses)) {
          if (pose.kind === 'static') new Image().src = describe(pack, key).src + '?v=' + revision;
        }
        setCurrent({ pack, revision });
      } catch (err) {
        if (!disposed && token === generation) {
          console.error('皮肤加载失败', err);
          setCurrent(prev => prev ?? { pack: null, revision: 0 });
        }
      }
    }
    // A preset edit changes behavior only. Keep the current asset revision and solid mask.
    async function updateLife() {
      const token = generation;
      const latest = ++lifeGeneration;
      const life = await invoke(CMD.get_life).catch(console.error);
      if (!life || disposed || token !== generation || latest !== lifeGeneration) return;
      setCurrent(prev => prev?.pack?.manifest.id === life.skin_id
        ? { ...prev, pack: { ...prev.pack, life } } : prev);
    }
    const subscriptions = isTauri()
      ? [listen(EVT.skin_changed, refresh), listen(EVT.hot_reload_assets, refresh), listen(EVT.life_changed, updateLife)] : [];
    void refresh();
    return () => {
      disposed = true;
      subscriptions.forEach(p => void p.then(stop => stop()).catch(console.error));
    };
  }, []);
  return current ? <SkinContext.Provider value={current}>{children}</SkinContext.Provider> : null;
}
