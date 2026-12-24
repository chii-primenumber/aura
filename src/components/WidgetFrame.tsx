import { DisplayPower } from '../utils/displayPower';
import { ScreenContext, useScreen, MovePreviewContext } from '../utils/screenContext';
import React, { useRef, useState } from 'react';
import { animate, motion, useMotionValue, MotionValue } from 'motion/react';
import { AppSettings, DesktopWidget, WallpaperInfo } from '../types';
import { clampFolderPosition, computeWidgetMetrics, getDesktopGrid } from '../utils/layout';
import { SPRINGS } from '../motion/tokens';

export interface WidgetExternalDragHandle {
  start: () => void;
  move: (screenDx: number, screenDy: number) => void;
  end: (screenDx: number, screenDy: number, cancelled?: boolean) => void;
}

export interface WidgetFrameProps {
  widget: DesktopWidget;
  settings: AppSettings;
  wallpaper: WallpaperInfo;
  isExpanded?: boolean;
  onMoveWidget: (widgetId: string, x: number, y: number) => void;
  onDragActiveChange: (active: boolean) => void;
  onContextMenu: (e: React.MouseEvent, widget: DesktopWidget) => void;
  externalDragRef?: React.MutableRefObject<WidgetExternalDragHandle | null>;
}

export function WidgetFrame({
  widget,
  settings,
  wallpaper,
  isExpanded = false,
  onMoveWidget,
  onDragActiveChange,
  onContextMenu,
  externalDragRef,
  styleId,
  snapRadius,
  onClick,
  children,
}: WidgetFrameProps & {
  styleId: string;
  snapRadius: number;
  onClick?: (e: React.MouseEvent) => void;
  children: (x: MotionValue<number>, y: MotionValue<number>) => React.ReactNode;
}) {
  const metrics = computeWidgetMetrics(widget, settings);
  const grid = getDesktopGrid(settings);
  const [isDragging, setIsDragging] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const screen = useScreen();
  const previewMove = React.useContext(MovePreviewContext);
  const [cardPower] = useState(() => new DisplayPower());
  const cardScreen = React.useMemo(() => ({ ...screen, power: cardPower }), [screen, cardPower]);
  React.useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || !screen.power) return;
    const unregister = screen.power.registerCard(widget.id, covered => cardPower.apply(root, covered));
    return () => { unregister(); cardPower.dispose(); };
  }, [screen.power, widget.id, cardPower]);
  const dragX = useMotionValue(widget.x);
  const dragY = useMotionValue(widget.y);
  const dragScale = useMotionValue(1);
  const [settling, setSettling] = useState(false);
  const snapX = useMotionValue(widget.x);
  const snapY = useMotionValue(widget.y);
  const mountedPosRef = useRef(false);
  const draggingRef = useRef(false);

  React.useLayoutEffect(() => {
    if (!mountedPosRef.current) {
      mountedPosRef.current = true;
      dragX.jump(widget.x);
      dragY.jump(widget.y);
      return;
    }
    if (draggingRef.current) return;
    if (Math.abs(dragX.get() - widget.x) > 0.5 || Math.abs(dragY.get() - widget.y) > 0.5) {
      animate(dragX, widget.x, SPRINGS.smooth);
      animate(dragY, widget.y, SPRINGS.smooth);
    }
  }, [widget.x, widget.y, dragX, dragY]);

  // Layout resolution can replace the snap spring. Follow the live values
  // through the final paint instead of waiting on the original animation.
  React.useLayoutEffect(() => {
    if (isDragging || !settling) return;
    let quietFrames = 0;
    let frame: number;
    const check = () => {
      if (dragX.isAnimating() || dragY.isAnimating() || dragScale.isAnimating()) {
        quietFrames = 0;
      } else if (++quietFrames >= 2) {
        setSettling(false);
        return;
      }
      frame = requestAnimationFrame(check);
    };
    frame = requestAnimationFrame(check);
    return () => cancelAnimationFrame(frame);
  }, [isDragging, settling, dragX, dragY, dragScale]);

  React.useLayoutEffect(() => {
    if (!externalDragRef) return;
    externalDragRef.current = {
      start: () => {
        if (isExpanded) return;
        draggingRef.current = true;
        setIsDragging(true);
        onDragActiveChange(true);
      },
      move: (screenDx, screenDy) => {
        if (!draggingRef.current) return;
        const dx = screenDx / screen.ratio;
        const dy = screenDy / screen.ratio;
        const nextX = widget.x + dx;
        const nextY = widget.y + dy;
        const visible = clampFolderPosition(
          nextX,
          nextY,
          metrics.width,
          metrics.height,
          wallpaper.workAreaWidth,
          wallpaper.workAreaHeight,
          false
        );
        dragX.set(visible.x);
        dragY.set(visible.y);
        if (settings.snapToGrid) {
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
        previewMove({kind: 'widget', id: widget.id,
          x: settings.snapToGrid ? snapX.get() : visible.x,
          y: settings.snapToGrid ? snapY.get() : visible.y});
      },
      end: (screenDx, screenDy, cancelled = false) => {
        if (!draggingRef.current) return;
        suppressClickUntilRef.current = Date.now() + 200;
        draggingRef.current = false;
        setIsDragging(false);
        previewMove(null);
        if (cancelled) {
          dragX.jump(widget.x);
          dragY.jump(widget.y);
          onDragActiveChange(false);
          return;
        }
        const clamped = clampFolderPosition(
          widget.x + screenDx / screen.ratio,
          widget.y + screenDy / screen.ratio,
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
        onMoveWidget(widget.id, clamped.x, clamped.y);
      },
    };
    return () => {
      if (externalDragRef) externalDragRef.current = null;
    };
  }, [
    externalDragRef,
    previewMove,
    isExpanded,
    onDragActiveChange,
    onMoveWidget,
    widget.id,
    widget.x,
    widget.y,
    metrics.width,
    metrics.height,
    wallpaper.workAreaWidth,
    wallpaper.workAreaHeight,
    settings.snapToGrid,
    grid,
    screen.ratio,
    dragX,
    dragY,
    snapX,
    snapY,
  ]);

  const pointerStartRef = useRef<{
    pointerId: number;
    clientX: number;
    clientY: number;
    moved: boolean;
  } | null>(null);
  const suppressClickUntilRef = useRef(0);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || isExpanded) return;
    if (pointerStartRef.current) return;
    try {
      (e.target as Element).setPointerCapture(e.pointerId);
    } catch {}
    pointerStartRef.current = {
      pointerId: e.pointerId,
      clientX: e.clientX,
      clientY: e.clientY,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const start = pointerStartRef.current;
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
      if (['calendar', 'controls', 'notifications', 'mail', 'memo', 'todo'].includes(widget.kind)) {
        setSettling(true);
      }
      onDragActiveChange(true);
    }
    if (start.moved) {
      const nextX = widget.x + dx;
      const nextY = widget.y + dy;
      const crossing = screen.cross(e, widget, start, metrics, false);
      // Leave room for the 1.025 drag scale while retaining raw coordinates for cross-screen drops.
      const visible = clampFolderPosition(nextX, nextY, metrics.width, metrics.height,
        wallpaper.workAreaWidth, wallpaper.workAreaHeight, false);
      dragX.set(visible.x);
      dragY.set(visible.y);
      if (settings.snapToGrid) {
        const preview = clampFolderPosition(
          nextX,
          nextY,
          metrics.width,
          metrics.height,
          wallpaper.workAreaWidth,
          wallpaper.workAreaHeight,
          true,
          grid,
        );
        snapX.set(preview.x);
        snapY.set(preview.y);
      }
      previewMove(crossing ? null : {
        kind: 'widget', id: widget.id,
        x: settings.snapToGrid ? snapX.get() : dragX.get(),
        y: settings.snapToGrid ? snapY.get() : dragY.get(),
      });
    }
  };

  const finishDrag = (e: React.PointerEvent) => {
    const start = pointerStartRef.current;
    if (!start || start.pointerId !== e.pointerId) return;
    pointerStartRef.current = null;
    if (start.moved) {
      suppressClickUntilRef.current = Date.now() + 200;
      draggingRef.current = false;
      setIsDragging(false);

      previewMove(null);
      if (screen.cross(e, widget, start, metrics, true) || e.type !== 'pointerup') {
        dragX.jump(widget.x);
        dragY.jump(widget.y);
        onDragActiveChange(false);
        e.stopPropagation();
        return;
      }
      const clamped = clampFolderPosition(
        e.type === 'pointerup' ? widget.x + (e.clientX - start.clientX) / screen.ratio : dragX.get(),
        e.type === 'pointerup' ? widget.y + (e.clientY - start.clientY) / screen.ratio : dragY.get(),
        metrics.width,
        metrics.height,
        wallpaper.workAreaWidth,
        wallpaper.workAreaHeight,
        settings.snapToGrid,
        grid,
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
      onMoveWidget(widget.id, clamped.x, clamped.y);
      e.stopPropagation();
    }
  };

  return (
    <>
      {isDragging && settings.snapToGrid && (
        <motion.div
          aria-hidden
          className="pointer-events-none fixed left-0 top-0 z-[5]"
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.14 }}
          style={{
            x: snapX,
            y: snapY,
            width: metrics.width,
            height: metrics.height,
            borderRadius: snapRadius,
            border: '1.5px dashed color-mix(in srgb, var(--md-sys-color-primary) 72%, white)',
            background: 'color-mix(in srgb, var(--md-sys-color-primary) 12%, transparent)',
          }}
        />
      )}

      <motion.div
        ref={rootRef}
        initial={false}
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          touchAction: 'none',
          x: dragX,
          y: dragY,
          scale: dragScale,
          zIndex: isDragging ? 40 : 10,
          willChange:
            isDragging || settling || widget.kind === 'resources' || widget.kind === 'music'
              ? 'transform'
              : undefined,
          opacity: isExpanded ? 0 : 1,
          pointerEvents: isExpanded ? 'none' : 'auto',
        }}
        animate={{
          width: metrics.width,
          height: metrics.height,
          scale: isDragging ? 1.025 : 1,
        }}
        transition={SPRINGS.smooth}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onLostPointerCapture={finishDrag}
        onClickCapture={(e) => {
          if (isDragging || isExpanded || Date.now() < suppressClickUntilRef.current)
            e.stopPropagation();
        }}
        onClick={onClick}
        data-widget-kind={widget.kind}
        data-widget-id={widget.id}
        data-widget-style={styleId}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onContextMenu(e, widget);
        }}
        className={`relative isolate active:cursor-grabbing ${onClick ? 'cursor-pointer' : 'cursor-grab'}`}
      >
        <ScreenContext.Provider value={cardScreen}>{children(dragX, dragY)}</ScreenContext.Provider>
      </motion.div>
    </>
  );
}
