import { useEffect, useRef, useState } from 'react';
import { CMD, invoke, type Notebook, type NoteEdit, type LoopNote } from '../../services/commands';
import { listen, EVT } from '../../services/events';
import { CardTitle } from './HubIcon';
import { button, field } from './Profiles';
import type { FlashFn } from './hubShared';

const panel = 'hub-card border hub-border rounded-2xl p-4 space-y-3 text-xs';
const primary = 'hub-primary px-3 py-1.5';
const date = (at: number) => new Date(at * 1000).toLocaleDateString();
const empty = { text: '', mood: '', keywords: '' };
type Save = (edit: NoteEdit) => Promise<boolean>;

function Impression({ title, value, kind, limit, save }: {
  title: string; value: string; kind: 'about' | 'bond'; limit: number; save: Save;
}) {
  const [draft, setDraft] = useState<string>();
  const text = draft ?? value;
  const count = [...text].length;
  return <div className="rounded-xl hub-tint p-3 space-y-2">
    <div className="flex items-center justify-between">
      <strong>{title}</strong><span className="hub-muted">{count} / {limit}</span>
    </div>
    <textarea aria-label={title} className={field + ' w-full leading-5'} rows={4}
      placeholder="我们再聊一聊，这里就会慢慢写满。"
      value={text} onChange={e => setDraft(e.target.value)} />
    <div className="flex justify-end gap-2">
      <button className={button} onClick={() => setDraft('')}>清空</button>
      <button className={primary} disabled={count > limit || value === text}
        onClick={async () => { if (await save({ kind, text })) setDraft(undefined); }}>保存</button>
    </div>
  </div>;
}

function Loops({ items, save }: { items: LoopNote[]; save: Save }) {
  const [draft, setDraft] = useState<LoopNote[]>();
  const rows = draft ?? items;
  const patch = (i: number, change: Partial<LoopNote>) =>
    setDraft(rows.map((row, j) => i === j ? { ...row, ...change } : row));
  return <div className="space-y-2">
    <div className="flex justify-between items-center">
      <strong>挂在心上的小事 · {rows.length} / 3</strong>
      <button className={button} disabled={rows.length >= 3} onClick={() => setDraft([...rows,
        { text: '', topic: '', expires_at: Math.floor(Date.now() / 1000) + 604800 }])}>＋ 记一件</button>
    </div>
    <p className="hub-muted">到期或聊天提到主题词后自动划掉。新小事保留七天，主题词至少两个字。</p>
    {rows.map((row, i) => <div key={i} className="flex flex-wrap items-center gap-2">
      <input className={field + ' flex-1'} placeholder="还有什么想问你的？" maxLength={40}
        value={row.text} onChange={e => patch(i, { text: e.target.value })} />
      <input className={field + ' w-24'} placeholder="主题词 ≥2字" maxLength={16}
        value={row.topic} onChange={e => patch(i, { topic: e.target.value })} />
      <span className="hub-muted">{date(row.expires_at)} 到期</span>
      <button className={button} onClick={() => setDraft(rows.filter((_, j) => i !== j))}>划掉</button>
    </div>)}
    <div className="flex justify-end gap-2">
      <button className={button} onClick={() => setDraft([])}>清空</button>
      <button className={primary} disabled={!draft || rows.some(row => !row.text.trim() || [...row.topic.trim()].length < 2)}
        onClick={async () => { if (await save({ kind: 'loops', items: rows })) setDraft(undefined); }}>保存小事</button>
    </div>
  </div>;
}

export default function MemoryNotebook({ skin, flash }: { skin: string; flash: FlashFn }) {
  const [book, setBook] = useState<Notebook>();
  const [busy, setBusy] = useState(false);
  const [query, search] = useState('');
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState(empty);
  const [deleting, setDeleting] = useState('');
  const generation = useRef(0);
  const saving = useRef(false);
  const save: Save = async edit => {
    if (saving.current) return false;
    const token = ++generation.current;
    saving.current = edit.kind !== 'read';
    setBusy(saving.current);
    try {
      const data = await invoke(CMD.notebook, { skin, edit });
      if (token !== generation.current) return false;
      setBook(data);
      if (saving.current) flash(edit.kind === 'reflect' ? '整理好最近的印象了' : '小本本已保存');
      return true;
    } catch (e) {
      if (token === generation.current) flash(String(e));
      return false;
    } finally {
      if (token === generation.current) { saving.current = false; setBusy(false); }
    }
  };
  useEffect(() => {
    const refresh = () => void save({ kind: 'read' });
    refresh();
    const sub = listen(EVT.memories_updated, refresh);
    window.addEventListener('focus', refresh);
    return () => {
      generation.current++;
      window.removeEventListener('focus', refresh);
      void sub.then(off => off());
    };
  }, [skin]);

  if (!book) return <button className={button} onClick={() => void save({ kind: 'read' })}>读取小本本</button>;
  const { mind, cards } = book;
  const hits = cards.filter(c => [date(c.at), c.mood, ...c.keywords, c.text].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <fieldset disabled={busy} className="space-y-3 min-w-0">
    <section className={panel}>
      <div className="flex items-center justify-between">
        <CardTitle icon="memory">对你的印象</CardTitle>
        <button className={primary} onClick={() => void save({ kind: 'reflect' })}>{busy ? '处理中…' : '整理印象'}</button>
      </div>
      <p className="hub-muted leading-5">只属于当前角色。整理时会把最近的对话和印象交给已保存的聊天模型。有密钥时，每六轮或久别重逢后自动整理。</p>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <Impression title="我眼里的你" kind="about" value={mind.about_user} limit={150} save={save} />
        <Impression title="我们的默契" kind="bond" value={mind.our_bond} limit={135} save={save} />
      </div>
      <Loops items={mind.open_loops} save={save} />
    </section>
    <section className={panel}>
      <div className="flex justify-between items-center">
        <CardTitle icon="memory">一起度过的日子 · {cards.length}</CardTitle>
        <button className={button} onClick={() => setAdding(!adding)}>{adding ? '收起' : '＋ 新增回忆'}</button>
      </div>
      {adding && <div className="hub-tint rounded-xl p-3 space-y-2">
        <textarea className={field + ' w-full'} rows={2} placeholder="那天，我们一起……" value={draft.text}
          maxLength={160} onChange={e => setDraft({ ...draft, text: e.target.value })} />
        <div className="flex gap-2">
          <input className={field + ' w-24'} placeholder="心情" value={draft.mood} maxLength={12}
            onChange={e => setDraft({ ...draft, mood: e.target.value })} />
          <input className={field + ' flex-1'} placeholder="2～6 个关键词，逗号分隔" value={draft.keywords}
            onChange={e => setDraft({ ...draft, keywords: e.target.value })} />
          <button className={primary} onClick={async () => {
            const card = { ...draft, keywords: draft.keywords.split(/[,，、]/) };
            if (await save({ kind: 'add', card })) { setDraft(empty); setAdding(false); search(''); }
          }}>保存</button>
        </div>
      </div>}
      <input className={field + ' w-full'} type="search" placeholder="搜日期、心情、关键词或回忆片段"
        value={query} onChange={e => search(e.target.value)} />
      <div className="max-h-96 overflow-y-auto space-y-2">
        {!hits.length && <p className="hub-muted py-3">{query ? '没找到相关回忆。' : '有些日子，值得单独记一页。'}</p>}
        {hits.map(c => <article key={c.id} className="hub-tint rounded-xl p-3 space-y-2">
          <div className="flex items-center gap-2">
            <time>{date(c.at)}</time><span className="hub-card px-2 py-1 rounded-full">{c.mood}</span>
            <button className="ml-auto" onClick={() => void save({ kind: 'pin', id: c.id })}>{c.pinned ? '★ 取消置顶' : '☆ 置顶'}</button>
            <button onClick={() => deleting === c.id ? void save({ kind: 'delete', id: c.id }) : setDeleting(c.id)}
              onBlur={() => setDeleting('')}>{deleting === c.id ? '确认删除' : '删除'}</button>
          </div>
          <p className="text-sm leading-6 break-words">{c.text}</p>
          <p className="hub-muted break-words">{c.keywords.map(k => '#' + k).join('　')}</p>
        </article>)}
      </div>
    </section>
  </fieldset>;
}
