import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useScreen } from '../utils/screenContext';
import { Rect } from '../types';
import { EASINGS } from '../motion/tokens';

interface TooltipEntry {
  key: string;
  text: string;
  subtext?: string;
  anchorRect: DOMRect;
}

interface TooltipContextValue {
  showTooltip: (el: HTMLElement, text: string, subtext?: string) => void;
  hideTooltip: () => void;
}

const noopContext: TooltipContextValue = {
  showTooltip: () => {},
  hideTooltip: () => {},
};

const TooltipContext = createContext<TooltipContextValue>(noopContext);

export function useAuraTooltip(): TooltipContextValue {
  return useContext(TooltipContext);
}

interface TooltipProviderProps {
  workAreaWidth: number;
  workAreaHeight: number;
  disabled?: boolean;
  onTooltipRectChange?: (rect: Rect | null) => void;
  children: React.ReactNode;
}

const SHOW_DELAY_MS = 250;
const WARM_DELAY_MS = 45;
const WARM_WINDOW_MS = 240;
const SHADOW_PAD = 14;

export const TooltipProvider: React.FC<TooltipProviderProps> = ({
  workAreaWidth,
  workAreaHeight,
  disabled = false,
  onTooltipRectChange,
  children,
}) => {
  const screen = useScreen();
  const [entry, setEntry] = useState<TooltipEntry | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; placement: 'top' | 'bottom'; ready: boolean }>({
    left: 0,
    top: 0,
    placement: 'top',
    ready: false,
  });

  const pillRef = useRef<HTMLDivElement>(null);
  const hoverElRef = useRef<HTMLElement | null>(null);
  const showTimerRef = useRef<number>(0);
  const clearRectRafRef = useRef<number>(0);
  const lastClosedAtRef = useRef<number>(0);
  const activeRef = useRef<boolean>(false);
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  const cancelShowTimer = useCallback(() => {
    if (showTimerRef.current) {
      window.clearTimeout(showTimerRef.current);
      showTimerRef.current = 0;
    }
  }, []);

  const hideTooltip = useCallback(() => {
    cancelShowTimer();
    hoverElRef.current = null;
    if (activeRef.current) {
      activeRef.current = false;
      lastClosedAtRef.current = Date.now();
      setEntry(null);
    }
  }, [cancelShowTimer]);

  const showTooltip = useCallback(
    (el: HTMLElement, text: string, subtext?: string) => {
      if (disabledRef.current || !text.trim()) return;
      cancelShowTimer();
      const warm = activeRef.current || Date.now() - lastClosedAtRef.current < WARM_WINDOW_MS;
      const delay = warm ? WARM_DELAY_MS : SHOW_DELAY_MS;

      showTimerRef.current = window.setTimeout(() => {
        showTimerRef.current = 0;
        if (disabledRef.current || !el.isConnected) return;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 && rect.height <= 0) return;
        if (clearRectRafRef.current) {
          cancelAnimationFrame(clearRectRafRef.current);
          clearRectRafRef.current = 0;
        }
        activeRef.current = true;
        setEntry({
          key: `${text}|${subtext ?? ''}`,
          text,
          subtext,
          anchorRect: new DOMRect(screen.point({clientX: rect.left, clientY: rect.top}).x,
            screen.point({clientX: rect.left, clientY: rect.top}).y, rect.width / screen.ratio, rect.height / screen.ratio),
        });
      }, delay);
    },
    [cancelShowTimer, screen]
  );

  // Immediately dismiss if disabled (e.g. dragging or modal opened)
  useEffect(() => {
    if (disabled) hideTooltip();
  }, [disabled, hideTooltip]);

  // Dismiss cleanly on any pointer press, context menu, scroll, key, or window blur
  useEffect(() => {
    const dismiss = () => hideTooltip();
    window.addEventListener('pointerdown', dismiss, true);
    window.addEventListener('contextmenu', dismiss, true);
    window.addEventListener('wheel', dismiss, { capture: true, passive: true });
    window.addEventListener('keydown', dismiss, true);
    window.addEventListener('blur', dismiss);
    return () => {
      window.removeEventListener('pointerdown', dismiss, true);
      window.removeEventListener('contextmenu', dismiss, true);
      window.removeEventListener('wheel', dismiss, true);
      window.removeEventListener('keydown', dismiss, true);
      window.removeEventListener('blur', dismiss);
      cancelShowTimer();
      if (clearRectRafRef.current) cancelAnimationFrame(clearRectRafRef.current);
    };
  }, [hideTooltip, cancelShowTimer]);

  // Delegated support for [data-aura-tip] so buttons show Aura MD3 tooltips instead of native title popups
  useEffect(() => {
    const onPointerOver = (e: PointerEvent) => {
      const target = (e.target as Element | null)?.closest?.('[data-aura-tip]') as HTMLElement | null;
      if (target === hoverElRef.current) return;
      hoverElRef.current = target;
      if (target) {
        const tip = target.getAttribute('data-aura-tip') || '';
        const sub = target.getAttribute('data-aura-tip-sub') || undefined;
        if (tip.trim()) {
          showTooltip(target, tip, sub);
        } else {
          hideTooltip();
        }
      } else {
        hideTooltip();
      }
    };
    const onPointerOut = (e: PointerEvent) => {
      if (hoverElRef.current && !hoverElRef.current.contains(e.relatedTarget as Node | null)) {
        hideTooltip();
      }
    };
    document.addEventListener('pointerover', onPointerOver);
    document.addEventListener('pointerout', onPointerOut);
    return () => {
      document.removeEventListener('pointerover', onPointerOver);
      document.removeEventListener('pointerout', onPointerOut);
    };
  }, [showTooltip, hideTooltip]);

  // Measure pill and compute clamped screen position + Win32 hit region before paint
  useLayoutEffect(() => {
    if (!entry || !pillRef.current) return;
    const el = pillRef.current;
    const w = Math.ceil(el.offsetWidth);
    const h = Math.ceil(el.offsetHeight);
    if (w <= 0 || h <= 0) return;

    const gap = 8;
    const margin = 12;
    const maxW = Math.max(200, workAreaWidth || window.innerWidth);
    const maxH = Math.max(200, workAreaHeight || window.innerHeight);

    const anchor = entry.anchorRect;
    let left = Math.round(anchor.left + anchor.width / 2 - w / 2);
    left = Math.max(margin, Math.min(maxW - w - margin, left));

    let placement: 'top' | 'bottom' = 'top';
    let top = Math.round(anchor.top - h - gap);
    if (top < margin) {
      placement = 'bottom';
      top = Math.round(anchor.bottom + gap);
      if (top + h > maxH - margin) {
        top = Math.max(margin, maxH - h - margin);
      }
    }

    setPos({ left, top, placement, ready: true });
    onTooltipRectChange?.({
      x: Math.max(0, left - SHADOW_PAD),
      y: Math.max(0, top - SHADOW_PAD),
      width: w + SHADOW_PAD * 2,
      height: h + SHADOW_PAD * 2,
    });
  }, [entry, workAreaWidth, workAreaHeight, onTooltipRectChange]);

  const handleExitComplete = useCallback(() => {
    // Wait two rAFs so WebView2 composites a clean frame before SetWindowRgn shrinks.
    clearRectRafRef.current = requestAnimationFrame(() => {
      clearRectRafRef.current = requestAnimationFrame(() => {
        clearRectRafRef.current = 0;
        if (!activeRef.current) {
          onTooltipRectChange?.(null);
        }
      });
    });
  }, [onTooltipRectChange]);

  return (
    <TooltipContext.Provider value={{ showTooltip, hideTooltip }}>
      {children}
      <AnimatePresence onExitComplete={handleExitComplete}>
        {entry && (
          <motion.div
            key="aura-tooltip"
            ref={pillRef}
            role="tooltip"
            aria-hidden="true"
            className="aura-tooltip pointer-events-none fixed left-0 top-0 z-[105]"
            initial={{
              opacity: 0,
              scale: 0.94,
              y: pos.placement === 'top' ? 4 : -4,
            }}
            animate={{
              opacity: pos.ready ? 1 : 0,
              scale: 1,
              y: 0,
            }}
            exit={{
              opacity: 0,
              scale: 0.96,
              y: pos.placement === 'top' ? 2 : -2,
              transition: { duration: 0.12, ease: EASINGS.exit },
            }}
            transition={{ duration: 0.16, ease: EASINGS.optical }}
            style={{
              left: pos.left,
              top: pos.top,
              transformOrigin: pos.placement === 'top' ? 'bottom center' : 'top center',
            }}
          >
            <div className="aura-tooltip-title">{entry.text}</div>
            {entry.subtext && <div className="aura-tooltip-sub">{entry.subtext}</div>}
          </motion.div>
        )}
      </AnimatePresence>
    </TooltipContext.Provider>
  );
};
