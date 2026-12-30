import { CardTitle } from './HubIcon';
import { useState } from 'react';
import { invoke, CMD } from '../../services/commands';
import type { TtsProfile } from '../../types/pet';
import type { FlashFn } from './hubShared';

interface VoiceCloneCardProps {
  item: TtsProfile;
  saveVoice: (voice:string)=>Promise<void>;
  flash: FlashFn;
  onCloned: () => Promise<void>;
}

/** 专属声音克隆（CosyVoice2 自定义声线）折叠卡片 */
export default function VoiceCloneCard({
  item,
  saveVoice,
  flash,
  onCloned,
}: VoiceCloneCardProps) {
  const [cloneOpen, setCloneOpen] = useState(false);
  const [cloneName, setCloneName] = useState('');
  const [cloneRefText, setCloneRefText] = useState('');
  const [cloneFile, setCloneFile] = useState<File | null>(null);
  const [cloneBusy, setCloneBusy] = useState(false);
  const [cloneError, setCloneError] = useState('');

  const handleUploadCloneVoice = async () => {
    setCloneError('');
    if (!item.apiKey.trim()) {
      setCloneError('请先填写硅基流动 API Key');
      return;
    }
    if (!cloneFile) {
      setCloneError('请先选择本地 .mp3 或 .wav 参考音频文件');
      return;
    }
    if (!cloneName.trim()) {
      setCloneError('请填写英文或拼音音色代号（例如 my_cat_voice）');
      return;
    }
    if (!cloneRefText.trim()) {
      setCloneError('请填写该参考音频中准确说出的文字内容');
      return;
    }

    setCloneBusy(true);
    try {
      const b64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('读取本地音频失败'));
        reader.readAsDataURL(cloneFile);
      });
      const uri = await invoke(CMD.upload_custom_voice, {
        apiKey: item.apiKey,
        baseUrl: item.baseUrl,
        model: item.model,
        customName: cloneName.trim(),
        referenceText: cloneRefText.trim(),
        audioFilePath: null,
        audioBase64: b64,
        audioFileName: cloneFile.name,
      });
      await saveVoice(uri);
      setCloneName('');
      setCloneRefText('');
      setCloneFile(null);
      await onCloned();
      flash('专属音色克隆成功，已选中，请保存更改。');
    } catch (e) {
      setCloneError(String(e));
    } finally {
      setCloneBusy(false);
    }
  };

  return (
    <div className="rounded-xl border hub-border hub-tint overflow-hidden">
      <button
        type="button"
        onClick={() => setCloneOpen((v) => !v)}
        className="w-full flex items-center justify-between px-3.5 py-2.5 text-left font-semibold hub-link hub-hover transition cursor-pointer"
      >
        <CardTitle icon="voice">专属声音克隆（CosyVoice2 自定义声线）</CardTitle>
        <span className="text-[11px] hub-link">{cloneOpen ? '收起 ▲' : '展开 ▼'}</span>
      </button>
      {cloneOpen && (
        <div className="px-3.5 pb-3.5 pt-1 space-y-2.5 border-t hub-border">
          <div className="text-[10.5px] hub-muted leading-relaxed">
            提示：请上传 <strong>8~10 秒无背景音乐的清晰干声</strong>（`.mp3` / `.wav`），并准确填写音频里说的文字；上传需硅基流动账号已完成实名认证。
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <label className="flex flex-col gap-1">
              <span className="hub-muted">音色代号（英文/拼音）</span>
              <input
                value={cloneName}
                onChange={(e) => setCloneName(e.target.value)}
                placeholder="如 mochi_sweet"
                className="rounded-lg hub-card border hub-border px-2 py-1.5 outline-none hub-focus"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="hub-muted">本地参考音频（.mp3 / .wav）</span>
              <input
                type="file"
                accept=".mp3,.wav,audio/mpeg,audio/wav"
                onChange={(e) => setCloneFile(e.target.files?.[0] ?? null)}
                className="rounded-lg hub-card border hub-border px-2 py-1 text-[10.5px] hub-text file:mr-2 file:rounded file:border-0 hub-file file:px-2 file:py-0.5 hub-text cursor-pointer"
              />
            </label>
          </div>
          <label className="flex flex-col gap-1">
            <span className="hub-muted">参考文字（需与音频内容一致）</span>
            <textarea
              rows={2}
              value={cloneRefText}
              onChange={(e) => setCloneRefText(e.target.value)}
              placeholder="输入参考音频中实际念出的台词文字…"
              className="rounded-lg hub-card border hub-border px-2 py-1.5 outline-none hub-focus resize-none"
            />
          </label>
          {cloneError && (
            <div className="rounded-lg hub-tint border hub-border px-2.5 py-1.5 text-[11px] hub-danger">
              ❌ {cloneError}
            </div>
          )}
          <button
            type="button"
            disabled={cloneBusy}
            onClick={() => void handleUploadCloneVoice()}
            className="px-3.5 py-1.5 rounded-xl hub-primary font-bold disabled:opacity-50 cursor-pointer"
          >
            {cloneBusy ? '上传克隆中…' : '上传并克隆专属音色'}
          </button>
        </div>
      )}
    </div>
  );
}
