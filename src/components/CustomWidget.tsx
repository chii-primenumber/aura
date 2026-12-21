import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MoreHorizontal, Puzzle } from 'lucide-react';
import type { MotionValue } from 'motion/react';
import { isTauri } from '@tauri-apps/api/core';
import type {
  AppSettings,
  CustomWidgetConfig,
  CustomWidgetEntry,
  DesktopWidget,
  WallpaperInfo,
} from '../types';
import { computeWidgetMetrics } from '../utils/layout';
import { folderCorners, resolveMaterialMeta, WallpaperGlass } from './WallpaperGlass';
import { WidgetExternalDragHandle, WidgetFrame, WidgetFrameProps } from './WidgetFrame';
import {
  extensionsOpenExternalUrl,
  getBrowserPreviewWidgetHtml,
  useCustomExtensions,
} from '../bridge/extensions';

const MAX_CONFIG_BYTES = 64 * 1024;
const MD3_TOKEN_NAMES = [
  '--md-sys-color-primary',
  '--md-sys-color-on-primary',
  '--md-sys-color-primary-container',
  '--md-sys-color-on-primary-container',
  '--md-sys-color-secondary',
  '--md-sys-color-on-secondary',
  '--md-sys-color-secondary-container',
  '--md-sys-color-on-secondary-container',
  '--md-sys-color-tertiary',
  '--md-sys-color-on-tertiary',
  '--md-sys-color-tertiary-container',
  '--md-sys-color-on-tertiary-container',
  '--md-sys-color-surface',
  '--md-sys-color-surface-dim',
  '--md-sys-color-surface-bright',
  '--md-sys-color-surface-container-lowest',
  '--md-sys-color-surface-container-low',
  '--md-sys-color-surface-container',
  '--md-sys-color-surface-container-high',
  '--md-sys-color-surface-container-highest',
  '--md-sys-color-on-surface',
  '--md-sys-color-on-surface-variant',
  '--md-sys-color-outline',
  '--md-sys-color-outline-variant',
  '--md-sys-color-error',
  '--md-sys-color-on-error',
];

function collectThemeTokens(el: HTMLElement | null): Record<string, string> {
  const tokens: Record<string, string> = {};
  if (typeof window === 'undefined') return tokens;
  const scope = el?.closest<HTMLElement>('[data-display]') ?? document.documentElement;
  const cs = window.getComputedStyle(scope);
  for (const name of MD3_TOKEN_NAMES) {
    const val = cs.getPropertyValue(name).trim();
    if (val) tokens[name] = val;
  }
  return tokens;
}

interface CustomWidgetFaceProps {
  widget: DesktopWidget;
  entry?: CustomWidgetEntry | null;
  width: number;
  height: number;
  settings: AppSettings;
  wallpaper: WallpaperInfo;
  dragX?: MotionValue<number>;
  dragY?: MotionValue<number>;
  sample?: boolean;
  interactive?: boolean;
  dragging?: boolean;
  onUpdateConfig?: (settings: Record<string, unknown>) => void;
  onRequestContextMenu?: (clientX: number, clientY: number) => void;
  onDragStart?: () => void;
  onDragMove?: (dx: number, dy: number) => void;
  onDragEnd?: (dx: number, dy: number, cancelled: boolean) => void;
  onNotify?: (message: string) => void;
}

export const CustomWidgetFace: React.FC<CustomWidgetFaceProps> = ({
  widget,
  entry: propEntry,
  width,
  height,
  settings,
  wallpaper,
  dragX,
  dragY,
  sample = false,
  interactive = true,
  dragging = false,
  onUpdateConfig,
  onRequestContextMenu,
  onDragStart,
  onDragMove,
  onDragEnd,
  onNotify,
}) => {
  const { widgets: installed, materials: customMaterials, revision } = useCustomExtensions();
  const cfg = (widget.config as CustomWidgetConfig | undefined) ?? { widgetId: '', style: 'default' };
  const entry = propEntry ?? installed.find((w) => w.id === cfg.widgetId) ?? null;
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);

  const matMeta = resolveMaterialMeta(settings.material, customMaterials);
  const isDark =
    matMeta.inkMode === 'light'
      ? true
      : matMeta.inkMode === 'dark'
      ? false
      : settings.glassTheme === 'dark' ||
        (settings.glassTheme === 'auto' && wallpaper.isDark);
  const radius = Math.min(settings.cardRadius, Math.min(width, height) / 2);
  const borderRadiusCss = folderCorners(settings.material, radius, customMaterials);
  const transparent = entry ? entry.manifest.transparent !== false : true;

  const previewHtml = useMemo(() => {
    if (!entry) return null;
    if (isTauri() || (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window)) return null;
    return getBrowserPreviewWidgetHtml(entry.id);
  }, [entry?.id]);

  const sendContext = useCallback(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win || !entry) return;
    const themeTokens = collectThemeTokens(rootRef.current);
    const mergedConfig = {
      ...(entry.manifest.defaultConfig || {}),
      ...(cfg.settings || {}),
    };
    win.postMessage(
      {
        type: 'aura:context',
        payload: {
          instanceId: widget.id,
          widgetId: entry.id,
          style: cfg.style || entry.manifest.styles?.[0]?.id || 'default',
          cols: widget.cols,
          rows: widget.rows,
          width,
          height,
          radius,
          tone: isDark ? 'dark' : 'light',
          material: matMeta.id,
          themeTokens,
          config: mergedConfig,
          visible: true,
          sample,
        },
      },
      '*'
    );
  }, [
    entry,
    cfg.settings,
    cfg.style,
    widget.id,
    widget.cols,
    widget.rows,
    width,
    height,
    radius,
    isDark,
    matMeta.id,
    sample,
  ]);

  useEffect(() => {
    if (ready) sendContext();
  }, [ready, sendContext]);

  useEffect(() => {
    const onMessage = (evt: MessageEvent) => {
      const iframe = iframeRef.current;
      if (!iframe || evt.source !== iframe.contentWindow) return;
      const data = evt.data as { type?: string; payload?: Record<string, unknown> } | null;
      if (!data || typeof data.type !== 'string') return;
      const payload = data.payload ?? {};

      switch (data.type) {
        case 'aura:ready':
          setReady(true);
          sendContext();
          break;
        case 'aura:set-config':
        case 'aura:save-config': {
          if (!onUpdateConfig || sample) break;
          const next = payload.config;
          if (!next || typeof next !== 'object' || Array.isArray(next)) break;
          try {
            const serialized = JSON.stringify(next);
            if (new TextEncoder().encode(serialized).length > MAX_CONFIG_BYTES) {
              onNotify?.('配置超过 64 KB 上限');
              break;
            }
            const parsed = JSON.parse(serialized) as Record<string, unknown>;
            if (data.type === 'aura:set-config') {
              onUpdateConfig({ ...(cfg.settings || {}), ...parsed });
            } else {
              onUpdateConfig(parsed);
            }
          } catch {
            // Ignore unserializable payloads
          }
          break;
        }
        case 'aura:contextmenu': {
          if (!onRequestContextMenu || sample) break;
          const rect = iframe.getBoundingClientRect();
          const cx = rect.left + (typeof payload.clientX === 'number' ? payload.clientX : 12);
          const cy = rect.top + (typeof payload.clientY === 'number' ? payload.clientY : 12);
          onRequestContextMenu(cx, cy);
          break;
        }
        case 'aura:drag-start':
          if (!sample) onDragStart?.();
          break;
        case 'aura:drag-move':
          if (!sample && typeof payload.dx === 'number' && typeof payload.dy === 'number') {
            onDragMove?.(payload.dx, payload.dy);
          }
          break;
        case 'aura:drag-end':
          if (!sample) {
            onDragEnd?.(
              typeof payload.dx === 'number' ? payload.dx : 0,
              typeof payload.dy === 'number' ? payload.dy : 0,
              !!payload.cancelled
            );
          }
          break;
        case 'aura:open-external':
          if (typeof payload.url === 'string') {
            void extensionsOpenExternalUrl(payload.url);
          }
          break;
        case 'aura:notify':
          if (typeof payload.message === 'string' && payload.message.trim()) {
            onNotify?.(payload.message.trim());
          }
          break;
        default:
          break;
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [
    sendContext,
    onUpdateConfig,
    onRequestContextMenu,
    onDragStart,
    onDragMove,
    onDragEnd,
    onNotify,
    sample,
    cfg.settings,
  ]);

  if (!entry) {
    return (
      <div
        ref={rootRef}
        className="relative isolate flex h-full w-full flex-col items-center justify-center gap-1.5 overflow-hidden p-3 text-center"
        style={{ borderRadius: borderRadiusCss }}
      >
        <WallpaperGlass
          widget
          x={widget.x}
          y={widget.y}
          dragX={dragX}
          dragY={dragY}
          wallpaper={wallpaper}
          settings={settings}
          radius={radius}
          borderRadiusCss={borderRadiusCss}
          explicitWidth={width}
          explicitHeight={height}
          sample={sample}
        />
        <Puzzle size={20} className="relative z-10 opacity-70" />
        <span className="relative z-10 text-[12px] font-semibold">小组件未找到</span>
        <span className="relative z-10 max-w-full truncate font-mono text-[10.5px] opacity-65">
          {cfg.widgetId || 'unknown'}
        </span>
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      className="group relative isolate h-full w-full overflow-hidden"
      style={{ borderRadius: borderRadiusCss }}
    >
      {transparent && (
        <WallpaperGlass
          widget
          x={widget.x}
          y={widget.y}
          dragX={dragX}
          dragY={dragY}
          wallpaper={wallpaper}
          settings={settings}
          radius={radius}
          borderRadiusCss={borderRadiusCss}
          explicitWidth={width}
          explicitHeight={height}
          sample={sample}
        />
      )}

      <iframe
        ref={iframeRef}
        key={`${entry.id}-${previewHtml ? 'preview' : revision}`}
        title={entry.manifest.name}
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
        src={previewHtml ? undefined : entry.entryUrl}
        srcDoc={previewHtml ?? undefined}
        onLoad={() => {
          setReady(true);
          sendContext();
        }}
        className="relative z-10 block h-full w-full border-0 bg-transparent"
        style={{
          background: 'transparent',
          pointerEvents: sample || !interactive || dragging ? 'none' : 'auto',
          borderRadius: borderRadiusCss,
        }}
      />

      {!sample && interactive && onRequestContextMenu && (
        <button
          type="button"
          aria-label="小组件菜单"
          onClick={(e) => {
            e.stopPropagation();
            onRequestContextMenu(e.clientX, e.clientY);
          }}
          className="absolute right-2 top-2 z-20 inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full opacity-0 transition-opacity group-hover:opacity-90 hover:opacity-100"
          style={{
            background: isDark ? 'rgba(15, 23, 42, 0.56)' : 'rgba(255, 255, 255, 0.72)',
            color: isDark ? 'rgba(255,255,255,0.92)' : 'rgba(15,23,42,0.88)',
          }}
        >
          <MoreHorizontal size={14} />
        </button>
      )}
    </div>
  );
};

interface CustomWidgetProps extends WidgetFrameProps {
  onUpdateConfig: (widgetId: string, settings: Record<string, unknown>) => void;
  onNotify?: (message: string) => void;
}

export const CustomWidget: React.FC<CustomWidgetProps> = React.memo((props) => {
  const { widget, settings, wallpaper, onContextMenu, onUpdateConfig, onNotify } = props;
  const metrics = computeWidgetMetrics(widget, settings);
  const cfg = (widget.config as CustomWidgetConfig | undefined) ?? { widgetId: '', style: 'default' };
  const externalDragRef = useRef<WidgetExternalDragHandle | null>(null);
  const [iframeDragging, setIframeDragging] = useState(false);

  const handleRequestMenu = useCallback(
    (clientX: number, clientY: number) => {
      const fakeEvt = {
        clientX,
        clientY,
        preventDefault: () => {},
        stopPropagation: () => {},
      } as React.MouseEvent;
      onContextMenu(fakeEvt, widget);
    },
    [onContextMenu, widget]
  );

  return (
    <WidgetFrame
      {...props}
      externalDragRef={externalDragRef}
      styleId={cfg.style || 'default'}
      snapRadius={Math.min(settings.cardRadius, Math.min(metrics.width, metrics.height) / 2)}
    >
      {(dragX, dragY) => (
        <CustomWidgetFace
          widget={widget}
          width={metrics.width}
          height={metrics.height}
          settings={settings}
          wallpaper={wallpaper}
          dragX={dragX}
          dragY={dragY}
          dragging={iframeDragging}
          onUpdateConfig={(next) => onUpdateConfig(widget.id, next)}
          onRequestContextMenu={handleRequestMenu}
          onDragStart={() => {
            setIframeDragging(true);
            externalDragRef.current?.start();
          }}
          onDragMove={(dx, dy) => externalDragRef.current?.move(dx, dy)}
          onDragEnd={(dx, dy, cancelled) => {
            setIframeDragging(false);
            externalDragRef.current?.end(dx, dy, cancelled);
          }}
          onNotify={onNotify}
        />
      )}
    </WidgetFrame>
  );
});
