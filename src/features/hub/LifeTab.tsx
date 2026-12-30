import { SaveBar, PersonaPreview } from './HubFeedback';
import { useEffect, useRef, useState } from 'react';
import { CMD, invoke } from '../../services/commands';
import { EVT, listen } from '../../services/events';
import { usesLegacyStage, type EffectiveLife, type Life, type Overrides } from '../interaction/lifeDirector';
import { changeField, fields, overrides, validateDraft, withDaily } from './lifeDraft';
import { LifeSummary, LifeExamples } from './LifeEveryday';
import { LifeStories } from './LifeStories';
import { cardDraft, exportCharacterCard, readCharacterCard } from './characterCard';
import './life.css';
import { readJson, downloadJson } from './jsonFiles';

// Reimported touch lines can have the same values in a different key order.
const signatureOfPreset = (preset: Life['presets'][string]) => JSON.stringify(preset, (_, value) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value);

const lines = {
  poke: '普通轻点', warn: '警告', angry: '炸毛', grudge: '记仇期间再戳', comfort: '摸头哄好',
  head: '头部', belly: '肚子', tail: '尾巴', special: '特殊热区',
} as const;

export default function LifeTab({ global, autoChat, setAutoChat }: { global: string; autoChat: boolean; setAutoChat: (on: boolean) => void }) {
  const [saved, setSaved] = useState<EffectiveLife>();
  const [draft, setDraft] = useState<Life>();
  const [authorize, setAuthorize] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, notify] = useState('');
  const cardFile = useRef<HTMLInputElement>(null);
  const preview = useRef<HTMLDialogElement>(null);
  const [summary, setSummary] = useState('');
  const writing = useRef(false);
  const revision = useRef(0);
  const applied = useRef('');
  const signature = ({ skin_id, source, base, life, overrides }: EffectiveLife) =>
    JSON.stringify([skin_id, source, base, life, overrides]);
  useEffect(() => {
    let disposed = false;
    async function refresh() {
      const token = ++revision.current;
      try {
        const result = await invoke(CMD.get_life);
        if (disposed || token !== revision.current) return;
        // A delayed echo of our own save must not replace unsaved edits.
        if (signature(result) === applied.current) return;
        applied.current = signature(result);
        setAuthorize(false);
        setSaved(result);
        setDraft(result.life);
        notify('');
      } catch (error) { if (!disposed) notify(String(error)); }
    }
    const listeners = [EVT.skin_changed, EVT.hot_reload_assets, EVT.life_changed].map(event =>
      listen(event, () => {
        if (event !== EVT.life_changed || !writing.current) void refresh();
      }));
    void refresh();
    return () => {
      disposed = true;
      listeners.forEach(p => void p.then(off => off()));
    };
  }, []);

  if (!saved || !draft) return <p>{message || '正在读取灵魂配置…'}</p>;
  const { base, skin_id: skinId } = saved;
  const id = draft.active_preset;
  const preset = draft.presets[id];
  const imported = 'version' in saved.overrides;
  const dormant = usesLegacyStage(saved);
  const original = imported ? saved.life.presets[id] : base.presets[id];
  const error = validateDraft(draft);
  const active = saved.life.presets[saved.life.active_preset];
  const syncAuthorization = authorize && preset.ai_proactive && !autoChat;

  const dirty = authorize || JSON.stringify(saved.life) !== JSON.stringify(draft);
  const daily = [active.greeting_enabled, active.break_reminders, active.daily_rhythm, active.presence_enabled]
    .filter(v => v !== false).length;

  function update(patch: Partial<Life>) {
    notify('');
    setDraft(prev => prev && { ...prev, ...patch });
  }
  const save = async (mode: 'reset' | 'save' | 'select' | 'import' | 'disable' | 'enable' | 'roam', selected = id, file?: File) => {
    if (writing.current) return;
    writing.current = true;
    const token = ++revision.current;
    setBusy(true);
    try {
      // Quick controls persist only their own fields. Keep unrelated edits in the draft.
      const quick = (life: Life): Life => {
        if (mode === 'disable' || mode === 'enable') return withDaily(life, mode === 'enable');
        if (mode === 'roam') return { ...life, presets: { ...life.presets, [id]: {
          ...life.presets[id], allow_roam: dormant || active.allow_roam === false,
        } } };
        return { ...life, active_preset: selected };
      };
      const immediate = ['select', 'disable', 'enable', 'roam'].includes(mode);
      const target = immediate ? quick(saved.life) : draft;
      let patch: Life | Overrides = {};
      if (file) {
        const doc = await readJson(file);
        if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !Object.keys(doc).length)
          throw Error('请选择 life.json v1 或非空的用户覆写文件');
        patch = doc as Life | Overrides; // Rust validates every field against the active skin before writing.
      } else if (mode !== 'reset') {
        patch = imported ? target : overrides(base, target);
        if (!imported && (mode === 'select' || mode === 'roam' || !dormant || !usesLegacyStage({ ...saved, overrides: patch }))) {
          patch.active_preset = target.active_preset;
        }
      }
      const result = mode === 'reset'
        ? await invoke(CMD.reset_life_overrides, { skinId })
        : await invoke(CMD.save_life_overrides, { skinId, overrides: patch });
      if (token !== revision.current) return;
      setSaved(result);
      applied.current = signature(result);
      setDraft(immediate ? quick(draft) : result.life);
      if (mode === 'save' && syncAuthorization) setAutoChat(true);
      if (!immediate || mode === 'select') setAuthorize(false);
      notify(mode === 'select' ? '已切换预设，其他编辑请单独保存' : '已生效');
    } catch (e) { notify((file ? '导入失败，请核对字段和皮肤动作。' : '') + String(e)); }
    finally { writing.current = false; setBusy(false); }
  };

  async function importCard(file?: File) {
    if (!file || writing.current || !draft) return;
    const token = ++revision.current;
    setBusy(true);
    try {
      const card = await readCharacterCard(file);
      if (token !== revision.current) return;
      update(cardDraft(draft, card));
      const { name, persona_prompt, example_dialogues } = card.preset;
      setSummary([name && '名称 · ' + name, persona_prompt && '人设 ' + [...persona_prompt].length + ' 字',
        example_dialogues && '示范对话 ' + example_dialogues.length + ' 组',
        card.preset.touch_lines && '含行为参数与触碰台词',
        card.preset.ai_proactive && '允许主动搭话（受全局授权限制）',
        card.replaceBook ? '替换共享设定集 ' + card.codex.length + ' 条' : '保留原设定集'].filter(Boolean).join('，'));
      preview.current?.showModal();
    } catch (e) { if (token === revision.current) notify('角色卡导入失败 · ' + String(e)); }
    finally { setBusy(false); }
  }

  const switches = [
    { title: '本地日常陪伴', checked: daily > 0,
      hint: daily === 4 ? '问候、久坐提醒、小日子和切窗陪伴' : '已开启 ' + daily + ' 项，可在工坊单独调整',
      toggle: () => save(daily ? 'disable' : 'enable') },
    { title: '允许自主桌面漫游', checked: !dormant && active.allow_roam !== false,
      hint: '沿任务栏散步，偶尔坐上窗沿。鼠标靠近就停步。',
      toggle: () => save('roam') },
    { title: 'AI 主动搭话授权', checked: autoChat,
      hint: syncAuthorization ? '保存更改将同步开启全局授权，可能产生 API 费用。'
        : !autoChat ? '全局关闭。开启后可能产生 API 费用。'
        : dormant ? '兼容模式下，闲置 30 分钟后可以搭话。'
        : !active.ai_proactive || active.stay_quiet ? '全局已授权，当前性格保持安静。可在工坊开启主动搭话。'
        : '已全局授权，当前性格搭话间隔至少 ' + active.ai_interval_minutes + ' 分钟。',
      toggle: () => { setAuthorize(false); setAutoChat(!autoChat); } },
  ];

  return <fieldset disabled={busy} className="life-panel text-xs space-y-3 min-w-0">
    <header className="sticky top-0 z-10 hub-solid py-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-bold">{saved.skin_name || skinId}</h2>
        <span className="hub-tint hub-link rounded-full px-2 py-1">
          {imported ? '已导入 v1' : dormant ? '兼容模式 · 点选定制' : saved.source === 'skin' ? '皮肤包 life.json' : '内置兼容默认'}
        </span>
      </div>
      {error && <p role="alert" className="hub-danger">{error}</p>}
      {message && <p role="status" className="hub-link break-all">{message}</p>}
    </header>
    <section className="hub-card rounded-2xl p-4 space-y-4">
      <div className="life-card-header">
        <div>
          <h3>角色性格卡</h3>
          <p className="hub-muted">系统内置预设与自定义性格，点击卡片立即切换</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="hub-link hub-tint" title="导入 PNG / JSON 至当前草稿"
            onClick={() => cardFile.current?.click()}>导入角色卡</button>
          <button className="hub-hover border" title="导出当前草稿与共享设定集（JSON）" disabled={!!error}
            onClick={() => downloadJson(skinId + '.card', () => exportCharacterCard(draft), notify)}>导出当前角色卡</button>
        </div>
      </div>
      <dialog ref={preview} className="hub-solid m-auto rounded-2xl p-5 max-w-sm space-y-3">
        <strong>角色卡导入预览</strong>
        <p className="break-all">{summary}</p>
        <p>已填入草稿。请核对内容，点击保存后才会生效。</p>
        <button className="hub-link" onClick={() => {
          preview.current?.close();
          const editor = cardFile.current?.closest('details');
          const workshop = editor?.parentElement?.closest('details');
          if (workshop && editor) {
            workshop.open = editor.open = true;
            editor.scrollIntoView({ block: 'start' });
          }
        }}>查看草稿</button>
      </dialog>
      <div className="life-presets" role="group" aria-label="性格预设，点选立即生效">
        {Object.entries(draft.presets).map(([key, p]) => {
          const selected = !dormant && id === key;
          const custom = signatureOfPreset(p) !== signatureOfPreset(base.presets[key]);
          const intro = p.persona_prompt?.trim().match(/^[^。！？\n.!?]+[。！？.!?]?/)?.[0] || '沿用皮肤的角色设定';
          const traits = [
            p.ai_proactive && !p.stay_quiet ? '主动搭话' : '安静低扰',
            p.angry_hits >= 6 ? '耐戳好脾气' : p.grudge_minutes >= 5 ? '易炸毛记仇' : '容易炸毛',
            p.allow_roam !== false ? '自由漫游' : '原地陪伴',
          ];
          return <button key={key} aria-pressed={selected} onClick={() => !selected && save('select', key)}
            className={'life-preset text-left hub-hover ' + (selected ? 'hub-tint' : 'hub-solid')}>
            <span className="life-card-header">
              <strong title={p.name}>{selected && '✓ '}{p.name}</strong>
              <small className="hub-link">{custom ? '已自定义' : '系统预设'}</small>
            </span>
            <span className="life-intro hub-muted">{intro}</span>
            <span className="life-traits">{traits.map(tag => <small key={tag}>{tag}</small>)}</span>
          </button>;
        })}
      </div>
      <div>
        {switches.map(({ title, hint, checked, toggle }) =>
          <label className="life-switch" key={title}>
            <span><strong>{title}</strong><small className="hub-muted">{hint}</small></span>
            <input type="checkbox" role="switch" checked={checked} onChange={toggle} />
          </label>)}
      </div>
    </section>
    <details className="hub-card rounded-2xl p-4 space-y-3">
      <summary>导演工坊 · 高级自定义</summary>
      <LifeSummary skin={skinId} />
      <details className="hub-solid rounded-xl p-3 space-y-3">
        <summary>01　配置文件与恢复</summary>
        <div className="flex flex-wrap gap-2">
          <button className="hub-hover" disabled={!!error}
            onClick={() => downloadJson(skinId + '.life', () => draft, notify)}>导出 JSON</button>
          <button className="hub-hover" title="导入后立即替换当前角色的用户覆写" onClick={() => document.getElementById('life-import')?.click()}>导入 JSON</button>
          <input hidden type="file" id="life-import" accept=".json" onChange={e => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void save('import', id, file);
          }} />
          <button className="hub-hover" title="清除本角色全部用户覆写"
            onClick={() => save('reset')}>一键恢复官方预设</button>
          <button className="hub-hover" onClick={() => save('disable')}>一键关闭本地日常</button>
        </div>
      </details>
      <details className="hub-card rounded-2xl p-4 space-y-3">
        <summary>02　调整全部行为参数 · {preset.name}</summary>
        <p className="hub-muted">● 表示{imported ? '尚未保存的修改' : '偏离官方值'}。数字框可填写滑块范围以外的合法值。警告和炸毛次数会自动联动，确保先警告再炸毛。安静模式与主动搭话互斥，开启一项会关闭另一项。勾选 AI 主动搭话并保存会同时打开全局授权。</p>
        <div className="grid grid-cols-2 gap-3">
          {fields.map(([key, label, min, max, low = 0, high = 100]) => {
            const value = preset[key] ?? true;
            const change = (v: boolean | number) => {
              if (key === 'ai_proactive') setAuthorize(!autoChat && !!v);
              if (key === 'stay_quiet' && v) setAuthorize(false);
              update({ presets: { ...draft.presets, [id]: changeField(preset, key, v) } });
            };
            return <div key={key} className="hub-solid rounded-xl p-3 space-y-2">
              <div className="flex items-center gap-2 min-h-7">
                <label htmlFor={key}>{label}</label>
                {value !== original[key] && <button className="hub-link" title={String(original[key])}
                  onClick={() => change(original[key] ?? true)}>● ↺ 复位</button>}
                {typeof value === 'boolean' && <input className="ml-auto" type="checkbox" id={key}
                  checked={value && (key !== 'ai_proactive' || autoChat || authorize)} onChange={e => change(e.target.checked)} />}
              </div>
              {typeof value === 'number' && <div className="flex items-center gap-2">
                <input className="flex-1 min-w-0" title={'常用范围 ' + low + '–' + high} id={key} type="range" min={low} max={high}
                  value={Number.isFinite(value) ? Math.max(low, Math.min(high, value)) : low} onChange={e => change(Number(e.target.value))} />
                <input type="number" aria-label={label} min={min} max={max} value={Number.isNaN(value) ? '' : value}
                  onChange={e => change(e.target.valueAsNumber)} />
              </div>}
            </div>;
          })}
        </div>
      </details>
      <details className="hub-card rounded-2xl p-4 space-y-3">
        <summary>03　角色卡与触碰台词 · {preset.name}</summary>
        <label className="block border border-dashed focus-within:ring-2 rounded-xl p-4 text-center cursor-pointer hub-link hub-hover"
          onDragOver={e => e.preventDefault()} onDrop={e => {
            e.preventDefault();
            if (!busy) void importCard(e.dataTransfer.files[0]);
          }}>
          拖入或选择酒馆角色卡（PNG / JSON）
          <small className="block hub-muted">支持 V2、V3 和独立设定集。仅更新草稿，保存后生效。</small>
          <input ref={cardFile} className="sr-only" type="file" accept=".json,.png" onChange={e => {
            void importCard(e.target.files?.[0]);
            e.target.value = '';
          }} />
        </label>
        <label className="grid gap-1">角色名称
          <input value={preset.name} onChange={e =>
            update({ presets: { ...draft.presets, [id]: { ...preset, name: e.target.value } } })} />
        </label>
        <PersonaPreview key={skinId} global={global} style={preset.persona_prompt || ''} />
        <label className="grid gap-1">主角色设定 · 留空沿用皮肤人设，全局补充可在「AI 与记忆」编辑
          <textarea rows={5} value={preset.persona_prompt} placeholder="留空沿用皮肤人设"
            onChange={e => update({ presets: { ...draft.presets, [id]: { ...preset, persona_prompt: e.target.value } } })} />
        </label>
        <LifeExamples pairs={preset.example_dialogues ?? []} onChange={example_dialogues =>
          update({ presets: { ...draft.presets, [id]: { ...preset, example_dialogues } } })} />
        <p className="hub-muted">警告、炸毛等反应优先。普通轻点优先匹配姿态专属台词，再匹配部位。填写的短句会和皮肤台词轮换，留空沿用皮肤台词。</p>
        <div className="grid grid-cols-3 gap-3">
          {(Object.keys(lines) as (keyof typeof lines)[]).map(key =>
            <label key={key} className="grid gap-1">{lines[key]}
              <input maxLength={60} placeholder="沿用默认" value={preset.touch_lines[key] ?? ''}
                onChange={e => update({ presets: { ...draft.presets, [id]: { ...preset,
                  touch_lines: { ...preset.touch_lines, [key]: e.target.value } } } })} />
            </label>)}
        </div>
      </details>
      <details className="hub-card rounded-2xl p-4 space-y-3">
        <summary>04　关键词设定集、情境演出与微剧本 · 全部预设共用</summary>
        <LifeStories life={draft} update={update} />
      </details>
    </details>
    <SaveBar dirty={dirty} invalid={!!error} save={() => save('save')}
      discard={() => { setDraft(saved.life); setAuthorize(false); notify(''); }} />
  </fieldset>;
}
