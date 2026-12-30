import { SearchChoices } from './SearchChoices';
import { useEffect, useRef, useState } from 'react';
import type { Connection, Profiles } from '../../types/pet';
import { invoke, CMD } from '../../services/commands';

export const field = 'min-w-0 rounded-lg hub-card border hub-border p-2 hub-focus';
export const button = 'rounded-lg border hub-border hub-hover px-3 py-1.5 cursor-pointer';

export function changedKeyScope<T extends Connection>(before: Profiles<T>, after: Profiles<T>) {
  const scope = (url: string) => url.trim().replace(/\/+$/, '');
  return after.items.some(p => p.apiKey.startsWith('dpapi:') && !before.items.some(old =>
    old.apiKey === p.apiKey && scope(old.baseUrl) === scope(p.baseUrl)));
}

export const keyHint = '已加密密钥仅适用于原服务地址。请恢复地址，或为新地址重新输入密钥。';

export function current<T extends Connection>(set: Profiles<T>) {
  return set.items.find(p => p.id === set.active) ?? set.items[0];
}
export function update<T extends Connection>(set: Profiles<T>, patch: Partial<T>) {
  const item = current(set);
  return {...set, items: set.items.map(p => p === item ? {...item, ...patch} : p)};
}

export function ProfileBar<T extends Connection>({set, change, blank}: {
  set: Profiles<T>; change: (value: Profiles<T>) => void; blank: T;
}) {
  const [skins, setSkins] = useState<[string,string][]>([]);
  useEffect(() => { void invoke(CMD.list_skins).then(setSkins); }, []);
  const item = current(set);
  const add = (source: T) => {
    const id = crypto.randomUUID();
    change({...set, active:id, items:[...set.items, {...source,id}]});
  };
  const remove = () => {
    const items = set.items.filter(p => p !== item);
    const bindings = Object.fromEntries(Object.entries(set.bindings).filter(([,id]) => id !== item.id));
    if (items.length) change({items, bindings, active:items[0].id});
  };
  const options = set.items.map(p => <option key={p.id} value={p.id}>{p.name || '未命名'}</option>);
  return <div className="space-y-2 text-xs">
    <div className="flex items-center flex-wrap gap-2">
      全局档位
      <select className={field} value={item.id} onChange={e => change({...set,active:e.target.value})}>{options}</select>
      <input className={field} aria-label="档位名称" value={item.name} onChange={e => change(update(set,{...item,name:e.target.value}))}/>
      <button className={button} onClick={() => add(blank)}>新建</button>
      <button className={button} onClick={() => add({...item,name:item.name+' 副本'})}>复制</button>
      <button className={button} disabled={set.items.length < 2} onClick={remove}>删除</button>
    </div>
    <details><summary className="cursor-pointer hub-link">按皮肤绑定 · {Object.keys(set.bindings).length} 项</summary>
      <div className="grid grid-cols-2 gap-2 pt-2">{skins.map(([id,name]) =>
        <label key={id} className="flex flex-col gap-1">{name}
          <select className={field} value={set.bindings[id] || ''} onChange={e => {
            const bindings = {...set.bindings};
            if (e.target.value) bindings[id] = e.target.value;
            else delete bindings[id];
            change({...set,bindings});
          }}><option value="">跟随全局</option>{options}</select>
        </label>)}</div>
    </details>
  </div>;
}

export function Endpoint({item,patch,models=true,preview}: {
  item:Connection; patch:(p: Partial<Connection>)=>void; models?:boolean; preview?:(model:string)=>void;
}) {
  const [list,setList] = useState<string[]>([]);
  const [status,setStatus] = useState('');
  const request = useRef(0);
  useEffect(()=>{request.current++;setList([]);setStatus('')},[item.baseUrl,item.apiKey]);
  const fetchModels = async () => {
    const token = ++request.current;
    setStatus('加载中…');
    try {
      const result = await invoke(CMD.fetch_ai_models,{baseUrl:item.baseUrl,apiKey:item.apiKey});
      if (token !== request.current) return;
      setList([...new Set(result)]);
      setStatus(result.length ? '已加载 '+result.length+' 个模型' : '列表为空，可手动输入');
    } catch(e) { if (token === request.current) setStatus(String(e)); }
  };
  const saved = item.apiKey.startsWith('dpapi:');
  return <div className="grid grid-cols-2 gap-2 text-xs">
    <label className="flex flex-col gap-1">服务 URL · 已加密密钥与地址绑定
      <input className={field} value={item.baseUrl} onChange={e=>patch({baseUrl:e.target.value})}/>
    </label>
    <label className="flex flex-col gap-1">API Key · 本地可留空
      <input className={field} type="password" autoComplete="new-password" value={saved?'••••••••':item.apiKey}
        onFocus={e=>{if(saved)e.target.select()}} onChange={e=>patch({apiKey:e.target.value.replaceAll('•','')})}/>
    </label>
    {models && <>
      <label className="flex flex-col gap-1">模型 ID · 可直接输入
        <input className={field} value={item.model} onChange={e=>patch({model:e.target.value})}/>
      </label>
      <div className="flex flex-col gap-1">
        <button className={button} onClick={fetchModels}>拉取模型</button>
        <span className="hub-muted" role="status">{status}</span>
      </div>
      {!!list.length && <SearchChoices label="模型" options={list.map(value => ({ value, label: value }))}
        value={item.model} select={model => patch({ model })} preview={preview} />}
    </>}
  </div>;
}
