import { isTauri } from '@tauri-apps/api/core';
import { CMD, invoke } from '../../services/commands.ts';

export async function readJson(file: File): Promise<unknown> {
  if (file.size > 2 * 1024 * 1024) throw Error('请选择 2 MB 以内的 JSON 文件');
  try { return JSON.parse(await file.text()); }
  catch { throw Error('无法读取 JSON，请检查文件编码和标点'); }
}

// Only validated life documents and theme fields are exportable.
export function exportJson(value: unknown) {
  return JSON.stringify(value, (key, v) => /^api[_-]?key$/i.test(key) ? undefined : v, 2);
}

export async function downloadJson(name: string, getValue: () => unknown, notify: (message: string) => void) {
  try {
    const data = exportJson(getValue());
    if (isTauri()) {
      const path = await invoke(CMD.export_json_file, { name, data });
      notify('已导出至 ' + path);
      return;
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    link.download = name + '.json';
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    link.click();
    notify('已发起浏览器下载 ' + link.download);
  } catch (error) {
    notify('导出失败：' + String(error));
  }
}
