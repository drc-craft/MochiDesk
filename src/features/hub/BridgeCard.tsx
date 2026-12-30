import { useEffect, useState } from 'react';
import { CMD, invoke } from '../../services/commands';
import type { AppConfig } from '../../types/pet';
import type { SaveAppFn } from './hubShared';

const example = `$b = Get-Content -Raw "$HOME/.mochidesk/bridge.json" | ConvertFrom-Json
Invoke-RestMethod "$($b.url)/v1/state" -Headers @{ Authorization = "Bearer $($b.token)" } -MaximumRedirection 0`;

export function BridgeCard({ config, save }: { config: AppConfig['bridge']; save: SaveAppFn }) {
  const [url, setUrl] = useState<string | null>(null);
  const [port, setPort] = useState(String(config.port));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    let active = true;
    setPort(String(config.port));
    void invoke(CMD.bridge_status).then(value => { if (active) setUrl(value); })
      .catch(() => { if (active) setMessage('无法读取监听状态'); });
    return () => { active = false; };
  }, [config]);

  async function update(enabled: boolean, value = config.port) {
    setBusy(true);
    setMessage('');
    try {
      await save({ bridge: { enabled, port: value } });
      setUrl(await invoke(CMD.bridge_status));
    } catch { setMessage('无法刷新状态'); }
    finally { setBusy(false); }
  }

  return <article className="pt-4 text-xs space-y-3">
    <label className="flex items-center justify-between">启用本机插件桥
      <input type="checkbox" role="switch" aria-label="本机插件桥" checked={config.enabled}
        disabled={busy} onChange={e => void update(e.target.checked)} />
    </label>
    <p className="hub-muted leading-5">仅允许本机访问。能读取 ~/.mochidesk/bridge.json 的程序可查询角色、订阅互动、临时暂停自主活动、移动桌宠、发言、播放动作和写入情景记录。请只运行可信脚本。</p>
    <div className="flex flex-wrap items-center gap-3">
      <span className="hub-link">{busy ? '正在更新…' : url ? '监听中 · ' + url : config.enabled ? '启动失败，请检查端口' : '已关闭'}</span>
      <label>端口（0 自动）
        <input type="number" aria-label="插件桥端口" min={0} max={65535} value={port} disabled={busy}
          className="w-20 rounded-lg hub-tint px-2 py-1"
          onChange={e => setPort(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          onBlur={() => {
            if (!/^\d{1,5}$/.test(port) || +port > 65535) {
              setPort(String(config.port));
              setMessage('端口范围为 0 至 65535');
            } else if (+port !== config.port) void update(config.enabled, +port);
          }} />
      </label>
    </div>
    {url && <div className="flex gap-3">
      <button className="hub-link" disabled={busy} onClick={() => void invoke(CMD.write_clipboard_text, { text: example })
        .then(() => setMessage('已复制 PowerShell 示例')).catch(() => setMessage('复制失败'))}>复制 PowerShell 示例</button>
      <button className="hub-link" disabled={busy} onClick={() => {
        setBusy(true);
        void invoke(CMD.reset_bridge_token).then(() => setMessage('令牌已重置，旧连接已断开'))
          .catch(() => setMessage('重置失败')).finally(() => setBusy(false));
      }}>重置令牌</button>
    </div>}
    <span role="status" className="hub-muted">{message}</span>
  </article>;
}
