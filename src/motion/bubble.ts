import { useCallback, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { panelTiming } from './tokens';

type Bounds = { x: number; y: number; width: number; height: number };
type Geometry = Bounds & { tx: number; ty: number; from: string; to: string };

export function bubbleGeometry(target: Bounds, source: Bounds, from: string, to: string): Geometry {
  const { width, height } = source;
  // Keep as much of the wallpaper stationary as the work area permits.
  const x = Math.max(0, Math.min(target.width - width, source.x - target.x));
  const y = Math.max(0, Math.min(target.height - height, source.y - target.y));
  return { x, y, width, height, from, to, tx: source.x - target.x - x, ty: source.y - target.y - y };
}

export function reverseOpening(group: Animation[]) {
  if (!group.some(a => a.pending || a.playState === 'running')) return false;
  for (const a of group) {
    a.effect?.updateTiming({ fill: 'both' });
    a.reverse();
  }
  return true;
}

// The small face need not keep its own subscriptions, clock, or scroll observers alive.
export function useBubbleFace() {
  const [mounted, setMounted] = useState(true);
  const current = useRef<Animation[] | null>(null);
  const release = useCallback((group: Animation[]) => {
    current.current = group;
    void Promise.allSettled(group.map(a => a.finished)).then(() => {
      if (current.current !== group) return;
      current.current = null;
      group.forEach(a => a.cancel());
      group.length = 0;
      setMounted(false);
    });
  }, []);
  const restore = useCallback(() => {
    current.current = null;
    flushSync(() => setMounted(true));
  }, []);
  return { mounted, release, restore };
}

function visible(el: HTMLElement, r: DOMRect, root: HTMLElement) {
  if (r.width < 1 || r.height < 1) return false;
  const viewport = el.closest('.aura-scroll-viewport') ?? root;
  const bounds = viewport.getBoundingClientRect();
  return r.top >= bounds.top - 1 && r.bottom <= bounds.bottom + 1 &&
    r.left < bounds.right && r.right > bounds.left;
}

// Only move small, explicitly identified leaves. No screenshots, cloned application
// trees, external document contents or per-frame measurements.
const join = .67;

function sharedLeaves(source: HTMLElement, target: HTMLElement, shell: DOMRect, geometry: Geometry, fit: number) {
  const targets = new Map<string, HTMLElement>();
  for (const el of target.querySelectorAll<HTMLElement>('[data-shared]')) {
    const key = el.dataset.shared!;
    if (!targets.has(key)) targets.set(key, el);
  }
  const parts: { a: HTMLElement; b: HTMLElement; layer: HTMLElement;
    start: Keyframe; middle: Keyframe; end: Keyframe }[] = [];
  const candidates = Array.from(source.querySelectorAll<HTMLElement>('[data-shared]'));
  candidates.sort((a,b) => Number(b.dataset.priority ?? 0) - Number(a.dataset.priority ?? 0));
  for (const a of candidates) {
    if (parts.length >= 9) break;
    const key = a.dataset.shared!;
    const b = targets.get(key);
    if (!b) continue;
    const image = key === 'cover';
    const text = a.textContent?.trim();
    if (!image && (!text || text !== b.textContent?.trim())) continue;
    const p = a.getBoundingClientRect(), q = b.getBoundingClientRect();
    if (!visible(a,p,source) || !visible(b,q,target)) continue;
    const sa = getComputedStyle(a), sb = getComputedStyle(b);
    const layer = document.createElement('div');
    layer.dataset.flight = key;
    layer.setAttribute('aria-hidden', 'true');
    layer.style.cssText = 'position:absolute;left:0;top:0;z-index:50;pointer-events:none;overflow:hidden;white-space:nowrap;transform-origin:0 0;contain:layout paint;';
    const fontScale = parseFloat(sb.fontSize) / parseFloat(sa.fontSize);
    const scale = image ? q.width / p.width : Math.max(.25, Math.min(5, fontScale));
    // A constant box with a moving clip avoids laying text out on every frame.
    const width = Math.max(p.width, q.width / scale) + 3;
    layer.style.width = width + 'px';
    layer.style.height = p.height + 'px';
    if (image) {
      const art = a.querySelector('img,svg');
      if (!art) continue;
      const copy = art.cloneNode(true) as HTMLElement;
      layer.style.width = p.width + 'px';
      copy.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block';
      layer.append(copy);
      layer.style.background = sa.backgroundColor;
      layer.style.color = sa.color;
    } else {
      layer.textContent = text!;
      layer.style.fontFamily = sa.fontFamily;
      layer.style.fontSize = sa.fontSize;
      layer.style.fontStyle = sa.fontStyle;
      layer.style.fontVariantNumeric = sa.fontVariantNumeric;
      layer.style.letterSpacing = sa.letterSpacing;
      layer.style.textOverflow = 'ellipsis';
      layer.style.lineHeight = p.height + 'px';
      layer.style.textAlign = sa.textAlign;
      layer.style.textDecoration = sa.textDecoration;
      layer.style.textShadow = sa.textShadow;
    }
    const center = !image && (sa.textAlign === 'center' || sa.display.includes('flex'));
    const frame = (r: DOMRect, factor: number, remaining = 0) => {
      const inset = image ? 0 : Math.max(0, width - r.width / factor - 2);
      const dx = center ? inset / 2 : 0;
      const x = r.x - shell.x - dx * factor;
      const y = r.y - shell.y + (r.height - p.height * factor) / 2;
      const zoom = 1 - remaining * (1 - fit);
      const left = x * zoom + remaining * (geometry.x + (geometry.width - shell.width * fit) / 2);
      const top = y * zoom + remaining * (geometry.y + (geometry.height - shell.height * fit) / 2);
      return {
        transform: `translate3d(${left}px,${top}px,0) scale(${factor * zoom})`,
        clipPath: `inset(0px ${inset-dx}px 0px ${dx}px)`,
      };
    };
    const start = { ...frame(p,1), color:sa.color, borderRadius:sa.borderRadius };
    const end = { ...frame(q,scale), color:sb.color, borderRadius:sb.borderRadius };
    // Use a stable weight throughout the flight rather than forcing glyph
    // rasterization at every intermediate weight.
    layer.style.fontWeight = sb.fontWeight;
    const middle = { ...end, ...frame(q,scale,1-join) };
    parts.push({ a,b,layer,start,middle,end });
    targets.delete(key);
  }
  return parts;
}

export function animateBubble(shell: HTMLElement, geometry: Geometry, closing: boolean,
  face?: HTMLElement | null, content?: HTMLElement | null) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const timing = panelTiming(closing, reduced);
  const {x,y,width,height,tx,ty,from,to} = geometry;
  const bounds = shell.getBoundingClientRect();
  const fit = Math.min(1, width / bounds.width, height / bounds.height);
  const leaves = face && content && !reduced ? sharedLeaves(face, content, bounds, geometry, fit) : [];
  const oversized = width > bounds.width || height > bounds.height;
  const group: Animation[] = [];
  const centerX = x + (width - bounds.width) / 2;
  const centerY = y + (height - bounds.height) / 2;
  const scale = ` scale(${width/bounds.width},${height/bounds.height})`;
  const add = (el: Element, frames: Keyframe[]) => {
    if (closing) {
      frames.reverse();
      for (const f of frames) if (f.offset != null) f.offset = 1 - f.offset;
    }
    group.push(el.animate(frames, timing));
  };
  const move = (x: number,y: number) => `translate3d(${x}px,${y}px,0)`;
  add(shell, [
    {clipPath:`inset(${y}px ${bounds.width-x-width}px ${bounds.height-y-height}px ${x}px round ${from})`,transform:move(tx,ty)},
    {clipPath:`inset(0px 0px 0px 0px round ${to})`,transform:move(0,0)},
  ]);
  if (reduced) return group;
  const shadow = shell.previousElementSibling;
  if (shadow?.hasAttribute('data-bubble-shadow')) {
    add(shadow, [
      {transform:move(centerX+tx, centerY+ty)+scale,opacity:0},
      {transform:move(0,0)+' scale(1,1)',opacity:1},
    ]);
  }
  const glass = shell.querySelector(':scope > .glass-surface');
  // A sparsely populated large folder can be wider than its open grid. Extend
  // only the backing plane for that case, leaving the grid and its slots fixed.
  if (oversized && glass) {
    add(shell, [{overflow:'visible'},{overflow:'visible'}]);
    const right = Math.min(0, bounds.width - width);
    const bottom = Math.min(0, bounds.height - height);
    add(glass, [
      {right:right+'px',bottom:bottom+'px',clipPath:'none',borderRadius:from},
      {right:'0px',bottom:'0px',clipPath:'none',borderRadius:to},
    ]);
  }
  const finish = glass?.querySelector('.glass-finish');
  if (finish && !oversized) {
    // Move the rim, not the wallpaper or displacement map.
    add(finish, [
      {transform:move(centerX,centerY)+scale, opacity:1},
      {transform:move(0,0)+' scale(1,1)',opacity:1}
    ]);
  }
  const wallpaper = glass?.querySelector('[data-wallpaper-layer]');
  if (wallpaper && (tx || ty)) add(wallpaper, [{transform:move(-tx,-ty)},{transform:move(0,0)}]);
  if (!face || !content) return group;
  // Land the shared leaves before the surrounding labels reach full opacity.
  // This also keeps the title and artwork together when the panel is edge-clamped.
  add(content,[
    {offset:0,opacity:0,transform:move(centerX,centerY)+` scale(${fit})`},
    {offset:.31,opacity:0},
    {offset:.83,opacity:1},
    {offset:1,opacity:1,transform:move(0,0)+' scale(1)'},
  ]);
  add(face,[
    {offset:0,opacity:1,transform:'scale(1)'},
    {offset:.18,opacity:1},
    {offset:.56,opacity:0},
    {offset:1,opacity:0,transform:'scale(1.16)'},
  ]);
  for (const {a,b,layer,start,middle,end} of leaves) {
    shell.append(layer);
    // Hand over at the endpoints. Keep each real node in flow for focus and scrolling.
    const hide = [{opacity:0},{opacity:0}];
    const originals = [a,b].map(el => el.animate(hide,timing));
    group.push(...originals);
    add(layer,[{...start,offset:0},{...middle,offset:join},{...end,offset:1}]);
    const flight = group[group.length-1];
    const clear = () => { layer.remove(); originals.forEach(anim => anim.cancel()); };
    void flight.finished.then(clear,clear);
  }
  return group;
}
