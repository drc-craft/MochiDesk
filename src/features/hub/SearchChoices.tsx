import { useState } from 'react';

type Choice = { label: string; value: string; group?: string };
interface Props {
  label: string;
  options: Choice[];
  value: string;
  select: (id: string) => void;
  preview?: (id: string) => void;
  remove?: (id: string) => void;
}

export function SearchChoices({ label, options, value, select, preview, remove }: Props) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(50);
  const keyword = query.trim().toLowerCase();
  const matches = options.filter(o => (o.label + ' ' + o.value).toLowerCase().includes(keyword));
  return <div className="col-span-full hub-solid border hub-border rounded-xl p-2 space-y-1">
    <div className="flex items-center gap-2 px-2">
      <input type="search" className="flex-1 min-w-0 py-2" aria-label={'搜索' + label}
        placeholder={'搜索' + label + '名称或 ID'} value={query}
        onChange={e => { setQuery(e.target.value); setLimit(50); }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter' && matches.length) select(matches[0].value);
        }} />
      <small className="hub-muted">{matches.length} / {options.length}</small>
    </div>
    <div className="max-h-44 overflow-y-auto thin-scroll">
      {!matches.length && <p className="hub-muted p-2">无匹配结果，试试其他关键词</p>}
      {matches.slice(0, limit).map(({ label, value: id, group }, i) =>
        <div key={id}>
          {group && group !== matches[i - 1]?.group && <h4 className="hub-muted px-2 pt-2">{group}</h4>}
          <div className={'flex items-center rounded-lg gap-2 px-2 hub-hover ' + (id === value ? 'hub-tint hub-link' : '')}>
            <button aria-pressed={id === value} title={id} className="flex-1 text-left truncate py-2"
              onClick={() => select(id)}>{id === value ? '✓  ' : ''}{label}</button>
            {preview && <button className="hub-link" onClick={() => preview(id)}>▷ 试听</button>}
            {remove && group === '我的克隆' && <button className="hub-danger" onClick={() => remove(id)}>删除</button>}
          </div>
        </div>)}
      {matches.length > limit && <button className="hub-link p-2" onClick={() => setLimit(limit + 50)}>显示更多</button>}
    </div>
  </div>;
}
