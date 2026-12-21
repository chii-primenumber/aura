import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { addDays, formatDateKey, parseDateKey } from '../utils/lunar';
import { getWeekdayHeaders, getWeekStartOffset } from '../utils/planner';
import type { MaterialId, WeekStartsOn } from '../types';

const POPOVER_WIDTH = 268;
const POPOVER_EST_HEIGHT = 316;

interface PlannerDatePickerProps {
  value: string;
  onChange: (next: string) => void;
  variant?: 'chip' | 'field';
  placeholder?: string;
  clearable?: boolean;
  dark?: boolean;
  material?: MaterialId;
  weekStartsOn?: WeekStartsOn;
  ariaLabel?: string;
}

function buildMonthGrid(
  year: number,
  month: number,
  weekStartsOn: WeekStartsOn,
): Array<{ date: Date; key: string; outside: boolean }> {
  const first = new Date(year, month, 1);
  const startOffset = getWeekStartOffset(first.getDay(), weekStartsOn);
  const gridStart = new Date(year, month, 1 - startOffset);
  const cells: Array<{ date: Date; key: string; outside: boolean }> = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
    cells.push({
      date: d,
      key: formatDateKey(d),
      outside: d.getMonth() !== month,
    });
  }
  return cells;
}

function formatTriggerLabel(value: string, todayKey: string, variant: 'chip' | 'field', placeholder: string): string {
  if (!value) return placeholder;
  const tomorrowKey = addDays(todayKey, 1);
  if (variant === 'chip') {
    if (value === todayKey) return '今天';
    if (value === tomorrowKey) return '明天';
    const d = parseDateKey(value);
    const nowYear = parseDateKey(todayKey).getFullYear();
    if (d.getFullYear() === nowYear) {
      return `${d.getMonth() + 1}月${d.getDate()}日`;
    }
    return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
  }
  return value;
}

export const PlannerDatePicker: React.FC<PlannerDatePickerProps> = ({
  value,
  onChange,
  variant = 'field',
  placeholder = '选择日期',
  clearable = true,
  dark = false,
  material,
  weekStartsOn = 'monday',
  ariaLabel,
}) => {
  const todayKey = useMemo(() => formatDateKey(new Date()), []);
  const [open, setOpen] = useState(false);
  const [detectedMaterial, setDetectedMaterial] = useState<string>('google');
  const [view, setView] = useState<{ year: number; month: number }>(() => {
    const base = value ? parseDateKey(value) : new Date();
    return { year: base.getFullYear(), month: base.getMonth() };
  });
  const [pos, setPos] = useState<{ left: number; top: number; placement: 'bottom' | 'top' }>({
    left: 0,
    top: 0,
    placement: 'bottom',
  });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const openPicker = () => {
    const base = value ? parseDateKey(value) : new Date();
    setView({ year: base.getFullYear(), month: base.getMonth() });
    if (!material) {
      const host = triggerRef.current?.closest<HTMLElement>('[data-material]');
      setDetectedMaterial(host?.dataset.material || 'google');
    }
    setOpen((prev) => !prev);
  };
  const resolvedMaterial = material ?? detectedMaterial;

  useLayoutEffect(() => {
    if (!open) return;
    const syncPos = () => {
      const btn = triggerRef.current;
      if (!btn) return;
      const r = btn.getBoundingClientRect();
      const popH = popoverRef.current?.offsetHeight || POPOVER_EST_HEIGHT;
      const popW = popoverRef.current?.offsetWidth || POPOVER_WIDTH;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const margin = 10;
      const gap = 6;

      let left = r.left;
      if (left + popW > vw - margin) left = Math.max(margin, r.right - popW);
      if (left < margin) left = margin;

      let placement: 'bottom' | 'top' = 'bottom';
      let top = r.bottom + gap;
      if (top + popH > vh - margin && r.top - gap - popH >= margin) {
        placement = 'top';
        top = r.top - gap - popH;
      } else if (top + popH > vh - margin) {
        top = Math.max(margin, vh - margin - popH);
      }
      setPos({ left: Math.round(left), top: Math.round(top), placement });
    };
    syncPos();
    const raf = requestAnimationFrame(syncPos);
    window.addEventListener('resize', syncPos);
    window.addEventListener('scroll', syncPos, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', syncPos);
      window.removeEventListener('scroll', syncPos, true);
    };
  }, [open, view.year, view.month]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        (popoverRef.current && popoverRef.current.contains(target)) ||
        (triggerRef.current && triggerRef.current.contains(target))
      ) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  const weekdayHeaders = useMemo(() => getWeekdayHeaders(weekStartsOn), [weekStartsOn]);
  const cells = useMemo(
    () => buildMonthGrid(view.year, view.month, weekStartsOn),
    [view.year, view.month, weekStartsOn],
  );
  const tomorrowKey = useMemo(() => addDays(todayKey, 1), [todayKey]);
  const nextWeekKey = useMemo(() => addDays(todayKey, 7), [todayKey]);

  const selectDate = (dateKey: string) => {
    onChange(dateKey);
    setOpen(false);
  };

  const shiftMonth = (delta: number) => {
    setView((cur) => {
      const d = new Date(cur.year, cur.month + delta, 1);
      return { year: d.getFullYear(), month: d.getMonth() };
    });
  };

  const label = formatTriggerLabel(value, todayKey, variant, placeholder);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel ?? placeholder}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-has-value={!!value}
        data-open={open}
        className={
          variant === 'chip'
            ? 'md3-input p-chip-select p-date-trigger p-date-trigger-chip'
            : 'md3-input p-input-sm p-date-trigger p-date-trigger-field'
        }
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          openPicker();
        }}
      >
        <CalendarIcon size={variant === 'chip' ? 12 : 13} className="p-date-trigger-icon" />
        <span className="p-date-trigger-text">{label}</span>
        {clearable && value && variant === 'chip' && (
          <span
            role="button"
            tabIndex={-1}
            aria-label="清除日期"
            className="p-date-trigger-clear"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onChange('');
              setOpen(false);
            }}
          >
            <X size={11} />
          </span>
        )}
      </button>

      {open &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label="选择日期"
            data-planner-popover="date"
            data-dark={dark}
            data-material={resolvedMaterial}
            data-placement={pos.placement}
            className="p-date-popover"
            style={{ left: pos.left, top: pos.top, width: POPOVER_WIDTH }}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            <div className="p-date-pop-head">
              <strong className="p-date-pop-title">
                {view.year}年{view.month + 1}月
              </strong>
              <div className="p-date-pop-nav">
                <button
                  type="button"
                  className="p-date-nav-btn"
                  aria-label="上个月"
                  onClick={() => shiftMonth(-1)}
                >
                  <ChevronLeft size={15} />
                </button>
                <button
                  type="button"
                  className="p-date-nav-btn"
                  aria-label="下个月"
                  onClick={() => shiftMonth(1)}
                >
                  <ChevronRight size={15} />
                </button>
              </div>
            </div>

            <div className="p-date-pop-shortcuts">
              {[
                ['今天', todayKey],
                ['明天', tomorrowKey],
                ['下周', nextWeekKey],
              ].map(([text, key]) => (
                <button
                  key={text}
                  type="button"
                  className="p-date-shortcut"
                  data-active={value === key}
                  onClick={() => selectDate(key)}
                >
                  {text}
                </button>
              ))}
            </div>

            <div className="p-date-weekdays" aria-hidden>
              {weekdayHeaders.map((w) => (
                <span key={w.isoDay} data-weekend={w.isWeekend}>
                  {w.label}
                </span>
              ))}
            </div>

            <div className="p-date-grid">
              {cells.map((cell) => {
                const isSelected = value === cell.key;
                const isToday = cell.key === todayKey;
                return (
                  <button
                    key={cell.key}
                    type="button"
                    className="p-date-cell"
                    data-outside={cell.outside}
                    data-today={isToday}
                    data-selected={isSelected}
                    aria-pressed={isSelected}
                    onClick={() => selectDate(cell.key)}
                  >
                    {cell.date.getDate()}
                  </button>
                );
              })}
            </div>

            <div className="p-date-pop-foot">
              {clearable ? (
                <button
                  type="button"
                  className="p-date-foot-btn"
                  disabled={!value}
                  onClick={() => selectDate('')}
                >
                  清除
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                className="p-date-foot-btn p-date-foot-primary"
                onClick={() => selectDate(todayKey)}
              >
                今天
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};
