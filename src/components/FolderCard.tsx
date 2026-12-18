import React, { useRef, useState } from 'react';
import { motion, useMotionValue } from 'motion/react';
import { Plus } from 'lucide-react';
import { AppSettings, FolderItem, FolderWidget, WallpaperInfo } from '../types';
import { clampFolderPosition, computeFolderMetrics } from '../utils/layout';
import { WallpaperGlass } from './WallpaperGlass';
import { AppIcon } from './AppIcon';
import { SPRINGS } from '../motion/tokens';

interface FolderCardProps {
  folder: FolderWidget;
  settings: AppSettings;
  wallpaper: WallpaperInfo;
  isExpanded: boolean;
  onExpand: (folderId: string) => void;
  onLaunchItem: (item: FolderItem) => void;
  onMoveFolder: (folderId: string, x: number, y: number) => void;
  onDragActiveChange: (active: boolean) => void;
  onDropFiles: (folderId: string, files: FileList) => void;
  onFolderContextMenu: (e: React.MouseEvent, folder: FolderWidget) => void;
  onItemContextMenu: (e: React.MouseEvent, folder: FolderWidget, item: FolderItem) => void;
}

export const FolderCard: React.FC<FolderCardProps> = ({
  folder,
  settings,
  wallpaper,
  isExpanded,
  onExpand,
  onLaunchItem,
  onMoveFolder,
  onDragActiveChange,
  onDropFiles,
  onFolderContextMenu,
  onItemContextMenu,
}) => {
  const metrics = computeFolderMetrics(folder, settings);
  const [isDragOver, setIsDragOver] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const dragX = useMotionValue(0);
  const dragY = useMotionValue(0);

  const pointerStartRef = useRef<{
    pointerId: number;
    clientX: number;
    clientY: number;
    moved: boolean;
    captured: boolean;
  } | null>(null);
  const suppressClickUntilRef = useRef<number>(0);

  const cardRadius = metrics.isSmall
    ? Math.min(22, Math.round(metrics.width * 0.27))
    : settings.cardRadius;

  const isDark =
    settings.glassTheme === 'dark' ||
    (settings.glassTheme === 'auto' && wallpaper.isDark);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || isExpanded) return;
    pointerStartRef.current = {
      pointerId: e.pointerId,
      clientX: e.clientX,
      clientY: e.clientY,
      moved: false,
      captured: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const start = pointerStartRef.current;
    if (!start || start.pointerId !== e.pointerId) return;
    const dx = e.clientX - start.clientX;
    const dy = e.clientY - start.clientY;
    if (!start.moved && Math.hypot(dx, dy) > 6) {
      start.moved = true;
      setIsDragging(true);
      onDragActiveChange(true);
      try {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        start.captured = true;
      } catch {}
    }
    if (start.moved) {
      dragX.set(dx);
      dragY.set(dy);
    }
  };

  const finishDrag = (e: React.PointerEvent) => {
    const start = pointerStartRef.current;
    if (!start || start.pointerId !== e.pointerId) return;
    pointerStartRef.current = null;
    if (start.captured) {
      try {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {}
    }

    if (start.moved) {
      suppressClickUntilRef.current = Date.now() + 180;
      const dx = dragX.get();
      const dy = dragY.get();
      dragX.set(0);
      dragY.set(0);
      setIsDragging(false);
      onDragActiveChange(false);

      const clamped = clampFolderPosition(
        folder.x + dx,
        folder.y + dy,
        metrics.width,
        metrics.height + (settings.showFolderTitle ? 26 : 0),
        wallpaper.workAreaWidth,
        wallpaper.workAreaHeight,
        settings.snapToGrid
      );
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

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    if (!isDragOver) setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
      setIsDragOver(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onDropFiles(folder.id, e.dataTransfer.files);
    }
  };

  // Large folder icon slots
  const directItems = metrics.isSmall
    ? []
    : folder.items.slice(0, metrics.directCount);
  const miniClusterItems = metrics.hasMiniCluster
    ? folder.items.slice(metrics.directCount, metrics.directCount + 4)
    : [];
  const smallPreviewItems = metrics.isSmall ? folder.items.slice(0, 9) : [];

  const largeIconPx = Math.round(metrics.cellSize * 0.84);
  const clusterTilePx = Math.max(14, Math.floor((metrics.cellSize - 12) / 2));
  const smallTilePx = Math.max(12, Math.floor((metrics.width - metrics.pad * 2 - metrics.gap * 2) / 3));

  return (
    <motion.div
      style={{
        position: 'absolute',
        left: folder.x,
        top: folder.y,
        x: dragX,
        y: dragY,
        width: metrics.width,
        zIndex: isDragging ? 40 : 10,
        willChange: 'transform',
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onFolderContextMenu(e, folder);
      }}
      className="flex flex-col items-center"
    >
      {/* When expanded, keep placeholder footprint so desktop doesn't shift while shared layoutId flies */}
      {isExpanded ? (
        <div
          style={{
            width: metrics.width,
            height: metrics.height,
            borderRadius: cardRadius,
          }}
        />
      ) : (
        <motion.div
          layoutId={`shell-${folder.id}`}
          transition={SPRINGS.folder}
          animate={{
            scale: isDragOver ? 1.055 : isDragging ? 1.03 : 1,
          }}
          whileTap={!isDragging ? { scale: 0.975 } : undefined}
          onClick={handleCardClick}
          className="relative cursor-pointer"
          style={{
            width: metrics.width,
            height: metrics.height,
            borderRadius: cardRadius,
            boxShadow: isDragOver
              ? '0 14px 36px rgba(59, 130, 246, 0.36), 0 0 0 2.5px rgba(147, 197, 253, 0.92)'
              : isDragging
              ? '0 22px 48px rgba(0, 0, 0, 0.34)'
              : '0 8px 26px rgba(0, 0, 0, 0.18)',
          }}
        >
          {/* Real pixel-aligned desktop wallpaper frosted glass */}
          <WallpaperGlass
            x={folder.x}
            y={folder.y}
            dragX={dragX}
            dragY={dragY}
            wallpaper={wallpaper}
            settings={settings}
            radius={cardRadius}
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
                <div className="col-span-3 row-span-3 flex items-center justify-center opacity-55">
                  <Plus
                    size={22}
                    className={isDark ? 'text-white' : 'text-slate-700'}
                  />
                </div>
              ) : (
                smallPreviewItems.map((item) => (
                  <AppIcon
                    key={item.id}
                    item={item}
                    size={smallTilePx}
                    layoutId={`icon-${folder.id}-${item.id}`}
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
                gridTemplateColumns: `repeat(${folder.cols}, ${metrics.cellSize}px)`,
                gridTemplateRows: `repeat(${folder.rows}, ${metrics.cellSize}px)`,
              }}
            >
              {folder.items.length === 0 ? (
                <div
                  className="flex flex-col items-center justify-center gap-1 opacity-60"
                  style={{
                    gridColumn: `1 / span ${folder.cols}`,
                    gridRow: `1 / span ${folder.rows}`,
                  }}
                >
                  <Plus
                    size={24}
                    className={isDark ? 'text-white' : 'text-slate-700'}
                  />
                  <span
                    className={`text-[11px] font-medium ${
                      isDark ? 'text-white/80' : 'text-slate-800/80'
                    }`}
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
                      className="flex items-center justify-center"
                      style={{ width: metrics.cellSize, height: metrics.cellSize }}
                      onClick={(e) => {
                        if (isClickSuppressed()) return;
                        e.stopPropagation();
                        onLaunchItem(item);
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onItemContextMenu(e, folder, item);
                      }}
                    >
                      <AppIcon
                        item={item}
                        size={largeIconPx}
                        layoutId={`icon-${folder.id}-${item.id}`}
                        interactive
                      />
                    </div>
                  ))}

                  {/* Bottom-right 2x2 Mini Cluster (click to spring-expand!) */}
                  {metrics.hasMiniCluster && (
                    <motion.div
                      whileHover={{ scale: 1.07 }}
                      whileTap={{ scale: 0.9 }}
                      transition={SPRINGS.snappy}
                      onClick={(e) => {
                        if (isClickSuppressed()) return;
                        e.stopPropagation();
                        onExpand(folder.id);
                      }}
                      title={`展开全部 (${folder.items.length})`}
                      className="grid cursor-pointer grid-cols-2 grid-rows-2 place-items-center"
                      style={{
                        width: metrics.cellSize,
                        height: metrics.cellSize,
                        padding: 4,
                        gap: 4,
                        borderRadius: Math.round(metrics.cellSize * 0.24),
                        background: isDark
                          ? 'rgba(255, 255, 255, 0.08)'
                          : 'rgba(255, 255, 255, 0.28)',
                      }}
                    >
                      {miniClusterItems.map((item) => (
                        <AppIcon
                          key={item.id}
                          item={item}
                          size={clusterTilePx}
                          layoutId={`icon-${folder.id}-${item.id}`}
                          interactive={false}
                        />
                      ))}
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
                borderRadius: cardRadius,
                background: 'rgba(59, 130, 246, 0.2)',
              }}
            >
              <span className="rounded-full bg-white/90 px-2.5 py-0.5 text-[11px] font-semibold text-blue-600 shadow-sm">
                松开收入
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
          className="mt-1.5 max-w-full cursor-pointer truncate px-1 text-center text-[12px] font-medium tracking-tight text-white"
          style={{
            textShadow: '0 1px 4px rgba(0, 0, 0, 0.65), 0 0 1px rgba(0, 0, 0, 0.5)',
          }}
        >
          {folder.title}
        </motion.span>
      )}
    </motion.div>
  );
};
