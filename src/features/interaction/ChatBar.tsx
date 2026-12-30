import { usePtt } from './usePtt';
import { MenuIcon } from './MenuIcon';
import { useEffect, useRef, useState } from 'react';
import { invoke, CMD } from '../../services/commands';
import type { ClipboardEntry } from '../../types/pet';

interface ChatBarProps {
  captureEnabled: boolean;
  visible: boolean;
  uiScale: number;
  isStreaming: boolean;
  isSpeaking: boolean;
  ttsEnabled: boolean;
  pillRef: React.RefObject<HTMLDivElement | null>;
  popoverRef: React.RefObject<HTMLDivElement | null>;
  onPopoverChange?: (mode: 'none' | 'wand' | 'history') => void;
  onSend: (text: string) => void;
  onQuickAction: (action: 'translate' | 'explain' | 'summarize') => void;
  onSnip: () => void;
  onStopTts: () => void;
  onToggleTtsEnabled: () => void;
  onClose: () => void;
}

/**
 * 单层极简星光胶囊聊天条（Single-Pill Spotlight Bar）：
 * 砍掉顶上杂乱的 5 个常驻胶囊，全部收纳入左侧「魔棒」弹出小菜单，
 * 宽度严格 w-[92%] 居中，任何尺寸下绝不裁切越界。
 */
export function ChatBar({
  visible, captureEnabled,
  uiScale,
  isStreaming,
  isSpeaking,
  ttsEnabled,
  pillRef,
  popoverRef,
  onPopoverChange,
  onSend,
  onQuickAction,
  onSnip,
  onStopTts,
  onToggleTtsEnabled,
  onClose,
}: ChatBarProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [text, setText] = useState('');
  const [menuOpen, setMenuOpen] = useState<'none' | 'wand' | 'history'>('none');
  const [history, setHistory] = useState<ClipboardEntry[]>([]);

  useEffect(() => {
    onPopoverChange?.(menuOpen);
  }, [menuOpen, onPopoverChange]);

  useEffect(() => {
    if (visible) {
      const timer = window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 60);
      return () => window.clearTimeout(timer);
    } else {
      setMenuOpen('none');
    }
  }, [visible]);

  const tools = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (menuOpen === 'none') return;
    const close = () => setMenuOpen('none');
    const outside = (event: PointerEvent) => {
      const node = event.target as Node;
      if (!popoverRef.current?.contains(node) && !tools.current?.contains(node)) close();
    };
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('blur', close);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('blur', close);
    };
  }, [menuOpen, popoverRef]);

  const openHistory = async () => {
    setMenuOpen('history');
    try {
      const list = await invoke(CMD.get_clipboard_history);
      setHistory(list);
    } catch {
      setHistory([]);
    }
  };

  const restoreClip = async (entry: ClipboardEntry) => {
    await invoke(CMD.write_clipboard_text, { text: entry.text }).catch(() => {});
    setMenuOpen('none');
    setText(entry.text.slice(0, 120));
    inputRef.current?.focus({ preventScroll: true });
  };

  const submit = () => {
    const trimmed = text.trim();
    if (!trimmed || isStreaming) return;
    setMenuOpen('none');
    onSend(trimmed);
    setText('');
  };

  const ptt = usePtt(onSend, t => setText(prev => prev ? prev+' '+t : t), isStreaming);
  const status = ptt.event;
  const badge = status?.phase === 'recording' ? <span className="inline-flex items-center gap-1">
    <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" style={{transform:'scale('+(1+Math.min(1,(status.level ?? 0)*5))+')'}}/>
    {Math.floor((status.ms ?? 0)/1000)}s
  </span> : status?.phase === 'transcribing' ? '识别中…' : null;
  const notice = status?.phase === 'error' ? status.message : !visible ? badge : null;
  const overlay = notice && <div role="status" className="pointer-events-none absolute bottom-full mb-2 max-w-[94%] px-3 py-1 rounded-xl bg-slate-900/95 text-white text-xs break-words">{notice}</div>;
  if (!visible) return overlay;

  const hasText = text.trim().length > 0;
  const fontPx = Math.round(11 * uiScale);
  const iconPx = Math.min(16, Math.max(14, Math.round(15 * uiScale)));

  return (
    <div
      className="chat-rise pointer-events-none relative w-[92%] max-w-full mx-auto box-border h-full flex items-center justify-center z-40"
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      {overlay}
      {/* 魔棒快捷浮层菜单 */}
      {menuOpen === 'wand' && (
        <div
          ref={popoverRef}
          className="pointer-events-auto absolute left-0 bottom-full mb-1.5 min-w-[148px] rounded-xl border border-[var(--skin-glow)] bg-[var(--skin-panel)] backdrop-blur-xl p-1 shadow-[0_4px_10px_rgba(0,0,0,0.35)] flex flex-col gap-0.5"
        >
          {[
            { label: '翻译剪贴板', onClick: () => { setMenuOpen('none'); onQuickAction('translate'); } },
            { label: '解读代码/报错', onClick: () => { setMenuOpen('none'); onQuickAction('explain'); } },
            { label: '总结润色', onClick: () => { setMenuOpen('none'); onQuickAction('summarize'); } },
            { label: '剪贴板历史', onClick: () => void openHistory() },
          ].map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={item.onClick}
              style={{ fontSize: `${Math.max(10, fontPx - 0.5)}px` }}
              className="text-left px-2.5 py-1.5 rounded-lg text-slate-50 hover:bg-[var(--skin-hover)] transition cursor-pointer whitespace-nowrap"
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      {/* 剪贴板时光机弹出面板（纯内存最近 15 条） */}
      {menuOpen === 'history' && (
        <div
          ref={popoverRef}
          className="pointer-events-auto thin-scroll absolute left-0 right-0 bottom-full mb-1.5 max-h-36 overflow-y-auto rounded-xl border border-[var(--skin-glow)] bg-[var(--skin-panel)] backdrop-blur-xl p-1.5 shadow-[0_4px_10px_rgba(0,0,0,0.35)] box-border"
        >
          <div className="flex items-center justify-between px-1 pb-1 border-b border-white/10 text-[10px] text-[color:var(--skin-accent)]">
            <span>剪贴板时光机（退出即焚）</span>
            <button
              type="button"
              onClick={() => setMenuOpen('none')}
              className="hover:text-white cursor-pointer"
            >
              <MenuIcon name="close" />
            </button>
          </div>
          {history.length === 0 ? (
            <div className="py-3 text-center text-[10px] text-[color:var(--skin-accent)]">
              暂无记录，复制点文字试试～
            </div>
          ) : (
            <div className="mt-1 flex flex-col gap-1">
              {history.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => void restoreClip(item)}
                  className="text-left px-2 py-1 rounded-lg bg-white/5 hover:bg-[var(--skin-hover)] text-[10px] text-slate-50 truncate transition cursor-pointer"
                  title={item.text}
                >
                  {item.text}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 单行皮肤主题毛玻璃胶囊输入框（ref 直接绑在有背景色的紧凑胶囊本身） */}
      <div
        ref={pillRef}
        className="pointer-events-auto w-full box-border flex items-center gap-1.5 rounded-full border border-[var(--skin-glow)] bg-[var(--skin-panel)] backdrop-blur-xl shadow-[0_4px_10px_rgba(0,0,0,0.35)]"
        style={{
          padding: `${Math.round(5 * uiScale)}px ${Math.round(8 * uiScale)}px`,
        }}
      >
        {/* 左侧 魔棒快捷菜单触发器 */}
        <button
          type="button"
          ref={tools}
          onClick={() => setMenuOpen((cur) => (cur === 'wand' ? 'none' : 'wand'))}
          title="快捷魔法菜单（翻译 / 解读 / 总结 / 剪贴板）"
          className={`shrink-0 leading-none p-1 rounded-full transition cursor-pointer ${
            menuOpen !== 'none'
              ? 'bg-[var(--skin-hover)] text-amber-200'
              : 'text-[color:var(--skin-accent)] hover:bg-white/10'
          }`}
        >
          <MenuIcon name="wand" size={iconPx} />
        </button>

        {/* 次左 框选屏幕 OCR 提问 */}
        <button
          type="button"
          onClick={() => {
            setMenuOpen('none');
            onSnip();
          }}
          title={captureEnabled ? '框选屏幕 OCR 提问' : '请先在控制台扩展中心开启划词与截屏'}
          aria-disabled={!captureEnabled} data-capture
          className="shrink-0 leading-none p-1 rounded-full text-[color:var(--skin-accent)] hover:bg-[var(--skin-hover)] transition cursor-pointer"
        >
          <MenuIcon name="snip" size={iconPx} />
        </button>

        <button type="button" title="按住说话，松开识别，Esc 取消" aria-label="按住说话"
          {...ptt.handlers} className="touch-none shrink-0 p-1 text-xs text-[color:var(--skin-accent)]">
          {badge ?? <MenuIcon name="mic" size={iconPx}/>}
        </button>
        {/* 中间透明无边框输入框 */}
        <input
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              submit();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              if (ptt.busy) ptt.cancel();
              else if (menuOpen !== 'none') {
                setMenuOpen('none');
              } else {
                onClose();
              }
            }
          }}
          style={{ fontSize: `${fontPx}px` }}
          placeholder={isStreaming ? '桌宠思考中…' : '跟桌宠说点什么，或“10秒后提醒喝水”'}
          className="flex-1 min-w-0 bg-transparent outline-none text-slate-50 placeholder:text-slate-300/60 select-text"
        />

        {/* 右侧：有文字时显示发送按钮 ➤；常驻 16px 精致喇叭静音快捷按钮 */}
        {hasText && (
          <button
            type="button"
            onClick={submit}
            disabled={isStreaming}
            title="发送 (Enter)"
            style={{ fontSize: `${Math.round(12 * uiScale)}px` }}
            className="shrink-0 leading-none px-1.5 py-1 rounded-full bg-[var(--skin-hover)] text-white hover:brightness-110 disabled:opacity-50 transition cursor-pointer"
          >
            <MenuIcon name="send" />
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            if (isSpeaking) {
              onStopTts();
            } else {
              onToggleTtsEnabled();
            }
          }}
          title={
            isSpeaking
              ? '点击打断当前朗读'
              : ttsEnabled
                ? '桌宠语音已开启（点击静音）'
                : '桌宠语音已静音（点击开启）'
          }
          aria-label={ttsEnabled ? '静音桌宠语音' : '开启桌宠语音'}
          className={`shrink-0 w-4 h-4 flex items-center justify-center rounded-full text-[11px] leading-none transition cursor-pointer ${
            isSpeaking
              ? 'bg-rose-500/80 text-white animate-pulse'
              : ttsEnabled
                ? 'text-slate-50 hover:bg-white/15'
                : 'text-[color:var(--skin-accent)] hover:bg-white/10'
          }`}
        >
          <MenuIcon name={isSpeaking ? "stop" : ttsEnabled ? "volume" : "mute"} />
        </button>
      </div>
    </div>
  );
}
