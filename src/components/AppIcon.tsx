import React, { useState } from 'react';
import { motion } from 'motion/react';
import { AppWindow, FileText, Folder, Globe } from 'lucide-react';
import { FolderItem } from '../types';
import { SPRINGS } from '../motion/tokens';

interface AppIconProps {
  item: FolderItem;
  size: number;
  layoutId?: string;
  showLabel?: boolean;
  labelColor?: string;
  interactive?: boolean;
  onClick?: (e: React.MouseEvent) => void;
  onContextMenu?: (e: React.MouseEvent) => void;
}

export const AppIcon: React.FC<AppIconProps> = ({
  item,
  size,
  layoutId,
  showLabel = false,
  labelColor = 'rgba(255,255,255,0.96)',
  interactive = true,
  onClick,
  onContextMenu,
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const [launched, setLaunched] = useState(false);

  const radius = Math.max(4, Math.round(size * 0.24));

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
      layout="position"
      transition={SPRINGS.folder}
      whileHover={interactive ? { scale: 1.07, y: -1.5 } : undefined}
      whileTap={interactive ? { scale: 0.88 } : undefined}
      onClick={handleClick}
      onContextMenu={onContextMenu}
      title={interactive ? item.name : undefined}
      className="relative flex flex-col items-center justify-center select-none"
      style={{
        cursor: interactive ? 'pointer' : 'inherit',
        willChange: 'transform',
      }}
    >
      <div
        className="relative flex items-center justify-center overflow-hidden"
        style={{
          width: size,
          height: size,
          borderRadius: radius,
          filter:
            size >= 28
              ? 'drop-shadow(0 4px 10px rgba(0, 0, 0, 0.22))'
              : 'drop-shadow(0 1px 2px rgba(0, 0, 0, 0.18))',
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
      </div>

      {showLabel && (
        <span
          className="mt-1.5 w-full truncate text-center text-[12px] font-medium leading-tight tracking-tight"
          style={{
            color: labelColor,
            textShadow: '0 1px 4px rgba(0, 0, 0, 0.45)',
            maxWidth: Math.max(72, size + 24),
          }}
        >
          {item.name}
        </span>
      )}
    </motion.div>
  );
};
