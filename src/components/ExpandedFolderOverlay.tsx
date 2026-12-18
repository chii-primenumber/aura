import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Plus, Sparkles } from 'lucide-react';
import { AppSettings, FolderItem, FolderWidget, WallpaperInfo } from '../types';
import { computeBubbleRect } from '../utils/layout';
import { WallpaperGlass } from './WallpaperGlass';
import { AppIcon } from './AppIcon';
import { BlurSwap } from '../motion/primitives';
import { DURATIONS, EASINGS, SPRINGS } from '../motion/tokens';

interface ExpandedFolderOverlayProps {
  folder: FolderWidget;
  settings: AppSettings;
  wallpaper: WallpaperInfo;
  onClose: () => void;
  onLaunchItem: (item: FolderItem) => void;
  onRename: (folderId: string, newTitle: string) => void;
  onReorderItems: (folderId: string, fromIndex: number, toIndex: number) => void;
  onOpenPicker: (folderId: string) => void;
  onDropFiles: (folderId: string, files: FileList) => void;
  onItemContextMenu: (e: React.MouseEvent, folder: FolderWidget, item: FolderItem) => void;
  onToggleExpandMode: () => void;
}

export const ExpandedFolderOverlay: React.FC<ExpandedFolderOverlayProps> = ({
  folder,
  settings,
  wallpaper,
  onClose,
  onLaunchItem,
  onRename,
  onReorderItems,
  onOpenPicker,
  onDropFiles,
  onItemContextMenu,
  onToggleExpandMode,
}) => {
  const [page, setPage] = useState(0);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(folder.title);
  const [dragItemIdx, setDragItemIdx] = useState<number | null>(null);
  const [isFileDragOver, setIsFileDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const isHyperOS = settings.expandMode === 'hyperos';
  const isDark =
    settings.glassTheme === 'dark' ||
    (settings.glassTheme === 'auto' && wallpaper.isDark);

  useEffect(() => {
    setTitleDraft(folder.title);
  }, [folder.title]);

  useEffect(() => {
    if (editingTitle) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editingTitle]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingTitle) {
          setEditingTitle(false);
          setTitleDraft(folder.title);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingTitle, folder.title, onClose]);

  const bubbleRect = useMemo(
    () => computeBubbleRect(folder, settings, wallpaper),
    [folder, settings, wallpaper]
  );

  // HyperOS expanded grid: clean 3x3 or 4x3 like the reference video!
  const gridCols = isHyperOS
    ? folder.items.length <= 9
      ? 3
      : 4
    : bubbleRect.gridCols;
  const perPage = isHyperOS ? gridCols * 4 : bubbleRect.perPage;
  const totalPages = Math.max(1, Math.ceil(folder.items.length / perPage));
  const safePage = Math.min(page, totalPages - 1);
  const pageItems = folder.items.slice(safePage * perPage, (safePage + 1) * perPage);

  const expandedIconSize = isHyperOS
    ? Math.round(settings.iconSize * 1.18) // crisp 66px mobile icons
    : Math.round(settings.iconSize * 1.04);

  const commitTitle = () => {
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== folder.title) {
      onRename(folder.id, trimmed);
    } else {
      setTitleDraft(folder.title);
    }
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (totalPages <= 1) return;
    if (e.deltaY > 15 || e.deltaX > 15) {
      setPage((p) => Math.min(totalPages - 1, p + 1));
    } else if (e.deltaY < -15 || e.deltaX < -15) {
      setPage((p) => Math.max(0, p - 1));
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (dragItemIdx !== null) return;
    e.preventDefault();
    e.stopPropagation();
    setIsFileDragOver(true);
  };

  const handleDrop = (e: React.DragEvent) => {
    if (dragItemIdx !== null) return;
    e.preventDefault();
    e.stopPropagation();
    setIsFileDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onDropFiles(folder.id, e.dataTransfer.files);
    }
  };

  const labelColor = isHyperOS
    ? 'rgba(255, 255, 255, 0.96)'
    : isDark
    ? 'rgba(255, 255, 255, 0.94)'
    : 'rgba(15, 23, 42, 0.92)';

  const titleColor = isHyperOS
    ? '#ffffff'
    : isDark
    ? '#ffffff'
    : '#0f172a';

  const renderGridContent = () => (
    <div
      className="relative z-10 flex h-full w-full flex-col"
      onClick={(e) => e.stopPropagation()}
      onWheel={handleWheel}
      onDragOver={handleDragOver}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsFileDragOver(false);
        }
      }}
      onDrop={handleDrop}
    >
      {/* Clean Mobile Header: inline editable title + ultra-subtle quick actions (ZERO ugly X button) */}
      <div
        className={`flex items-center justify-between ${
          isHyperOS ? 'mb-7 px-2' : 'mb-3 px-1'
        }`}
      >
        <div className="min-w-0 flex-1">
          {editingTitle ? (
            <input
              ref={inputRef}
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitTitle();
              }}
              className="w-full max-w-[260px] rounded-xl bg-white/20 px-3 py-1 font-medium outline-none ring-1 ring-white/40 backdrop-blur-md"
              style={{
                color: titleColor,
                fontSize: isHyperOS ? 28 : 18,
              }}
            />
          ) : (
            <button
              type="button"
              onClick={() => setEditingTitle(true)}
              title="点击重命名"
              className="group inline-flex max-w-full cursor-text items-center gap-2 rounded-xl px-1.5 py-0.5 text-left transition-colors hover:bg-white/10"
            >
              <BlurSwap swapKey={folder.title}>
                <span
                  className="truncate font-medium tracking-tight"
                  style={{
                    color: titleColor,
                    fontSize: isHyperOS ? 30 : 18,
                    textShadow: isHyperOS
                      ? '0 2px 12px rgba(0, 0, 0, 0.25)'
                      : 'none',
                  }}
                >
                  {folder.title}
                </span>
              </BlurSwap>
            </button>
          )}
        </div>

        {/* Subtle tactile glass icon pills: Add apps & Switch style */}
        <div className="flex items-center gap-1.5 opacity-65 transition-opacity hover:opacity-100">
          <motion.button
            type="button"
            whileHover={{ scale: 1.08 }}
            whileTap={{ scale: 0.92 }}
            transition={SPRINGS.snappy}
            onClick={onToggleExpandMode}
            title={isHyperOS ? '切换为圆角玻璃气泡风格' : '切换为全屏高斯模糊风格'}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full backdrop-blur-md"
            style={{
              background: isHyperOS || isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.08)',
              color: titleColor,
            }}
          >
            <Sparkles size={14} />
          </motion.button>
          <motion.button
            type="button"
            whileHover={{ scale: 1.08 }}
            whileTap={{ scale: 0.92 }}
            transition={SPRINGS.snappy}
            onClick={() => onOpenPicker(folder.id)}
            title="从桌面添加应用/文件"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full backdrop-blur-md"
            style={{
              background: isHyperOS || isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.08)',
              color: titleColor,
            }}
          >
            <Plus size={16} />
          </motion.button>
        </div>
      </div>

      {/* Icon Grid with Shared-Element FLIP Flight */}
      {folder.items.length === 0 ? (
        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={SPRINGS.smooth}
          onClick={() => onOpenPicker(folder.id)}
          className="flex min-h-[160px] flex-1 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-white/30 bg-white/8 px-6 py-8 text-center"
        >
          <Plus size={28} style={{ color: titleColor, opacity: 0.7 }} />
          <p className="text-sm font-medium" style={{ color: titleColor, opacity: 0.85 }}>
            文件夹还是空的
          </p>
          <p className="text-xs" style={{ color: titleColor, opacity: 0.6 }}>
            把桌面图标拖进来，或点这里从桌面一键挑选
          </p>
        </motion.div>
      ) : (
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={safePage}
            initial={{ opacity: 0, x: 18, filter: 'blur(3px)' }}
            animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }}
            exit={{ opacity: 0, x: -18, filter: 'blur(3px)' }}
            transition={{ duration: 0.2, ease: EASINGS.optical }}
            className="grid place-items-center"
            style={{
              gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))`,
              columnGap: isHyperOS ? 28 : 14,
              rowGap: isHyperOS ? 26 : 14,
            }}
          >
            {pageItems.map((item, localIdx) => {
              const globalIdx = safePage * perPage + localIdx;
              return (
                <div
                  key={item.id}
                  draggable
                  onDragStart={() => setDragItemIdx(globalIdx)}
                  onDragOver={(e) => {
                    if (dragItemIdx !== null && dragItemIdx !== globalIdx) {
                      e.preventDefault();
                      onReorderItems(folder.id, dragItemIdx, globalIdx);
                      setDragItemIdx(globalIdx);
                    }
                  }}
                  onDragEnd={() => setDragItemIdx(null)}
                  className="flex w-full items-center justify-center"
                >
                  <AppIcon
                    item={item}
                    size={expandedIconSize}
                    layoutId={`icon-${folder.id}-${item.id}`}
                    showLabel
                    labelColor={labelColor}
                    interactive
                    onClick={() => {
                      onLaunchItem(item);
                      onClose();
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onItemContextMenu(e, folder, item);
                    }}
                  />
                </div>
              );
            })}
          </motion.div>
        </AnimatePresence>
      )}

      {/* Mobile Pagination Dots (just like HyperOS 00:05!) */}
      {totalPages > 1 && (
        <div className="mt-6 flex items-center justify-center gap-2">
          {Array.from({ length: totalPages }).map((_, idx) => {
            const active = idx === safePage;
            return (
              <motion.button
                key={idx}
                type="button"
                onClick={() => setPage(idx)}
                animate={{
                  width: active ? 18 : 7,
                  opacity: active ? 0.95 : 0.42,
                }}
                transition={SPRINGS.snappy}
                className="h-[7px] cursor-pointer rounded-full bg-white shadow-sm"
              />
            );
          })}
        </div>
      )}

      {/* File Drop Glow */}
      {isFileDragOver && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="pointer-events-none absolute -inset-3 z-20 flex items-center justify-center rounded-3xl border-2 border-blue-300/80 bg-blue-500/15 backdrop-blur-xs"
        >
          <span className="rounded-full bg-white/95 px-4 py-1.5 text-xs font-semibold text-blue-600 shadow-lg">
            松开添加到「{folder.title}」
          </span>
        </motion.div>
      )}
    </div>
  );

  /* ==================== MODE 1: HYPEROS FULL-SCREEN GAUSSIAN BLUR ==================== */
  if (isHyperOS) {
    return (
      <motion.div
        className="fixed inset-0 z-50 flex items-center justify-center"
        onClick={onClose}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: DURATIONS.backdropIn, ease: EASINGS.optical }}
      >
        {/* Full-screen wallpaper smoothly blurring like HyperOS 00:02 & 00:05 */}
        <motion.div
          aria-hidden
          className="pointer-events-none fixed inset-0 overflow-hidden"
          initial={{ opacity: 0, scale: 1.04 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 1.02 }}
          transition={{ duration: DURATIONS.backdropIn, ease: EASINGS.optical }}
        >
          {wallpaper.url && (
            <div
              style={{
                position: 'absolute',
                left: -wallpaper.workAreaX,
                top: -wallpaper.workAreaY,
                width: wallpaper.screenWidth,
                height: wallpaper.screenHeight,
                backgroundImage: `url("${wallpaper.url}")`,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
                filter: `blur(${Math.max(28, Math.round(settings.blurAmount * 1.45))}px) saturate(1.38) brightness(0.86)`,
                transform: 'scale(1.06)',
              }}
            />
          )}
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: isDark
                ? 'rgba(10, 14, 22, 0.36)'
                : 'rgba(18, 22, 32, 0.24)',
            }}
          />
        </motion.div>

        {/* Borderless Floating Grid (faithful to the video!) */}
        <motion.div
          initial={{ opacity: 0.7, scale: 0.94 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.92 }}
          transition={SPRINGS.folder}
          className="relative z-10 px-6 py-4"
          style={{
            width: gridCols === 3 ? 390 : 500,
            maxWidth: '90vw',
          }}
        >
          {renderGridContent()}
        </motion.div>
      </motion.div>
    );
  }

  /* ==================== MODE 2: LOCAL FROSTED GLASS BUBBLE ==================== */
  const bubbleRadius = Math.min(34, settings.cardRadius + 6);
  return (
    <motion.div
      className="fixed inset-0 z-50"
      onClick={onClose}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16, ease: EASINGS.optical }}
    >
      <motion.div
        layoutId={`shell-${folder.id}`}
        transition={SPRINGS.folder}
        className="absolute"
        style={{
          left: bubbleRect.x,
          top: bubbleRect.y,
          width: bubbleRect.width,
          minHeight: bubbleRect.height,
          borderRadius: bubbleRadius,
          padding: '18px 22px 20px',
          boxShadow:
            '0 24px 64px rgba(0, 0, 0, 0.32), 0 4px 16px rgba(0, 0, 0, 0.16)',
        }}
      >
        <WallpaperGlass
          x={bubbleRect.x}
          y={bubbleRect.y}
          wallpaper={wallpaper}
          settings={settings}
          radius={bubbleRadius}
          blurMultiplier={1.25}
          opacityBoost={0.12}
        />
        {renderGridContent()}
      </motion.div>
    </motion.div>
  );
};
