import { MenuIcon } from './MenuIcon';
import { Fragment } from 'react';
import type { MenuData } from './menuGeometry';

const groups = { core: 'L1 · 核心动作', signature: 'L2 · 招牌动作', easter_egg: 'L3 · 隐藏彩蛋' };

interface Props {
  items: MenuData['items'];
  active: string | null;
  select: (key: string | null) => void;
  done: () => void;
  back: () => void;
}

export function PosePreview({ items, active, select, done, back }: Props) {


  function choice(id: string | null, label: string) {
    return (
      <button type="button" key={id ?? ':auto'} aria-pressed={id === active}
        className="w-full flex items-center justify-between rounded-lg px-2 py-1.5 text-left cursor-pointer"
        onClick={() => select(id)}>
        <span className="break-all">{id === null && <MenuIcon name="reset" />} {label}</span>
        {id === active && <span className="skin-accent ml-1"><MenuIcon name="check" /></span>}
      </button>
    );
  }

  return <>
    <div className="flex justify-between shrink-0">
      <button type="button" className="rounded-lg p-2 cursor-pointer" onClick={back}>‹ 返回</button>
      <button type="button" className="skin-accent rounded-lg p-2 cursor-pointer" onClick={done}>{active ? "保持该动作" : "关闭预览"}</button>
    </div>
    {choice(null, '退出摆拍 · 恢复自动生活')}
    <div className="thin-scroll min-h-0 overflow-y-auto border-t border-white/15">
      {items.map(({ key, label, category }, i) => (
        <Fragment key={key}>
          {category && items[i - 1]?.category !== category &&
            <div className="skin-accent px-2 pt-2 pb-1 font-semibold">{groups[category]}</div>}
          {choice(key, label)}
        </Fragment>
      ))}
    </div>
  </>;
}
