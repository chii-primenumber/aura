import React from 'react';
import { motion, MotionValue, useMotionValue, useTransform } from 'motion/react';
import { AppSettings, WallpaperInfo } from '../types';

interface WallpaperGlassProps {
  /** Left position relative to the overlay window (workArea) */
  x: number;
  /** Top position relative to the overlay window (workArea) */
  y: number;
  /** Optional live drag offsets (MotionValue) so wallpaper refracts at 120fps with zero re-renders */
  dragX?: MotionValue<number>;
  dragY?: MotionValue<number>;
  wallpaper: WallpaperInfo;
  settings: AppSettings;
  radius: number;
  blurMultiplier?: number;
  opacityBoost?: number;
  className?: string;
}

/**
 * Pixel-aligned desktop wallpaper refraction layer.
 * Gives every rounded folder card and bubble genuine 120fps HyperOS / iOS frosted glass
 * without Windows DWM rectangular blur artifacts.
 */
export const WallpaperGlass: React.FC<WallpaperGlassProps> = ({
  x,
  y,
  dragX,
  dragY,
  wallpaper,
  settings,
  radius,
  blurMultiplier = 1,
  opacityBoost = 0,
  className = '',
}) => {
  const isDark =
    settings.glassTheme === 'dark' ||
    (settings.glassTheme === 'auto' && wallpaper.isDark);

  const blurPx = Math.round(settings.blurAmount * blurMultiplier);
  const alpha = Math.min(0.85, Math.max(0.08, settings.glassOpacity + opacityBoost));

  const offsetX = wallpaper.workAreaX + x;
  const offsetY = wallpaper.workAreaY + y;

  const fallbackX = useMotionValue(0);
  const fallbackY = useMotionValue(0);
  const activeDragX = dragX ?? fallbackX;
  const activeDragY = dragY ?? fallbackY;

  const liveBgX = useTransform(activeDragX, (dx) => -dx);
  const liveBgY = useTransform(activeDragY, (dy) => -dy);

  const tintBg = isDark
    ? `rgba(22, 25, 34, ${alpha})`
    : `rgba(255, 255, 255, ${alpha})`;

  const borderStyle = isDark
    ? 'inset 0 1px 0.5px rgba(255, 255, 255, 0.22), inset 0 0 0 1px rgba(255, 255, 255, 0.11)'
    : 'inset 0 1px 0.5px rgba(255, 255, 255, 0.65), inset 0 0 0 1px rgba(255, 255, 255, 0.34)';

  return (
    <div
      aria-hidden
      className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}
      style={{ borderRadius: radius }}
    >
      {wallpaper.url ? (
        <motion.div
          style={{
            position: 'absolute',
            left: -offsetX,
            top: -offsetY,
            width: wallpaper.screenWidth,
            height: wallpaper.screenHeight,
            x: liveBgX,
            y: liveBgY,
            backgroundImage: `url("${wallpaper.url}")`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
            filter: `blur(${blurPx}px) saturate(1.42)`,
            transformOrigin: 'top left',
            willChange: 'transform',
          }}
        />
      ) : null}

      {/* Frosted glass tint & top specular rim */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: tintBg,
          boxShadow: borderStyle,
          borderRadius: radius,
        }}
      />
    </div>
  );
};
