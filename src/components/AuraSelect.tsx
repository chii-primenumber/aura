import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { ScrollArea } from './ScrollArea';
import './planner.css';

interface SelectProps {
  value: string | number;
  onValueChange: (value: string) => void;
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  'aria-label'?: string;
}

export function AuraSelect({ value, onValueChange, children, className, style, 'aria-label': label }: SelectProps) {
  const id = useId();
  const anchor = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const options = React.Children.toArray(children).filter(
    (child): child is React.ReactElement<React.OptionHTMLAttributes<HTMLOptionElement>> =>
      React.isValidElement(child) && child.type === 'option'
  );
  const selected = options.findIndex(option => String(option.props.value) === String(value));
  const [active, setActive] = useState(-1);
  const open = active >= 0;
  const close = () => setActive(-1);
  const choose = (index: number) => {
    close();
    anchor.current?.focus({ preventScroll: true });
    if (options[index] && index !== selected) onValueChange(String(options[index].props.value));
  };

  useLayoutEffect(() => {
    if (!open) return;
    const button = anchor.current!;
    const box = menu.current!;
    const position = () => {
      const r = button.getBoundingClientRect();
      const margin = 10;
      const width = Math.min(innerWidth - 2 * margin, Math.max(r.width, 190));
      const below = innerHeight - r.bottom - margin - 5;
      const above = r.top - margin - 5;
      const flip = below < Math.min(300, options.length * 36 + 14) && above > below;
      box.style.width = width + 'px';
      box.style.left = Math.max(margin, Math.min(r.left, innerWidth - width - margin)) + 'px';
      box.style.maxHeight = Math.max(40, Math.min(300, flip ? above : below)) + 'px';
      box.style.top = flip ? 'auto' : r.bottom + 5 + 'px';
      box.style.bottom = flip ? innerHeight - r.top + 5 + 'px' : 'auto';
    };
    position();
    const outside = (e: Event) => {
      if (!box.contains(e.target as Node) && !button.contains(e.target as Node)) close();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
      button.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', escape, true);
    window.addEventListener('resize', position);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('scroll', outside, true);
    document.addEventListener('focusin', outside, true);
    return () => {
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('resize', position);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('scroll', outside, true);
      document.removeEventListener('focusin', outside, true);
    };
  }, [open, options.length]);

  useLayoutEffect(() => {
    if (open) document.getElementById(id + active)?.scrollIntoView({block: 'nearest'});
  }, [active, id, open]);

  const button = anchor.current;
  return <>
    <button ref={anchor} type="button" role="combobox" aria-label={label} aria-expanded={open}
      aria-controls={open ? id : undefined} aria-activedescendant={open ? id + active : undefined}
      className={'aura-select ' + (className ?? '')} style={style} disabled={!options.length}
      onClick={() => setActive(open ? -1 : Math.max(0, selected))}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Tab') { close(); return; }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          const dir = e.key === 'ArrowDown' ? 1 : -1;
          setActive(open ? (active + dir + options.length) % options.length : Math.max(0, selected));
        } else if (open && e.key === 'Home') setActive(0);
        else if (open && e.key === 'End') setActive(options.length - 1);
        else if (open && (e.key === 'Enter' || e.key === ' ')) choose(active);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}>
      <span>{options[Math.max(selected,0)]?.props.children}</span><ChevronDown size={14}/>
    </button>
    {open && createPortal(
      <div ref={menu} id={id} role="listbox" aria-label={label} data-planner-popover="select"
        data-material={button?.closest<HTMLElement>('[data-material]')?.dataset.material ?? 'google'}
        data-dark={button?.closest<HTMLElement>('[data-dark]')?.dataset.dark ?? String(document.documentElement.dataset.mdTone === 'dark')}
        className="p-date-popover aura-select-menu"
        onPointerDown={e => e.stopPropagation()} onMouseDown={e => e.preventDefault()}
        onClick={e => { e.preventDefault(); e.stopPropagation(); }}>
        <ScrollArea contentClassName="pr-2" trackInset={3}>
          {options.map((option, index) => (
            <div role="option" key={option.key ?? index} id={id + index} aria-selected={index === selected}
              data-active={index === active} onClick={() => choose(index)}>
              <span>{option.props.children}</span>{index === selected && <Check size={15}/>}
            </div>
          ))}
        </ScrollArea>
      </div>, document.body
    )}
  </>;
}
