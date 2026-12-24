import { invoke, isTauri } from '@tauri-apps/api/core';
import { DESKTOP, pathKey } from '../utils/cabinet';
import { DisplayPower } from '../utils/displayPower';
import { useScreen, MovePreviewContext } from '../utils/screenContext';
import React, { useEffect, useRef, useState } from 'react';
import { animate, motion, useMotionValue } from 'motion/react';
import {
  AppWindow,
  Archive,
  ArrowUp,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Globe,
  Grid2x2,
  LayoutGrid,
  List,
  Plus,
  X,
} from 'lucide-react';
import {
  AppSettings,
  CabinetLayout,
  DesktopWidget,
  FileCabinetConfig,
  FolderItem,
  WallpaperInfo,
} from '../types';
import { clampFolderPosition, computeWidgetMetrics, getDesktopGrid } from '../utils/layout';
import { sortCabinetItems, getCabinetConfig, getItemTypeBadge, getParentFolderLabel } from '../utils/cabinet';
import { getExpressiveRadius, getExpressiveSurfaceTone } from '../utils/expressiveShape';
import { WallpaperGlass, widgetTile } from './WallpaperGlass';
import { ScrollArea } from './ScrollArea';
import { SPRINGS } from '../motion/tokens';

interface FileCabinetWidgetProps {
  excluded?: Set<string>;
  widget: DesktopWidget;
  settings: AppSettings;
  wallpaper: WallpaperInfo;
  isDragOver: boolean;
  onMoveWidget: (widgetId: string, x: number, y: number) => void;
  onDragActiveChange: (active: boolean) => void;
  onUpdateConfig: (widgetId: string, patch: Partial<FileCabinetConfig>) => void;
  onLaunchItem: (item: FolderItem) => void;
  onOpenItemLocation: (item: FolderItem) => void;
  onRemoveItem: (widgetId: string, itemId: string) => void;
  onReorderItems: (widgetId: string, fromIndex: number, toIndex: number) => void;
  onOpenPicker: (widgetId: string) => void;
  onPickFiles: (widgetId: string) => void;
  onPickFolders: (widgetId: string) => void;
  onRenameCabinet: (widgetId: string) => void;
  onCabinetContextMenu: (e: React.MouseEvent, widget: DesktopWidget) => void;
  onItemContextMenu: (e: React.MouseEvent, widget: DesktopWidget, item: FolderItem) => void;
}

const LAYOUT_OPTIONS: Array<{ id: CabinetLayout; label: string; Icon: React.FC<{ size?: number }> }> = [
  { id: 'list', label: '列表式', Icon: List },
  { id: 'card', label: '卡片式', Icon: LayoutGrid },
  { id: 'compact', label: '紧凑网格', Icon: Grid2x2 },
];

const CabinetItemIcon: React.FC<{ item: FolderItem; size: number; darkInk: boolean; expressive?: boolean }> = ({
  item,
  size,
  darkInk,
  expressive = false,
}) => {
  const [failed, setFailed] = useState(false);
  const Fallback =
    item.kind === 'folder'
      ? Folder
      : item.kind === 'url'
      ? Globe
      : item.kind === 'app'
      ? AppWindow
      : FileText;

  if (item.iconUrl && !failed) {
    return (
      <img
        src={item.iconUrl}
        alt=""
        draggable={false}
        onError={() => setFailed(true)}
        className="shrink-0 object-contain"
        style={{
          width: size,
          height: size,
          borderRadius: Math.max(3, Math.round(size * 0.2)),
          filter: expressive ? 'none' : 'drop-shadow(0 1px 2px rgba(0, 0, 0, 0.22))',
        }}
      />
    );
  }
  const expressiveBg =
    item.kind === 'folder'
      ? 'var(--md-sys-color-primary-container)'
      : item.kind === 'url'
      ? 'var(--md-sys-color-tertiary-container)'
      : 'var(--md-sys-color-secondary-container)';
  const expressiveColor =
    item.kind === 'folder'
      ? 'var(--md-sys-color-on-primary-container)'
      : item.kind === 'url'
      ? 'var(--md-sys-color-on-tertiary-container)'
      : 'var(--md-sys-color-on-secondary-container)';
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center"
      style={{
        width: size,
        height: size,
        borderRadius: expressive ? Math.max(6, Math.round(size * 0.32)) : Math.max(4, Math.round(size * 0.24)),
        background: expressive
          ? expressiveBg
          : darkInk
          ? 'rgba(24, 32, 44, 0.09)'
          : 'rgba(255, 255, 255, 0.16)',
        color: expressive
          ? expressiveColor
          : darkInk
          ? 'rgba(24, 32, 44, 0.85)'
          : 'rgba(255, 255, 255, 0.94)',
      }}
    >
      <Fallback size={Math.max(11, Math.round(size * 0.62))} />
    </span>
  );
};

const SAMPLE_CABINET_ITEMS: FolderItem[] = [
  { id: 's1', name: '设计规范', targetPath: 'D:\\工作\\设计规范', iconUrl: '', kind: 'folder' },
  { id: 's2', name: 'Q4 季度规划.pdf', targetPath: 'D:\\工作\\Q4 季度规划.pdf', iconUrl: '', kind: 'file' },
  { id: 's3', name: '项目素材库', targetPath: 'D:\\工作\\项目素材库', iconUrl: '', kind: 'folder' },
  { id: 's4', name: '预算汇总.xlsx', targetPath: 'D:\\工作\\预算汇总.xlsx', iconUrl: '', kind: 'file' },
  { id: 's5', name: '会议纪要.md', targetPath: 'D:\\工作\\会议纪要.md', iconUrl: '', kind: 'file' },
  { id: 's6', name: '需求原型.url', targetPath: 'D:\\工作\\需求原型.url', iconUrl: '', kind: 'url' },
];

function cabinetColumns(layout: CabinetLayout, width: number, cols: number) {
  if (layout === 'list') return Math.max(1, Math.floor(width / 260));
  if (layout === 'card') return Math.max(cols <= 2 ? 1 : cols >= 5 ? 3 : 2, Math.floor(width / 136));
  return Math.max(width < 200 ? 1 : cols >= 4 ? 3 : 2, Math.floor(width / 110));
}

export const FileCabinetFace: React.FC<{
  layout: CabinetLayout;
  cols: number;
  rows: number;
  settings: AppSettings;
  wallpaper: WallpaperInfo;
  title?: string;
  sample?: boolean;
}> = ({ layout, cols, rows, settings, wallpaper, title = '工作文档', sample = true }) => {
  const metrics = computeWidgetMetrics({ cols, rows }, settings);
  const isDark =
    settings.glassTheme === 'dark' ||
    (settings.glassTheme === 'auto' && wallpaper.isDark);
  const expressive = settings.material === 'google';
  const useDarkInk = expressive ? !isDark : !isDark && settings.material !== 'clear';
  const primaryInk = expressive
    ? 'var(--md-sys-color-on-surface)'
    : useDarkInk
    ? '#101928'
    : '#ffffff';
  const secondaryInk = expressive
    ? 'var(--md-sys-color-on-surface-variant)'
    : useDarkInk
    ? 'rgba(24, 32, 44, 0.72)'
    : 'rgba(255, 255, 255, 0.86)';
  const subtlePillBg = expressive
    ? 'var(--md-sys-color-secondary-container)'
    : useDarkInk
    ? 'rgba(24, 32, 44, 0.08)'
    : !isDark
    ? 'rgba(15, 23, 42, 0.18)'
    : 'rgba(255, 255, 255, 0.13)';
  const subtleCardBg = expressive
    ? isDark
      ? 'color-mix(in srgb, var(--md-sys-color-surface-container-highest) 74%, var(--md-sys-color-surface))'
      : 'var(--md-sys-color-surface-container-lowest)'
    : settings.material === 'clear'
    ? 'transparent'
    : widgetTile(isDark);
  const subtleBorder = expressive
    ? 'color-mix(in srgb, var(--md-sys-color-outline-variant) 50%, transparent)'
    : useDarkInk
    ? 'rgba(24, 32, 44, 0.10)'
    : 'rgba(255, 255, 255, 0.18)';
  const textShadow = expressive
    ? 'none'
    : useDarkInk
    ? '0 1px 0 rgba(255, 255, 255, 0.34)'
    : !isDark
    ? '0 1px 2px rgba(10, 16, 30, 0.50), 0 1px 6px rgba(10, 16, 30, 0.24)'
    : '0 1px 2px rgba(0, 0, 0, 0.38)';
  const cardRadius = Math.min(metrics.height / 2, settings.cardRadius);
  const corners = getExpressiveRadius(settings.material, 'file-cabinet', layout, cardRadius, {
    cols,
    rows,
    width: metrics.width,
    height: metrics.height,
  });
  const columns = cabinetColumns(layout, metrics.width, metrics.cols);
  const visibleItems = SAMPLE_CABINET_ITEMS.slice(0, layout === 'card' ? 4 : layout === 'compact' ? 6 : 4);

  return (
    <div
      className="relative flex h-full w-full flex-col overflow-hidden"
      style={{ borderRadius: corners }}
      data-cabinet-ink={expressive ? 'md3' : useDarkInk ? 'dark' : 'light'}
      data-cabinet-expressive={expressive ? 'true' : undefined}
    >
      <WallpaperGlass
        widget
        sample={sample}
        x={0}
        y={0}
        wallpaper={wallpaper}
        settings={settings}
        radius={cardRadius}
        borderRadiusCss={expressive ? corners : undefined}
        expressiveTone={getExpressiveSurfaceTone('file-cabinet', layout)}
        explicitWidth={metrics.width}
        explicitHeight={metrics.height}
      />
      <div
        className="relative z-10 flex shrink-0 items-center justify-between gap-2 px-3.5 py-2.5"
        style={{
          color: primaryInk,
          textShadow,
          background: expressive
            ? 'color-mix(in srgb, var(--md-sys-color-primary-container) 48%, transparent)'
            : undefined,
          borderBottom: `1px solid ${subtleBorder}`,
        }}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {expressive ? (
            <span
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[9px]"
              style={{
                background: 'var(--md-sys-color-primary-container)',
                color: 'var(--md-sys-color-on-primary-container)',
              }}
            >
              <Archive size={13} />
            </span>
          ) : (
            <Archive size={14} className="shrink-0 opacity-85" />
          )}
          <span className={`truncate text-[13px] tracking-tight ${expressive ? 'font-bold' : 'font-semibold'}`}>
            {title}
          </span>
          <span
            className="shrink-0 rounded-full px-1.5 py-[1px] text-[10px] font-bold tabular-nums"
            style={{
              background: expressive ? 'var(--md-sys-color-tertiary-container)' : subtlePillBg,
              color: expressive ? 'var(--md-sys-color-on-tertiary-container)' : secondaryInk,
              textShadow: 'none',
            }}
          >
            {SAMPLE_CABINET_ITEMS.length}
          </span>
        </div>
        <div
          className="inline-flex items-center rounded-full p-[2px]"
          style={{
            background: expressive ? 'var(--md-sys-color-surface-container-lowest)' : subtlePillBg,
            boxShadow: `inset 0 0 0 0.5px ${subtleBorder}`,
          }}
        >
          {LAYOUT_OPTIONS.map(({ id, Icon }) => {
            const active = layout === id;
            return (
              <span
                key={id}
                className="flex h-[20px] w-[22px] items-center justify-center rounded-full"
                style={{
                  background: active
                    ? expressive
                      ? 'var(--md-sys-color-primary)'
                      : useDarkInk
                      ? 'rgba(24, 32, 44, 0.14)'
                      : 'rgba(255, 255, 255, 0.24)'
                    : 'transparent',
                  color: active && expressive ? 'var(--md-sys-color-on-primary)' : primaryInk,
                  opacity: active ? 1 : 0.65,
                }}
              >
                <Icon size={11} />
              </span>
            );
          })}
        </div>
      </div>

      <div className="relative z-10 flex-1 overflow-hidden p-2">
        <div
          className="grid gap-1.5"
          style={{gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`}}
        >
          {visibleItems.map((item) => {
            const badge = getItemTypeBadge(item);
            if (layout === 'list') {
              return (
                <div
                  key={item.id}
                  className="flex min-h-[34px] items-center gap-2 px-2.5 py-1"
                  style={{
                    borderRadius: expressive ? 14 : 11,
                    background: expressive ? subtleCardBg : 'transparent',
                    boxShadow: expressive ? `inset 0 0 0 0.5px ${subtleBorder}` : undefined,
                    color: primaryInk,
                    textShadow,
                  }}
                >
                  <CabinetItemIcon item={item} size={20} darkInk={useDarkInk} expressive={expressive} />
                  <span className="min-w-0 flex-1 truncate text-[12px] font-medium">{item.name}</span>
                  <span
                    className="shrink-0 rounded-full px-1.5 py-[1px] text-[9.5px] font-semibold"
                    style={{
                      background: subtlePillBg,
                      color: expressive ? 'var(--md-sys-color-on-secondary-container)' : secondaryInk,
                      textShadow: 'none',
                    }}
                  >
                    {badge}
                  </span>
                </div>
              );
            }
            if (layout === 'card') {
              return (
                <div
                  key={item.id}
                  className="flex min-h-[72px] flex-col justify-between gap-1.5 p-2.5"
                  style={{
                    borderRadius: expressive ? 18 : 14,
                    background: subtleCardBg,
                    boxShadow: `inset 0 0 0 0.5px ${subtleBorder}`,
                    color: primaryInk,
                    textShadow,
                  }}
                >
                  <div className="flex items-center justify-between gap-1">
                    <CabinetItemIcon item={item} size={22} darkInk={useDarkInk} expressive={expressive} />
                    <span
                      className="shrink-0 rounded-full px-1.5 py-[1px] text-[9.5px] font-semibold"
                      style={{
                        background: subtlePillBg,
                        color: expressive ? 'var(--md-sys-color-on-secondary-container)' : secondaryInk,
                        textShadow: 'none',
                      }}
                    >
                      {badge}
                    </span>
                  </div>
                  <div className="truncate text-[11.5px] font-semibold">{item.name}</div>
                </div>
              );
            }
            return (
              <div
                key={item.id}
                className="flex h-[32px] items-center gap-1.5 px-2"
                style={{
                  borderRadius: expressive ? 999 : 10,
                  background: subtleCardBg,
                  boxShadow: `inset 0 0 0 0.5px ${subtleBorder}`,
                  color: primaryInk,
                  textShadow,
                }}
              >
                <CabinetItemIcon item={item} size={16} darkInk={useDarkInk} expressive={expressive} />
                <span className="min-w-0 flex-1 truncate text-[11px] font-medium">{item.name}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export const FileCabinetWidget: React.FC<FileCabinetWidgetProps> = React.memo(({
  widget,
  settings,
  wallpaper,
  excluded,
  isDragOver,
  onMoveWidget,
  onDragActiveChange,
  onUpdateConfig,
  onLaunchItem,
  onOpenItemLocation,
  onRemoveItem,
  onReorderItems,
  onOpenPicker,
  onPickFiles,
  onPickFolders,
  onRenameCabinet,
  onCabinetContextMenu,
  onItemContextMenu,
}) => {
  const metrics = computeWidgetMetrics(widget, settings);
  const grid = getDesktopGrid(settings);
  const cfg = React.useMemo(() => getCabinetConfig(widget), [widget.config]);
  const [parents, setParents] = useState<string[]>([]);
  const path = parents.at(-1) ?? cfg.mappedPath;
  const [snapshot, setSnapshot] = useState<{ path: string; items: FolderItem[]; error?: boolean }>();
  const current = snapshot?.path === path ? snapshot : undefined;
  const sort = path && (!cfg.sort || cfg.sort === 'manual') ? 'kind' : cfg.sort ?? 'manual';
  const rootRef = useRef<HTMLDivElement>(null);
  const screen = useScreen();
  const previewMove = React.useContext(MovePreviewContext);
  const [cardPower] = useState(() => new DisplayPower());
  React.useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || !screen.power) return;
    const unregister = screen.power.registerCard(widget.id, covered => cardPower.apply(root, covered));
    return () => { unregister(); cardPower.dispose(); };
  }, [screen.power, widget.id, cardPower]);

  const refreshNowRef = useRef<(() => void) | null>(null);
  const lastPollAtRef = useRef(0);

  const [stats, setStats] = useState<Map<string, { modified: number; size: number }>>();
  const needStats = !path && (sort === 'size' || sort === 'modified');
  useEffect(() => {
    if (!needStats || !isTauri()) return;
    let live = true;
    let running = false;
    const load = () => {
      if (running || cardPower.isCovered()) return;
      running = true;
      lastPollAtRef.current = performance.now();
      void invoke<[string, number, number][]>('cabinet_metadata', { paths: cfg.items.map(i => i.targetPath) })
        .then(rows => { if (live) setStats(new Map(rows.map(([k, modified, size]) => [k, { modified, size }]))); })
        .catch(console.error).finally(() => { running = false; });
    };
    refreshNowRef.current = () => { if (performance.now() - lastPollAtRef.current > 3000) load(); };
    load();
    const off = cardPower.onVisibility(load);
    return () => { live = false; off(); refreshNowRef.current = null; };
  }, [needStats, cfg.items, sort, cardPower]);
  const items = React.useMemo(() => {
    let raw = path ? current?.items ?? [] : cfg.items;
    if (path === DESKTOP && excluded) raw = raw.filter(i => !excluded.has(pathKey(i.targetPath)));
    if (needStats && stats) raw = raw.map(i => ({ ...i, ...stats.get(i.targetPath) }));
    return sortCabinetItems(raw, sort, cfg.descending);
  }, [path, current, cfg.items, excluded, needStats, stats, sort, cfg.descending]);
  const openItem = (item: FolderItem) => {
    if (path && item.kind === 'folder') setParents(stack => [...stack, item.targetPath]);
    else onLaunchItem(item);
  };

  useEffect(() => {
    if (!path) return;
    let stopped = false;
    let running = false;
    let timer = 0;
    let revision = '';
    const schedule = () => {
      if (stopped || timer || cardPower.isCovered()) return;
      timer = window.setTimeout(refresh, 3000);
    };
    const refresh = async () => {
      window.clearTimeout(timer);
      timer = 0;
      if (stopped || running || cardPower.isCovered()) return;
      running = true;
      lastPollAtRef.current = performance.now();
      try {
        const next = await window.aura.listDirectory(path, revision);
        if (!stopped && next) {
          revision = next.revision;
          setSnapshot({ path, items: next.items });
        }
      } catch {
        if (!stopped) {
          revision = '';
          setSnapshot(old => old?.path === path && old.error ? old : { path, items: [], error: true });
        }
      } finally {
        running = false;
        schedule();
      }
    };
    refreshNowRef.current = () => {
      if (performance.now() - lastPollAtRef.current >= 900) void refresh();
    };
    const stopVis = cardPower.onVisibility(() => {
      if (cardPower.isCovered()) {
        window.clearTimeout(timer);
        timer = 0;
      } else {
        void refresh();
      }
    });
    if (!cardPower.isCovered()) void refresh();
    return () => {
      stopped = true;
      refreshNowRef.current = null;
      stopVis();
      window.clearTimeout(timer);
    };
  }, [path, cardPower]);

  const [isDraggingCard, setIsDraggingCard] = useState(false);
  const [draggingItemId, setDraggingItemId] = useState<string | null>(null);
  const dragX = useMotionValue(widget.x);
  const dragY = useMotionValue(widget.y);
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

  // ---------------- Desktop Card Drag (Header / Empty Area) ----------------
  const cardDragRef = useRef<{
    pointerId: number;
    clientX: number;
    clientY: number;
    moved: boolean;
  } | null>(null);
  const suppressCardClickRef = useRef(0);

  const handleCardPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || cardDragRef.current) return;
    try {
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
    } catch {}
    cardDragRef.current = {
      pointerId: e.pointerId,
      clientX: e.clientX,
      clientY: e.clientY,
      moved: false,
    };
  };

  const handleCardPointerMove = (e: React.PointerEvent) => {
    const start = cardDragRef.current;
    if (!start || start.pointerId !== e.pointerId) return;
    if (!(e.buttons & 1)) {
      finishCardDrag(e);
      return;
    }
    const dx = (e.clientX - start.clientX) / screen.ratio;
    const dy = (e.clientY - start.clientY) / screen.ratio;
    if (!start.moved && Math.hypot(dx, dy) > 6) {
      start.moved = true;
      draggingRef.current = true;
      setIsDraggingCard(true);
      onDragActiveChange(true);
    }
    if (start.moved) {
      const nextX = widget.x + dx;
      const nextY = widget.y + dy;
      const crossing = screen.cross(e, widget, start, metrics, false);
      dragX.set(nextX);
      dragY.set(nextY);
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
      previewMove(crossing ? null : {
        kind: 'widget', id: widget.id,
        x: settings.snapToGrid ? snapX.get() : dragX.get(),
        y: settings.snapToGrid ? snapY.get() : dragY.get(),
      });
    }
  };

  const finishCardDrag = (e: React.PointerEvent) => {
    const start = cardDragRef.current;
    if (!start || start.pointerId !== e.pointerId) return;
    cardDragRef.current = null;
    if (start.moved) {
      suppressCardClickRef.current = Date.now() + 180;
      draggingRef.current = false;
      setIsDraggingCard(false);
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
      e.stopPropagation();
    }
  };

  // ---------------- Inline Item Drag-to-Reorder ----------------
  const listRef = useRef<HTMLDivElement>(null);
  const itemDragFloatX = useMotionValue(0);
  const itemDragFloatY = useMotionValue(0);
  const suppressItemLaunchRef = useRef(false);
  const reorderRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    moved: boolean;
    lastTo: number;
  } | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const onReorderRef = useRef(onReorderItems);
  onReorderRef.current = onReorderItems;

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const drag = reorderRef.current;
      if (!drag) return;
      if (!(e.buttons & 1)) {
        reorderRef.current = null;
        setDraggingItemId(null);
        return;
      }
      if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 6) {
        return;
      }
      if (!drag.moved) {
        drag.moved = true;
        suppressItemLaunchRef.current = true;
        setDraggingItemId(drag.id);
      }
      itemDragFloatX.set(screen.point(e).x);
      itemDragFloatY.set(screen.point(e).y);

      // Dynamically hit-test rendered item slots inside the cabinet
      const nodes = listRef.current?.querySelectorAll<HTMLElement>('[data-cabinet-slot]') ?? [];
      let bestIdx = -1;
      let bestDist = Infinity;
      for (const node of nodes) {
        const r = node.getBoundingClientRect();
        if (
          e.clientX >= r.left - 8 &&
          e.clientX <= r.right + 8 &&
          e.clientY >= r.top - 6 &&
          e.clientY <= r.bottom + 6
        ) {
          const cx = r.left + r.width / 2;
          const cy = r.top + r.height / 2;
          const d = (e.clientX - cx) ** 2 + (e.clientY - cy) ** 2;
          if (d < bestDist) {
            bestDist = d;
            bestIdx = Number(node.dataset.cabinetSlot ?? -1);
          }
        }
      }
      if (bestIdx >= 0 && bestIdx !== drag.lastTo) {
        const from = itemsRef.current.findIndex((i) => i.id === drag.id);
        if (from >= 0 && from !== bestIdx) {
          drag.lastTo = bestIdx;
          onReorderRef.current(widget.id, from, bestIdx);
        }
      }
    };

    const onEnd = () => {
      const drag = reorderRef.current;
      if (!drag) return;
      const moved = drag.moved;
      reorderRef.current = null;
      setDraggingItemId(null);
      if (moved) {
        window.setTimeout(() => {
          suppressItemLaunchRef.current = false;
        }, 140);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    window.addEventListener('blur', onEnd);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      window.removeEventListener('blur', onEnd);
    };
  }, [widget.id, itemDragFloatX, itemDragFloatY]);

  // ---------------- Glass-Adaptive Ink & Surfaces ----------------
  const isDark =
    settings.glassTheme === 'dark' ||
    (settings.glassTheme === 'auto' && wallpaper.isDark);
  const expressive = settings.material === 'google';
  const useDarkInk = expressive ? !isDark : !isDark && settings.material !== 'clear';
  const primaryInk = expressive
    ? 'var(--md-sys-color-on-surface)'
    : useDarkInk
    ? '#101928'
    : '#ffffff';
  const secondaryInk = expressive
    ? 'var(--md-sys-color-on-surface-variant)'
    : useDarkInk
    ? 'rgba(24, 32, 44, 0.72)'
    : 'rgba(255, 255, 255, 0.86)';
  const subtlePillBg = expressive
    ? 'var(--md-sys-color-secondary-container)'
    : useDarkInk
    ? 'rgba(24, 32, 44, 0.08)'
    : !isDark
    ? 'rgba(15, 23, 42, 0.18)'
    : 'rgba(255, 255, 255, 0.13)';
  const subtleCardBg = expressive
    ? isDark
      ? 'color-mix(in srgb, var(--md-sys-color-surface-container-highest) 74%, var(--md-sys-color-surface))'
      : 'var(--md-sys-color-surface-container-lowest)'
    : settings.material === 'clear'
    ? 'transparent'
    : widgetTile(isDark);
  const subtleBorder = expressive
    ? 'color-mix(in srgb, var(--md-sys-color-outline-variant) 50%, transparent)'
    : useDarkInk
    ? 'rgba(24, 32, 44, 0.10)'
    : 'rgba(255, 255, 255, 0.18)';
  const textShadow = expressive
    ? 'none'
    : useDarkInk
    ? '0 1px 0 rgba(255, 255, 255, 0.34)'
    : !isDark
    ? '0 1px 2px rgba(10, 16, 30, 0.50), 0 1px 6px rgba(10, 16, 30, 0.24)'
    : '0 1px 2px rgba(0, 0, 0, 0.38)';

  const cardRadius = Math.min(metrics.height / 2, settings.cardRadius);
  const corners = getExpressiveRadius(settings.material, 'file-cabinet', cfg.layout, cardRadius, {
    cols: widget.cols,
    rows: widget.rows,
    width: metrics.width,
    height: metrics.height,
  });
  const wideHeader = metrics.width >= 236;
  const columns = cabinetColumns(cfg.layout, metrics.width, metrics.cols);

  const cycleLayout = () => {
    const order: CabinetLayout[] = ['list', 'card', 'compact'];
    const next = order[(order.indexOf(cfg.layout) + 1) % order.length];
    onUpdateConfig(widget.id, { layout: next });
  };

  const activeDraggedItem = draggingItemId
    ? items.find((i) => i.id === draggingItemId) ?? null
    : null;

  const startItemPointerDown = (e: React.PointerEvent, item: FolderItem, idx: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    suppressItemLaunchRef.current = false;
    if (path || sort !== 'manual') return;
    reorderRef.current = {
      id: item.id,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      lastTo: idx,
    };
  };

  return (
    <>
      {isDraggingCard && settings.snapToGrid && (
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
        ref={rootRef}
        initial={false}
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          touchAction: 'none',
          x: dragX,
          y: dragY,
          zIndex: isDraggingCard ? 40 : 10,
          willChange: isDraggingCard ? 'transform' : undefined,
        }}
        animate={{
          width: metrics.width,
          height: metrics.height,
          scale: isDragOver ? 1.03 : isDraggingCard ? 1.02 : 1,
        }}
        transition={SPRINGS.smooth}
        onPointerEnter={() => refreshNowRef.current?.()}
        onPointerDown={handleCardPointerDown}
        onPointerMove={handleCardPointerMove}
        onPointerUp={finishCardDrag}
        onPointerCancel={finishCardDrag}
        onLostPointerCapture={finishCardDrag}
        data-widget-id={widget.id}
        data-cabinet-id={widget.id}
        data-cabinet-layout={cfg.layout}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onCabinetContextMenu(e, widget);
        }}
        className="relative isolate overflow-hidden"
      >
        <div
          className="relative flex h-full w-full flex-col overflow-hidden"
          style={{ borderRadius: corners }}
          data-cabinet-ink={expressive ? 'md3' : useDarkInk ? 'dark' : 'light'}
          data-cabinet-expressive={expressive ? 'true' : undefined}
        >
          <WallpaperGlass widget
            x={0}
            y={0}
            dragX={dragX}
            dragY={dragY}
            wallpaper={wallpaper}
            settings={settings}
            radius={cardRadius}
            borderRadiusCss={expressive ? corners : undefined}
            expressiveTone={getExpressiveSurfaceTone('file-cabinet', cfg.layout)}
            explicitWidth={metrics.width}
            explicitHeight={metrics.height}
          />

          {/* Compact Header Bar (drag handle + title + quick layout switcher + add) */}
          <div
            className="relative z-10 flex shrink-0 cursor-grab items-center justify-between gap-2 px-3.5 py-2.5 active:cursor-grabbing"
            style={{
              color: primaryInk,
              textShadow,
              background: expressive
                ? 'color-mix(in srgb, var(--md-sys-color-primary-container) 48%, transparent)'
                : undefined,
              borderBottom: `1px solid ${subtleBorder}`,
            }}
          >
            <div className="flex min-w-0 items-center gap-1.5">
              {expressive ? (
                <span
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[9px]"
                  style={{
                    background: 'var(--md-sys-color-primary-container)',
                    color: 'var(--md-sys-color-on-primary-container)',
                  }}
                >
                  <Archive size={13} />
                </span>
              ) : (
                <Archive
                  size={14}
                  className={
                    useDarkInk
                      ? 'shrink-0 opacity-80'
                      : 'shrink-0 opacity-90 drop-shadow-[0_1px_2px_rgba(0,0,0,0.35)]'
                  }
                />
              )}
              <span
                className={`truncate text-[13px] tracking-tight ${expressive ? 'font-bold' : 'font-semibold'}`}
                data-aura-tip="双击重命名"
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (Date.now() < suppressCardClickRef.current) return;
                  onRenameCabinet(widget.id);
                }}
              >
                {cfg.title}
              </span>
              {items.length > 0 && (
                <span
                  className="shrink-0 rounded-full px-1.5 py-[1px] text-[10px] font-bold tabular-nums"
                  style={{
                    background: expressive ? 'var(--md-sys-color-tertiary-container)' : subtlePillBg,
                    color: expressive ? 'var(--md-sys-color-on-tertiary-container)' : secondaryInk,
                    textShadow: 'none',
                  }}
                >
                  {items.length}
                </span>
              )}
            </div>

            <div
              className="flex shrink-0 items-center gap-1"
              onPointerDown={(e) => e.stopPropagation()}
            >
              {wideHeader ? (
                <div
                  className="inline-flex items-center rounded-full p-[2px]"
                  style={{
                    background: expressive ? 'var(--md-sys-color-surface-container-lowest)' : subtlePillBg,
                    boxShadow: `inset 0 0 0 0.5px ${subtleBorder}`,
                  }}
                >
                  {LAYOUT_OPTIONS.map(({ id, label, Icon }) => {
                    const active = cfg.layout === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        data-aura-tip={label}
                        aria-label={label}
                        aria-pressed={active}
                        onClick={() => onUpdateConfig(widget.id, { layout: id })}
                        className="flex h-[22px] w-[24px] cursor-pointer items-center justify-center rounded-full transition-colors"
                        style={{
                          background: active
                            ? expressive
                              ? 'var(--md-sys-color-primary)'
                              : useDarkInk
                              ? 'rgba(24, 32, 44, 0.14)'
                              : 'rgba(255, 255, 255, 0.24)'
                            : 'transparent',
                          color: active && expressive ? 'var(--md-sys-color-on-primary)' : primaryInk,
                          opacity: active ? 1 : 0.72,
                        }}
                      >
                        <Icon size={12} />
                      </button>
                    );
                  })}
                </div>
              ) : (
                <button
                  type="button"
                  data-aura-tip="切换布局（列表 / 卡片 / 紧凑）"
                  aria-label="切换布局"
                  onClick={cycleLayout}
                  className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-opacity hover:opacity-100"
                  style={{
                    background: expressive ? 'var(--md-sys-color-surface-container-lowest)' : subtlePillBg,
                    color: primaryInk,
                    opacity: 0.92,
                  }}
                >
                  {cfg.layout === 'list' ? (
                    <List size={12} />
                  ) : cfg.layout === 'card' ? (
                    <LayoutGrid size={12} />
                  ) : (
                    <Grid2x2 size={12} />
                  )}
                </button>
              )}

              <button
                type="button"
                data-aura-tip={path === DESKTOP ? "打开桌面" : path ? `在资源管理器中打开：${path}` : '添加文件或文件夹'}
                aria-label={path ? '在资源管理器中打开' : '添加文件或文件夹'}
                onClick={() => path ? void window.aura.launchItem(path) : onOpenPicker(widget.id)}
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-opacity hover:opacity-100"
                style={{
                  background: expressive ? 'var(--md-sys-color-primary-container)' : subtlePillBg,
                  color: expressive ? 'var(--md-sys-color-on-primary-container)' : primaryInk,
                  opacity: 0.94,
                }}
              >
                {path ? <FolderOpen size={14} /> : <Plus size={13} />}
              </button>
            </div>
          </div>

          {path && parents.length > 0 && (
            <div className="relative z-10 flex shrink-0 items-center gap-1 px-2 pt-1 text-[12px] font-semibold"
              style={{ color: primaryInk, textShadow }} onPointerDown={e => e.stopPropagation()}>
              <button type="button" aria-label="返回上一级" disabled={!parents.length}
                className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full disabled:cursor-default disabled:opacity-35"
                style={{ background: subtlePillBg }} onClick={() => setParents(stack => stack.slice(0, -1))}>
                <ArrowUp size={15} />
              </button>
              <span className="truncate text-left" dir="rtl"><bdi dir="ltr">{path}</bdi></span>
            </div>
          )}
          {path && !items.length ? (
            <div role="status" className="relative z-10 m-auto p-2 text-center text-xs font-semibold"
              style={{ color: primaryInk, textShadow }}>
              {!current ? '正在读取…' : current.error ? '目录不可用，正在重试' : path === DESKTOP ? '暂无桌面文件' : '空文件夹'}
            </div>
          ) :
          items.length === 0 ? (
            <div
              className="relative z-10 flex flex-1 flex-col items-center justify-center gap-2.5 px-4 text-center"
              style={{ color: primaryInk, textShadow }}
            >
              <div className="flex flex-col items-center gap-1 opacity-85">
                <Archive size={22} />
                <span className="text-[12px] font-medium">拖入文件或文件夹</span>
              </div>
              <div
                className="flex flex-wrap items-center justify-center gap-1.5"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={() => onPickFiles(widget.id)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-opacity hover:opacity-100"
                  style={{
                    background: subtlePillBg,
                    boxShadow: `inset 0 0 0 0.5px ${subtleBorder}`,
                    color: primaryInk,
                    textShadow: 'none',
                  }}
                >
                  <FilePlus2 size={12} />
                  <span>添加文件</span>
                </button>
                <button
                  type="button"
                  onClick={() => onPickFolders(widget.id)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-opacity hover:opacity-100"
                  style={{
                    background: subtlePillBg,
                    boxShadow: `inset 0 0 0 0.5px ${subtleBorder}`,
                    color: primaryInk,
                    textShadow: 'none',
                  }}
                >
                  <FolderPlus size={12} />
                  <span>添加文件夹</span>
                </button>
              </div>
            </div>
          ) : (
            <ScrollArea key={path}
              className={`relative z-10 flex-auto min-h-0 ${
                expressive ? '' : useDarkInk ? 'aura-scroll-glass-dark-ink' : 'aura-scroll-glass-light-ink'
              }`}
              contentClassName="p-2"
              trackInset={6}
            >
              <div
                ref={listRef}
                className={cfg.layout === 'card' ? 'grid gap-1.5' : 'grid gap-1'}
                style={{gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`}}
              >
                {items.map((item, idx) => {
                  const isDragged = draggingItemId === item.id;
                  const badge = getItemTypeBadge(item);
                  const parentLabel = getParentFolderLabel(item.targetPath);

                  if (cfg.layout === 'list') {
                    return (
                      <motion.div
                        key={item.id}
                        layout="position"
                        layoutDependency={idx}
                        transition={SPRINGS.snappy}
                        data-cabinet-slot={idx}
                        data-cabinet-item-id={item.id}
                        onPointerDown={(e) => startItemPointerDown(e, item, idx)}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (suppressItemLaunchRef.current) return;
                          openItem(item);
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          onItemContextMenu(e, widget, item);
                        }}
                        aria-label={item.name}
                        className="cabinet-item-row group flex min-h-[34px] cursor-pointer items-center gap-2 px-2 py-1"
                        style={{
                          opacity: isDragged ? 0.25 : 1,
                          borderRadius: expressive ? 14 : 11,
                          background: expressive ? subtleCardBg : undefined,
                          boxShadow: expressive ? `inset 0 0 0 0.5px ${subtleBorder}` : undefined,
                          color: primaryInk,
                          textShadow,
                        }}
                      >
                        <CabinetItemIcon item={item} size={20} darkInk={useDarkInk} expressive={expressive} />
                        <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium leading-tight">
                          {item.name}
                        </span>
                        <span
                          className={`shrink-0 px-1.5 py-[1px] text-[9.5px] font-medium tracking-wide group-hover:hidden ${expressive ? 'rounded-full font-semibold' : 'rounded-md'}`}
                          style={{
                            background: subtlePillBg,
                            color: expressive ? 'var(--md-sys-color-on-secondary-container)' : secondaryInk,
                            textShadow: 'none',
                          }}
                        >
                          {badge}
                        </span>
                        <div
                          className="hidden shrink-0 items-center gap-0.5 group-hover:flex"
                          onPointerDown={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            data-aura-tip="打开所在位置"
                            aria-label="打开所在位置"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenItemLocation(item);
                            }}
                            className="cabinet-micro-btn inline-flex"
                          >
                            <FolderOpen size={12} />
                          </button>
                          {!path && <button
                            type="button"
                            data-aura-tip="移出引用（保留原文件）"
                            aria-label="移出引用"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRemoveItem(widget.id, item.id);
                            }}
                            className="cabinet-micro-btn inline-flex"
                          >
                            <X size={12} />
                          </button>}
                        </div>
                      </motion.div>
                    );
                  }

                  if (cfg.layout === 'card') {
                    return (
                      <motion.div
                        key={item.id}
                        layout="position"
                        layoutDependency={idx}
                        transition={SPRINGS.snappy}
                        data-cabinet-slot={idx}
                        data-cabinet-item-id={item.id}
                        onPointerDown={(e) => startItemPointerDown(e, item, idx)}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (suppressItemLaunchRef.current) return;
                          openItem(item);
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          onItemContextMenu(e, widget, item);
                        }}
                        aria-label={item.name}
                        className="cabinet-item-card group flex min-h-[76px] cursor-pointer flex-col justify-between gap-1.5 p-2.5"
                        style={{
                          opacity: isDragged ? 0.25 : 1,
                          borderRadius: expressive ? 18 : 14,
                          background: subtleCardBg,
                          boxShadow: `inset 0 0 0 0.5px ${subtleBorder}`,
                          color: primaryInk,
                          textShadow,
                        }}
                      >
                        <div className="flex h-[22px] items-center justify-between gap-1.5">
                          <CabinetItemIcon item={item} size={22} darkInk={useDarkInk} expressive={expressive} />
                          <span
                            className={`shrink-0 px-1.5 py-[1px] text-[9.5px] font-medium group-hover:hidden ${expressive ? 'rounded-full font-semibold' : 'rounded-md'}`}
                            style={{
                              background: subtlePillBg,
                              color: expressive ? 'var(--md-sys-color-on-secondary-container)' : secondaryInk,
                              textShadow: 'none',
                            }}
                          >
                            {badge}
                          </span>
                          <div
                            className="hidden shrink-0 items-center gap-0.5 group-hover:flex"
                            onPointerDown={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              data-aura-tip="打开所在位置"
                              aria-label="打开所在位置"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenItemLocation(item);
                              }}
                              className="cabinet-micro-btn inline-flex"
                            >
                              <FolderOpen size={11} />
                            </button>
                            {!path && <button
                              type="button"
                              data-aura-tip="移出引用（保留原文件）"
                              aria-label="移出引用"
                              onClick={(e) => {
                                e.stopPropagation();
                                onRemoveItem(widget.id, item.id);
                              }}
                              className="cabinet-micro-btn inline-flex"
                            >
                              <X size={11} />
                            </button>}
                          </div>
                        </div>

                        <div className="min-w-0">
                          <div className="line-clamp-2 break-words text-[12px] font-medium leading-[1.3]">
                            {item.name}
                          </div>
                          {parentLabel && (
                            <div
                              className="mt-0.5 truncate text-[10px] opacity-75"
                              style={{ color: secondaryInk }}
                            >
                              {parentLabel}
                            </div>
                          )}
                        </div>
                      </motion.div>
                    );
                  }

                  /* ---------- COMPACT GRID ---------- */
                  return (
                    <motion.div
                      key={item.id}
                      layout="position"
                      layoutDependency={idx}
                      transition={SPRINGS.snappy}
                      data-cabinet-slot={idx}
                      data-cabinet-item-id={item.id}
                      onPointerDown={(e) => startItemPointerDown(e, item, idx)}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (suppressItemLaunchRef.current) return;
                        openItem(item);
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onItemContextMenu(e, widget, item);
                      }}
                      aria-label={item.name}
                      className="cabinet-item-compact group flex h-[32px] cursor-pointer items-center gap-1.5 px-2"
                      style={{
                        opacity: isDragged ? 0.25 : 1,
                        borderRadius: expressive ? 999 : 10,
                        background: subtleCardBg,
                        boxShadow: `inset 0 0 0 0.5px ${subtleBorder}`,
                        color: primaryInk,
                        textShadow,
                      }}
                    >
                      <CabinetItemIcon item={item} size={16} darkInk={useDarkInk} expressive={expressive} />
                      <span className="min-w-0 flex-1 truncate text-[11.5px] font-medium">
                        {item.name}
                      </span>
                      {!path && <button
                        type="button"
                        data-aura-tip="移出引用（保留原文件）"
                        aria-label="移出引用"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveItem(widget.id, item.id);
                        }}
                        className="cabinet-micro-btn hidden shrink-0 group-hover:inline-flex"
                      >
                        <X size={11} />
                      </button>}
                    </motion.div>
                  );
                })}
              </div>
            </ScrollArea>
          )}

          {/* Magnetic Explorer File Drop Overlay */}
          {isDragOver && (
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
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
                className="rounded-full px-3.5 py-1.5 text-[11.5px] font-semibold shadow-sm"
                style={{
                  background: 'var(--md-sys-color-primary-container)',
                  color: 'var(--md-sys-color-on-primary-container)',
                }}
              >
                松开引用到「{cfg.title}」
              </span>
            </motion.div>
          )}
        </div>
      </motion.div>

      {/* Floating Ghost Pill While Reordering Inside Cabinet */}
      {activeDraggedItem && (
        <motion.div
          aria-hidden
          className="pointer-events-none fixed left-0 top-0 z-[95] flex max-w-[220px] items-center gap-2 rounded-full px-3 py-1.5 text-[12px] font-medium shadow-lg"
          initial={{ scale: 0.96, opacity: 0.85 }}
          animate={{ scale: 1.04, opacity: 0.98 }}
          transition={SPRINGS.snappy}
          style={{
            x: itemDragFloatX,
            y: itemDragFloatY,
            translateX: '-50%',
            translateY: '-50%',
            background: 'var(--md-sys-color-surface-container-high)',
            color: 'var(--md-sys-color-on-surface)',
            boxShadow:
              '0 10px 28px rgba(0, 0, 0, 0.24), 0 0 0 1px color-mix(in srgb, var(--md-sys-color-primary) 50%, transparent)',
          }}
        >
          <CabinetItemIcon item={activeDraggedItem} size={16} darkInk />
          <span className="truncate">{activeDraggedItem.name}</span>
        </motion.div>
      )}
    </>
  );
});
