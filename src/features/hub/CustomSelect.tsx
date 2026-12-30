import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';

interface Props {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  disabled?: boolean;
  onChange: (value: string) => void;
}

export function CustomSelect({ label, value, options, disabled, onChange }: Props) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [rect, setRect] = useState<DOMRect>();
  const [active, setActive] = useState(0);
  const selected = options.findIndex(o => o.value === value);
  const host = button.current?.closest('.hub');
  function open() {
    setActive(Math.max(0, selected));
    setRect(button.current!.getBoundingClientRect());
  }
  function choose(index: number) {
    setRect(undefined);
    button.current?.focus();
    if (options[index]) onChange(options[index].value);
  }
  useEffect(() => {
    if (!rect) return;
    const close = () => setRect(undefined);
    const outside = (e: Event) => {
      if (!list.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) close();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('scroll', outside, true);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('scroll', outside, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
    };
  }, [rect]);
  useEffect(() => {
    if (rect) list.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active, rect]);

  function keyDown(e: KeyboardEvent) {
    if (e.key === 'Tab') return setRect(undefined);
    if (!['ArrowDown', 'ArrowUp', 'Enter', ' ', 'Escape', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    if (e.key === 'Escape') return setRect(undefined);
    if (!rect) return open();
    if (e.key === 'Enter' || e.key === ' ') return choose(active);
    const last = options.length - 1;
    setActive(e.key === 'Home' ? 0 : e.key === 'End' ? last
      : Math.max(0, Math.min(last, active + (e.key === 'ArrowDown' ? 1 : -1))));
  }

  const above = rect && innerHeight - rect.bottom < Math.min(240, options.length * 36) && rect.top > innerHeight - rect.bottom;
  return <>
    <button type="button" role="combobox" aria-label={label} aria-expanded={!!rect}
      aria-controls={id} aria-activedescendant={rect ? id + active : undefined}
      className="hub-select flex-1 flex items-center justify-between gap-3 min-w-0"
      ref={button} disabled={disabled || !options.length} onKeyDown={keyDown}
      onClick={() => rect ? setRect(undefined) : open()}>
      <span className="truncate">{options[selected]?.label ?? '请选择'}</span><span aria-hidden>⌄</span>
    </button>
    {rect && host && createPortal(
      <div ref={list} role="listbox" id={id} aria-label={label} className="hub-list thin-scroll"
        style={{ left: rect.left, width: rect.width,
          maxHeight: Math.min(240, (above ? rect.top : innerHeight - rect.bottom) - 12),
          ...(above ? { bottom: innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }) }}>
        {options.map((option, i) => <div role="option" id={id + i} key={option.value}
          aria-selected={selected === i} data-active={active === i}
          onPointerDown={e => e.preventDefault()} onPointerMove={() => setActive(i)}
          onClick={e => { e.stopPropagation(); choose(i); }}>
          {option.label}{selected === i && ' ✓'}
        </div>)}
      </div>, host)}
  </>;
}
