import { useScreen } from '../utils/screenContext';
import React, { useRef, useState } from 'react';
import { animate, motion, useMotionValue } from 'motion/react';
import { AppSettings, DesktopIcon, FolderItem, WallpaperInfo } from '../types';
import {
  clampFolderPosition,
  computeDesktopIconMetrics,
  getDesktopGrid,
} from '../utils/layout';
import { getExpressiveRadius } from '../utils/expressiveShape';
import { AppIcon } from './AppIcon';
import { SPRINGS } from '../motion/tokens';

interface DesktopIconCardProps {
  icon: DesktopIcon;
  settings: AppSettings;
  wallpaper: WallpaperInfo;
  isMergeTarget: boolean;
  onLaunch: (iconId: string, item: FolderItem) => void;
  onDragActiveChange: (active: boolean) => void;
  onCancelDrag?: () => void;
  onDragHover: (iconId: string, clientX: number, clientY: number) => boolean;
  onDropIcon: (iconId: string, x: number, y: number, clientX: number, clientY: number) => void;
  folderTarget?: string;
  onContextMenu: (e: React.MouseEvent, icon: DesktopIcon) => void;
}

export const DesktopIconCard: React.FC<DesktopIconCardProps> = React.memo(({
  icon,
  settings,
  wallpaper,
  isMergeTarget,
  onLaunch,
  onDragActiveChange,
  onDragHover,
  onCancelDrag,
  onDropIcon,
  folderTarget,
  onContextMenu,
}) => {
  const metrics = computeDesktopIconMetrics(settings);
  const grid = getDesktopGrid(settings);
  const [isDragging, setIsDragging] = useState(false);
  const [overTarget, setOverTarget] = useState(false);

  const screen = useScreen();
  const dragX = useMotionValue(icon.x);
  const dragY = useMotionValue(icon.y);
  const snapX = useMotionValue(icon.x);
  const snapY = useMotionValue(icon.y);
  const mountedRef = useRef(false);
  const draggingRef = useRef(false);
  const absorbing = useRef(false);

  React.useLayoutEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      dragX.jump(icon.x);
      dragY.jump(icon.y);
      return;
    }
    if (draggingRef.current) return;
    if (Math.abs(dragX.get() - icon.x) > 0.5 || Math.abs(dragY.get() - icon.y) > 0.5) {
      animate(dragX, icon.x, SPRINGS.smooth);
      animate(dragY, icon.y, SPRINGS.smooth);
    }
  }, [icon.x, icon.y, dragX, dragY]);

  const startRef = useRef<{
    pointerId: number;
    clientX: number;
    clientY: number;
    moved: boolean;
  } | null>(null);
  const suppressClickUntilRef = useRef(0);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || startRef.current || absorbing.current) return;
    try {
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
    } catch {}
    startRef.current = {
      pointerId: e.pointerId,
      clientX: e.clientX,
      clientY: e.clientY,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const start = startRef.current;
    if (!start || start.pointerId !== e.pointerId) return;
    if (!(e.buttons & 1)) {
      finishDrag(e);
      return;
    }
    const dx = (e.clientX - start.clientX) / screen.ratio;
    const dy = (e.clientY - start.clientY) / screen.ratio;
    if (!start.moved && Math.hypot(dx, dy) > 6) {
      start.moved = true;
      draggingRef.current = true;
      setIsDragging(true);
      onDragActiveChange(true);
    }
    if (start.moved) {
      const nextX = icon.x + dx;
      const nextY = icon.y + dy;
      screen.cross(e, icon, start, metrics, false);
      dragX.set(nextX);
      dragY.set(nextY);
      const hitting = onDragHover(icon.id, screen.point(e).x, screen.point(e).y);
      setOverTarget(hitting);
      if (settings.snapToGrid && !hitting) {
        const preview = clampFolderPosition(
          nextX,
          nextY,
          metrics.width,
          metrics.height,
          wallpaper.workAreaWidth,
          wallpaper.workAreaHeight,
          true,
          grid
        );
        snapX.set(preview.x);
        snapY.set(preview.y);
      }
    }
  };

  const finishDrag = (e: React.PointerEvent) => {
    const start = startRef.current;
    if (!start || start.pointerId !== e.pointerId) return;
    startRef.current = null;
    if (start.moved) {
      suppressClickUntilRef.current = Date.now() + 180;
      if (screen.cross(e, icon, start, metrics, true) || e.type !== 'pointerup') {
        draggingRef.current = false;
        setIsDragging(false);
        setOverTarget(false);
        onCancelDrag?.();
        dragX.jump(icon.x);
        dragY.jump(icon.y);
        onDragActiveChange(false);
        return;
      }
      const target = folderTarget
        ? document.querySelector<HTMLElement>(`[data-folder-id="${CSS.escape(folderTarget)}"] [data-folder-shell]`)
        : null;
      if (target && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const el = e.currentTarget as HTMLElement;
        const dest = (target.querySelector('[data-folder-cluster]') ?? target).getBoundingClientRect();
        const rect = el.getBoundingClientRect();
        const dx = (dest.left + dest.width / 2 - rect.left - rect.width / 2) / screen.ratio;
        const dy = (dest.top + dest.height / 2 - rect.top) / screen.ratio - metrics.iconBoxSize / 2;
        const { x: clientX, y: clientY } = screen.point(e);
        absorbing.current = true;
        el.style.pointerEvents = 'none';
        const flight = el.animate([
          { translate: '0 0', scale: '1', opacity: 1 },
          { translate: `${dx}px ${dy}px`, scale: '.28', opacity: 0 },
        ], { duration: 175, easing: 'cubic-bezier(.32,0,.18,1)', fill: 'forwards' });
        const finish = () => {
          if (!el.isConnected) return;
          absorbing.current = false;
          draggingRef.current = false;
          el.style.pointerEvents = '';
          flight.cancel();
          setIsDragging(false);
          setOverTarget(false);
          onDropIcon(icon.id, dragX.get(), dragY.get(), clientX, clientY);
          onDragActiveChange(false);
        };
        void flight.finished.then(finish, finish);
        e.stopPropagation();
        return;
      }
      draggingRef.current = false;
      setIsDragging(false);
      setOverTarget(false);

      const rawX = e.type === 'pointerup' ? icon.x + (e.clientX - start.clientX) / screen.ratio : dragX.get();
      const rawY = e.type === 'pointerup' ? icon.y + (e.clientY - start.clientY) / screen.ratio : dragY.get();
      const clamped = clampFolderPosition(
        rawX,
        rawY,
        metrics.width,
        metrics.height,
        wallpaper.workAreaWidth,
        wallpaper.workAreaHeight,
        settings.snapToGrid,
        grid
      );
      if (settings.snapToGrid) {
        Promise.all([
          animate(dragX, clamped.x, SPRINGS.snappy),
          animate(dragY, clamped.y, SPRINGS.snappy),
        ]).finally(() => onDragActiveChange(false));
      } else {
        dragX.jump(clamped.x);
        dragY.jump(clamped.y);
        onDragActiveChange(false);
      }
      onDropIcon(icon.id, clamped.x, clamped.y, screen.point(e).x, screen.point(e).y);
      e.stopPropagation();
    }
  };

  const isClickSuppressed = () =>
    isDragging || Date.now() < suppressClickUntilRef.current;

  const iconPx = Math.max(44, settings.iconSize);
  const radius = Math.min(22, Math.round(metrics.width * 0.27));
  const expressive = settings.material === 'google';
  const corners = getExpressiveRadius(settings.material, 'desktop-icon', undefined, radius);

  return (
    <>
      {isDragging && settings.snapToGrid && !overTarget && (
        <motion.div
          aria-hidden
          className="pointer-events-none fixed left-0 top-0 z-[5]"
          initial={{ opacity: 0, scale: 0.94 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.14 }}
          style={{
            x: snapX,
            y: snapY,
            width: metrics.width,
            height: metrics.iconBoxSize,
            borderRadius: corners,
            border: '1.5px dashed color-mix(in srgb, var(--md-sys-color-primary) 72%, white)',
            background: 'color-mix(in srgb, var(--md-sys-color-primary) 12%, transparent)',
          }}
        />
      )}
      <motion.div
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          touchAction: 'none',
          x: dragX,
          y: dragY,
          width: metrics.width,
          zIndex: isDragging ? 46 : 12,
          willChange: isDragging ? 'transform' : undefined,
        }}
        data-desktop-icon-id={icon.id}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onLostPointerCapture={finishDrag}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onContextMenu(e, icon);
        }}
        className="flex flex-col items-center select-none"
      >
        <motion.div
          animate={{
            scale: isMergeTarget ? 1.1 : isDragging ? 1.08 : 1,
          }}
          transition={SPRINGS.snappy}
          className={`relative flex items-center justify-center ${expressive ? 'm3e-desktop-icon-cradle' : ''}`}
          style={{
            width: metrics.iconBoxSize,
            height: metrics.iconBoxSize,
            borderRadius: corners,
            background: isMergeTarget
              ? 'color-mix(in srgb, var(--md-sys-color-primary) 22%, rgba(255,255,255,0.22))'
              : expressive
              ? 'color-mix(in srgb, var(--md-sys-color-surface-container-high) 86%, transparent)'
              : 'transparent',
            boxShadow: isMergeTarget
              ? 'inset 0 0 0 2px var(--md-sys-color-primary)'
              : expressive
              ? 'inset 0 0 0 1px color-mix(in srgb, var(--md-sys-color-outline-variant) 55%, transparent)'
              : 'none',
            transition: 'background 140ms ease, box-shadow 140ms ease, border-radius 220ms cubic-bezier(0.2, 1.4, 0.35, 1)',
          }}
        >
          <AppIcon
            item={icon.item}
            size={iconPx}
            interactive={!isDragging}
            onClick={(e) => {
              e.stopPropagation();
              if (!isClickSuppressed()) onLaunch(icon.id, icon.item);
            }}
          />

          {isMergeTarget && (
            <motion.span
              initial={{ opacity: 0, y: 4, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={SPRINGS.snappy}
              className="pointer-events-none absolute -top-2.5 z-20 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold shadow-sm"
              style={{
                background: 'var(--md-sys-color-primary-container)',
                color: 'var(--md-sys-color-on-primary-container)',
              }}
            >
              合并建夹
            </motion.span>
          )}
        </motion.div>

        <span
          onClick={(e) => {
            e.stopPropagation();
            if (!isClickSuppressed()) onLaunch(icon.id, icon.item);
          }}
          className={
            expressive
              ? 'm3e-desktop-caption mt-1 max-w-full cursor-pointer truncate px-2 py-[1.5px] text-center text-[11px] font-semibold leading-[1.25] tracking-tight'
              : 'mt-1 max-w-full cursor-pointer truncate px-1 text-center text-[11.5px] font-medium leading-[1.25] tracking-tight text-white'
          }
          style={
            expressive
              ? { maxWidth: metrics.width + 12 }
              : {
                  width: metrics.width + 10,
                  textShadow: '0 1px 4px rgba(0, 0, 0, 0.72), 0 0 2px rgba(0, 0, 0, 0.52)',
                }
          }
        >
          {icon.item.name}
        </span>
      </motion.div>
    </>
  );
});
