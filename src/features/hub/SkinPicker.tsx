import { HubIcon } from './HubIcon';
import { CustomSelect } from './CustomSelect';
import { DraftContext } from './HubFeedback';
import { useContext, useEffect, useState } from 'react';
import { EVT, listen } from '../../services/events';
import { CMD, invoke } from '../../services/commands';
import { getSkin, preloadDefault } from '../skin/skinAssets';

export function SkinPicker({ skinId, editingLife }: { skinId: string; editingLife: boolean }) {
  const guard = useContext(DraftContext);
  const [packs, setPacks] = useState<[string, string][]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function refresh(reload = false) {
    try {
      const entries = await invoke(CMD.list_skins);
      setPacks(entries);
      if (reload && skinId) return await change(skinId);
      setError('');
    } catch (err) { setError(String(err)); }
  }
  useEffect(() => { void refresh(); }, [skinId]);
  useEffect(() => {
    const listener = listen(EVT.skin_changed, () => { void refresh(); });
    return () => { void listener.then(stop => stop()).catch(console.error); };
  }, []);
  async function change(id: string) {
    if (editingLife && guard?.current && !window.confirm('切换角色将放弃尚未保存的灵魂更改，继续吗？')) return;
    setBusy(true);
    try {
      const pack = await getSkin(id);
      await preloadDefault(pack);
      await invoke(CMD.set_skin, { id });
      setError('');
    } catch (err) { setError(String(err)); }
    finally { setBusy(false); }
  }
  return <div className="hub-picker">
    <div className="flex items-center justify-between hub-muted">
      当前角色
      <button type="button" title="重新扫描角色皮肤" aria-label="重新扫描角色皮肤"
        disabled={busy} onClick={() => void refresh(true)}><HubIcon name="reload" size={15} /></button>
    </div>
    <CustomSelect label="当前角色" value={skinId} disabled={busy}
      options={packs.map(([value, label]) => ({ value, label }))} onChange={id => void change(id)} />
    {error && <p role="alert" className="mt-2 hub-danger break-all">{error}</p>}
  </div>;
}
