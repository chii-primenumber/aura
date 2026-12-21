import { useScreen, MovePreviewContext } from '../utils/screenContext';
import React, { useRef, useState } from 'react';
import { animate, motion, useMotionValue } from 'motion/react';
import { Plus } from 'lucide-react';
import { AppSettings, FolderItem, FolderWidget, WallpaperInfo } from '../types';
import { clampFolderPosition, computeFolderMetrics, getDesktopGrid } from '../utils/layout';
import { getExpressiveRadius } from '../utils/expressiveShape';
import { WallpaperGlass } from './WallpaperGlass';
import { AppIcon } from './AppIcon';
import { SPRINGS } from '../motion/tokens';

interface FolderCardProps {
  folder: FolderWidget;
  settings: AppSettings;
  wallpaper: WallpaperInfo;
  isExpanded: boolean;
  keepMounted?: boolean;
  onExpand: (folderId: string) => void;
  onLaunchItem: (folderId: string, item: FolderItem) => void;
  onMoveFolder: (folderId: string, x: number, y: number) => void;
  onDragActiveChange: (active: boolean) => void;
  isDragOver: boolean;
  dragOverLabel?: string;
  draggingItemId?: string | null;
  onStartDirectItemDrag?: (
    folderId: string,
    item: FolderItem,
    clientX: number,
    clientY: number
  ) => void;
  onFolderContextMenu: (e: React.MouseEvent, folder: FolderWidget) => void;
  onItemContextMenu: (e: React.MouseEvent, folder: FolderWidget, item: FolderItem) => void;
}

export const FolderCard: React.FC<FolderCardProps> = React.memo(({
  folder,
  settings,
  wallpaper,
  isExpanded,
  keepMounted = false,
  onExpand,
  onLaunchItem,
  onMoveFolder,
  onDragActiveChange,
  isDragOver,
  dragOverLabel = '松开收入',
  draggingItemId = null,
  onStartDirectItemDrag,
  onFolderContextMenu,
  onItemContextMenu,
}) => {
  const metrics = computeFolderMetrics(folder, settings);
  const grid = getDesktopGrid(settings);
  const [isDragging, setIsDragging] = useState(false);

  const screen = useScreen();
  const previewMove = React.useContext(MovePreviewContext);
  const dragX = useMotionValue(folder.x);
  const dragY = useMotionValue(folder.y);
  const snapX = useMotionValue(folder.x);
  const snapY = useMotionValue(folder.y);
  const mountedPosRef = useRef(false);
  const draggingRef = useRef(false);
  React.useLayoutEffect(() => {
    if (!mountedPosRef.current) {
      mountedPosRef.current = true;
      dragX.jump(folder.x);
      dragY.jump(folder.y);
      return;
    }
    if (draggingRef.current) return;
    if (Math.abs(dragX.get() - folder.x) > 0.5 || Math.abs(dragY.get() - folder.y) > 0.5) {
      animate(dragX, folder.x, SPRINGS.smooth);
      animate(dragY, folder.y, SPRINGS.smooth);
    }
  }, [folder.x, folder.y, dragX, dragY]);

  const pointerStartRef = useRef<{
    pointerId: number;
    clientX: number;
    clientY: number;
    moved: boolean;
  } | null>(null);
  const longPressTimerRef = useRef<number>(0);
  const longPressTriggeredRef = useRef(false);
  const suppressClickUntilRef = useRef<number>(0);

  const clearLongPress = () => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = 0;
    }
  };

  React.useEffect(() => clearLongPress, []);

  const cardRadius = metrics.isSmall
    ? Math.min(22, Math.round(metrics.width * 0.27))
    : settings.cardRadius;

  const expressive = settings.material === 'google';
  const corners = getExpressiveRadius(
    settings.material,
    'folder',
    metrics.isSmall ? 'small' : 'large',
    cardRadius,
    { cols: folder.cols, rows: folder.rows, width: metrics.width, height: metrics.height }
  );
  const isDark =
    settings.glassTheme === 'dark' ||
    (settings.glassTheme === 'auto' && wallpaper.isDark);
  const useDarkEmptyInk =
    !isDark &&
    (settings.material === 'google' || settings.material === 'ceramic' ||
      (settings.material !== 'clear' && settings.glassOpacity >= 0.42));

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || isExpanded) return;
    if (pointerStartRef.current) return;
    // Keep receiving movement even when a fast first step leaves the native region.
    // Capture on the original target so normal icon clicks still reach the icon.
    try { (e.target as Element).setPointerCapture(e.pointerId); } catch {}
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
    if (!(e.buttons & 1)) { finishDrag(e); return; }
    const dx = (e.clientX - start.clientX) / screen.ratio;
    const dy = (e.clientY - start.clientY) / screen.ratio;
    if (Math.hypot(dx, dy) > 6) {
      clearLongPress();
    }
    if (!start.moved && Math.hypot(dx, dy) > 6) {
      start.moved = true;
      draggingRef.current = true;
      setIsDragging(true);
      onDragActiveChange(true);
    }
    if (start.moved) {
      const nextX = folder.x + dx;
      const nextY = folder.y + dy;
      const crossing = screen.cross(e, folder, start, metrics, false);
      dragX.set(nextX);
      dragY.set(nextY);
      if (settings.snapToGrid) {
        const preview = clampFolderPosition(
          nextX,
          nextY,
          metrics.width,
          metrics.height + (settings.showFolderTitle ? 26 : 0),
          wallpaper.workAreaWidth,
          wallpaper.workAreaHeight,
          true,
          grid
        );
        snapX.set(preview.x);
        snapY.set(preview.y);
      }
      previewMove(crossing ? null : {
        kind: 'folder', id: folder.id,
        x: settings.snapToGrid ? snapX.get() : dragX.get(),
        y: settings.snapToGrid ? snapY.get() : dragY.get(),
      });
    }
  };

  const finishDrag = (e: React.PointerEvent) => {
    clearLongPress();
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      pointerStartRef.current = null;
      return;
    }
    const start = pointerStartRef.current;
    if (!start || start.pointerId !== e.pointerId) return;
    pointerStartRef.current = null;
    if (start.moved) {
      suppressClickUntilRef.current = Date.now() + 180;
      draggingRef.current = false;
      setIsDragging(false);

      previewMove(null);
      if (screen.cross(e, folder, start, metrics, true) || e.type !== 'pointerup') {
        dragX.jump(folder.x);
        dragY.jump(folder.y);
        onDragActiveChange(false);
        e.stopPropagation();
        return;
      }
      const clamped = clampFolderPosition(
        e.type === "pointerup" ? folder.x + (e.clientX - start.clientX) / screen.ratio : dragX.get(),
        e.type === "pointerup" ? folder.y + (e.clientY - start.clientY) / screen.ratio : dragY.get(),
        metrics.width,
        metrics.height + (settings.showFolderTitle ? 26 : 0),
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
      onMoveFolder(folder.id, clamped.x, clamped.y);
      e.stopPropagation();
    }
  };

  const isClickSuppressed = () =>
    isDragging || Date.now() < suppressClickUntilRef.current;

  const handleCardClick = (e: React.MouseEvent) => {
    if (isClickSuppressed()) return;
    e.stopPropagation();
    onExpand(folder.id);
  };

  // Large folder icon slots
  const directItems = metrics.isSmall
    ? []
    : folder.items.slice(0, metrics.directCount);
  const miniClusterItems = metrics.hasMiniCluster
    ? folder.items.slice(metrics.directCount, metrics.directCount + 4)
    : [];
  const smallPreviewItems = metrics.isSmall ? folder.items.slice(0, 9) : [];

  const showLabels = !metrics.isSmall && !!folder.showItemLabels;
  const largeIconPx = showLabels
    ? Math.max(30, Math.round(metrics.cellSize * 0.64))
    : Math.round(metrics.cellSize * 0.84);
  const clusterTilePx = Math.max(12, Math.floor((largeIconPx - 4) / 2));
  const smallTilePx = Math.max(12, Math.floor((metrics.width - metrics.pad * 2 - metrics.gap * 2) / 3));
  const itemLabelMaxWidth = metrics.cellSize + Math.min(8, Math.floor(metrics.gap * 0.8));
  const itemLabelColor = useDarkEmptyInk ? 'rgba(18, 25, 38, 0.92)' : 'rgba(255, 255, 255, 0.95)';
  const remainingClusterCount = Math.max(0, folder.items.length - metrics.directCount);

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
        touchAction: "none",
        x: dragX,
        y: dragY,
        width: metrics.width,
        zIndex: isDragging ? 40 : 10,
        willChange: isDragging ? 'transform' : undefined,
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onLostPointerCapture={finishDrag}
      data-folder-id={folder.id}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onFolderContextMenu(e, folder);
      }}
      className="flex flex-col items-center"
    >
      {/* The native overlay animates measured coordinates in a separate WebView.
          Shared layout IDs would reset every desktop ancestor transform during measurement. */}
      {isExpanded && !keepMounted ? (
        <div
          style={{
            width: metrics.width,
            height: metrics.height,
            borderRadius: corners,
          }}
        />
      ) : (
        <motion.div
          layoutId={
            !keepMounted && settings.expandMode === 'bubble'
              ? `shell-${folder.id}-${folder.cols}x${folder.rows}`
              : undefined
          }
          transition={SPRINGS.smooth}
          initial={false}
          animate={{
            width: metrics.width,
            height: metrics.height,
            borderRadius: corners,
            scale: isDragOver ? 1.055 : isDragging ? 1.03 : 1,
          }}
          whileTap={!isDragging ? { scale: 0.975 } : undefined}
          onClick={handleCardClick}
          style={{ visibility: isExpanded ? 'hidden' : undefined }}
          data-folder-material={settings.material}
          data-folder-shell
          className="relative isolate overflow-hidden cursor-pointer"
        >
          {/* Real pixel-aligned desktop wallpaper frosted glass */}
          <WallpaperGlass
            x={0}
            y={0}
            dragX={dragX}
            dragY={dragY}
            wallpaper={wallpaper}
            settings={settings}
            radius={cardRadius}
            borderRadiusCss={expressive ? corners : undefined}
            expressiveTone="primary"
            explicitWidth={metrics.width}
            explicitHeight={metrics.height}
          />

          {/* Content Layer */}
          {metrics.isSmall ? (
            /* ---------- 1x1 SMALL POPUP FOLDER (3x3 mini icons) ---------- */
            <div
              className="relative z-10 grid h-full w-full grid-cols-3 grid-rows-3 place-items-center"
              style={{
                padding: metrics.pad,
                gap: metrics.gap,
              }}
            >
              {smallPreviewItems.length === 0 ? (
                <div className="col-span-3 row-span-3 flex items-center justify-center opacity-75">
                  <Plus
                    size={22}
                    className={
                      useDarkEmptyInk
                        ? 'text-slate-800'
                        : 'text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.42)]'
                    }
                  />
                </div>
              ) : (
                smallPreviewItems.map((item) => (
                  <AppIcon
                    key={item.id}
                    item={item}
                    size={smallTilePx}
                    dataFolderIconId={item.id}
                    layoutId={keepMounted ? undefined : `icon-${folder.id}-${item.id}`}
                    interactive={false}
                  />
                ))
              )}
            </div>
          ) : (
            /* ---------- CUSTOM M x N LARGE FOLDER (HyperOS Style) ---------- */
            <div
              className="relative z-10 grid h-full w-full place-items-center"
              style={{
                padding: metrics.pad,
                gap: metrics.gap,
                gridTemplateColumns: `repeat(${folder.cols}, minmax(0, 1fr))`,
                gridTemplateRows: `repeat(${folder.rows}, minmax(0, 1fr))`,
              }}
            >
              {folder.items.length === 0 ? (
                <div
                  className="flex flex-col items-center justify-center gap-1 opacity-80"
                  style={{
                    gridColumn: `1 / span ${folder.cols}`,
                    gridRow: `1 / span ${folder.rows}`,
                  }}
                >
                  <Plus
                    size={24}
                    className={
                      useDarkEmptyInk
                        ? 'text-slate-800'
                        : 'text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.42)]'
                    }
                  />
                  <span
                    className={`text-[11px] font-medium ${
                      useDarkEmptyInk ? 'text-slate-800/85' : 'text-white/90'
                    }`}
                    style={
                      useDarkEmptyInk
                        ? undefined
                        : { textShadow: '0 1px 3px rgba(0, 0, 0, 0.45)' }
                    }
                  >
                    拖入图标或点击
                  </span>
                </div>
              ) : (
                <>
                  {/* Front directly-clickable icons */}
                  {directItems.map((item) => (
                    <div
                      key={item.id}
                      style={{ opacity: draggingItemId === item.id ? 0.25 : 1 }}
                      className="flex items-center justify-center"
                    >
                      <AppIcon
                        item={item}
                        size={largeIconPx}
                        dataFolderIconId={item.id}
                        layoutId={keepMounted ? undefined : `icon-${folder.id}-${item.id}`}
                        showLabel={showLabels}
                        compactLabel={showLabels}
                        showPinBadge
                        labelMaxWidth={itemLabelMaxWidth}
                        labelColor={itemLabelColor}
                        interactive
                        onPointerDown={(e) => {
                          if (e.button !== 0 || !onStartDirectItemDrag) return;
                          clearLongPress();
                          longPressTriggeredRef.current = false;
                          const sx = screen.point(e).x;
                          const sy = screen.point(e).y;
                          const targetEl = e.target as Element;
                          const pid = e.pointerId;
                          longPressTimerRef.current = window.setTimeout(() => {
                            longPressTimerRef.current = 0;
                            longPressTriggeredRef.current = true;
                            suppressClickUntilRef.current = Date.now() + 400;
                            pointerStartRef.current = null;
                            try { targetEl.releasePointerCapture(pid); } catch {}
                            onStartDirectItemDrag(folder.id, item, sx, sy);
                          }, 300);
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!isClickSuppressed()) onLaunchItem(folder.id, item);
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          onItemContextMenu(e, folder, item);
                        }}
                      />
                    </div>
                  ))}

                  {/* Bottom-right 2x2 Mini Cluster (click to spring-expand!) */}
                  {metrics.hasMiniCluster && (
                    <motion.div
                      data-folder-cluster
                      whileHover={{ scale: 1.07 }}
                      whileTap={{ scale: 0.9 }}
                      transition={SPRINGS.snappy}
                      onClick={(e) => {
                        if (isClickSuppressed()) return;
                        e.stopPropagation();
                        onExpand(folder.id);
                      }}
                      aria-label="展开全部"
                      className="flex cursor-pointer flex-col items-center justify-center"
                    >
                      <div
                        className="grid grid-cols-2 grid-rows-2 place-items-center"
                        style={{
                          width: largeIconPx,
                          height: largeIconPx,
                          gap: 4,
                        }}
                      >
                        {miniClusterItems.map((item) => (
                          <AppIcon
                            key={item.id}
                            item={item}
                            size={clusterTilePx}
                            dataFolderIconId={item.id}
                            layoutId={keepMounted ? undefined : `icon-${folder.id}-${item.id}`}
                            interactive={false}
                          />
                        ))}
                      </div>
                      {showLabels && (
                        <span
                          className="mt-[3px] w-full truncate text-center text-[10.5px] font-medium leading-[1.2] tabular-nums"
                          style={{
                            color: itemLabelColor,
                            opacity: 0.85,
                            maxWidth: itemLabelMaxWidth,
                            textShadow: useDarkEmptyInk
                              ? '0 1px 4px rgba(255, 255, 255, 0.62)'
                              : '0 1px 2px rgba(10, 16, 30, 0.62), 0 1px 5px rgba(10, 16, 30, 0.30)',
                          }}
                        >
                          +{remainingClusterCount}
                        </span>
                      )}
                    </motion.div>
                  )}
                </>
              )}
            </div>
          )}

          {/* Magnetic drop hint pill */}
          {isDragOver && (
            <motion.div
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={SPRINGS.bouncy}
              className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
              style={{
                borderRadius: corners,
                background: 'color-mix(in srgb, var(--md-sys-color-primary) 22%, transparent)',
                boxShadow: 'inset 0 0 0 2px var(--md-sys-color-primary)',
              }}
            >
              <span
                className="rounded-full px-3 py-1 text-[11px] font-semibold shadow-sm"
                style={{
                  background: 'var(--md-sys-color-primary-container)',
                  color: 'var(--md-sys-color-on-primary-container)',
                }}
              >
                {dragOverLabel}
              </span>
            </motion.div>
          )}
        </motion.div>
      )}

      {/* Mobile-style crisp desktop caption underneath */}
      {settings.showFolderTitle && (
        <motion.span
          animate={{ opacity: isExpanded ? 0 : 1 }}
          transition={{ duration: 0.16 }}
          onClick={handleCardClick}
          className={
            expressive
              ? 'm3e-desktop-caption mt-1.5 max-w-full cursor-pointer truncate px-2.5 py-[2px] text-center text-[11.5px] font-semibold tracking-tight'
              : 'mt-1.5 max-w-full cursor-pointer truncate px-1 text-center text-[12px] font-medium tracking-tight text-white'
          }
          style={
            expressive
              ? undefined
              : {
                  textShadow: '0 1px 4px rgba(0, 0, 0, 0.65), 0 0 1px rgba(0, 0, 0, 0.5)',
                }
          }
        >
          {folder.title}
        </motion.span>
      )}
    </motion.div>
    </>
  );
});
