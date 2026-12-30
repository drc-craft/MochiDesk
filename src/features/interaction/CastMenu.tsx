import { CMD, invoke, type CastMember } from '../../services/commands';
import { windowLabel } from '../../services/windows';

export type CastPage = 'cast' | 'skin' | 'preset';
export const row = 'flex items-center gap-2 px-2.5 py-1.5 text-left rounded-xl hover:bg-[var(--skin-hover)] disabled:opacity-50';
export function CastMenu({ page, actors, skins, back, send }: {
  page: CastPage; actors: CastMember[]; skins: [string,string][]; back: () => void;
  send: (action?:string, value?:string) => Promise<void>;
}) {
  const self = actors.find(a => 'menu-' + a.label === windowLabel());
  async function run(action: Promise<void>) {
    try { await action; await send(); }
    catch (error) { await send('notice', String(error)); }
  }
  return <>
    <button className={row} onClick={back}>‹ 返回</button>
    {page === 'cast' && actors.length > 1 && <>
      <button className={row + ' skin-accent font-semibold'} onClick={() => send('theatre')}>来段小剧场</button>
      {actors.slice(1).map(({label,id}) => <button key={label} className={row}
        onClick={() => run(invoke(CMD.dismiss_actor,{label}))}>
        <span className="truncate">伴宠 {Number(label.at(-1))-1} · {skins.find(([k]) => k === id)?.[1] || id}</span>
        <span className="ml-auto shrink-0">遣返</span>
      </button>)}
      <button className={row} onClick={() => run(invoke(CMD.dismiss_actor,{}))}>全部遣返</button>
    </>}
    {page === 'preset' && self?.options.map(([preset,name]) =>
      <button key={preset} className={row} disabled={preset === self.preset}
        onClick={() => run(invoke(CMD.change_actor_preset,{label:self.label,id:self.id,preset}))}>
        {preset === self.preset && '✓ '}{name}
      </button>)}
    {page !== 'preset' && skins.map(([id,name]) =>
      <button className={row} key={id} disabled={page === 'cast' ? actors.length >= 4 : !self || id === self.id}
        onClick={() => run(page === 'cast' ? invoke(CMD.summon_actor,{id}) :
          invoke(CMD.change_actor_skin,{label:self!.label,id}))}>
        {page === 'cast' ? '召唤 ' : id === self?.id ? '✓ ' : ''}{name || id}
      </button>)}
  </>;
}
