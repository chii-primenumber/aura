import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Check, Minus, Plus, X } from 'lucide-react';
import type { AppSettings } from '../types';
import { measureCard, resizeFromEdge, resizeStep, type GridBox, type Card, type PreviewRect, type ResizeBounds } from '../utils/resize';

const resizeTransition = 'width 160ms ease-out, height 160ms ease-out, left 160ms ease-out, top 160ms ease-out';
const edges = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
export function ResizeFrame({ card, settings, width, height, bounds, onPreview, onApply, onClose }: {
  card: Card; settings: AppSettings; width: number; height: number; bounds?: ResizeBounds;
  onPreview: (id: string, rect: PreviewRect | null) => void;
  onApply: (box: GridBox) => void; onClose: () => void;
}) {
  const [box, setBox] = useState<GridBox>(() => ({ x: card.x, y: card.y, cols: card.cols, rows: card.rows }));
  const [live, setLive] = useState<Omit<PreviewRect, 'cols' | 'rows'> | null>(null);
  const drag = useRef<{ id: number; edge: string; x: number; y: number; start: GridBox; min: GridBox; max: GridBox } | null>(null);
  const snapped = measureCard(card, box, settings);
  const { x: left, y: top, width: w, height: h } = live ?? { ...box, ...snapped };
  const started = useRef(false);
  const preview = useRef(onPreview);
  preview.current = onPreview;
  const pending = useRef<PreviewRect | null>(null);
  const frame = useRef<number | null>(null);
  React.useLayoutEffect(() => {
    if (!started.current) return;
    pending.current = { cols: box.cols, rows: box.rows, x: left, y: top, width: w, height: h, dragging: !!live };
    if (frame.current != null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      preview.current(card.id, pending.current);
    });
  }, [card.id, left, top, w, h, live, box]);
  React.useLayoutEffect(() => () => {
    if (frame.current != null) cancelAnimationFrame(frame.current);
    frame.current = null;
    preview.current(card.id, null);
  }, [card.id]);
  const done = () => { if (!drag.current) onApply(box); };
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Enter') done(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const base = measureCard(card, d.start, settings);
    const min = measureCard(card, d.min, settings);
    const max = measureCard(card, d.max, settings);
    const west = d.edge.includes('w'), north = d.edge.includes('n');
    const widthPx = Math.max(min.width, Math.min(max.width, base.width + (west ? -1 : 1) * (e.clientX - d.x)));
    const heightPx = Math.max(min.height, Math.min(max.height, base.height + (north ? -1 : 1) * (e.clientY - d.y)));
    setLive({ x: d.start.x + (west ? base.width - widthPx : 0), y: d.start.y + (north ? base.height - heightPx : 0),
      width: widthPx, height: heightPx, dragging: true });
    setBox(resizeFromEdge(card, d.start, d.edge, e.clientX - d.x, e.clientY - d.y, settings, width, height, bounds));
  };
  const cancel = () => {
    if (drag.current) setBox(drag.current.start);
    setLive(null);
    drag.current = null;
  };
  const primary = 'var(--md-sys-color-primary)';
  const stepButton = (axis: 'cols' | 'rows', delta: -1 | 1) => {
    const next = resizeStep(card, box, axis, delta, settings, width, height, bounds);
    const Icon = delta === 1 ? Plus : Minus;
    return <button type="button" disabled={!next || !!live}
      aria-label={(delta === 1 ? '增加一' : '减少一') + (axis === 'cols' ? '列' : '行')}
      className="grid size-7 place-items-center rounded-full hover:bg-[var(--md-sys-color-surface)] disabled:opacity-30"
      onClick={() => {
        if (!next || drag.current) return;
        started.current = true;
        setBox(next);
      }}><Icon size={14}/></button>;
  };
  return <motion.div data-overlay="ResizeFrame" className="fixed inset-0 z-[70]"
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: .12 }}
    style={{ background: 'color-mix(in srgb, var(--md-sys-color-scrim) 12%, transparent)' }}
    onPointerDown={e => { if (e.button === 0 && e.target === e.currentTarget) done(); }}
    onContextMenu={e => {
      e.preventDefault();
      onClose();
      void window.aura?.dismissToDesktopRightClick?.();
    }}>
    <div data-resize-box className="absolute rounded-xl"
      style={{ left, top, transition: live ? undefined : resizeTransition, width: w, height: h, outline: '2px solid ' + primary,
        background: 'color-mix(in srgb, var(--md-sys-color-primary) 10%, transparent)' }}>
      {edges.map(edge => {
        const x = edge.includes('w') ? 0 : edge.includes('e') ? w : w / 2;
        const y = edge.includes('n') ? 0 : edge.includes('s') ? h : h / 2;
        return <div key={edge} data-resize-edge={edge} className="absolute grid place-items-center"
          style={{ left: x === 0 ? 0 : x === w ? '100%' : '50%', top: y === 0 ? 0 : y === h ? '100%' : '50%', transform: 'translate(-50%,-50%)', touchAction: 'none',
            width: edge === 'n' || edge === 's' ? w - 24 : 24,
            height: edge === 'e' || edge === 'w' ? h - 24 : 24, cursor: edge + '-resize' }}
          onPointerDown={e => {
            if (e.button !== 0 || drag.current) return;
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            started.current = true;
            const limit = (delta: number) => resizeFromEdge(card, box, edge,
              edge.includes('w') ? -delta : delta, edge.includes('n') ? -delta : delta, settings, width, height, bounds);
            drag.current = { min: limit(-10000), max: limit(10000), id: e.pointerId, x: e.clientX, y: e.clientY, edge, start: box };
          }} onPointerMove={move} onPointerCancel={cancel} onLostPointerCapture={cancel}
          onPointerUp={e => { if (drag.current?.id === e.pointerId) { move(e); setLive(null); drag.current = null; } }}>
          <span className="pointer-events-none rounded-full" style={{
            width: edge === 'n' || edge === 's' ? 26 : 12, height: edge === 'w' || edge === 'e' ? 26 : 12,
            background: primary, border: '2px solid var(--md-sys-color-on-primary)' }} />
        </div>;
      })}
    </div>
    <div className="absolute flex h-10 items-center gap-1 rounded-full px-1 shadow-md"
      style={{ left: Math.max(8, Math.min(width - 284, left + w / 2 - 137)),
        top: top > 64 ? top - 60 : Math.min(height - 48, top + h + 18),
        background: 'var(--md-sys-color-surface-container-highest)', color: 'var(--md-sys-color-on-surface)' }}>
      <button aria-label="取消调整" className="grid size-8 place-items-center rounded-full" onClick={onClose}><X size={17}/></button>
      {stepButton('cols', -1)}
      <span className="w-6 text-center text-sm font-semibold tabular-nums">{box.cols}</span>
      {stepButton('cols', 1)}
      <span className="text-sm opacity-60">×</span>
      {stepButton('rows', -1)}
      <span className="w-6 text-center text-sm font-semibold tabular-nums">{box.rows}</span>
      {stepButton('rows', 1)}
      <button aria-label="完成调整" className="grid size-8 place-items-center rounded-full"
        style={{ background: primary, color: 'var(--md-sys-color-on-primary)' }} onClick={done}><Check size={17}/></button>
    </div>
  </motion.div>;
}
