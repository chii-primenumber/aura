import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Clock } from 'lucide-react';
import { ScrollArea } from './ScrollArea';
import type { MaterialId } from '../types';

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));
const PRESETS = ['09:00', '12:00', '15:00', '18:00'] as const;
const POPOVER_WIDTH = 236;
const POPOVER_EST_HEIGHT = 316;

interface PlannerTimePickerProps {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  clearable?: boolean;
  dark?: boolean;
  material?: MaterialId;
  ariaLabel?: string;
}

function parseTimeParts(value: string): { hour: string | null; minute: string | null } {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return { hour: null, minute: null };
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min) || h < 0 || h > 23 || min < 0 || min > 59) {
    return { hour: null, minute: null };
  }
  return {
    hour: String(h).padStart(2, '0'),
    minute: String(min).padStart(2, '0'),
  };
}

function getNowTimeString(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export const PlannerTimePicker: React.FC<PlannerTimePickerProps> = ({
  value,
  onChange,
  placeholder = '--:--',
  clearable = true,
  dark = false,
  material,
  ariaLabel,
}) => {
  const [open, setOpen] = useState(false);
  const [detectedMaterial, setDetectedMaterial] = useState<string>('google');
  const [pos, setPos] = useState<{ left: number; top: number; placement: 'bottom' | 'top' }>({
    left: 0,
    top: 0,
    placement: 'bottom',
  });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const { hour, minute } = useMemo(() => parseTimeParts(value), [value]);

  const toggleOpen = () => {
    if (!material) {
      const host = triggerRef.current?.closest<HTMLElement>('[data-material]');
      setDetectedMaterial(host?.dataset.material || 'google');
    }
    setOpen((prev) => !prev);
  };

  const resolvedMaterial = material ?? detectedMaterial;
  const scrollTone = dark ? 'aura-scroll-glass-light-ink' : 'aura-scroll-glass-dark-ink';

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
  }, [open]);

  // Center the active (or current) hour & minute inside each column when opened.
  useLayoutEffect(() => {
    if (!open) return;
    const pop = popoverRef.current;
    if (!pop) return;
    const now = new Date();
    const targetHour = hour ?? String(now.getHours()).padStart(2, '0');
    const targetMinute = minute ?? String(now.getMinutes()).padStart(2, '0');

    const centerCol = (col: 'hour' | 'minute', val: string) => {
      const colRoot = pop.querySelector<HTMLElement>(`[data-time-col="${col}"]`);
      const vp = colRoot?.querySelector<HTMLElement>('.aura-scroll-viewport');
      const item = colRoot?.querySelector<HTMLElement>(`[data-time-val="${val}"]`);
      if (!vp || !item) return;
      vp.scrollTop = Math.max(0, item.offsetTop - (vp.clientHeight - item.offsetHeight) / 2);
    };

    const raf = requestAnimationFrame(() => {
      centerCol('hour', targetHour);
      centerCol('minute', targetMinute);
    });
    return () => cancelAnimationFrame(raf);
    // Run only when popover opens so manual scrolling isn't fought during selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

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

  const pickHour = (nextHour: string) => {
    const nextMinute = minute ?? '00';
    onChange(`${nextHour}:${nextMinute}`);
  };

  const pickMinute = (nextMinute: string) => {
    const fallbackHour = String(new Date().getHours()).padStart(2, '0');
    const nextHour = hour ?? fallbackHour;
    onChange(`${nextHour}:${nextMinute}`);
  };

  const selectAndClose = (next: string) => {
    onChange(next);
    setOpen(false);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel ?? '选择时间'}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-has-value={!!(hour && minute)}
        data-open={open}
        className="md3-input p-input-sm p-date-trigger p-date-trigger-field"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          toggleOpen();
        }}
      >
        <Clock size={13} className="p-date-trigger-icon" />
        <span className="p-date-trigger-text">{hour && minute ? `${hour}:${minute}` : placeholder}</span>
      </button>

      {open &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label={ariaLabel ?? '选择时间'}
            data-planner-popover="time"
            data-dark={dark}
            data-material={resolvedMaterial}
            data-placement={pos.placement}
            className="p-date-popover p-time-popover"
            style={{ left: pos.left, top: pos.top, width: POPOVER_WIDTH }}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            <div className="p-date-pop-head">
              <strong className="p-time-pop-readout">
                {hour && minute ? `${hour}:${minute}` : '选择时间'}
              </strong>
              <button
                type="button"
                className="p-date-foot-btn p-date-foot-primary"
                onClick={() => selectAndClose(getNowTimeString())}
              >
                此刻
              </button>
            </div>

            <div className="p-time-presets">
              {PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className="p-date-shortcut"
                  data-active={value === preset}
                  onClick={() => selectAndClose(preset)}
                >
                  {preset}
                </button>
              ))}
            </div>

            <div className="p-time-columns">
              <div className="p-time-col" data-time-col="hour">
                <span className="p-time-col-label">时</span>
                <ScrollArea className={`p-time-scroll ${scrollTone}`} contentClassName="p-time-col-list" trackInset={3}>
                  {HOURS.map((h) => (
                    <button
                      key={h}
                      type="button"
                      className="p-time-option"
                      data-time-val={h}
                      data-active={hour === h}
                      aria-pressed={hour === h}
                      onClick={() => pickHour(h)}
                    >
                      {h}
                    </button>
                  ))}
                </ScrollArea>
              </div>
              <div className="p-time-col" data-time-col="minute">
                <span className="p-time-col-label">分</span>
                <ScrollArea className={`p-time-scroll ${scrollTone}`} contentClassName="p-time-col-list" trackInset={3}>
                  {MINUTES.map((m) => (
                    <button
                      key={m}
                      type="button"
                      className="p-time-option"
                      data-time-val={m}
                      data-active={minute === m}
                      aria-pressed={minute === m}
                      onClick={() => pickMinute(m)}
                    >
                      {m}
                    </button>
                  ))}
                </ScrollArea>
              </div>
            </div>

            <div className="p-date-pop-foot">
              {clearable ? (
                <button
                  type="button"
                  className="p-date-foot-btn"
                  disabled={!value}
                  onClick={() => selectAndClose('')}
                >
                  清除
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                className="p-date-foot-btn p-date-foot-primary"
                onClick={() => setOpen(false)}
              >
                完成
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};
