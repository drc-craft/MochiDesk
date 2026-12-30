import { MenuIcon } from './MenuIcon';
import { useEffect, useState } from 'react';
import { invoke, CMD } from '../../services/commands';
import type { ShelfItem } from '../../types/pet';

interface DropShelfProps {
  items: ShelfItem[];
  btnRef: React.RefObject<HTMLButtonElement | null>;
  drawerRef: React.RefObject<HTMLDivElement | null>;
  onLayoutChange?: (open: boolean) => void;
  onRefresh: () => void;
  onNotify: (msg: string) => void;
}

/**
 * 随身桌面小口袋（Drop Shelf）：
 * 外层定位容器保持 pointer-events-none，仅将紧凑按钮与展开抽屉本身纳入穿透掩码。
 */
export function DropShelf({
  items,
  btnRef,
  drawerRef,
  onLayoutChange,
  onRefresh,
  onNotify,
}: DropShelfProps) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    onLayoutChange?.(open);
  }, [open, onLayoutChange]);

  if (items.length === 0 && !open) return null;

  const copyItem = async (item: ShelfItem) => {
    try { await invoke(CMD.write_clipboard_text, { text: item.content }); }
    catch (error) { onNotify(String(error)); return; }
    onNotify(`已复制「${item.title}」到剪贴板！`);
  };

  const removeItem = async (id: string) => {
    try { await invoke(CMD.remove_shelf_item, { id }); }
    catch (error) { onNotify(String(error)); return; }
    onRefresh();
  };

  const clearAll = async () => {
    try { await invoke(CMD.clear_shelf); }
    catch (error) { onNotify(String(error)); return; }
    setOpen(false);
    onRefresh();
    onNotify('桌面小口袋已清空啦～');
  };

  return (
    <div className="pointer-events-none absolute left-1 bottom-[24%] z-30">
      <button
        ref={btnRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        onPointerDown={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.stopPropagation()}
        title="桌面小口袋（按住 Shift 拖入可暂存）"
        className="pointer-events-auto relative w-7 h-7 rounded-full border border-[var(--skin-glow)] skin-accent bg-[var(--skin-panel)] backdrop-blur-md shadow-[0_3px_8px_rgba(0,0,0,0.32)] flex items-center justify-center text-[13px] hover:scale-110 transition cursor-pointer"
      >
        <MenuIcon name="bag" />
        {items.length > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[var(--skin-hover)] text-white text-[8.5px] font-bold flex items-center justify-center border border-white/80">
            {items.length}
          </span>
        )}
      </button>

      {open && (
        <div
          ref={drawerRef}
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.stopPropagation()}
          className="pointer-events-auto thin-scroll absolute left-0 bottom-8 w-[min(176px,calc(100vw-8px))] max-h-[min(192px,55vh)] overflow-y-auto rounded-xl border border-[var(--skin-glow)] bg-[var(--skin-panel)] backdrop-blur-xl p-1.5 shadow-[0_4px_10px_rgba(0,0,0,0.35)] text-slate-50"
        >
          <div className="flex items-center justify-between px-1 pb-1 border-b border-white/10 text-[9.5px] text-amber-200 font-semibold">
            <span>口袋 ({items.length}/12)</span>
            <div className="flex items-center gap-1.5">
              {items.length > 0 && (
                <button
                  type="button"
                  onClick={() => void clearAll()}
                  className="text-rose-300 hover:text-rose-200 cursor-pointer"
                >
                  清空
                </button>
              )}
              <button
                type="button"
                aria-label="关闭口袋" onClick={() => setOpen(false)}
                className="text-[color:var(--skin-accent)] hover:text-white cursor-pointer"
              >
                <MenuIcon name="close" />
              </button>
            </div>
          </div>

          <div className="mt-1 flex flex-col gap-1">
            {items.map((item) => (
              <div
                key={item.id}
                className="flex items-center gap-1 rounded-lg bg-white/5 hover:bg-[var(--skin-hover)] px-1.5 py-1 text-[10px]"
              >
                <button
                  type="button"
                  onClick={() => void copyItem(item)}
                  className="flex-1 min-w-0 text-left truncate cursor-pointer"
                  title={`点击复制内容或路径 · ${item.content}`}
                >
                  <MenuIcon name="copy" />
                  {item.title}
                </button>
                <button
                  type="button"
                  aria-label={"移除 " + item.title} onClick={() => void removeItem(item.id)}
                  className="text-[color:var(--skin-accent)] hover:text-rose-300 cursor-pointer"
                >
                  <MenuIcon name="trash" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
