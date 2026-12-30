import type { Action, Life } from '../interaction/lifeDirector';

type When = Life['routines'][number]['when'];
const filters = {
  foreground: { ide: '编程', browser: '浏览器', media: '影音', game: '游戏', other: '其他' },
  period: { morning: '上午', afternoon: '下午', evening: '傍晚', night: '夜间' },
  mood: { calm: '平静', warned: '警告中', angry: '记仇中' },
};

function Conditions({ when, set }: { when: When; set: (v: When) => void }) {
  return <div className="flex gap-2">
    {(['foreground', 'period', 'mood'] as const).map((key, i) =>
      <label key={key} className="flex flex-1 flex-col gap-1">{['前台', '时段', '情绪'][i]}
      <select value={when[key] ?? ''} onChange={e => {
        const next = { ...when, [key]: e.target.value };
        if (!e.target.value) delete next[key];
        set(next);
      }}>
        <option value="">{['前台', '时段', '情绪'][i]}不限</option>
        {Object.entries(filters[key]).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select></label>)}
  </div>;
}

const common: Record<string, string> = {
  idle: '待机', warn: '警告', angry: '炸毛', comfort: '哄好', window_sit: '窗口坐姿', sleep: '深夜打盹',
};
function intentLabel(key: string, description: string) {
  if (key !== description) return description;
  return Object.hasOwn(common, key) ? common[key] : '动作 · ' + key;
}

function ActionPicker({ life, action, set, optional }: {
  life: Life; action?: Action; set: (a: Action) => void; optional?: boolean;
}) {
  return <div className="flex gap-2 min-w-0">
    <select aria-label="动作意图" value={action?.intent ?? ''} onChange={e => set({ intent: e.target.value })}>
      {optional && <option value="">不建议动作</option>}
      {Object.entries(life.intents).map(([k, v]) => <option key={k} value={k}>{intentLabel(k, v.description)}</option>)}
    </select>
    {action && <select aria-label="指定姿态" value={action.pose_id ?? ''} onChange={e =>
      set(e.target.value ? { ...action, pose_id: e.target.value } : { intent: action.intent })}>
      <option value="">自动选姿态</option>
      {life.intents[action.intent]?.pose_ids?.map(id => <option key={id} value={id}>{intentLabel(action.intent, life.intents[action.intent].description)} · {id}</option>)}
    </select>}
  </div>;
}

function ListTools<T>({ items, index, set, min = 0 }: {
  items: T[]; index: number; set: (items: T[]) => void; min?: number;
}) {
  function move(to: number) {
    const copy = items.slice();
    copy.splice(to, 0, ...copy.splice(index, 1));
    set(copy);
  }
  return <div className="flex gap-1 ml-auto">
    <button disabled={!index} onClick={() => move(index - 1)}>上移</button>
    <button disabled={index === items.length - 1} onClick={() => move(index + 1)}>下移</button>
    <button className="hub-danger" disabled={items.length <= min}
      onClick={() => set(items.filter((_, i) => i !== index))}>删除</button>
  </div>;
}

export function LifeStories({ life, update }: { life: Life; update: (v: Partial<Life>) => void }) {
  const { routines, lorebook, codex = [] } = life;
  let serial = routines.length + 1;
  while (routines.some(r => r.name.trim() === '小憩 ' + serial)) serial++;
  const step = () => ({ action: life.reactions.idle, duration_seconds: 5 });
  return <>
    <h3>关键词设定集（聊到关键词自动触发，最多注入 2 条） · {codex.length} / 40</h3>
    <p className="hub-muted">按顺序匹配本次输入与上一轮对话。命中内容会随请求发送，请勿填写敏感信息。</p>
    {codex.map((entry, i) => {
      const set = (patch: Partial<typeof entry>) =>
        update({ codex: codex.map((v, j) => i === j ? { ...entry, ...patch } : v) });
      return <article key={i}>
        <div className="flex items-center gap-2">
          <input aria-label="设定标题" placeholder="标题" value={entry.title} onChange={e => set({ title: e.target.value })} />
          <label><input type="checkbox" checked={entry.enabled !== false}
            onChange={e => set({ enabled: e.target.checked })} /> 启用</label>
          <ListTools items={codex} index={i} set={codex => update({ codex })} />
        </div>
        <label className="grid gap-1">触发词（每行一个，最多 12 个）
          <textarea rows={2} value={entry.triggers.join('\n')} onChange={e => set({ triggers: e.target.value.split('\n') })} />
        </label>
        <textarea className="w-full" aria-label="设定内容" placeholder="设定内容（1–400 字）"
          value={entry.content} onChange={e => set({ content: e.target.value })} />
        <ActionPicker life={life} optional action={entry.suggest} set={a => set({ suggest: a.intent ? a : undefined })} />
      </article>;
    })}
    <button className="hub-tint hub-link" disabled={codex.length >= 40} onClick={() =>
      update({ codex: [...codex, { title: '', content: '', triggers: [''], enabled: true }] })}>＋ 新增设定</button>
    <h3>情境演出（按窗口/时段/心情触发） · {lorebook.length}</h3>
    <p className="hub-muted">至少选一个条件，所选条件需同时满足。按从上到下的顺序匹配。</p>
    <p className="hub-muted">只在对话时参考首条匹配的背景。请勿填写密码等敏感信息。</p>
    {lorebook.map((entry, i) => {
      const set = (patch: Partial<typeof entry>) =>
        update({ lorebook: lorebook.map((v, j) => i === j ? { ...entry, ...patch } : v) });
      return <article key={i}>
        <div className="flex items-center">词条 {i + 1}
          <ListTools items={lorebook} index={i} set={lorebook => update({ lorebook })} />
        </div>
        <Conditions when={entry.when} set={when => set({ when })} />
        <textarea className="w-full" placeholder="背景参考（1–500 字）" value={entry.note}
          onChange={e => set({ note: e.target.value })} />
        <ActionPicker life={life} optional action={entry.suggest} set={a => set({ suggest: a.intent ? a : undefined })} />
      </article>;
    })}
    <button className="hub-tint hub-link" onClick={() =>
      update({ lorebook: [...lorebook, { when: { mood: 'calm' }, note: '平静时，一起轻松聊聊今天的小事。' }] })}>＋ 新增词条</button>

    <h3>微剧本 · {routines.length}</h3>
    {routines.map((r, i) => {
      const set = (patch: Partial<typeof r>) =>
        update({ routines: routines.map((v, j) => i === j ? { ...r, ...patch } : v) });
      const total = r.steps.reduce((n, s) => n + s.duration_seconds, 0);
      return <article key={i}>
        <div className="flex flex-wrap items-center gap-2">
          <input placeholder="剧本名称" value={r.name} onChange={e => set({ name: e.target.value })} />
          <label>冷却 <input type="number" min={5} max={1440} value={r.cooldown_minutes || ''}
            onChange={e => set({ cooldown_minutes: Number(e.target.value) })} /> 分钟</label>
          <ListTools items={routines} index={i} set={routines => update({ routines })} />
        </div>
        <Conditions when={r.when} set={when => set({ when })} />
        <p className={total > r.cooldown_minutes * 60 ? 'hub-danger' : 'hub-muted'}>
          {r.steps.length} / 8 步 · 共 {total} 秒，冷却上限 {r.cooldown_minutes * 60} 秒
        </p>
        {r.steps.map((s, j) => {
          const change = (patch: Partial<typeof s>) =>
            set({ steps: r.steps.map((v, k) => k === j ? { ...s, ...patch } : v) });
          return <div key={j} className="hub-card p-2 rounded-xl space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <b className="hub-link">{j + 1}</b>
              <ActionPicker life={life} action={s.action} set={action => change({ action })} />
              <input type="number" aria-label="停留秒数" min={1} max={120} value={s.duration_seconds || ''}
                onChange={e => change({ duration_seconds: Number(e.target.value) })} /> 秒
              <ListTools items={r.steps} index={j} min={2} set={steps => set({ steps })} />
            </div>
            <input className="w-full" placeholder="可选短句，最多 60 字" value={s.line ?? ''}
              onChange={e => change({ line: e.target.value || undefined })} />
          </div>;
        })}
        <button disabled={r.steps.length >= 8} onClick={() => set({ steps: [...r.steps, step()] })}>＋ 添加步骤</button>
      </article>;
    })}
    <button className="hub-tint hub-link" onClick={() => update({
      routines: [...routines, { name: '小憩 ' + serial, when: { mood: 'calm' }, cooldown_minutes: 5, steps: [step(), step()] }],
    })}>＋ 新增剧本</button>
  </>;
}
