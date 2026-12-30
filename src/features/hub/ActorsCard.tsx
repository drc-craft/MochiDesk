import { useCallback, useEffect, useRef, useState } from 'react';
import { CMD, invoke, type CastMember } from '../../services/commands';
import { EVT, listen } from '../../services/events';
import { CardTitle } from './HubIcon';
import { CustomSelect } from './CustomSelect';
import type { FlashFn } from './hubShared';

export function ActorsCard({ flash }: { flash: FlashFn }) {
  const [actors, setActors] = useState<CastMember[]>([]);
  const [skins, setSkins] = useState<{ value: string; label: string }[]>([]);
  const [chosen, choose] = useState('');
  const [busy, setBusy] = useState(false);
  const notify = useRef(flash);
  notify.current = flash;
  const revision = useRef(0);
  const refresh = useCallback(async () => {
    const ticket = ++revision.current;
    try {
      const [online, packs] = await Promise.all([invoke(CMD.actor_cast), invoke(CMD.list_skins)]);
      if (ticket !== revision.current) return;
      setActors(online);
      setSkins(packs.map(([value, label]) => ({ value, label })));
      choose(old => packs.some(([id]) => id === old) ? old : packs[0]?.[0] ?? '');
    } catch (error) { if (ticket === revision.current) notify.current(String(error)); }
  }, []);

  useEffect(() => {
    const subs = [EVT.actors_changed, EVT.skin_changed, EVT.life_changed].map(event => listen(event, refresh));
    void refresh();
    return () => {
      revision.current++;
      subs.forEach(sub => void sub.then(stop => stop()));
    };
  }, [refresh]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try { await action(); }
    catch (error) { flash(String(error)); }
    finally { await refresh(); setBusy(false); }
  }

  const full = actors.length >= 4;
  const button = 'px-3 py-2 rounded-lg whitespace-nowrap disabled:opacity-50';
  return <section className="rounded-2xl border hub-border hub-card p-4 space-y-3">
    <div className="flex items-center justify-between gap-2">
      <CardTitle icon="life">同台伴宠管理</CardTitle>
      <span className="hub-link tabular-nums">{actors.length} / 4 在线</span>
    </div>
    <p className="hub-muted">最多召唤 3 只伴宠。下次启动只保留主宠，聊天和语音由主宠负责。</p>
    {actors.slice(1).map(({label, id, preset, options}) => <div key={label} className="flex items-center gap-3">
      <span className="hub-text">伴宠 {Number(label.slice(-1)) - 1}</span>
      <CustomSelect label={label + ' 皮肤'} value={id} options={skins} disabled={busy}
        onChange={skin => void run(() => invoke(CMD.change_actor_skin, { label, id: skin }))} />
      <CustomSelect label={label + ' 性格预设'} value={preset} disabled={busy}
        options={options.map(([value, label]) => ({value, label}))}
        onChange={key => void run(() => invoke(CMD.change_actor_preset, {label, id, preset:key}))} />
      <button type="button" className={button + ' hub-hover border hub-border hub-text'} disabled={busy}
        onClick={() => void run(() => invoke(CMD.dismiss_actor, { label }))}>遣返</button>
    </div>)}
    <div className="flex items-center gap-3">
      <CustomSelect label="新伴宠皮肤" options={skins} value={chosen} onChange={choose} disabled={busy || full} />
      <button type="button" className={button + ' hub-primary'} disabled={busy || full || !chosen}
        onClick={() => void run(() => invoke(CMD.summon_actor, { id: chosen }))}>{full ? '已满员' : '召唤伴宠'}</button>
      {actors.length > 1 && <button type="button" disabled={busy} className="hub-link whitespace-nowrap"
        onClick={() => void run(() => invoke(CMD.dismiss_actor, {}))}>全部遣返</button>}
    </div>
  </section>;
}
