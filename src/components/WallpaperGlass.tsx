import React, { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { motion, MotionValue, useMotionValue, useReducedMotion, useTransform } from 'motion/react';
import { AppSettings, CustomMaterialEntry, WallpaperInfo } from '../types';
import type { ExpressiveSurfaceTone } from '../utils/expressiveShape';
import { displacementMap } from '../utils/refraction';
import { useCustomExtensions } from '../bridge/extensions';

interface WallpaperGlassProps {
  x: number;
  y: number;
  dragX?: MotionValue<number>;
  dragY?: MotionValue<number>;
  wallpaper?: WallpaperInfo;
  settings: AppSettings;
  radius: number;
  /** Optional custom CSS border-radius string (e.g. asymmetric expressive leaf corners) */
  borderRadiusCss?: string;
  /** Optional custom CSS clip-path (e.g. SVG url(#...) or polygon/path for organic shapes) */
  customClipPath?: string;
  /** Optional MD3 Expressive tonal surface role (primary / secondary / tertiary / neutral / warm) */
  expressiveTone?: ExpressiveSurfaceTone;
  explicitWidth?: number;
  explicitHeight?: number;
  sample?: boolean;
  widget?: boolean;
}

export interface ResolvedMaterialMeta {
  id: string;
  name: string;
  isCustom: boolean;
  usesWallpaper: boolean;
  refraction: boolean;
  blurFactor: number;
  opacityFactor: number;
  saturate: number;
  glint: boolean;
  inkMode: 'auto' | 'light' | 'dark';
  cornerRadiusCss?: string | null;
}

// Use identical corners on the desktop, in the native reveal clip and on the open panel.
export function folderCorners(
  material: AppSettings['material'],
  radius: number,
  customMaterials: CustomMaterialEntry[] = []
) {
  const r = Math.round(radius);
  if (typeof material === 'string' && material.startsWith('custom:')) {
    const found = customMaterials.find((m) => m.fullId === material);
    const tpl = found?.manifest.cornerRadiusCss;
    if (tpl && tpl.trim()) return tpl.replace(/\{\{r\}\}/g, String(r));
  }
  return material === 'google' ? `${r}px ${Math.round(r * 0.36)}px` : `${r}px`;
}

export const materials = [
  ['liquid', '液态玻璃'],
  ['clear', '纯透'],
  ['frost', '经典磨砂'],
  ['google', 'Material 3'],
  ['aurora', '极光'],
  ['ceramic', '彩瓷'],
] as const;

export function resolveMaterialMeta(
  material: AppSettings['material'],
  customMaterials: CustomMaterialEntry[] = []
): ResolvedMaterialMeta {
  if (typeof material === 'string' && material.startsWith('custom:')) {
    const found = customMaterials.find((m) => m.fullId === material);
    if (found) {
      const m = found.manifest;
      const inkMode = m.inkMode === 'light' || m.inkMode === 'dark' ? m.inkMode : 'auto';
      return {
        id: found.fullId,
        name: m.name,
        isCustom: true,
        usesWallpaper: m.usesWallpaper !== false,
        refraction: !!m.refraction,
        blurFactor: typeof m.blurFactor === 'number' ? Math.max(0, Math.min(2, m.blurFactor)) : 1,
        opacityFactor: typeof m.opacityFactor === 'number' ? Math.max(0, Math.min(2, m.opacityFactor)) : 1,
        saturate: typeof m.saturate === 'number' ? Math.max(0.5, Math.min(2.5, m.saturate)) : 1.25,
        glint: !!m.glint,
        inkMode,
        cornerRadiusCss: m.cornerRadiusCss,
      };
    }
  }
  const builtIn = materials.find(([id]) => id === material);
  const id = builtIn ? builtIn[0] : 'liquid';
  const name = builtIn ? builtIn[1] : '液态玻璃';
  return {
    id,
    name,
    isCustom: false,
    usesWallpaper: id !== 'google' && id !== 'ceramic',
    refraction: id === 'liquid',
    blurFactor: id === 'clear' || id === 'ceramic' || id === 'google' ? 0 : id === 'liquid' ? 0.14 : id === 'aurora' ? 0.65 : 1,
    opacityFactor: id === 'liquid' ? 0.52 : id === 'ceramic' || id === 'google' ? 0 : 1,
    saturate: id === 'clear' ? 1.04 : id === 'liquid' ? 1.16 : 1.38,
    glint: id === 'liquid',
    inkMode: 'auto',
    cornerRadiusCss: id === 'google' ? '{{r}}px' : null,
  };
}

const landscape = 'radial-gradient(circle at 72% 25%, #fff3ba 0 9%, transparent 10%), ' +
  'radial-gradient(ellipse 78% 63% at 90% 103%, #1556ad 63%, transparent 65%), ' +
  'radial-gradient(ellipse 88% 74% at 8% 107%, #4aa3de 69%, transparent 71%), ' +
  'linear-gradient(145deg, #8d83ea, #ffadb4 54%, #ffdc9c)';

// Shared by widget content, its glass and the matching detail surface.
export function widgetTile(dark: boolean) {
  return dark ? '#09142560' : '#ffffff65';
}

const WallpaperGlassInner: React.FC<WallpaperGlassProps> = ({
  x,
  y,
  dragX,
  dragY,
  wallpaper,
  settings,
  radius,
  borderRadiusCss,
  customClipPath,
  expressiveTone,
  explicitWidth,
  explicitHeight,
  sample = false,
  widget = false,
}) => {
  const { materials: customMaterials } = useCustomExtensions();
  const meta = resolveMaterialMeta(settings.material, customMaterials);
  const mode = meta.id;
  const dark = meta.inkMode === 'light'
    ? true
    : meta.inkMode === 'dark'
    ? false
    : settings.glassTheme === 'dark' ||
      (settings.glassTheme === 'auto' && (wallpaper?.isDark ?? matchMedia('(prefers-color-scheme: dark)').matches));
  const liquid = meta.refraction;
  const clear = mode === 'clear';
  const ceramic = mode === 'ceramic';
  const reduced = useReducedMotion();
  const surface = useRef<HTMLDivElement>(null);
  const baseFilterId = 'lens-' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [[measuredW, measuredH], resize] = useState([0, 0]);
  const refractionPct = settings.refraction ?? 35;
  const refract = meta.refraction && (sample || !!wallpaper?.url) && refractionPct > 0;
  useLayoutEffect(() => {
    const el = surface.current;
    if (!el || !refract || (explicitWidth && explicitWidth > 0 && explicitHeight && explicitHeight > 0)) return;
    const measure = () => {
      const w = el.offsetWidth, h = el.offsetHeight;
      resize(old => old[0] === w && old[1] === h ? old : [w, h]);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [refract, explicitWidth, explicitHeight]);
  const width = Math.round(explicitWidth && explicitWidth > 0 ? explicitWidth : measuredW);
  const height = Math.round(explicitHeight && explicitHeight > 0 ? explicitHeight : measuredH);
  const map = useMemo(() => refract && width > 0 && height > 0
    ? displacementMap(width, height, radius) : '', [refract, width, height, radius]);
  // Key the SVG filter id by dimensions + radius + mode so WebView2/Skia never keeps a stale clip box.
  const activeFilterId = `${baseFilterId}-${width}x${height}-r${Math.round(radius)}`;
  const scale = (refractionPct / 100) * Math.min(18, radius * 0.65);
  const blur = settings.blurAmount * (sample ? 0.32 : 1) * meta.blurFactor;
  const alpha = Math.min(0.88, Math.max(0, settings.glassOpacity * meta.opacityFactor));
  const veil = Math.min(1, Math.max(0, settings.glassOpacity / 0.34));
  const tint = dark ? 'rgba(14, 21, 36, ' + alpha + ')' : 'rgba(255, 255, 255, ' + alpha + ')';
  const saturate = meta.saturate;
  const needsWallpaper = mode !== 'google' && (meta.usesWallpaper || ceramic) && (sample || !!wallpaper?.url);
  const fallbackX = useMotionValue(0);
  const fallbackY = useMotionValue(0);
  const bgX = useTransform((needsWallpaper && dragX) || fallbackX, dx => -dx);
  const bgY = useTransform((needsWallpaper && dragY) || fallbackY, dy => -dy);
  const glintX = useMotionValue(0);
  const glintY = useMotionValue(0);
  useLayoutEffect(() => {
    const parent = surface.current?.parentElement;
    if (!parent || !meta.glint || sample || reduced) return;
    const track = (e: PointerEvent) => {
      const r = parent.getBoundingClientRect();
      glintX.set(e.clientX - r.left);
      glintY.set(e.clientY - r.top);
    };
    parent.addEventListener('pointerenter', track);
    parent.addEventListener('pointermove', track);
    return () => {
      parent.removeEventListener('pointerenter', track);
      parent.removeEventListener('pointermove', track);
    };
  }, [meta.glint, sample, reduced, glintX, glintY]);

  const resolvedRadius = borderRadiusCss ?? `${radius}px`;
  const resolvedClipPath = customClipPath
    ? customClipPath
    : borderRadiusCss
    ? undefined
    : 'inset(0 round ' + radius + 'px)';

  return (
    <div ref={surface} aria-hidden data-material={mode} data-tone={dark ? 'dark' : 'light'}
      data-expressive-tone={mode === 'google' ? (expressiveTone ?? 'primary') : undefined}
      data-sample={sample ? 'true' : undefined}
      className="glass-surface pointer-events-none absolute inset-0 isolate overflow-hidden"
      style={{
        borderRadius: customClipPath ? 0 : resolvedRadius,
        clipPath: resolvedClipPath,
        contain: 'layout paint style',
        '--veil': veil,
      } as React.CSSProperties}>
      {map && <svg key={activeFilterId} width="0" height="0" className="absolute" focusable="false">
        <defs>
          <filter id={activeFilterId} filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse"
            x="0" y="0" width={width} height={height} colorInterpolationFilters="sRGB">
            <feImage href={map} result="offsets" x="0" y="0" width={width} height={height} preserveAspectRatio="none" />
            <feDisplacementMap in="SourceGraphic" in2="offsets" scale={scale}
              xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </defs>
      </svg>}
      {needsWallpaper && (
        <motion.div
          className="absolute inset-0 overflow-hidden"
          initial={false}
          animate={{ opacity: ceramic ? 0 : 1 }}
          transition={{ duration: sample || reduced ? 0 : 0.18 }}
          style={{ filter: map ? 'url(#' + activeFilterId + ')' : undefined }}
        >
          <motion.div data-wallpaper-layer className="absolute" style={{
            left: -((wallpaper?.workAreaX ?? 0) + x), top: -((wallpaper?.workAreaY ?? 0) + y),
            width: wallpaper?.screenWidth ?? '100%', height: wallpaper?.screenHeight ?? '100%',
            x: bgX, y: bgY,
            backgroundImage: sample ? landscape : 'url("' + wallpaper?.url + '")',
            backgroundSize:
              sample || !wallpaper?.fit || wallpaper.fit === 'fill' || wallpaper.fit === 'span'
                ? 'cover'
                : wallpaper.fit === 'fit'
                ? 'contain'
                : wallpaper.fit === 'stretch'
                ? '100% 100%'
                : 'auto',
            backgroundRepeat: wallpaper?.fit === 'tile' ? 'repeat' : 'no-repeat',
            backgroundPosition: wallpaper?.fit === 'tile' ? 'top left' : 'center',
            filter: blur > 0.05
              ? `blur(${blur}px) saturate(${saturate})`
              : Math.abs(saturate - 1) > 0.01
              ? `saturate(${saturate})`
              : undefined,
          }} />
        </motion.div>
      )}
      <motion.div key={mode} className="glass-finish absolute inset-0"
        initial={sample || reduced ? false : { opacity: 0.55 }} animate={{ opacity: 1 }}
        transition={{ duration: 0.18 }} style={{ borderRadius: customClipPath ? 0 : resolvedRadius, backgroundColor: ceramic || mode === 'google' || meta.isCustom ? undefined : tint }} />
      {widget && mode !== 'google' && !clear && settings.glassOpacity > 0 && (
        <div className="absolute inset-0" data-widget-wash style={{
          backgroundColor: widgetTile(dark),
          opacity: Math.min(0.65, settings.glassOpacity * 2),
        }} />
      )}
      {meta.glint && !sample && !reduced && <motion.div className="glass-glint" style={{ x: glintX, y: glintY }} />}
    </div>
  );
};

export const WallpaperGlass: React.FC<WallpaperGlassProps> =
  typeof React.memo === 'function' ? React.memo(WallpaperGlassInner) : WallpaperGlassInner;
