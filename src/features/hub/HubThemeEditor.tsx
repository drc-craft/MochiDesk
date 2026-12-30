import { CardTitle } from './HubIcon';
import { CustomSelect } from './CustomSelect';
import { useState } from 'react';
import { readJson, downloadJson } from './jsonFiles';
import { themeImage, verifyBackground } from './themeImage';
import { defaults, parseTheme, presets, type HubTheme } from './hubTheme';

interface Props {
  value?: HubTheme;
  change: (theme: HubTheme, commit: boolean) => void;
}

export function HubThemeEditor({ value = defaults, change }: Props) {
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);
  async function load(file: File, image: boolean) {
    setLoading(true);
    try {
      if (image) patch({ background: await themeImage(file) });
      else {
        const theme = parseTheme(await readJson(file));
        await verifyBackground(theme.background);
        change(theme, true);
      }
      setStatus(image ? '背景已更新' : '主题已导入');
    } catch (e) { setStatus('导入失败，请检查文件。' + String(e)); }
    finally { setLoading(false); }
  }
  const patch = (partial: Partial<HubTheme>, commit = true) => change({ ...value, ...partial }, commit);
  return <fieldset disabled={loading} className="hub-card rounded-2xl p-4 space-y-3 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      <div className="mr-auto"><CardTitle icon="theme">主题工坊</CardTitle></div>
      <div role="status" className="hub-link break-all">{loading ? '读取中…' : status}</div>
      {(['skin', 'preset', 'custom'] as const).map((mode, i) =>
        <button type="button" key={mode} aria-pressed={mode === value.mode}
          className={'px-3 py-1.5 rounded-lg ' + (mode === value.mode ? 'hub-primary' : 'hub-hover')}
          onClick={() => patch({ mode })}>
          {['跟随角色皮肤', '精选主题', '自定义'][i]}
        </button>)}
      <button type="button" className="hub-muted px-2" onClick={() => { setStatus(''); change(defaults, true); }}>重置</button>
    </div>
    {value.mode === 'preset' && <div className="theme-swatches grid grid-cols-5 gap-2">
      {Object.entries(presets).map(([key, [name, bg, accent]]) =>
        <button type="button" key={key} aria-pressed={value.preset === key}
          onClick={() => patch({ preset: key as HubTheme['preset'] })}
          style={{ background: bg, color: accent, borderColor: value.preset === key ? accent : 'transparent' }}
          className="rounded-xl border-2 py-2 font-semibold">
          {value.preset === key ? '✓ ' : '● '}{name}
        </button>)}
    </div>}
    {value.mode === 'custom' && <div className="flex flex-wrap items-center gap-4">
      <label className="flex items-center gap-2">强调色
        <input type="color" className="w-8" value={value.accent}
          onChange={e => patch({ accent: e.target.value })} />
      </label>
      <CustomSelect label="背景基调" value={value.base}
        options={[{ value: 'ink', label: '深邃黑' }, { value: 'gray', label: '柔和灰' }, { value: 'cream', label: '奶油白' }]}
        onChange={base => patch({ base: base as HubTheme['base'] })} />
      {(['radius', 'opacity'] as const).map(field =>
        <label key={field} className="flex flex-col gap-1">
          {field === 'radius' ? '圆角 ' + value.radius + ' px' : '面板不透明度 ' + value.opacity + '%'}
          <input type="range" min={field === 'radius' ? 0 : 10} max={field === 'radius' ? 24 : 100}
            value={value[field]} onChange={e => patch({ [field]: +e.target.value }, false)}
            onPointerUp={e => patch({ [field]: +e.currentTarget.value })}
            onKeyUp={e => patch({ [field]: +e.currentTarget.value })} />
        </label>)}
    </div>}
    <div className="border-t hub-border pt-4 grid grid-cols-2 gap-4 items-center">
      <div className="space-y-2">
        <strong>界面紧凑度</strong>
        <div className="flex gap-1 hub-solid p-1 rounded-xl">
          {(['compact','standard','cozy'] as const).map((density, i) =>
            <button key={density} aria-pressed={density === value.density} onClick={() => patch({ density })}
              className={'flex-1 rounded-lg py-1.5 ' + (density === value.density ? 'hub-primary' : 'hub-hover')}>
              {['紧凑','标准','舒适'][i]}
            </button>)}
        </div>
      </div>
      <label className="grid gap-4">字体缩放 · {value.fontScale}%
        <input type="range" min={85} max={125} step={5} value={value.fontScale}
          onChange={e => patch({ fontScale: +e.target.value }, false)}
          onPointerUp={e => patch({ fontScale: +e.currentTarget.value })}
          onKeyUp={e => patch({ fontScale: +e.currentTarget.value })} />
      </label>
      <div className="space-y-2">
        <strong>本地背景</strong>
        <p className="hub-muted">最多 5 MB，导出主题会包含压缩后的图片。</p>
        <button className="hub-tint hub-link rounded-lg px-3 py-2"
          onClick={() => document.getElementById('hub-image')?.click()}>选择图片</button>
        <input hidden type="file" id="hub-image" accept="image/png,image/jpeg,image/webp" onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void load(file, true);
        }} />
        {value.background && <button className="hub-danger ml-3" onClick={() => patch({ background: '' })}>移除</button>}
      </div>
      <label className="grid gap-4">磨砂模糊 · {value.blur} px
        <input type="range" min={0} max={20} value={value.blur} disabled={!value.background}
          onChange={e => patch({ blur: +e.target.value }, false)}
          onKeyUp={e => patch({ blur: +e.currentTarget.value })}
          onPointerUp={e => patch({ blur: +e.currentTarget.value })} />
      </label>
    </div>
    <div className="border-t hub-border pt-3 flex items-center gap-3">
      <button className="hub-primary px-3 py-2" onClick={() => downloadJson('MochiDesk.theme', () => parseTheme(value), setStatus)}>导出 JSON</button>
      <button className="hub-hover rounded-lg px-3 py-2" onClick={() => document.getElementById('hub-json')?.click()}>导入 JSON</button>
      <input hidden type="file" id="hub-json" accept=".json" onChange={e => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) void load(file, false);
      }} />
    </div>
  </fieldset>;
}
