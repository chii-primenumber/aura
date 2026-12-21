import React, { useState } from 'react';
import { motion } from 'motion/react';
import { AppWindow, FileText, Folder, Globe, Pin } from 'lucide-react';
import { FolderItem } from '../types';
import { SPRINGS } from '../motion/tokens';

interface AppIconProps {
  item: FolderItem;
  size: number;
  layoutId?: string;
  enableLayout?: boolean;
  showLabel?: boolean;
  labelOpacity?: number;
  compactLabel?: boolean;
  showPinBadge?: boolean;
  dataFolderIconId?: string;
  labelMaxWidth?: number;
  labelColor?: string;
  interactive?: boolean;
  onClick?: (e: React.MouseEvent) => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  onPointerDown?: (e: React.PointerEvent) => void;
}

export const AppIcon: React.FC<AppIconProps> = React.memo(({
  item,
  size,
  layoutId,
  enableLayout = false,
  showLabel = false,
  labelOpacity = 1,
  compactLabel = false,
  showPinBadge = false,
  dataFolderIconId,
  labelMaxWidth,
  labelColor = 'rgba(255,255,255,0.96)',
  interactive = true,
  onClick,
  onContextMenu,
  onPointerDown,
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const [launched, setLaunched] = useState(false);

  const radius = Math.max(4, Math.round(size * 0.24));
  // On the desktop, keep the launch target fixed while its artwork scales.
  const direct = interactive && !showLabel;

  const Fallback =
    item.kind === 'folder'
      ? Folder
      : item.kind === 'url'
      ? Globe
      : item.kind === 'app'
      ? AppWindow
      : FileText;

  const handleClick = (e: React.MouseEvent) => {
    if (!interactive) return;
    setLaunched(true);
    setTimeout(() => setLaunched(false), 320);
    onClick?.(e);
  };

  return (
    <motion.div
      layoutId={layoutId}
      layout={enableLayout ? 'position' : undefined}
      transition={SPRINGS.folder}
      whileHover={interactive ? 'iconHover' : undefined}
      whileTap={interactive ? 'iconPress' : undefined}
      onClick={handleClick}
      onContextMenu={onContextMenu}
      onPointerDown={onPointerDown}
      data-folder-icon-id={dataFolderIconId}
      aria-label={item.name}
      className="relative flex flex-col items-center justify-center select-none"
      style={{
        width: direct ? size : undefined,
        height: direct ? size : undefined,
        cursor: interactive ? 'pointer' : 'inherit',
      }}
    >
      <motion.div
        data-icon-glyph
        data-flip-glyph-id={item.id}
        variants={interactive ? {
          iconHover: { scale: 1.07, y: -1.5 },
          iconPress: { scale: 0.88 },
        } : undefined}
        transition={SPRINGS.folder}
        className="relative flex items-center justify-center overflow-hidden"
        style={{
          pointerEvents: direct ? 'none' : undefined,
          width: size,
          height: size,
          borderRadius: radius,
          filter:
            size >= 28
              ? 'drop-shadow(0 2.5px 6px rgba(0, 0, 0, 0.24))'
              : 'drop-shadow(0 1px 2px rgba(0, 0, 0, 0.28))',
        }}
      >
        {item.iconUrl && !imgFailed ? (
          <img
            src={item.iconUrl}
            alt={item.name}
            draggable={false}
            onError={() => setImgFailed(true)}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'contain',
              pointerEvents: 'none',
            }}
          />
        ) : (
          <div
            className="flex h-full w-full items-center justify-center"
            style={{
              borderRadius: radius,
              background:
                'linear-gradient(135deg, rgba(255,255,255,0.88), rgba(226,232,240,0.82))',
            }}
          >
            <Fallback
              size={Math.max(10, Math.round(size * 0.52))}
              className="text-slate-700"
            />
          </div>
        )}

        {/* Tactile launch ripple */}
        {launched && (
          <motion.span
            initial={{ opacity: 0.65, scale: 0.65 }}
            animate={{ opacity: 0, scale: 1.35 }}
            transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
            className="pointer-events-none absolute inset-0 rounded-xl bg-white"
          />
        )}

        {/* Subtle spatial-memory pin badge */}
        {showPinBadge && item.pinned && size >= 28 && (
          <span
            aria-label="已固定位置"
            className="pointer-events-none absolute right-0.5 top-0.5 flex h-[15px] w-[15px] items-center justify-center rounded-full shadow-sm"
            style={{
              background: 'color-mix(in srgb, var(--md-sys-color-primary-container) 92%, white)',
              color: 'var(--md-sys-color-on-primary-container)',
            }}
          >
            <Pin size={9} strokeWidth={2.5} className="rotate-45" />
          </span>
        )}
      </motion.div>

      {showLabel && (
        <span
          data-icon-label
          className={
            compactLabel
              ? 'mt-[3px] w-full truncate text-center text-[11px] font-semibold leading-[1.2]'
              : 'mt-1.5 w-full truncate text-center text-[13px] font-semibold leading-[17px]'
          }
          style={{
            color: labelColor,
            fontFamily: '"Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", sans-serif',
            opacity: labelOpacity,
            transition: labelOpacity === 0 ? 'none' : 'opacity 140ms ease-out',
            textShadow:
              labelColor.startsWith('rgba(15') ||
              labelColor.startsWith('rgba(18') ||
              labelColor.startsWith('#0') ||
              labelColor.startsWith('#1')
                ? 'none'
                : '0 1px 2px rgba(0,0,0,0.65)',
            maxWidth: labelMaxWidth ?? Math.max(72, size + 24),
          }}
        >
          {item.name}
        </span>
      )}
    </motion.div>
  );
});
