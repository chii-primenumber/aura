import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion, MotionConfig } from 'motion/react';
import {
  AppSettings,
  AppState,
  CustomWidgetConfig,
  DesktopIcon,
  DesktopWidget,
  ExpandOriginGeometry,
  FileCabinetConfig,
  FolderItem,
  FolderSortMode,
  FolderWidget,
  McpConfirmRequest,
  Rect,
  WallpaperInfo,
  WeatherClockConfig,
  WeatherExpandOrigin,
  WidgetKind,
  UtilityConfig,
} from './types';
import {
  clampFolderPosition,
  computeDesktopIconMetrics,
  computeFolderMetrics,
  computeWidgetMetrics,
  DropHit,
  findDropTarget,
  getDesktopGrid,
  forWorkArea,
  getDesktopIconHitRect,
  getFolderHitRect,
  getWidgetHitRect,
  resolveDesktopLayout,
} from './utils/layout';
import { shortcutKeys, DESKTOP, buildMappedCabinetPatch, getCabinetConfig } from './utils/cabinet';
import {
  applyLaunchToFolder,
  incrementItemLaunch,
  reorderFolderItems,
  setFolderSortMode,
  sortFolderItemsSmart,
  toggleFolderItemPin,
} from './utils/smartSort';
import { captureFolderOriginGeometry } from './utils/folderGeometry';
import { FolderCard } from './components/FolderCard';
import { DesktopIconCard } from './components/DesktopIconCard';
import { AppIcon } from './components/AppIcon';
import { WeatherClockWidget, getStyleMorphRadius } from './components/WeatherClockWidget';
import { FileCabinetWidget } from './components/FileCabinetWidget';
import type { WidgetGalleryTarget } from './components/WidgetGalleryModal';
import type { ContextMenuState } from './components/ContextMenu';
import type { PickerTarget } from './components/DesktopPickerModal';
import { TooltipProvider } from './components/TooltipProvider';
import { SPRINGS } from './motion/tokens';
import {
  applyMd3Scheme,
  DEFAULT_MD3_SEED,
  deriveDynamicIconPalette,
  extractWallpaperSeed,
  Md3PalettePreview,
} from './utils/md3Theme';
import type { TrayMenuOpenPayload } from './components/TrayMenu';
import type { MailModalMode } from './components/MailModal';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { flushSync } from 'react-dom';
import { connectAgent } from './bridge/agent';
import { mcpListPendingConfirmations, mcpResolveConfirmation } from './bridge/mcp';
import { onNativeFileDrop } from './bridge/tauriBridge';
import {
  OverlayAction,
  OverlaySnapshot,
} from './bridge/overlaySync';
import { useModalPresence } from './utils/useModalPresence';
import {
  getWeatherCacheKey,
  getCachedWeatherSnapshot,
  subscribeWeatherStore,
} from './utils/weather';
import { UtilityWidget } from './components/UtilityWidget';
import { CustomWidget } from './components/CustomWidget';
import { getExtensionsSnapshot } from './bridge/extensions';
import { getWidgetDefinition, resolveWeatherClockStyleId } from './widgets/registry';
import { migrateLegacyTodoWidgets } from './widgets/plannerStore';

import type { Workspace } from './Workspace';
import { pack, unpack, displayAt, toLocal, type DisplayArea, type Layout } from './utils/displays';
import { MovePreviewContext, useScreen, type CardMove } from './utils/screenContext';

const DesktopTools = React.lazy(() => import('./components/DesktopTools'));
const LazyOnboardingModal = React.lazy(() => import('./components/OnboardingModal'));
const ExpandedFolderOverlay = React.lazy(() =>
  import('./components/ExpandedFolderOverlay').then((m) => ({ default: m.ExpandedFolderOverlay }))
);
const ExpandedWeatherOverlay = React.lazy(() =>
  import('./components/ExpandedWeatherOverlay').then((m) => ({ default: m.ExpandedWeatherOverlay }))
);
const WidgetGalleryModal = React.lazy(() =>
  import('./components/WidgetGalleryModal').then((m) => ({ default: m.WidgetGalleryModal }))
);
const ContextMenu = React.lazy(() =>
  import('./components/ContextMenu').then((m) => ({ default: m.ContextMenu }))
);
const SettingsModal = React.lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);
const McpConfirmModal = React.lazy(() =>
  import('./components/McpConfirmModal').then((m) => ({ default: m.McpConfirmModal }))
);
const DesktopPickerModal = React.lazy(() =>
  import('./components/DesktopPickerModal').then((m) => ({ default: m.DesktopPickerModal }))
);
const CityPickerModal = React.lazy(() =>
  import('./components/CityPickerModal').then((m) => ({ default: m.CityPickerModal }))
);
const TrayMenu = React.lazy(() =>
  import('./components/TrayMenu').then((m) => ({ default: m.TrayMenu }))
);

export const App: React.FC<{
  area: DisplayArea;
  ws: Workspace;
  layout: Layout;
  root: React.RefObject<HTMLDivElement | null>;
}> = ({ area, ws, layout, root }) => {
  const { folders, widgets, icons } = layout;
  const needsShortcuts = widgets.some(w => w.kind === 'file-cabinet' && getCabinetConfig(w).mappedPath === DESKTOP);
  const excluded = useMemo(() => needsShortcuts ? shortcutKeys(ws.state.layouts) : undefined, [needsShortcuts, ws.state.layouts]);
  const wallpaper = area.wallpaper;
  const settings = React.useMemo(() => forWorkArea(ws.state.settings, wallpaper),
    [ws.state.settings, wallpaper.workAreaWidth, wallpaper.workAreaHeight]);
  const screen = useScreen();
  const home = area.id === ws.home;
  const setFolders = useCallback((next: React.SetStateAction<FolderWidget[]>) => ws.update(area.id, 'folders', next), [area.id, ws]);
  const setWidgets = useCallback((next: React.SetStateAction<DesktopWidget[]>) => ws.update(area.id, 'widgets', next), [area.id, ws]);
  const setIcons = useCallback((next: React.SetStateAction<DesktopIcon[]>) => ws.update(area.id, 'icons', next), [area.id, ws]);
  const loaded = true;
  const [expandedFolderId, setExpandedFolderId] = useState<string | null>(null);
  const [outsidePreview, setOutsidePreview] = useState<{ folderId: string; itemId: string } | null>(null);
  const previewOutside = useCallback((folderId: string, itemId: string | null) => {
    setOutsidePreview(itemId ? { folderId, itemId } : null);
  }, []);
  React.useLayoutEffect(() => setOutsidePreview(null), [expandedFolderId]);
  const [hiddenFolderId, setHiddenFolderId] = useState<string | null>(null);
  const [expandOrigin, setExpandOrigin] = useState<ExpandOriginGeometry | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState>(null);
  const [tool, setTool] = useState<import('./types').DesktopTool>();
  const [settingsOpen, showSettings] = useState(() => {
    if (typeof window === 'undefined' || isTauri()) return false;
    return new URLSearchParams(window.location.search).get('preview') === 'settings';
  });
  const setSettingsOpen = useCallback((open: boolean, mode?: import('./types').DesktopTool) => {
    setTool(mode);
    showSettings(open);
  }, []);
  const toolState = useMemo(() => tool ? pack(ws.state) : undefined, [tool, ws.state]);
  const restoreLayout = (data: AppState) => {
    const next = unpack(data, ws.areas);
    const { iconSize, showFolderTitle, snapToGrid } = data.settings;
    next.settings = { ...ws.state.settings, iconSize, showFolderTitle, snapToGrid };
    const memos = new Map(pack(ws.state).widgets?.filter(w => w.kind === 'memo')
      .map(w => [w.id, (w.config as UtilityConfig)?.text]));
    for (const display of ws.areas) {
      const target = next.layouts[display.id];
      if (!target) continue;
      target.widgets = target.widgets.map(w => w.kind === 'memo' && memos.has(w.id)
        ? { ...w, config: { ...w.config as UtilityConfig, text: memos.get(w.id) } } : w);
      const fit = resolveDesktopLayout(target.folders, target.widgets, forWorkArea(next.settings, display.wallpaper),
        display.wallpaper, { mode: 'fit', icons: target.icons });
      if (!fit.ok) { setSettingsOpen(false); setNotice('当前屏幕空间不足，未切换布局'); return; }
      next.layouts[display.id] = { folders: fit.folders, icons: fit.icons, widgets: fit.widgets };
    }
    ws.change(next);
    setSettingsOpen(false);
    void ws.flush().catch(ws.error);
  };
  const [onboardingOpen, setOnboardingOpen] = useState(() => {
    if (typeof window !== 'undefined' && !isTauri()) {
      if (new URLSearchParams(window.location.search).get('preview') === 'onboarding') {
        return true;
      }
    }
    return home && ws.state.settings.onboardingCompleted === false;
  });
  const [mcpConfirmQueue, setMcpConfirmQueue] = useState<McpConfirmRequest[]>(() => {
    if (typeof window === 'undefined' || isTauri()) return [];
    if (new URLSearchParams(window.location.search).get('preview') !== 'mcp-confirm') return [];
    const now = Math.floor(Date.now() / 1000);
    return [{
      id: 'preview-confirm-1',
      clientId: 'preview-claude',
      clientName: 'Claude Code',
      toolName: 'aura_mail_send',
      toolTitle: '发送邮件',
      actionLabel: '发送外部邮件',
      summary: '收件人：alice@example.com\n主题：项目周报\n正文预览：本周已完成本地 MCP 服务开发与测试。',
      scope: 'mail',
      createdAt: now,
      expiresAt: now + 60,
    }];
  });
  const mcpConfirm = mcpConfirmQueue[0] ?? null;
  const [pickerRef, setPickerRef] = useState<{
    kind: 'folder' | 'cabinet' | 'desktop-icons';
    id: string;
  } | null>(null);
  const [cityPickerWidgetId, setCityPickerWidgetId] = useState<string | null>(null);
  const [weatherRefreshNonce, setWeatherRefreshNonce] = useState(0);
  const [expandedWeatherId, setExpandedWeatherId] = useState<string | null>(null);
  const [hiddenWeatherId, setHiddenWeatherId] = useState<string | null>(null);
  const [weatherExpandOrigin, setWeatherExpandOrigin] = useState<WeatherExpandOrigin | null>(null);
  const [widgetGalleryTarget, setWidgetGalleryTarget] = useState<WidgetGalleryTarget | null>(null);
  const [weatherCacheRev, setWeatherCacheRev] = useState(0);
  const [renamingRef, setRenamingRef] = useState<{
    kind: 'folder' | 'cabinet' | 'icon';
    id: string;
  } | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [isDraggingFolder, setIsDraggingFolder] = useState(false);
  const [hoverDropHit, setHoverDropHit] = useState<DropHit | null>(null);
  const [directItemDrag, setDirectItemDrag] = useState<{
    folderId: string;
    item: FolderItem;
    x: number;
    y: number;
  } | null>(null);
  const [isReflowing, setIsReflowing] = useState(false);
  const [tooltipRect, setTooltipRect] = useState<Rect | null>(null);
  // Both WebViews are declared in tauri.conf.json. The first can load before
  // Tauri registers the second. Never render a modal inside the clipped HWND.
  const hasOverlayWindow = isTauri() || '__TAURI_INTERNALS__' in window;
  const detailId = contextMenu?.type === 'widget' && contextMenu.editor &&
    (contextMenu.widget.kind === 'todo' || contextMenu.widget.kind === 'mail' ||
      contextMenu.widget.kind === 'calendar') ? contextMenu.widget.id : null;
  const [paintedDetail, setPaintedDetail] = useState<string | null>(null);
  React.useLayoutEffect(() => { setPaintedDetail(null); }, [detailId]);
  const reflowTimerRef = useRef<number>(0);

  const closeTimerRef = useRef<number>(0);
  const weatherCloseTimerRef = useRef<number>(0);
  const closeExpandedCleanly = useCallback(() => {
    setHiddenFolderId(null);
    if (!hasOverlayWindow) {
      setExpandedFolderId(null);
      setExpandOrigin(null);
      return;
    }
    if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    // Give main 40ms (~2-3 compositor frames, immune to rAF occlusion throttling) to present
    // the revealed FolderCard to DWM before overlay unmounts & hides.
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = 0;
      setExpandedFolderId(null);
      setExpandOrigin(null);
    }, 40);
  }, [hasOverlayWindow]);

  const closeWeatherDetailCleanly = useCallback(() => {
    setHiddenWeatherId(null);
    if (!hasOverlayWindow) {
      setExpandedWeatherId(null);
      setWeatherExpandOrigin(null);
      return;
    }
    if (weatherCloseTimerRef.current) window.clearTimeout(weatherCloseTimerRef.current);
    const delay = settings.expandMode === 'bubble' ? 105 : 40;
    weatherCloseTimerRef.current = window.setTimeout(() => {
      weatherCloseTimerRef.current = 0;
      setExpandedWeatherId(null);
      setWeatherExpandOrigin(null);
    }, delay);
  }, [hasOverlayWindow, settings.expandMode]);

  useEffect(
    () => () => {
      if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
      if (weatherCloseTimerRef.current) window.clearTimeout(weatherCloseTimerRef.current);
    },
    []
  );

  useEffect(() => subscribeWeatherStore(() => setWeatherCacheRev((r) => r + 1)), []);

  // Only the dedicated window can confirm a successful handoff. Until then
  // the original desktop surface stays visible, even on a cold WebView start.
  React.useLayoutEffect(() => {
    setHiddenFolderId(hasOverlayWindow ? null : expandedFolderId);
  }, [expandedFolderId, hasOverlayWindow]);

  React.useLayoutEffect(() => {
    setHiddenWeatherId(hasOverlayWindow || settings.expandMode === 'hyperos' ? null : expandedWeatherId);
  }, [expandedWeatherId, hasOverlayWindow, settings.expandMode]);

  const foldersRef = useRef(folders);
  foldersRef.current = folders;
  const widgetsRef = useRef(widgets);
  widgetsRef.current = widgets;
  const iconsRef = useRef(icons);
  iconsRef.current = icons;

  const triggerReflowWindow = useCallback(() => {
    setIsReflowing(true);
    if (reflowTimerRef.current) window.clearTimeout(reflowTimerRef.current);
    reflowTimerRef.current = window.setTimeout(() => {
      reflowTimerRef.current = 0;
      setIsReflowing(false);
    }, 460);
  }, []);
  useEffect(() => () => {
    if (reflowTimerRef.current) window.clearTimeout(reflowTimerRef.current);
  }, []);

  const [dropHit, setDropHit] = useState<DropHit | null>(null);
  const [notice, setNotice] = useState('');
  const [initError, setInitError] = useState(false);
  const [wallpaperSeed, setWallpaperSeed] = useState(() => {
    if (typeof window !== 'undefined' && !isTauri()) {
      const q = new URLSearchParams(window.location.search).get('seed');
      if (q && /^#?[0-9a-fA-F]{6}$/.test(q)) return q.startsWith('#') ? q : `#${q}`;
    }
    return DEFAULT_MD3_SEED;
  });
  const [seedUrl, setSeedUrl] = useState<string | null | undefined>(undefined);
  const [previewTrayOpen, setPreviewTrayOpen] = useState(() => {
    if (typeof window === 'undefined' || isTauri()) return false;
    return new URLSearchParams(window.location.search).get('preview') === 'tray-menu';
  });
  const [palettePreview, setPalettePreview] = useState<Md3PalettePreview>({
    seed: DEFAULT_MD3_SEED,
    primary: DEFAULT_MD3_SEED,
    secondary: '#565e71',
    tertiary: '#705575',
  });
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const closePicker = useCallback(() => setPickerRef(null), []);
  const closeCityPicker = useCallback(() => setCityPickerWidgetId(null), []);

  // Automatically extract a Material You seed color whenever the desktop wallpaper updates.
  useEffect(() => {
    let alive = true;
    const url = wallpaper.url;
    if (!url && typeof window !== 'undefined' && !isTauri()) {
      const q = new URLSearchParams(window.location.search).get('seed');
      if (q && /^#?[0-9a-fA-F]{6}$/.test(q)) {
        setWallpaperSeed(q.startsWith('#') ? q : `#${q}`);
        setSeedUrl(url);
        return () => { alive = false; };
      }
    }
    void extractWallpaperSeed(url).then((seed) => {
      if (alive) {
        setWallpaperSeed(seed);
        setSeedUrl(url);
      }
    });
    return () => { alive = false; };
  }, [wallpaper.url]);

  const uiDark =
    settings.glassTheme === 'dark' ||
    (settings.glassTheme === 'auto' && wallpaper.isDark);

  const iconPalette = useMemo(
    () => deriveDynamicIconPalette(wallpaperSeed, uiDark),
    [wallpaperSeed, uiDark]
  );

  useEffect(() => {
    if (!home || !hasOverlayWindow || seedUrl !== wallpaper.url) return;
    void window.aura?.syncDynamicAppIcon?.(iconPalette);
  }, [home, hasOverlayWindow, seedUrl, wallpaper.url, iconPalette]);

  React.useLayoutEffect(() => {
    setPalettePreview(applyMd3Scheme(root.current ?? document.documentElement, wallpaperSeed, uiDark));
  }, [wallpaperSeed, uiDark]);
  useEffect(() => {
    if (!loaded || !home) return;
    void migrateLegacyTodoWidgets(Object.values(ws.state.layouts).flatMap(l => l.widgets));
  }, [loaded, home, ws]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const updateFolders = setFolders;
  const updateSettings = ws.settings;

  // Mark onboarding as seen on first load so subsequent launches never load its chunk.
  useEffect(() => {
    if (onboardingOpen && ws.state.settings.onboardingCompleted === false) {
      updateSettings({ onboardingCompleted: true });
    }
  }, [onboardingOpen, updateSettings, ws]);

  const completeOnboarding = useCallback(() => {
    setOnboardingOpen(false);
    if (ws.state.settings.onboardingCompleted !== true) {
      updateSettings({ onboardingCompleted: true });
    }
  }, [updateSettings, ws]);
  React.useLayoutEffect(() => {
    if (!loaded) return;
    const resolved = resolveDesktopLayout(
      foldersRef.current,
      widgetsRef.current,
      settings,
      wallpaper,
      { mode: 'fit', icons: iconsRef.current }
    );
    if (resolved.moved) {
      triggerReflowWindow();
      setFolders(resolved.folders);
      setWidgets(resolved.widgets);
      setIcons(resolved.icons);
    }
  }, [loaded, settings.iconSize, settings.showFolderTitle, settings.snapToGrid, wallpaper.workAreaWidth, wallpaper.workAreaHeight, triggerReflowWindow]);

  const latest = useRef<AppState>({ ...layout, settings });
  latest.current = { ...layout, settings };
  const flush = ws.flush;
  React.useLayoutEffect(() => {
    ws.setRects(area, [
      ...folders.map(f => getFolderHitRect(f, settings)),
      ...widgets.map(w => ({
        ...getWidgetHitRect(w, settings),
        animationId: ['music', 'weather-clock', 'resources', 'controls'].includes(w.kind) ||
          (w.kind === 'file-cabinet' && getCabinetConfig(w).mappedPath) ? w.id : undefined,
      })),
      ...icons.map(ic => getDesktopIconHitRect(ic, settings)),
      ...(tooltipRect ? [tooltipRect] : []),
      ...(notice ? [{x: wallpaper.workAreaWidth / 2 - 240, y: 20, width: 480, height: 58}] : []),
    ]);
  }, [folders, widgets, icons, settings.iconSize, settings.showFolderTitle, area, notice, tooltipRect]);

  const expandedFolder = useMemo(
    () => folders.find((f) => f.id === expandedFolderId) || null,
    [folders, expandedFolderId]
  );

  // Re-read the resting slots after sorting, adding or pinning while the overlay is open.
  React.useLayoutEffect(() => {
    if (expandedFolder && (hasOverlayWindow || settings.expandMode === 'bubble')) {
      setExpandOrigin(captureFolderOriginGeometry(expandedFolder, settings));
    }
  }, [expandedFolder, hasOverlayWindow, settings]);

  const pickerTarget = useMemo<PickerTarget | null>(() => {
    if (!pickerRef) return null;
    if (pickerRef.kind === 'desktop-icons') {
      return {
        kind: 'desktop-icons',
        id: 'desktop-icons',
        title: '桌面',
        items: icons.map((ic) => ic.item),
      };
    }
    if (pickerRef.kind === 'folder') {
      const f = folders.find((item) => item.id === pickerRef.id);
      return f ? { kind: 'folder', id: f.id, title: f.title, items: f.items } : null;
    }
    const w = widgets.find((item) => item.id === pickerRef.id && item.kind === 'file-cabinet');
    if (!w) return null;
    const cfg = getCabinetConfig(w);
    return { kind: 'cabinet', id: w.id, title: cfg.title, items: cfg.items };
  }, [folders, widgets, icons, pickerRef]);

  const renamingTarget = useMemo<{
    kind: 'folder' | 'cabinet' | 'icon';
    id: string;
    title: string;
  } | null>(() => {
    if (!renamingRef) return null;
    if (renamingRef.kind === 'folder') {
      const f = folders.find((item) => item.id === renamingRef.id);
      return f ? { kind: 'folder', id: f.id, title: f.title } : null;
    }
    if (renamingRef.kind === 'icon') {
      const ic = icons.find((item) => item.id === renamingRef.id);
      return ic ? { kind: 'icon', id: ic.id, title: ic.item.name } : null;
    }
    const w = widgets.find((item) => item.id === renamingRef.id && item.kind === 'file-cabinet');
    if (!w) return null;
    return { kind: 'cabinet', id: w.id, title: getCabinetConfig(w).title };
  }, [folders, widgets, icons, renamingRef]);

  const cityPickerWidget = useMemo(
    () => widgets.find((w) => w.id === cityPickerWidgetId) || null,
    [widgets, cityPickerWidgetId]
  );

  const expandedWeatherWidget = useMemo(
    () =>
      widgets.find((w) => w.id === expandedWeatherId && w.kind === 'weather-clock') || null,
    [widgets, expandedWeatherId]
  );

  const galleryWidget = useMemo(
    () =>
      widgetGalleryTarget?.mode === 'switch'
        ? widgets.find((w) => w.id === widgetGalleryTarget.widgetId) || null
        : null,
    [widgets, widgetGalleryTarget]
  );

  // Keep weatherExpandOrigin synced if the widget resizes or switches style while the detail panel is open.
  React.useLayoutEffect(() => {
    if (!expandedWeatherWidget) return;
    const m = computeWidgetMetrics(expandedWeatherWidget, settings);
    const styleId = resolveWeatherClockStyleId(
      (expandedWeatherWidget.config as WeatherClockConfig | undefined)?.style
    );
    setWeatherExpandOrigin({
      widgetId: expandedWeatherWidget.id,
      cardRect: {
        x: expandedWeatherWidget.x,
        y: expandedWeatherWidget.y,
        width: m.width,
        height: m.height,
      },
      cardRadius: getStyleMorphRadius(styleId, m.width, m.height, settings.cardRadius),
      styleId,
    });
  }, [expandedWeatherWidget, settings]);

  const expandWeather = useCallback(
    (widgetId: string, origin?: WeatherExpandOrigin) => {
      if (weatherCloseTimerRef.current) {
        window.clearTimeout(weatherCloseTimerRef.current);
        weatherCloseTimerRef.current = 0;
      }
      const target = widgetsRef.current.find(
        (w) => w.id === widgetId && w.kind === 'weather-clock'
      );
      if (!target) return;
      if (origin) {
        setWeatherExpandOrigin(origin);
      } else {
        const m = computeWidgetMetrics(target, settings);
        const styleId = resolveWeatherClockStyleId(
          (target.config as WeatherClockConfig | undefined)?.style
        );
        setWeatherExpandOrigin({
          widgetId: target.id,
          cardRect: { x: target.x, y: target.y, width: m.width, height: m.height },
          cardRadius: getStyleMorphRadius(styleId, m.width, m.height, settings.cardRadius),
          styleId,
        });
      }
      setContextMenu(null);
      setExpandedFolderId(null);
      setExpandOrigin(null);
      setExpandedWeatherId(widgetId);
    },
    [settings]
  );

  const opening = useRef(false);
  const expandCard = useCallback(async (id: string) => {
    if (opening.current) return;
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = 0;
    }
    opening.current = true;
    try {
      const targetFolder = foldersRef.current.find((f) => f.id === id);
      if (targetFolder) {
        setExpandOrigin(captureFolderOriginGeometry(targetFolder, settings));
      } else {
        setExpandOrigin(null);
      }
      setContextMenu(null);
      setExpandedWeatherId(null);
      setExpandedFolderId(id);
    } catch {
      setNotice('无法展开文件夹');
    } finally { opening.current = false; }
  }, [hasOverlayWindow, settings]);

  const folderPresence = useModalPresence(!!expandedFolder);
  const weatherPresence = useModalPresence(!!expandedWeatherWidget);
  const galleryPresence = useModalPresence(!!widgetGalleryTarget);
  const handleResolveMcpConfirm = useCallback((id: string, approved: boolean) => {
    setMcpConfirmQueue((q) => q.filter((item) => item.id !== id));
    void mcpResolveConfirmation(id, approved).catch(console.error);
  }, []);

  useEffect(() => {
    if (!home || !hasOverlayWindow) return;
    let disposed = false;
    const unlisten: Array<() => void> = [];
    void mcpListPendingConfirmations().then((list) => {
      if (!disposed && list.length > 0) setMcpConfirmQueue(list);
    }).catch(() => {});
    void listen<McpConfirmRequest>('aura://mcp-confirm-request', (evt) => {
      if (disposed || !evt.payload) return;
      setMcpConfirmQueue((q) => q.some((i) => i.id === evt.payload.id) ? q : [...q, evt.payload]);
    }).then((fn) => { if (disposed) fn(); else unlisten.push(fn); });
    void listen<{ id: string }>('aura://mcp-confirm-resolved', (evt) => {
      if (disposed || !evt.payload?.id) return;
      setMcpConfirmQueue((q) => q.filter((i) => i.id !== evt.payload.id));
    }).then((fn) => { if (disposed) fn(); else unlisten.push(fn); });
    return () => {
      disposed = true;
      unlisten.forEach((fn) => fn());
    };
  }, [home, hasOverlayWindow]);

  const menuPresence = useModalPresence(!!contextMenu);
  const settingsPresence = useModalPresence(settingsOpen);
  const onboardingPresence = useModalPresence(onboardingOpen);
  const mcpConfirmPresence = useModalPresence(!!mcpConfirm);
  const pickerPresence = useModalPresence(!!pickerTarget);
  const cityPickerPresence = useModalPresence(!!cityPickerWidget);
  const renamePresence = useModalPresence(!!renamingTarget);

  const isModalActive = !!(
    folderPresence.active ||
    weatherPresence.active ||
    galleryPresence.active ||
    menuPresence.active ||
    settingsPresence.active ||
    onboardingPresence.active ||
    pickerPresence.active ||
    cityPickerPresence.active ||
    renamePresence.active ||
    initError
  );
  React.useLayoutEffect(() => {
    // In split two-window mode, OverlayApp manages setModalActive on the dedicated overlay window
    // so main NEVER leaves HWND_BOTTOM or steals focus.
    if (!hasOverlayWindow) {
      window.aura.setModalActive(isModalActive);
    }
  }, [isModalActive, hasOverlayWindow]);
  React.useLayoutEffect(() => {
    ws.drag(area.id, isDraggingFolder || !!directItemDrag || isReflowing);
  }, [isDraggingFolder, directItemDrag, isReflowing]);

  // Safety net: never leave drag_active stuck fullscreen if pointer release happens off-window.
  useEffect(() => {
    if (!isDraggingFolder) return;
    const clearDrag = () => setIsDraggingFolder(false);
    window.addEventListener('pointerup', clearDrag);
    window.addEventListener('pointercancel', clearDrag);
    window.addEventListener('blur', clearDrag);
    return () => {
      window.removeEventListener('pointerup', clearDrag);
      window.removeEventListener('pointercancel', clearDrag);
      window.removeEventListener('blur', clearDrag);
    };
  }, [isDraggingFolder]);

  const agentContext = useRef({ wallpaper, busy: isModalActive || isDraggingFolder });
  React.useLayoutEffect(() => {
    agentContext.current = { wallpaper, busy: isModalActive || isDraggingFolder };
  }, [wallpaper, isModalActive, isDraggingFolder]);
  useEffect(() => {
    if (!home || !hasOverlayWindow) return;
    return connectAgent(() => ({
      ...agentContext.current,
      state: latest.current!,
      commit: async next => {
        const before = latest.current!;
        flushSync(() => setFolders(next));
        try { await flush(); }
        catch (error) {
          if (latest.current?.folders === next) flushSync(() => setFolders(before.folders));
          throw error;
        }
      },
    }));
  }, [home, flush, hasOverlayWindow]);

  // Create new folder cleanly positioned without colliding
  const createFolder = useCallback(
    (cols: number, rows: number, anchor?: { x: number; y: number }) => {
      const id = crypto.randomUUID();
      const tempFolder: FolderWidget = {
        id,
        title: cols === 1 && rows === 1 ? '小文件夹' : '大文件夹',
        x: 0,
        y: 0,
        cols,
        rows,
        items: [],
      };
      const m = computeFolderMetrics(tempFolder, settings);
      const rawX = anchor
        ? anchor.x - m.width / 2
        : Math.round(wallpaper.workAreaWidth / 2 - m.width / 2 + (folders.length % 5) * 28);
      const rawY = anchor
        ? anchor.y - m.height / 2
        : Math.round(wallpaper.workAreaHeight * 0.32 + (folders.length % 4) * 28);
      const pos = clampFolderPosition(
        rawX,
        rawY,
        m.width,
        m.height + (settings.showFolderTitle ? 26 : 0),
        wallpaper.workAreaWidth,
        wallpaper.workAreaHeight,
        settings.snapToGrid,
        getDesktopGrid(settings)
      );
      const created: FolderWidget = { ...tempFolder, x: pos.x, y: pos.y };
      const resolved = resolveDesktopLayout(
        [...foldersRef.current, created],
        widgetsRef.current,
        settings,
        wallpaper,
        { anchor: { kind: 'folder', id }, mode: 'create', icons: iconsRef.current }
      );
      if (!resolved.ok) {
        setNotice('桌面空间不足，无法新建文件夹');
        return;
      }
      triggerReflowWindow();
      setFolders(resolved.folders);
      setWidgets(resolved.widgets);
      setIcons(resolved.icons);
      setSettingsOpen(false);
      setContextMenu(null);
      setRenamingRef(null);
    },
    [folders.length, settings, triggerReflowWindow, wallpaper]
  );

  const createFileCabinetWidget = useCallback(
    (anchor?: { x: number; y: number }, desktop = false, collection?: {title:string;items:FolderItem[]}) => {
      const id = crypto.randomUUID();
      const cabinetCount = widgetsRef.current.filter((w) => w.kind === 'file-cabinet').length;
      const temp: DesktopWidget = {
        id,
        kind: 'file-cabinet',
        x: 0,
        y: 0,
        cols: 3,
        rows: 3,
        config: {
          ...(desktop ? { mappedPath: DESKTOP, sort: 'modified' as const, descending: true } : {}),
          title: collection ? collection.title : desktop ? '桌面文件' : cabinetCount === 0 ? '文件柜' : `文件柜 ${cabinetCount + 1}`,
          layout: 'list',
          items: collection?.items ?? [],
        } satisfies FileCabinetConfig,
      };
      const m = computeWidgetMetrics(temp, settings);
      const rawX = anchor
        ? anchor.x - m.width / 2
        : Math.round(wallpaper.workAreaWidth * 0.5 - m.width / 2 + (cabinetCount % 4) * 28);
      const rawY = anchor
        ? anchor.y - m.height / 2
        : Math.round(wallpaper.workAreaHeight * 0.24 + (cabinetCount % 4) * 28);
      const pos = clampFolderPosition(
        rawX,
        rawY,
        m.width,
        m.height,
        wallpaper.workAreaWidth,
        wallpaper.workAreaHeight,
        settings.snapToGrid,
        getDesktopGrid(settings)
      );
      const created: DesktopWidget = { ...temp, x: pos.x, y: pos.y };
      const resolved = resolveDesktopLayout(
        foldersRef.current,
        [...widgetsRef.current, created],
        settings,
        wallpaper,
        { anchor: { kind: 'widget', id }, mode: 'create', icons: iconsRef.current }
      );
      if (!resolved.ok) {
        setNotice('桌面空间不足，无法新建文件柜');
        return;
      }
      triggerReflowWindow();
      setFolders(resolved.folders);
      setWidgets(resolved.widgets);
      setIcons(resolved.icons);
      setSettingsOpen(false);
      setContextMenu(null);
      setRenamingRef(null);
    },
    [settings, triggerReflowWindow, wallpaper]
  );

  const createWeatherClockWidget = useCallback(
    (anchor?: { x: number; y: number }) => {
      const id = crypto.randomUUID();
      const temp: DesktopWidget = {
        id,
        kind: 'weather-clock',
        x: 0,
        y: 0,
        cols: 4,
        rows: 2,
        config: { use24Hour: true, showSeconds: false, unit: 'C' },
      };
      const m = computeWidgetMetrics(temp, settings);
      const rawX = anchor
        ? anchor.x - m.width / 2
        : Math.round(wallpaper.workAreaWidth * 0.5 - m.width / 2);
      const rawY = anchor
        ? anchor.y - m.height / 2
        : Math.round(wallpaper.workAreaHeight * 0.12);
      const pos = clampFolderPosition(
        rawX,
        rawY,
        m.width,
        m.height,
        wallpaper.workAreaWidth,
        wallpaper.workAreaHeight,
        settings.snapToGrid,
        getDesktopGrid(settings)
      );
      const created: DesktopWidget = { ...temp, x: pos.x, y: pos.y };
      const resolved = resolveDesktopLayout(
        foldersRef.current,
        [...widgetsRef.current, created],
        settings,
        wallpaper,
        { anchor: { kind: 'widget', id }, mode: 'create', icons: iconsRef.current }
      );
      if (!resolved.ok) {
        setNotice('桌面空间不足，无法新建天气时钟');
        return;
      }
      triggerReflowWindow();
      setFolders(resolved.folders);
      setWidgets(resolved.widgets);
      setIcons(resolved.icons);
      setSettingsOpen(false);
      setContextMenu(null);
      setRenamingRef(null);
    },
    [settings, triggerReflowWindow, wallpaper]
  );

  // Always solve against committed positions so dragging back restores the
  // original neighbours, even after crossing several occupied cells.
  const solveMove = useCallback(({kind, id, x, y}: CardMove) => {
    const place = <T extends {id: string},>(card: T) => card.id === id ? {...card, x, y} : card;
    return resolveDesktopLayout(
      kind === 'folder' ? folders.map(place) : folders,
      kind === 'widget' ? widgets.map(place) : widgets,
      settings, wallpaper, {anchor: {kind, id}, mode: 'move', icons}
    );
  }, [folders, widgets, icons, settings, wallpaper]);

  const [moveTarget, setMoveTarget] = useState<CardMove | null>(null);
  const pendingMove = useRef<CardMove | null>(null);
  const moveFrame = useRef<number | null>(null);
  const previewMove = useCallback((target: CardMove | null) => {
    const last = pendingMove.current;
    if (!target) {
      if (moveFrame.current != null) cancelAnimationFrame(moveFrame.current);
      moveFrame.current = null;
      pendingMove.current = null;
      if (last) setMoveTarget(null);
      return;
    }
    if (last && last.id === target.id && last.kind === target.kind &&
        last.x === target.x && last.y === target.y) return;
    pendingMove.current = target;
    if (moveFrame.current == null) {
      moveFrame.current = requestAnimationFrame(() => {
        moveFrame.current = null;
        setMoveTarget(pendingMove.current);
      });
    }
  }, []);
  React.useLayoutEffect(() => {
    if (!isDraggingFolder) previewMove(null);
  }, [isDraggingFolder, previewMove]);
  React.useLayoutEffect(() => () => {
    if (moveFrame.current != null) cancelAnimationFrame(moveFrame.current);
  }, []);

  const previewLayout = React.useMemo(() => {
    if (!moveTarget || !isDraggingFolder) return layout;
    const result = solveMove(moveTarget);
    if (!result.ok || !result.moved) return layout;
    // The moving card stays attached to the pointer via its motion values.
    return {
      folders: result.folders.map((f, i) => moveTarget.kind === 'folder' && f.id === moveTarget.id ? folders[i] : f),
      widgets: result.widgets.map((w, i) => moveTarget.kind === 'widget' && w.id === moveTarget.id ? widgets[i] : w),
      icons: result.icons,
    };
  }, [moveTarget, isDraggingFolder, solveMove, layout, folders, widgets]);

  const commitMove = useCallback((target: CardMove) => {
    const resolved = solveMove(target);
    if (!resolved.ok) return;
    triggerReflowWindow();
    setFolders(resolved.folders);
    setWidgets(resolved.widgets);
    setIcons(resolved.icons);
  }, [solveMove, triggerReflowWindow, setFolders, setWidgets, setIcons]);
  const handleMoveWidget = useCallback((id: string, x: number, y: number) =>
    commitMove({kind: 'widget', id, x, y}), [commitMove]);
  const handleMoveFolder = useCallback((id: string, x: number, y: number) =>
    commitMove({kind: 'folder', id, x, y}), [commitMove]);

  const createStyledWidget = useCallback(
    (
      kind: WidgetKind,
      styleId: string,
      cols: number,
      rows: number,
      anchor?: { x: number; y: number }
    ) => {
      const id = crypto.randomUUID();
      const def = getWidgetDefinition(kind);
      const existingCount = widgetsRef.current.filter((w) => w.kind === kind).length;
      const temp: DesktopWidget = {
        id,
        kind,
        x: 0,
        y: 0,
        cols,
        rows,
        config: kind === 'file-cabinet' && styleId.startsWith('desktop:')
          ? { title: '桌面文件', layout: styleId.slice(8) as FileCabinetConfig['layout'], mappedPath: DESKTOP,
              sort: 'modified', descending: true, items: [] }
          : def.createDefaultConfig(styleId, existingCount),
      };
      const m = computeWidgetMetrics(temp, settings);
      const rawX = anchor
        ? anchor.x - m.width / 2
        : Math.round(wallpaper.workAreaWidth * 0.5 - m.width / 2 + (existingCount % 4) * 28);
      const rawY = anchor
        ? anchor.y - m.height / 2
        : Math.round(
            wallpaper.workAreaHeight * (kind === 'weather-clock' ? 0.12 : 0.24) +
              (existingCount % 4) * 28
          );
      const pos = clampFolderPosition(
        rawX,
        rawY,
        m.width,
        m.height,
        wallpaper.workAreaWidth,
        wallpaper.workAreaHeight,
        settings.snapToGrid,
        getDesktopGrid(settings)
      );
      const created: DesktopWidget = { ...temp, x: pos.x, y: pos.y };
      const resolved = resolveDesktopLayout(
        foldersRef.current,
        [...widgetsRef.current, created],
        settings,
        wallpaper,
        { anchor: { kind: 'widget', id }, mode: 'create', icons: iconsRef.current }
      );
      if (!resolved.ok) {
        setNotice(`桌面空间不足，无法新建${def.name}`);
        return;
      }
      triggerReflowWindow();
      setFolders(resolved.folders);
      setWidgets(resolved.widgets);
      setIcons(resolved.icons);
      setSettingsOpen(false);
      setContextMenu(null);
      setRenamingRef(null);
    },
    [settings, triggerReflowWindow, wallpaper]
  );

  const createCustomWidget = useCallback(
    (
      customWidgetId: string,
      styleId: string,
      cols: number,
      rows: number,
      anchor?: { x: number; y: number }
    ) => {
      const id = crypto.randomUUID();
      const entry = getExtensionsSnapshot().widgets.find((w) => w.id === customWidgetId);
      const existingCount = widgetsRef.current.filter((w) => w.kind === 'custom').length;
      const temp: DesktopWidget = {
        id,
        kind: 'custom',
        x: 0,
        y: 0,
        cols,
        rows,
        config: {
          widgetId: customWidgetId,
          style: styleId || entry?.manifest.styles?.[0]?.id || 'default',
          settings: { ...(entry?.manifest.defaultConfig || {}) },
        } satisfies CustomWidgetConfig,
      };
      const m = computeWidgetMetrics(temp, settings);
      const rawX = anchor
        ? anchor.x - m.width / 2
        : Math.round(wallpaper.workAreaWidth * 0.5 - m.width / 2 + (existingCount % 4) * 28);
      const rawY = anchor
        ? anchor.y - m.height / 2
        : Math.round(wallpaper.workAreaHeight * 0.24 + (existingCount % 4) * 28);
      const pos = clampFolderPosition(
        rawX,
        rawY,
        m.width,
        m.height,
        wallpaper.workAreaWidth,
        wallpaper.workAreaHeight,
        settings.snapToGrid,
        getDesktopGrid(settings)
      );
      const created: DesktopWidget = { ...temp, x: pos.x, y: pos.y };
      const resolved = resolveDesktopLayout(
        foldersRef.current,
        [...widgetsRef.current, created],
        settings,
        wallpaper,
        { anchor: { kind: 'widget', id }, mode: 'create', icons: iconsRef.current }
      );
      if (!resolved.ok) {
        setNotice(`桌面空间不足，无法添加${entry?.manifest.name ?? '自定义小组件'}`);
        return;
      }
      triggerReflowWindow();
      setFolders(resolved.folders);
      setWidgets(resolved.widgets);
      setIcons(resolved.icons);
      setSettingsOpen(false);
      setContextMenu(null);
      setRenamingRef(null);
    },
    [settings, triggerReflowWindow, wallpaper]
  );

  const handleUpdateCustomWidgetConfig = useCallback(
    (widgetId: string, nextSettings: Record<string, unknown>) => {
      setWidgets((prev) =>
        prev.map((w) => {
          if (w.id !== widgetId || w.kind !== 'custom') return w;
          const prevCfg = (w.config as CustomWidgetConfig | undefined) ?? {
            widgetId: '',
            style: 'default',
          };
          return { ...w, config: { ...prevCfg, settings: nextSettings } };
        })
      );
    },
    []
  );

  const handleSwitchWidgetStyle = useCallback(
    (widgetId: string, styleId: string, cols: number, rows: number) => {
      const target = widgetsRef.current.find((w) => w.id === widgetId);
      if (!target) return;

      const patchWidget = (w: DesktopWidget, nextCols: number, nextRows: number): DesktopWidget => {
        if (w.id !== widgetId) return w;
        if (w.kind === 'custom') {
          const prevCfg = (w.config as CustomWidgetConfig | undefined) ?? {
            widgetId: '',
            style: 'default',
          };
          return {
            ...w,
            cols: nextCols,
            rows: nextRows,
            config: { ...prevCfg, style: styleId },
          };
        }
        if (w.kind !== 'weather-clock' && w.kind !== 'file-cabinet') {
          return { ...w, cols: nextCols, rows: nextRows, config: { ...w.config as UtilityConfig, style: styleId } };
        }
        if (w.kind === 'file-cabinet') {
          const cab = getCabinetConfig(w);
          return {
            ...w,
            cols: nextCols,
            rows: nextRows,
            config: { ...cab, layout: styleId as FileCabinetConfig['layout'] },
          };
        }
        return {
          ...w,
          cols: nextCols,
          rows: nextRows,
          config: {
            ...(w.config as WeatherClockConfig | undefined),
            style: resolveWeatherClockStyleId(styleId),
          },
        };
      };

      const candidateWidgets = widgetsRef.current.map((w) => patchWidget(w, cols, rows));
      const resolved = resolveDesktopLayout(
        foldersRef.current,
        candidateWidgets,
        settings,
        wallpaper,
        { anchor: { kind: 'widget', id: widgetId }, mode: 'resize', icons: iconsRef.current }
      );
      if (!resolved.ok) {
        if (target.kind !== 'weather-clock' && target.kind !== 'file-cabinet') {
          setNotice('桌面空间不足，请选择较小的尺寸');
          return;
        }
        // Fallback: keep current grid size if the desktop is too crowded for the new size
        setWidgets((prev) => prev.map((w) => patchWidget(w, target.cols, target.rows)));
        setNotice('已切换样式（桌面空间不足，保持原尺寸）');
        return;
      }
      triggerReflowWindow();
      setFolders(resolved.folders);
      setWidgets(resolved.widgets);
      setIcons(resolved.icons);
    },
    [settings, triggerReflowWindow, wallpaper]
  );

  const handleResizeWidget = useCallback(
    (widgetId: string, cols: number, rows: number, pos?: { x: number; y: number }) => {
      const candidateWidgets = widgetsRef.current.map((w) =>
        w.id === widgetId ? { ...w, ...pos, cols, rows } : w
      );
      const resolved = resolveDesktopLayout(
        foldersRef.current,
        candidateWidgets,
        settings,
        wallpaper,
        { anchor: { kind: 'widget', id: widgetId }, mode: 'resize', icons: iconsRef.current }
      );
      if (!resolved.ok) {
        setNotice('桌面空间不足，无法调整为该尺寸');
        return;
      }
      triggerReflowWindow();
      setFolders(resolved.folders);
      setWidgets(resolved.widgets);
      setIcons(resolved.icons);
    },
    [settings, triggerReflowWindow, wallpaper]
  );

  const handleUpdateWidgetConfig = useCallback(
    (widgetId: string, patch: Partial<WeatherClockConfig>) => {
      setWidgets((prev) =>
        prev.map((w) =>
          w.id === widgetId
            ? { ...w, config: { ...(w.config as WeatherClockConfig | undefined), ...patch } }
            : w
        )
      );
    },
    []
  );

  const updateUtility = useCallback((id: string, patch: Partial<UtilityConfig>) => {
    setWidgets(prev => prev.map(w => w.id === id && (w.kind === 'memo' || w.kind === 'todo' || w.kind === 'controls' || w.kind === 'mail')
      ? { ...w, config: { ...w.config as UtilityConfig, ...patch } } : w));
  }, [setWidgets]);

  const handleUpdateCabinetConfig = useCallback(
    (widgetId: string, patch: Partial<FileCabinetConfig>) => {
      setWidgets((prev) =>
        prev.map((w) => {
          if (w.id !== widgetId || w.kind !== 'file-cabinet') return w;
          return { ...w, config: { ...getCabinetConfig(w), ...patch } };
        })
      );
    },
    []
  );

  const mapCabinet = useCallback(async (id: string) => {
    try {
      const mappedPath = await window.aura.pickMapping();
      if (mappedPath) handleUpdateCabinetConfig(id, buildMappedCabinetPatch(mappedPath));
    } catch {
      setNotice('无法打开文件夹选择器');
    }
  }, [handleUpdateCabinetConfig]);

  const addCabinetItems = useCallback((widgetId: string, items: FolderItem[]) => {
    if (!items.length) return;
    setWidgets((prev) =>
      prev.map((w) => {
        if (w.id !== widgetId || w.kind !== 'file-cabinet') return w;
        const cfg = getCabinetConfig(w);
        if (cfg.mappedPath) return w;
        const known = new Set(cfg.items.map((i) => i.targetPath.toLowerCase()));
        const fresh = items.filter((i) => {
          const key = i.targetPath.toLowerCase();
          if (known.has(key)) return false;
          known.add(key);
          return true;
        });
        if (!fresh.length) return w;
        return { ...w, config: { ...cfg, items: [...cfg.items, ...fresh] } };
      })
    );
  }, []);

  const handleAddCabinetPaths = useCallback(
    async (widgetId: string, paths: string[]) => {
      try {
        const items = await window.aura.importPaths(paths);
        addCabinetItems(widgetId, items);
        if (items.length < paths.length) setNotice('部分文件无法读取，请检查路径');
      } catch {
        setNotice('导入失败，请检查文件是否可访问');
      }
    },
    [addCabinetItems]
  );

  const handlePickCabinetFiles = useCallback(
    async (widgetId: string) => {
      try {
        addCabinetItems(widgetId, await window.aura.pickFiles());
      } catch {
        setNotice('无法打开文件选择器');
      }
    },
    [addCabinetItems]
  );

  const handlePickCabinetFolders = useCallback(
    async (widgetId: string) => {
      try {
        addCabinetItems(widgetId, await window.aura.pickFolders());
      } catch {
        setNotice('无法打开文件夹选择器');
      }
    },
    [addCabinetItems]
  );

  const handleRemoveCabinetItem = useCallback((widgetId: string, itemId: string) => {
    setWidgets((prev) =>
      prev.map((w) => {
        if (w.id !== widgetId || w.kind !== 'file-cabinet') return w;
        const cfg = getCabinetConfig(w);
        return { ...w, config: { ...cfg, items: cfg.items.filter((i) => i.id !== itemId) } };
      })
    );
    setNotice('已移出引用（原文件保留）');
  }, []);

  const handleReorderCabinetItems = useCallback(
    (widgetId: string, fromIdx: number, toIdx: number) => {
      setWidgets((prev) =>
        prev.map((w) => {
          if (w.id !== widgetId || w.kind !== 'file-cabinet') return w;
          const cfg = getCabinetConfig(w);
          const next = [...cfg.items];
          const [moved] = next.splice(fromIdx, 1);
          if (!moved) return w;
          next.splice(toIdx, 0, moved);
          return { ...w, config: { ...cfg, items: next } };
        })
      );
    },
    []
  );

  const handleDeleteWidget = useCallback(
    (widgetId: string) => {
      if (cityPickerWidgetId === widgetId) setCityPickerWidgetId(null);
      if (expandedWeatherId === widgetId) {
        setExpandedWeatherId(null);
        setHiddenWeatherId(null);
        setWeatherExpandOrigin(null);
      }
      if (widgetGalleryTarget?.mode === 'switch' && widgetGalleryTarget.widgetId === widgetId) {
        setWidgetGalleryTarget(null);
      }
      if (pickerRef?.kind === 'cabinet' && pickerRef.id === widgetId) setPickerRef(null);
      if (renamingRef?.kind === 'cabinet' && renamingRef.id === widgetId) setRenamingRef(null);
      const target = widgets.find((w) => w.id === widgetId);
      setWidgets((prev) => prev.filter((w) => w.id !== widgetId));
      if (target?.kind === 'file-cabinet' && getCabinetConfig(target).items.length > 0) {
        setNotice('已移除文件柜（原文件保留）');
      }
    },
    [cityPickerWidgetId, expandedWeatherId, widgetGalleryTarget, pickerRef, renamingRef, widgets]
  );

  // Listen to System Tray & Native Windows Context Menu actions
  useEffect(() => {
    if (!loaded) return;
    const run = (action: string, payload?: unknown) => {
      const pos =
        payload && typeof payload === 'object' && 'x' in (payload as Record<string, unknown>)
          ? (payload as { x: number; y: number })
          : undefined;
      if (action === 'new-large') {
        createFolder(2, 2, pos);
      } else if (action === 'new-small') {
        createFolder(1, 1, pos);
      } else if (action === 'new-desktop-icon') {
        setExpandedFolderId(null);
        setContextMenu(null);
        setSettingsOpen(false);
        setPickerRef({ kind: 'desktop-icons', id: 'desktop-icons' });
      } else if (action === 'new-desktop-files') {
        createFileCabinetWidget(pos, true);
      } else if (action === 'new-file-cabinet') {
        createFileCabinetWidget(pos);
      } else if (action === 'new-weather-clock') {
        createWeatherClockWidget(pos);
      } else if (action === 'open-widget-gallery') {
        setContextMenu(null);
        setSettingsOpen(false);
        setWidgetGalleryTarget({ mode: 'create', kind: 'weather-clock' });
      } else if (action === 'new-control-center') {
        createStyledWidget('controls', 'panel', 4, 2, pos);
      } else if (action === 'open-guide') {
        setContextMenu(null);setSettingsOpen(false);setExpandedFolderId(null);setExpandedWeatherId(null);
        setOnboardingOpen(true);
      } else if (action === 'new-calendar') {
        createStyledWidget('calendar','month',3,3,pos);
      } else if (action === 'new-todo') {
        createStyledWidget('todo','check',3,3,pos);
      } else if (action === 'new-memo') {
        createStyledWidget('memo','paper',3,3,pos);
      } else if (action === 'new-mail') {
        createStyledWidget('mail', 'inbox', 4, 3, pos);
      } else if (action === 'open-inbox' || action === 'open-files' || action === 'open-settings' || action === 'open-search' || action === 'open-layouts') {
        setHiddenFolderId(null);
        setExpandedFolderId(null);
        setExpandedWeatherId(null);
        setHiddenWeatherId(null);
        setWeatherExpandOrigin(null);
        setWidgetGalleryTarget(null);
        setContextMenu(null);
        setPickerRef(null);
        setCityPickerWidgetId(null);
        setRenamingRef(null);
        setSettingsOpen(true, action === 'open-settings' ? undefined : action.slice(5) as import('./types').DesktopTool);
      } else if (action === 'set-expand-mode' && (payload === 'hyperos' || payload === 'bubble')) {
        updateSettings({ expandMode: payload });
      } else if (
        action === 'set-material' &&
        (payload === 'liquid' ||
          payload === 'clear' ||
          payload === 'frost' ||
          payload === 'google' ||
          payload === 'aurora' ||
          payload === 'ceramic')
      ) {
        updateSettings({ material: payload });
      }
    };
    ws.trays.set(area.id, run);
    const openTool = (e: Event) => {
      const { id, tool } = (e as CustomEvent).detail;
      if (widgetsRef.current.some(w => w.id === id)) run('open-' + tool);
    };
    window.addEventListener('aura-tool', openTool);
    return () => { ws.trays.delete(area.id); window.removeEventListener('aura-tool', openTool); };
  }, [loaded, createFolder, createFileCabinetWidget, createWeatherClockWidget, createStyledWidget, updateSettings]);
  const started = useRef(false);
  useEffect(() => {
    if (!home || !hasOverlayWindow || started.current) return;
    started.current = true;
    void invoke<{action: string; payload: {x:number; y:number}} | null>('startup_action')
      .then(event => {
        if (event) ws.tray(event.action, event.payload);
      });
  }, [loaded, createFolder, createFileCabinetWidget, createWeatherClockWidget]);

  // Folder operations
  const handleResizeFolder = useCallback(
    (folderId: string, cols: number, rows: number, pos?: { x: number; y: number }) => {
      const candidateFolders = foldersRef.current.map((f) =>
        f.id === folderId ? { ...f, ...pos, cols, rows } : f
      );
      const resolved = resolveDesktopLayout(
        candidateFolders,
        widgetsRef.current,
        settings,
        wallpaper,
        { anchor: { kind: 'folder', id: folderId }, mode: 'resize', icons: iconsRef.current }
      );
      if (!resolved.ok) {
        setNotice('桌面空间不足，无法调整为该尺寸');
        return;
      }
      triggerReflowWindow();
      setFolders(resolved.folders);
      setWidgets(resolved.widgets);
      setIcons(resolved.icons);
    },
    [settings, triggerReflowWindow, wallpaper]
  );

  const handleRenameFolder = useCallback(
    (folderId: string, title: string) => {
      updateFolders((prev) =>
        prev.map((f) => (f.id === folderId ? { ...f, title } : f))
      );
    },
    [updateFolders]
  );

  const handleToggleFolderItemLabels = useCallback(
    (folderId: string) => {
      updateFolders((prev) =>
        prev.map((f) =>
          f.id === folderId ? { ...f, showItemLabels: !f.showItemLabels } : f
        )
      );
    },
    [updateFolders]
  );

  const handleSetFolderSortMode = useCallback(
    (folderId: string, mode: FolderSortMode) => {
      updateFolders((prev) =>
        prev.map((f) => (f.id === folderId ? setFolderSortMode(f, mode) : f))
      );
    },
    [updateFolders]
  );

  const handleToggleFolderSortMode = useCallback(
    (folderId: string) => {
      updateFolders((prev) =>
        prev.map((f) =>
          f.id === folderId
            ? setFolderSortMode(f, f.sortMode === 'smart' ? 'manual' : 'smart')
            : f
        )
      );
    },
    [updateFolders]
  );

  const handleToggleItemPin = useCallback(
    (folderId: string, itemId: string) => {
      updateFolders((prev) =>
        prev.map((f) => (f.id === folderId ? toggleFolderItemPin(f, itemId) : f))
      );
    },
    [updateFolders]
  );

  const handleDeleteFolder = useCallback(
    (folderId: string) => {
      if (expandedFolderId === folderId) {
        setExpandedFolderId(null);
        setExpandOrigin(null);
      }
      updateFolders((prev) => prev.filter((f) => f.id !== folderId));
    },
    [expandedFolderId, updateFolders]
  );

  const addItems = useCallback((id: string, items: FolderItem[]) => {
    if (!items.length) return;
    setFolders((prev) =>
      prev.map((f) => {
        if (f.id !== id) return f;
        const known = new Set(f.items.map((i) => i.targetPath.toLowerCase()));
        const fresh = items.filter((i) => {
          const key = i.targetPath.toLowerCase();
          if (known.has(key)) return false;
          known.add(key);
          return true;
        });
        if (!fresh.length) return f;
        const combined = [...f.items, ...fresh];
        return {
          ...f,
          items: f.sortMode === 'smart' ? sortFolderItemsSmart(combined) : combined,
        };
      })
    );
  }, []);

  const addDesktopIcons = useCallback(
    (items: FolderItem[], anchor?: { x: number; y: number }) => {
      if (!items.length) return;
      const im = computeDesktopIconMetrics(settings);
      const grid = getDesktopGrid(settings);
      let nextFolders = foldersRef.current;
      let nextWidgets = widgetsRef.current;
      let nextIcons = [...iconsRef.current];
      const known = new Set(nextIcons.map((ic) => ic.item.targetPath.toLowerCase()));
      let addedCount = 0;

      for (const rawItem of items) {
        const key = rawItem.targetPath.toLowerCase();
        if (known.has(key)) continue;
        known.add(key);

        const iconId = crypto.randomUUID();
        const rawX = anchor
          ? anchor.x + addedCount * grid.stepX
          : Math.round(wallpaper.workAreaWidth * 0.16 + (nextIcons.length % 6) * grid.stepX);
        const rawY = anchor
          ? anchor.y
          : Math.round(wallpaper.workAreaHeight * 0.18 + Math.floor(nextIcons.length / 6) * grid.stepY);
        const pos = clampFolderPosition(
          rawX,
          rawY,
          im.width,
          im.height,
          wallpaper.workAreaWidth,
          wallpaper.workAreaHeight,
          settings.snapToGrid,
          grid
        );
        const cleanItem: FolderItem = { ...rawItem, pinned: false };
        const candidate: DesktopIcon = { id: iconId, x: pos.x, y: pos.y, item: cleanItem };
        const resolved = resolveDesktopLayout(
          nextFolders,
          nextWidgets,
          settings,
          wallpaper,
          { anchor: { kind: 'icon', id: iconId }, mode: 'create', icons: [...nextIcons, candidate] }
        );
        if (!resolved.ok) {
          setNotice('桌面空间不足，部分独立图标未添加');
          break;
        }
        nextFolders = resolved.folders;
        nextWidgets = resolved.widgets;
        nextIcons = resolved.icons;
        addedCount += 1;
      }

      if (addedCount > 0) {
        triggerReflowWindow();
        setFolders(nextFolders);
        setWidgets(nextWidgets);
        setIcons(nextIcons);
      }
    },
    [settings, triggerReflowWindow, wallpaper]
  );

  const handleAddDesktopIconPaths = useCallback(
    async (paths: string[]) => {
      try {
        const items = await window.aura.importPaths(paths);
        addDesktopIcons(items);
        if (items.length < paths.length) setNotice('部分文件无法读取，请检查路径');
      } catch {
        setNotice('导入失败，请检查文件是否可访问');
      }
    },
    [addDesktopIcons]
  );

  const handlePickDesktopIconFiles = useCallback(async () => {
    try {
      const items = await window.aura.pickFiles();
      addDesktopIcons(items);
    } catch {
      setNotice('无法打开文件选择器');
    }
  }, [addDesktopIcons]);

  const handleAddPaths = useCallback(async (id: string, paths: string[]) => {
    try {
      const items = await window.aura.importPaths(paths);
      addItems(id, items);
      if (items.length < paths.length) setNotice('部分文件无法读取，请检查路径');
    } catch { setNotice('导入失败，请检查文件是否可访问'); }
  }, [addItems]);
  const handlePickLocalFiles = useCallback(async (id: string) => {
    try { addItems(id, await window.aura.pickFiles()); }
    catch { setNotice('无法打开文件选择器'); }
  }, [addItems]);
  const handlePickLocalFolders = useCallback(async (id: string) => {
    try { addItems(id, await window.aura.pickFolders()); }
    catch { setNotice('无法打开文件夹选择器'); }
  }, [addItems]);

  const handleMergeItemsIntoFolder = useCallback(
    (
      firstItem: FolderItem,
      secondItem: FolderItem,
      x: number,
      y: number,
      nextBaseFolders: FolderWidget[],
      nextBaseIcons: DesktopIcon[]
    ) => {
      const id = crypto.randomUUID();
      const deduped: FolderItem[] = [{ ...firstItem, pinned: false }];
      if (secondItem.targetPath.toLowerCase() !== firstItem.targetPath.toLowerCase()) {
        deduped.push({ ...secondItem, pinned: false });
      }
      const tempFolder: FolderWidget = {
        id,
        title: '新建文件夹',
        x,
        y,
        cols: 2,
        rows: 2,
        items: deduped,
      };
      const m = computeFolderMetrics(tempFolder, settings);
      const pos = clampFolderPosition(
        x,
        y,
        m.width,
        m.height + (settings.showFolderTitle ? 26 : 0),
        wallpaper.workAreaWidth,
        wallpaper.workAreaHeight,
        settings.snapToGrid,
        getDesktopGrid(settings)
      );
      const created: FolderWidget = { ...tempFolder, x: pos.x, y: pos.y };
      const resolved = resolveDesktopLayout(
        [...nextBaseFolders, created],
        widgetsRef.current,
        settings,
        wallpaper,
        { anchor: { kind: 'folder', id }, mode: 'move', icons: nextBaseIcons }
      );
      if (!resolved.ok) {
        setNotice('桌面空间不足，无法合并创建文件夹');
        return false;
      }
      triggerReflowWindow();
      setFolders(resolved.folders);
      setWidgets(resolved.widgets);
      setIcons(resolved.icons);
      return true;
    },
    [settings, triggerReflowWindow, wallpaper]
  );

  const handleExtractFolderItemToDesktop = useCallback(
    (sourceFolderId: string, item: FolderItem, dropX?: number, dropY?: number) => {
      const sourceFolder = foldersRef.current.find((f) => f.id === sourceFolderId);
      const nextFolders = foldersRef.current.map((f) =>
        f.id === sourceFolderId ? { ...f, items: f.items.filter((i) => i.id !== item.id) } : f
      );
      const im = computeDesktopIconMetrics(settings);
      const grid = getDesktopGrid(settings);
      const prefX =
        dropX ??
        (sourceFolder
          ? sourceFolder.x + computeFolderMetrics(sourceFolder, settings).width + 16
          : Math.round(wallpaper.workAreaWidth * 0.3));
      const prefY = dropY ?? (sourceFolder ? sourceFolder.y : Math.round(wallpaper.workAreaHeight * 0.3));
      const clamped = clampFolderPosition(
        prefX,
        prefY,
        im.width,
        im.height,
        wallpaper.workAreaWidth,
        wallpaper.workAreaHeight,
        settings.snapToGrid,
        grid
      );

      // Deduplicate against existing standalone icons
      const existing = iconsRef.current.find(
        (ic) => ic.item.targetPath.toLowerCase() === item.targetPath.toLowerCase()
      );
      if (existing) {
        const movedIcons = iconsRef.current.map((ic) =>
          ic.id === existing.id ? { ...ic, x: clamped.x, y: clamped.y } : ic
        );
        const resolved = resolveDesktopLayout(nextFolders, widgetsRef.current, settings, wallpaper, {
          anchor: { kind: 'icon', id: existing.id },
          mode: 'move',
          icons: movedIcons,
        });
        triggerReflowWindow();
        setFolders(resolved.ok ? resolved.folders : nextFolders);
        setWidgets(resolved.ok ? resolved.widgets : widgetsRef.current);
        setIcons(resolved.ok ? resolved.icons : movedIcons);
        return;
      }

      const iconId = crypto.randomUUID();
      const created: DesktopIcon = {
        id: iconId,
        x: clamped.x,
        y: clamped.y,
        item: { ...item, pinned: false },
      };
      const resolved = resolveDesktopLayout(nextFolders, widgetsRef.current, settings, wallpaper, {
        anchor: { kind: 'icon', id: iconId },
        mode: 'create',
        icons: [...iconsRef.current, created],
      });
      if (!resolved.ok) {
        setNotice('桌面空间不足，无法移出到桌面');
        return;
      }
      triggerReflowWindow();
      setFolders(resolved.folders);
      setWidgets(resolved.widgets);
      setIcons(resolved.icons);
    },
    [settings, triggerReflowWindow, wallpaper]
  );

  const handleDropFolderItemOutside = useCallback(
    (
      sourceFolderId: string,
      item: FolderItem,
      target: DropHit | null,
      dropX: number,
      dropY: number
    ) => {
      if (expandedFolderId === sourceFolderId) {
        setExpandedFolderId(null);
        setExpandOrigin(null);
      }
      if (target?.kind === 'folder' && target.id === sourceFolderId) return;
      if (target?.kind === 'folder') {
        setFolders((prev) =>
          prev.map((f) => {
            if (f.id === sourceFolderId) {
              return { ...f, items: f.items.filter((i) => i.id !== item.id) };
            }
            if (f.id === target.id) {
              const exists = f.items.some(
                (i) => i.targetPath.toLowerCase() === item.targetPath.toLowerCase()
              );
              if (exists) return f;
              const combined = [...f.items, { ...item, pinned: false }];
              return {
                ...f,
                items: f.sortMode === 'smart' ? sortFolderItemsSmart(combined) : combined,
              };
            }
            return f;
          })
        );
        return;
      }
      if (target?.kind === 'cabinet') {
        setFolders((prev) =>
          prev.map((f) =>
            f.id === sourceFolderId ? { ...f, items: f.items.filter((i) => i.id !== item.id) } : f
          )
        );
        addCabinetItems(target.id, [{ ...item, pinned: false }]);
        return;
      }
      if (target?.kind === 'icon') {
        const targetIcon = iconsRef.current.find((ic) => ic.id === target.id);
        if (targetIcon) {
          const nextBaseFolders = foldersRef.current.map((f) =>
            f.id === sourceFolderId ? { ...f, items: f.items.filter((i) => i.id !== item.id) } : f
          );
          const nextBaseIcons = iconsRef.current.filter((ic) => ic.id !== targetIcon.id);
          handleMergeItemsIntoFolder(
            targetIcon.item,
            item,
            targetIcon.x,
            targetIcon.y,
            nextBaseFolders,
            nextBaseIcons
          );
          return;
        }
      }
      handleExtractFolderItemToDesktop(sourceFolderId, item, dropX, dropY);
    },
    [
      addCabinetItems,
      expandedFolderId,
      handleExtractFolderItemToDesktop,
      handleMergeItemsIntoFolder,
    ]
  );

  const handleDesktopIconDragHover = useCallback(
    (iconId: string, clientX: number, clientY: number) => {
      const hit = findDropTarget(
        foldersRef.current,
        widgetsRef.current,
        settings,
        clientX,
        clientY,
        iconsRef.current,
        { kind: 'icon', id: iconId }
      );
      setHoverDropHit(hit ?? null);
      return !!hit;
    },
    [settings]
  );

  const handleDropDesktopIcon = useCallback(
    (iconId: string, clampedX: number, clampedY: number, clientX: number, clientY: number) => {
      setHoverDropHit(null);
      const dragged = iconsRef.current.find((ic) => ic.id === iconId);
      if (!dragged) return;
      const hit = findDropTarget(
        foldersRef.current,
        widgetsRef.current,
        settings,
        clientX,
        clientY,
        iconsRef.current,
        { kind: 'icon', id: iconId }
      );
      if (hit?.kind === 'folder') {
        setIcons((prev) => prev.filter((ic) => ic.id !== iconId));
        addItems(hit.id, [{ ...dragged.item, pinned: false }]);
        return;
      }
      if (hit?.kind === 'cabinet') {
        setIcons((prev) => prev.filter((ic) => ic.id !== iconId));
        addCabinetItems(hit.id, [{ ...dragged.item, pinned: false }]);
        return;
      }
      if (hit?.kind === 'icon') {
        const targetIcon = iconsRef.current.find((ic) => ic.id === hit.id);
        if (targetIcon) {
          const remaining = iconsRef.current.filter(
            (ic) => ic.id !== iconId && ic.id !== targetIcon.id
          );
          handleMergeItemsIntoFolder(
            targetIcon.item,
            dragged.item,
            targetIcon.x,
            targetIcon.y,
            foldersRef.current,
            remaining
          );
          return;
        }
      }
      const nextIcons = iconsRef.current.map((ic) =>
        ic.id === iconId ? { ...ic, x: clampedX, y: clampedY } : ic
      );
      const resolved = resolveDesktopLayout(
        foldersRef.current,
        widgetsRef.current,
        settings,
        wallpaper,
        { anchor: { kind: 'icon', id: iconId }, mode: 'move', icons: nextIcons }
      );
      if (!resolved.ok) return;
      triggerReflowWindow();
      setFolders(resolved.folders);
      setWidgets(resolved.widgets);
      setIcons(resolved.icons);
    },
    [
      addCabinetItems,
      addItems,
      handleMergeItemsIntoFolder,
      settings,
      triggerReflowWindow,
      wallpaper,
    ]
  );

  const handleRenameDesktopIcon = useCallback((iconId: string, name: string) => {
    setIcons((prev) =>
      prev.map((ic) => (ic.id === iconId ? { ...ic, item: { ...ic.item, name } } : ic))
    );
  }, []);

  const handleRemoveDesktopIcon = useCallback(
    (iconId: string) => {
      if (renamingRef?.kind === 'icon' && renamingRef.id === iconId) setRenamingRef(null);
      setIcons((prev) => prev.filter((ic) => ic.id !== iconId));
      setNotice('已移出桌面（原文件保留）');
    },
    [renamingRef]
  );

  const handleFolderizeDesktopIcon = useCallback(
    (iconId: string) => {
      const target = iconsRef.current.find((ic) => ic.id === iconId);
      if (!target) return;
      const remaining = iconsRef.current.filter((ic) => ic.id !== iconId);
      handleMergeItemsIntoFolder(
        target.item,
        target.item,
        target.x,
        target.y,
        foldersRef.current,
        remaining
      );
    },
    [handleMergeItemsIntoFolder]
  );

  // Direct long-press single-icon drag directly from a collapsed FolderCard on desktop
  useEffect(() => {
    if (!directItemDrag) return;
    const onMove = (e: PointerEvent) => {
      if (!(e.buttons & 1)) {
        setDirectItemDrag(null);
        setHoverDropHit(null);
        return;
      }
      setDirectItemDrag((prev) => (prev ? { ...prev, x: screen.point(e).x, y: screen.point(e).y } : null));
      const hit = findDropTarget(
        foldersRef.current,
        widgetsRef.current,
        settings,
        screen.point(e).x,
        screen.point(e).y,
        iconsRef.current,
        { kind: 'folder', id: directItemDrag.folderId }
      );
      setHoverDropHit(hit ?? null);
    };
    const onUp = (e: PointerEvent) => {
      const hit = findDropTarget(
        foldersRef.current,
        widgetsRef.current,
        settings,
        screen.point(e).x,
        screen.point(e).y,
        iconsRef.current,
        { kind: 'folder', id: directItemDrag.folderId }
      );
      const im = computeDesktopIconMetrics(settings);
      const pos = clampFolderPosition(
        screen.point(e).x - im.width / 2,
        screen.point(e).y - im.iconBoxSize / 2,
        im.width,
        im.height,
        wallpaper.workAreaWidth,
        wallpaper.workAreaHeight,
        settings.snapToGrid,
        getDesktopGrid(settings)
      );
      const srcFolder = foldersRef.current.find((f) => f.id === directItemDrag.folderId);
      const srcRect = srcFolder ? getFolderHitRect(srcFolder, settings) : null;
      const droppedBackInSame =
        !hit &&
        srcRect &&
        screen.point(e).x >= srcRect.x &&
        screen.point(e).x <= srcRect.x + srcRect.width &&
        screen.point(e).y >= srcRect.y &&
        screen.point(e).y <= srcRect.y + srcRect.height;
      setDirectItemDrag(null);
      setHoverDropHit(null);
      if (!droppedBackInSame) {
        handleDropFolderItemOutside(
          directItemDrag.folderId,
          directItemDrag.item,
          hit ?? null,
          pos.x,
          pos.y
        );
      }
    };
    const onCancel = () => {
      setDirectItemDrag(null);
      setHoverDropHit(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('blur', onCancel);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('blur', onCancel);
    };
  }, [directItemDrag, handleDropFolderItemOutside, settings, wallpaper]);

  const dropHandler = useRef<Parameters<typeof onNativeFileDrop>[0]>(() => {});
  React.useLayoutEffect(() => {
    dropHandler.current = ({ phase, paths, x, y }) => {
      if (
        phase === 'leave' ||
        settingsOpen ||
        pickerRef ||
        contextMenu ||
        renamingRef ||
        expandedWeatherId ||
        widgetGalleryTarget
      ) {
        setDropHit(null);
        return;
      }
      const hit: DropHit | undefined = expandedFolderId
        ? { kind: 'folder', id: expandedFolderId }
        : findDropTarget(folders, widgets, settings, x, y, icons);
      setDropHit(phase === 'over' && hit ? hit : null);
      if (phase === 'drop' && hit && paths.length) {
        if (hit.kind === 'folder') {
          void handleAddPaths(hit.id, paths);
        } else if (hit.kind === 'cabinet') {
          void handleAddCabinetPaths(hit.id, paths);
        } else if (hit.kind === 'icon') {
          void window.aura.importPaths(paths).then((imported) => {
            if (!imported.length) return;
            const targetIcon = iconsRef.current.find((ic) => ic.id === hit.id);
            if (!targetIcon) return;
            const remaining = iconsRef.current.filter((ic) => ic.id !== targetIcon.id);
            if (
              handleMergeItemsIntoFolder(
                targetIcon.item,
                imported[0],
                targetIcon.x,
                targetIcon.y,
                foldersRef.current,
                remaining
              ) &&
              imported.length > 1
            ) {
              // Add remaining dropped files into the newly created folder
              setFolders((prev) => {
                const last = prev[prev.length - 1];
                if (!last) return prev;
                const known = new Set(last.items.map((i) => i.targetPath.toLowerCase()));
                const extra = imported.slice(1).filter((i) => !known.has(i.targetPath.toLowerCase()));
                return extra.length
                  ? [...prev.slice(0, -1), { ...last, items: [...last.items, ...extra] }]
                  : prev;
              });
            }
          });
        }
      }
    };
  });
  useEffect(() => onNativeFileDrop(evt => {
    const inside = displayAt(ws.areas, evt.x, evt.y)?.id === area.id;
    dropHandler.current({ ...evt, ...toLocal(area, evt.x, evt.y), phase: inside ? evt.phase : 'leave' });
  }), [area, ws]);

  const handleReorderItems = useCallback(
    (folderId: string, fromIdx: number, toIdx: number) => {
      updateFolders((prev) =>
        prev.map((f) => (f.id === folderId ? reorderFolderItems(f, fromIdx, toIdx, true) : f))
      );
    },
    [updateFolders]
  );

  const handleRemoveItem = useCallback(
    (folderId: string, itemId: string) => {
      updateFolders((prev) =>
        prev.map((f) =>
          f.id === folderId
            ? { ...f, items: f.items.filter((i) => i.id !== itemId) }
            : f
        )
      );
    },
    [updateFolders]
  );

  const handleLaunchItem = useCallback(
    (item: FolderItem, folderId?: string) => {
      window.aura
        .launchItem(item.targetPath)
        .then((result) => {
          if (!result.ok) {
            setNotice('无法打开「' + item.name + '」，请检查目标是否存在');
            return;
          }
          if (folderId) {
            const now = Date.now();
            updateFolders((prev) =>
              prev.map((f) => (f.id === folderId ? applyLaunchToFolder(f, item.id, now) : f))
            );
          }
        })
        .catch(() => setNotice('启动失败'));
    },
    [updateFolders]
  );

  const handleLaunchDesktopIcon = useCallback((iconId: string, item: FolderItem) => {
    window.aura
      .launchItem(item.targetPath)
      .then((result) => {
        if (!result.ok) {
          setNotice('无法打开「' + item.name + '」，请检查目标是否存在');
          return;
        }
        const now = Date.now();
        setIcons((prev) =>
          prev.map((ic) =>
            ic.id === iconId ? { ...ic, item: incrementItemLaunch(ic.item, now) } : ic
          )
        );
      })
      .catch(() => setNotice('启动失败'));
  }, []);

  const handleToggleExpandMode = useCallback(() => {
    updateSettings({
      expandMode: settings.expandMode === 'hyperos' ? 'bubble' : 'hyperos',
    });
  }, [settings.expandMode, updateSettings]);

  const handleRefreshWallpaper = useCallback(async () => {
    await ws.refresh();
  }, []);

  // Avoid serializing every cached city (often twice, by name and coordinates)
  // on every desktop click. Only a weather panel needs its forecast.
  const weatherSnapshots = useMemo<OverlaySnapshot['weatherSnapshots']>(() => {
    const target = expandedWeatherWidget ?? galleryWidget;
    const snapshots: OverlaySnapshot['weatherSnapshots'] = {};
    if (target?.kind === 'weather-clock') {
      const config = (target.config as WeatherClockConfig | undefined) ?? {};
      const cached = getCachedWeatherSnapshot(config);
      if (cached) snapshots[getWeatherCacheKey(config)] = cached;
    }
    return snapshots;
  }, [expandedWeatherWidget, galleryWidget, weatherCacheRev, weatherRefreshNonce]);

  // Push live state snapshot to the dedicated overlay window whenever split-window mode is active.
  const overlaySnapshot = useMemo<OverlaySnapshot>(
    () => ({
      displayId: area.id,
      displayNames: ws.names,
      folders,
      widgets,
      icons,
      settings,
      wallpaper,
      wallpaperSeed,
      palettePreview,
      expandedFolderId,
      expandOrigin,
      expandedWeatherId,
      weatherExpandOrigin,
      weatherRefreshNonce,
      weatherSnapshots,
      widgetGalleryTarget,
      contextMenu,
      settingsOpen, tool, workspace: toolState,
      onboardingOpen,
      pickerTarget,
      cityPickerWidgetId,
      renamingTarget,
      dropHit,
      initError,
      mcpConfirm,
    }),
    [
      area, folders, widgets, icons, settings, wallpaper, wallpaperSeed,
      palettePreview,
      expandedFolderId,
      expandOrigin,
      expandedWeatherId,
      weatherExpandOrigin,
      weatherRefreshNonce,
      weatherSnapshots,
      widgetGalleryTarget,
      contextMenu,
      settingsOpen, tool, toolState,
      onboardingOpen,
      pickerTarget,
      cityPickerWidgetId,
      renamingTarget,
      dropHit,
      initError,
      mcpConfirm,
    ]
  );
  const modalOpen = !!(expandedFolder || expandedWeatherWidget || widgetGalleryTarget || contextMenu ||
    settingsOpen || onboardingOpen || pickerTarget || cityPickerWidget || renamingTarget || mcpConfirm || initError);
  React.useLayoutEffect(() => {
    if (hasOverlayWindow) ws.publish(area.id, overlaySnapshot, modalOpen);
  }, [ws, area.id, hasOverlayWindow, overlaySnapshot, modalOpen]);

  // Only the rendered card sees draft spans. Persistence, collision resolution
  // and the resize handles keep using the original desktop until confirmation.
  const [previewSize, setPreviewSize] = useState<{id: string; cols: number; rows: number} | null>(null);
  const previewCard = useRef<HTMLElement | null>(null);
  const clearPreview = useCallback((commit = false) => {
    const node = previewCard.current;
    if (!node) return;
    previewCard.current = null;
    setPreviewSize(null);
    ws.drag(area.id + ':resize', false);
    const release = () => {
      if (previewCard.current === node) return;
      node.removeAttribute('data-sizing');
      for (const key of ['x','y','width','height']) node.style.removeProperty('--resize-' + key);
    };
    // Keep the final frame visible while the underlying layout springs settle.
    if (commit) window.setTimeout(release, 420);
    else release();
  }, [ws, area.id]);
  React.useLayoutEffect(() => {
    if (!contextMenu) clearPreview();
    return () => clearPreview();
  }, [!!contextMenu, clearPreview]);

  const desktopCommand = (command: import('./types').DesktopCommand) => {
    if (command.action !== 'collect') { ws.trays.get(area.id)?.(command.action); return; }
    setSettingsOpen(false);
    if (command.cabinet) { void handleAddCabinetPaths(command.cabinet, command.paths); return; }
    void window.aura.importPaths(command.paths).then(items => {
      if (!items.length) {setNotice('未找到可收纳的文件');return;}
      createFileCabinetWidget(undefined,false,{title:command.title,items});
      if (items.length < command.paths.length) setNotice('部分文件无法读取');
    }).catch(()=>setNotice('收纳失败，请检查文件路径'));
  };
  const overlayActionHandlerRef = useRef<(action: OverlayAction) => void>(() => {});
  React.useLayoutEffect(() => {
    overlayActionHandlerRef.current = (action: OverlayAction) => {
      switch (action.type) {
        case 'copy-screen':
          if (!ws.send(area.id, action.destination, action.id, true)) setNotice('目标显示器空间不足');
          else setNotice('已创建副本');
          break;
        case 'resize-preview': {
          if (!contextMenu || !action.rect) { clearPreview(); break; }
          const id = CSS.escape(action.id);
          const node = document.querySelector<HTMLElement>(`[data-widget-id="${id}"],[data-folder-id="${id}"]`);
          if (!node) break;
          if (node !== previewCard.current) {
            clearPreview();
            previewCard.current = node;
            ws.drag(area.id + ':resize', true);
          }
          const { cols, rows } = action.rect;
          setPreviewSize(prev => prev?.id === action.id && prev.cols === cols && prev.rows === rows
            ? prev : { id: action.id, cols, rows });
          node.dataset.sizing = action.rect.dragging ? 'drag' : 'snap';
          for (const key of ['x','y','width','height'] as const)
            node.style.setProperty('--resize-' + key, action.rect[key] + 'px');
          break;
        }
        case 'resize-at': {
          clearPreview(true);
          const { id, x, y, cols, rows } = action;
          if (folders.some(f => f.id === id)) handleResizeFolder(id, cols, rows, { x, y });
          else handleResizeWidget(id, cols, rows, { x, y });
          break;
        }
        case 'overlay-painted':
          setPaintedDetail(detailId);
          if (!closeTimerRef.current) setHiddenFolderId(expandedFolderId);
          if (!weatherCloseTimerRef.current && settings.expandMode === 'bubble') {
            setHiddenWeatherId(expandedWeatherId);
          }
          break;
        case 'overlay-failed':
        case 'close-all':
          if (action.type === 'overlay-failed') setNotice('展开窗口无响应，已恢复桌面，请重试');
          setHiddenFolderId(null);
          setExpandedFolderId(null);
          setExpandOrigin(null);
          setExpandedWeatherId(null);
          setHiddenWeatherId(null);
          setWeatherExpandOrigin(null);
          setWidgetGalleryTarget(null);
          setContextMenu(null);
          setSettingsOpen(false);
          setOnboardingOpen(false);
          setPickerRef(null);
          setCityPickerWidgetId(null);
          setRenamingRef(null);
          break;
        case 'preview-outside':
          if (expandedFolderId === action.folderId) previewOutside(action.folderId, action.itemId);
          break;
        case 'close-expanded':
          closeExpandedCleanly();
          break;
        case 'close-weather-detail':
          closeWeatherDetailCleanly();
          break;
        case 'close-widget-gallery':
          setWidgetGalleryTarget(null);
          break;
        case 'open-mail-detail': {
          const widget = widgets.find(w => w.id === action.widgetId && w.kind === 'mail');
          if (widget) setContextMenu({type:'widget', widget, editor:true, x:0, y:0,
            mailMode:action.mode, mailAccountId:action.accountId});
          break;
        }
        case 'open-calendar-detail': {
          const widget = widgets.find(w => w.id === action.widgetId && w.kind === 'calendar');
          if (widget) setContextMenu({type:'widget', widget, editor:true, x:0, y:0,
            calendarDate:action.date, calendarView:action.view});
          break;
        }
        case 'edit-todo': {
          const widget = widgets.find(w => w.id === action.widgetId && w.kind === 'todo');
          if (widget) setContextMenu({type:'widget', widget, editor:true, x:0, y:0});
          break;
        }
        case 'close-context-menu':
          setContextMenu(null);
          break;
        case 'close-settings':
          setSettingsOpen(false);
          break;
        case 'show-guide':
          closeSettings();setOnboardingOpen(true);break;
        case 'complete-onboarding':
          completeOnboarding();
          break;
        case 'close-picker':
          setPickerRef(null);
          break;
        case 'close-city-picker':
          setCityPickerWidgetId(null);
          break;
        case 'close-rename':
          setRenamingRef(null);
          break;
        case 'open-settings':
          setSettingsOpen(true);
          break;
        case 'open-folder-picker':
          setPickerRef({ kind: 'folder', id: action.folderId });
          break;
        case 'map-cabinet':
          void mapCabinet(action.widgetId);
          break;
        case 'open-cabinet-picker':
          setPickerRef({ kind: 'cabinet', id: action.widgetId });
          break;
        case 'open-desktop-icon-picker':
          setPickerRef({ kind: 'desktop-icons', id: 'desktop-icons' });
          break;
        case 'open-city-picker':
          setCityPickerWidgetId(action.widgetId);
          break;
        case 'open-widget-gallery':
          setWidgetGalleryTarget(action.target);
          break;
        case 'open-weather-detail':
          expandWeather(action.widgetId);
          break;
        case 'open-rename': {
          if (action.kind === 'folder') {
            const target = foldersRef.current.find((f) => f.id === action.id);
            if (target) {
              setRenameDraft(target.title);
              setRenamingRef({ kind: 'folder', id: action.id });
            }
          } else if (action.kind === 'icon') {
            const target = iconsRef.current.find((ic) => ic.id === action.id);
            if (target) {
              setRenameDraft(target.item.name);
              setRenamingRef({ kind: 'icon', id: action.id });
            }
          } else {
            const target = widgetsRef.current.find((w) => w.id === action.id);
            if (target) {
              setRenameDraft(getCabinetConfig(target).title);
              setRenamingRef({ kind: 'cabinet', id: action.id });
            }
          }
          break;
        }
        case 'open-item-context-menu': {
          const folder = foldersRef.current.find((f) => f.id === action.folderId);
          if (folder) {
            setContextMenu({
              type: 'item',
              x: action.x,
              y: action.y,
              folder,
              item: action.item,
            });
          }
          break;
        }
        case 'expand-folder':
          void expandCard(action.folderId);
          break;
        case 'resize-folder':
          handleResizeFolder(action.folderId, action.cols, action.rows);
          break;
        case 'toggle-folder-item-labels':
          handleToggleFolderItemLabels(action.folderId);
          break;
        case 'toggle-folder-sort-mode':
          handleToggleFolderSortMode(action.folderId);
          break;
        case 'set-folder-sort-mode':
          handleSetFolderSortMode(action.folderId, action.mode);
          break;
        case 'toggle-item-pin':
          handleToggleItemPin(action.folderId, action.itemId);
          break;
        case 'extract-item-to-desktop':
          if (expandedFolderId === action.folderId) {
            setExpandedFolderId(null);
            setExpandOrigin(null);
          }
          handleExtractFolderItemToDesktop(action.folderId, action.item, action.x, action.y);
          break;
        case 'drop-folder-item-outside':
          handleDropFolderItemOutside(
            action.sourceFolderId,
            action.item,
            action.target,
            action.dropX,
            action.dropY
          );
          break;
        case 'rename-folder':
          handleRenameFolder(action.folderId, action.title);
          break;
        case 'delete-folder':
          handleDeleteFolder(action.folderId);
          break;
        case 'reorder-folder-items':
          handleReorderItems(action.folderId, action.fromIndex, action.toIndex);
          break;
        case 'remove-folder-item':
          handleRemoveItem(action.folderId, action.itemId);
          break;
        case 'create-folder':
          createFolder(action.cols, action.rows);
          break;
        case 'create-file-cabinet':
          createFileCabinetWidget();
          break;
        case 'create-weather-widget':
          createWeatherClockWidget();
          break;
        case 'create-styled-widget':
          createStyledWidget(action.kind, action.styleId, action.cols, action.rows);
          break;
        case 'create-custom-widget':
          createCustomWidget(action.widgetId, action.styleId, action.cols, action.rows);
          break;
        case 'switch-widget-style':
          handleSwitchWidgetStyle(action.widgetId, action.styleId, action.cols, action.rows);
          break;
        case 'resize-widget':
          handleResizeWidget(action.widgetId, action.cols, action.rows);
          break;
        case 'save-utility':
          updateUtility(action.widgetId, action.patch);
          break;
        case 'update-custom-widget-config':
          handleUpdateCustomWidgetConfig(action.widgetId, action.settings);
          break;
        case 'update-weather-config':
          handleUpdateWidgetConfig(action.widgetId, action.patch);
          break;
        case 'update-cabinet-config':
          handleUpdateCabinetConfig(action.widgetId, action.patch);
          break;
        case 'desktop-command':
          desktopCommand(action.command);
          break;
        case 'tool':
          ws.trays.get(area.id)?.('open-' + action.tool);
          break;
        case 'restore-layout':
          restoreLayout(action.data);
          break;
        case 'remove-cabinet-item':
          handleRemoveCabinetItem(action.widgetId, action.itemId);
          break;
        case 'delete-widget':
          handleDeleteWidget(action.widgetId);
          break;
        case 'resolve-mcp-confirm':
          handleResolveMcpConfirm(action.id, action.approved);
          break;
        case 'refresh-weather':
          setWeatherRefreshNonce((n) => n + 1);
          break;
        case 'update-settings':
          updateSettings(action.patch);
          break;
        case 'toggle-expand-mode':
          handleToggleExpandMode();
          break;
        case 'refresh-wallpaper':
          void handleRefreshWallpaper();
          break;
        case 'launch-item':
          handleLaunchItem(action.item, action.folderId);
          break;
        case 'launch-desktop-icon':
          handleLaunchDesktopIcon(action.iconId, action.item);
          break;
        case 'rename-desktop-icon':
          handleRenameDesktopIcon(action.iconId, action.name);
          break;
        case 'folderize-desktop-icon':
          handleFolderizeDesktopIcon(action.iconId);
          break;
        case 'remove-desktop-icon':
          handleRemoveDesktopIcon(action.iconId);
          break;
        case 'open-item-location':
          void window.aura.openItemLocation(action.targetPath);
          break;
        case 'add-paths':
          if (action.kind === 'cabinet') void handleAddCabinetPaths(action.id, action.paths);
          else if (action.kind === 'desktop-icons') void handleAddDesktopIconPaths(action.paths);
          else void handleAddPaths(action.id, action.paths);
          break;
        case 'pick-files':
          if (action.kind === 'cabinet') void handlePickCabinetFiles(action.id);
          else if (action.kind === 'desktop-icons') void handlePickDesktopIconFiles();
          else void handlePickLocalFiles(action.id);
          break;
        case 'pick-folders':
          if (action.kind === 'cabinet') void handlePickCabinetFolders(action.id);
          else void handlePickLocalFolders(action.id);
          break;
        case 'reload-app':
          window.location.reload();
          break;
      }
    };
  });

  const handleFolderLaunchItem = useCallback(
    (fid: string, item: FolderItem) => handleLaunchItem(item, fid),
    [handleLaunchItem]
  );
  const handleStartDirectItemDrag = useCallback(
    (fid: string, item: FolderItem, cx: number, cy: number) =>
      setDirectItemDrag({ folderId: fid, item, x: cx, y: cy }),
    []
  );
  const handleFolderContextMenu = useCallback(
    (e: React.MouseEvent, f: FolderWidget) =>
      setContextMenu({ type: 'folder', x: screen.point(e).x, y: screen.point(e).y, folder: f }),
    [screen]
  );
  const handleFolderItemContextMenu = useCallback(
    (e: React.MouseEvent, f: FolderWidget, item: FolderItem) =>
      setContextMenu({
        type: 'item',
        x: screen.point(e).x,
        y: screen.point(e).y,
        folder: f,
        item,
      }),
    [screen]
  );
  const handleCancelIconDrag = useCallback(() => setHoverDropHit(null), []);
  const handleDesktopIconContextMenu = useCallback(
    (e: React.MouseEvent, ic: DesktopIcon) =>
      setContextMenu({ type: 'desktop-icon', x: screen.point(e).x, y: screen.point(e).y, icon: ic }),
    [screen]
  );
  const handleWidgetContextMenu = useCallback(
    (e: React.MouseEvent, w: DesktopWidget) =>
      setContextMenu({ type: 'widget', widget: w, ...screen.point(e) }),
    [screen]
  );
  const handleEditUtility = useCallback(
    (w: DesktopWidget) => setContextMenu({ type: 'widget', widget: w, editor: true, x: 0, y: 0 }),
    []
  );
  const handleMailOpen = useCallback(
    (
      w: DesktopWidget,
      mailMode: MailModalMode,
      mailUid?: number,
      mailAccountId?: string
    ) =>
      setContextMenu({
        type: 'widget',
        widget: w,
        editor: true,
        mailMode,
        mailUid,
        mailAccountId,
        x: 0,
        y: 0,
      }),
    []
  );
  const handleCalendarOpen = useCallback(
    (w: DesktopWidget, calendarDate?: string, calendarView?: 'month' | 'week' | 'agenda') =>
      setContextMenu({
        type: 'widget',
        widget: w,
        editor: true,
        calendarDate,
        calendarView,
        x: 0,
        y: 0,
      }),
    []
  );
  const handleOpenItemLocation = useCallback(
    (it: FolderItem) => void window.aura.openItemLocation(it.targetPath),
    []
  );
  const handleOpenCabinetPicker = useCallback(
    (id: string) => setPickerRef({ kind: 'cabinet', id }),
    []
  );
  const handleOpenRenameCabinet = useCallback(
    (id: string) => {
      const target = (ws.state.layouts[area.id]?.widgets ?? []).find((w) => w.id === id);
      if (target) {
        setRenameDraft(getCabinetConfig(target).title);
        setRenamingRef({ kind: 'cabinet', id });
      }
    },
    [area.id, ws]
  );
  const handleCabinetContextMenu = useCallback(
    (e: React.MouseEvent, w: DesktopWidget) =>
      setContextMenu({ type: 'cabinet', x: screen.point(e).x, y: screen.point(e).y, widget: w }),
    [screen]
  );
  const handleCabinetItemContextMenu = useCallback(
    (e: React.MouseEvent, w: DesktopWidget, item: FolderItem) =>
      setContextMenu({
        type: 'cabinet-item',
        x: screen.point(e).x,
        y: screen.point(e).y,
        widget: w,
        item,
      }),
    [screen]
  );
  const handleOpenCityPicker = useCallback((id: string) => setCityPickerWidgetId(id), []);

  React.useLayoutEffect(() => {
    ws.actions.set(area.id, action => overlayActionHandlerRef.current(action));
    return () => { ws.actions.delete(area.id); };
  }, [area.id, ws]);

  if (initError && !hasOverlayWindow) return (
    <div className="grid h-screen place-items-center">
      <button className="md3-dialog md3-btn-filled px-6 py-4 text-sm font-medium" onClick={() => window.location.reload()}>
        加载失败，已暂停写入。点击重试
      </button>
    </div>
  );
  if (!loaded) return null;

  return (
    <MotionConfig reducedMotion="user">
      <LayoutGroup id={area.id}>
        <TooltipProvider
          workAreaWidth={wallpaper.workAreaWidth}
          workAreaHeight={wallpaper.workAreaHeight}
          disabled={isDraggingFolder || isReflowing || !!contextMenu || settingsOpen || onboardingOpen}
          onTooltipRectChange={setTooltipRect}
        >
        <div
          className="relative h-full w-full overflow-hidden bg-transparent"
          onContextMenu={(e) => e.preventDefault()}
        >
          <AnimatePresence>
            {notice && (
              <motion.div
                role="status"
                initial={{ opacity: 0, y: -10, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8, scale: 0.96 }}
                transition={SPRINGS.snappy}
                className="md3-snackbar pointer-events-none fixed inset-x-0 top-6 z-[110] mx-auto w-fit"
              >
                {notice}
              </motion.div>
            )}
          </AnimatePresence>
          {/* Desktop Folder Cards (Independent widgets; empty areas pass right-clicks to native Win11!) */}
          <MovePreviewContext.Provider value={previewMove}>
          {previewLayout.folders.map((original) => {
            const folder = previewSize?.id === original.id ? { ...original, ...previewSize } : original;
            const activeHit = hoverDropHit ?? dropHit;
            return (
              <FolderCard
                key={folder.id}
                folder={outsidePreview?.folderId === folder.id
                  ? { ...folder, items: folder.items.filter(i => i.id !== outsidePreview.itemId) }
                  : folder}
                keepMounted={hasOverlayWindow || settings.expandMode === 'bubble'}
                settings={settings}
                wallpaper={wallpaper}
                isExpanded={hiddenFolderId === folder.id && outsidePreview?.folderId !== folder.id}
                onExpand={expandCard}
                onLaunchItem={handleFolderLaunchItem}
                onMoveFolder={handleMoveFolder}
                onDragActiveChange={setIsDraggingFolder}
                isDragOver={activeHit?.kind === 'folder' && activeHit.id === folder.id}
                dragOverLabel={directItemDrag ? `移入「${folder.title}」` : '松开收入'}
                draggingItemId={
                  directItemDrag?.folderId === folder.id ? directItemDrag.item.id : null
                }
                onStartDirectItemDrag={handleStartDirectItemDrag}
                onFolderContextMenu={handleFolderContextMenu}
                onItemContextMenu={handleFolderItemContextMenu}
              />
            );
          })}

          {/* Standalone Desktop Icons */}
          {previewLayout.icons.map((icon) => {
            const activeHit = hoverDropHit ?? dropHit;
            return (
              <DesktopIconCard
                key={icon.id}
                icon={icon}
                settings={settings}
                wallpaper={wallpaper}
                isMergeTarget={activeHit?.kind === 'icon' && activeHit.id === icon.id}
                onLaunch={handleLaunchDesktopIcon}
                onDragActiveChange={setIsDraggingFolder}
                onCancelDrag={handleCancelIconDrag}
                onDragHover={handleDesktopIconDragHover}
                folderTarget={activeHit?.kind === 'folder' ? activeHit.id : undefined}
                onDropIcon={handleDropDesktopIcon}
                onContextMenu={handleDesktopIconContextMenu}
              />
            );
          })}

          {/* Floating Ghost while long-press dragging an icon directly from a collapsed FolderCard */}
          {directItemDrag && (
            <motion.div
              aria-hidden
              className="pointer-events-none fixed left-0 top-0 z-[95]"
              initial={{ scale: 0.96 }}
              animate={{ scale: 1.1 }}
              transition={SPRINGS.snappy}
              style={{
                x: directItemDrag.x,
                y: directItemDrag.y,
                translateX: '-50%',
                translateY: '-50%',
                filter: 'drop-shadow(0 14px 24px rgba(0, 0, 0, 0.30))',
                willChange: 'transform',
              }}
            >
              <AppIcon
                item={directItemDrag.item}
                size={Math.max(44, settings.iconSize)}
                interactive={false}
              />
            </motion.div>
          )}

          {/* Desktop Widgets (Unified Grid + Shared Material: Weather Clock & File Cabinet) */}
          {previewLayout.widgets.map((original) => {
            const widget = previewSize?.id === original.id ? { ...original, ...previewSize } : original;
            const activeHit = hoverDropHit ?? dropHit;
            if (widget.kind === 'custom') {
              return (
                <CustomWidget
                  key={widget.id}
                  widget={widget}
                  settings={settings}
                  wallpaper={wallpaper}
                  onMoveWidget={handleMoveWidget}
                  onDragActiveChange={setIsDraggingFolder}
                  onUpdateConfig={handleUpdateCustomWidgetConfig}
                  onNotify={message => {
                    setNotice(message);
                    if (isTauri()) void invoke('notifications',{op:'widget',id:message.slice(0,200)}).catch(console.error);
                  }}
                  onContextMenu={handleWidgetContextMenu}
                />
              );
            }
            if (widget.kind !== 'file-cabinet' && widget.kind !== 'weather-clock') {
              return <UtilityWidget key={widget.id} widget={widget} settings={settings} wallpaper={wallpaper}
                isExpanded={widget.id === detailId && (!hasOverlayWindow || paintedDetail === detailId)}
                onMoveWidget={handleMoveWidget} onDragActiveChange={setIsDraggingFolder}
                onEdit={handleEditUtility}
                onMailOpen={handleMailOpen}
                onCalendarOpen={handleCalendarOpen}
                onChange={updateUtility}
                onContextMenu={handleWidgetContextMenu} />;
            }
            return widget.kind === 'file-cabinet' ? (
              <FileCabinetWidget
                excluded={excluded}
                key={JSON.stringify([widget.id, getCabinetConfig(widget).mappedPath])}
                widget={widget}
                settings={settings}
                wallpaper={wallpaper}
                isDragOver={activeHit?.kind === 'cabinet' && activeHit.id === widget.id}
                onMoveWidget={handleMoveWidget}
                onDragActiveChange={setIsDraggingFolder}
                onUpdateConfig={handleUpdateCabinetConfig}
                onLaunchItem={handleLaunchItem}
                onOpenItemLocation={handleOpenItemLocation}
                onRemoveItem={handleRemoveCabinetItem}
                onReorderItems={handleReorderCabinetItems}
                onOpenPicker={handleOpenCabinetPicker}
                onPickFiles={handlePickCabinetFiles}
                onPickFolders={handlePickCabinetFolders}
                onRenameCabinet={handleOpenRenameCabinet}
                onCabinetContextMenu={handleCabinetContextMenu}
                onItemContextMenu={handleCabinetItemContextMenu}
              />
            ) : (
              <WeatherClockWidget
                key={widget.id}
                widget={widget}
                settings={settings}
                wallpaper={wallpaper}
                refreshNonce={weatherRefreshNonce}
                isExpanded={hiddenWeatherId === widget.id}
                onMoveWidget={handleMoveWidget}
                onDragActiveChange={setIsDraggingFolder}
                onContextMenu={handleWidgetContextMenu}
                onOpenCityPicker={handleOpenCityPicker}
                onExpandWeather={expandWeather}
              />
            );
          })}

          </MovePreviewContext.Provider>
          {/* Inline Modals & Overlays (Single-window browser/test fallback; in desktop Tauri these render in the dedicated overlay window so main stays strictly pinned at desktop bottom!) */}
          {!hasOverlayWindow && (
            <React.Suspense fallback={null}>
          {/* Expanded Folder Overlay (HyperOS Full-Screen Blur OR Frosted Glass Bubble) */}
          <AnimatePresence onExitComplete={folderPresence.onExitComplete}>
            {expandedFolder && (
              <ExpandedFolderOverlay
                crossWindow={settings.expandMode === 'bubble'}
                key={`expanded-${expandedFolder.id}`}
                folder={expandedFolder}
                allFolders={folders}
                allWidgets={widgets}
                allIcons={icons}
                originGeometry={expandOrigin}
                settings={settings}
                wallpaper={wallpaper}
                onClose={() => {
                  setExpandedFolderId(null);
                  setExpandOrigin(null);
                }}
                onLaunchItem={(fid, item) => handleLaunchItem(item, fid)}
                onRename={handleRenameFolder}
                onReorderItems={handleReorderItems}
                onToggleSortMode={handleToggleFolderSortMode}
                onPreviewOutside={previewOutside}
                onDropOutside={handleDropFolderItemOutside}
                onOpenPicker={(fid) => setPickerRef({ kind: 'folder', id: fid })}
                isFileDragOver={dropHit?.kind === 'folder' && dropHit.id === expandedFolder.id}
                onItemContextMenu={(e, f, item) =>
                  setContextMenu({
                    type: 'item',
                    x: screen.point(e).x,
                    y: screen.point(e).y,
                    folder: f,
                    item,
                  })
                }
                onToggleExpandMode={handleToggleExpandMode}
              />
            )}
          </AnimatePresence>

          {/* Detailed Weather Panel */}
          <AnimatePresence onExitComplete={weatherPresence.onExitComplete}>
            {expandedWeatherWidget && (
              <ExpandedWeatherOverlay
                key={`weather-detail-${expandedWeatherWidget.id}`}
                widget={expandedWeatherWidget}
                origin={weatherExpandOrigin}
                initialSnapshot={getCachedWeatherSnapshot(
                  (expandedWeatherWidget.config as WeatherClockConfig | undefined) ?? {}
                )}
                settings={settings}
                wallpaper={wallpaper}
                refreshNonce={weatherRefreshNonce}
                onClose={closeWeatherDetailCleanly}
                onRefresh={() => setWeatherRefreshNonce((n) => n + 1)}
                onOpenCityPicker={(id) => setCityPickerWidgetId(id)}
                onOpenStyleGallery={(id) =>
                  setWidgetGalleryTarget({ mode: 'switch', widgetId: id })
                }
                onUpdateConfig={handleUpdateWidgetConfig}
                onToggleExpandMode={handleToggleExpandMode}
              />
            )}
          </AnimatePresence>

          {/* Sleek Frosted Glass Context Menu (only for our folders, widgets & icons) */}
          <AnimatePresence onExitComplete={menuPresence.onExitComplete}>
            {contextMenu && (
              <ContextMenu
                wallpaper={wallpaper}
                onOpenMail={(widgetId, mode, accountId) => overlayActionHandlerRef.current({type:'open-mail-detail', widgetId, mode, accountId})}
                onOpenCalendar={(widgetId, date, view) => overlayActionHandlerRef.current({type:'open-calendar-detail', widgetId, date, view})}
                onEditTodo={widgetId => overlayActionHandlerRef.current({ type:'edit-todo', widgetId })}
                menu={
                  contextMenu.type === 'desktop-icon'
                    ? {
                        ...contextMenu,
                        icon: icons.find((ic) => ic.id === contextMenu.icon.id) ?? contextMenu.icon,
                      }
                    : contextMenu.type === 'widget' ||
                      contextMenu.type === 'cabinet' ||
                      contextMenu.type === 'cabinet-item'
                    ? {
                        ...contextMenu,
                        widget:
                          widgets.find((w) => w.id === contextMenu.widget.id) ??
                          contextMenu.widget,
                      }
                    : contextMenu.type === 'item'
                    ? (() => {
                        const lf = folders.find((f) => f.id === contextMenu.folder.id) ?? contextMenu.folder;
                        return {
                          ...contextMenu,
                          folder: lf,
                          item: lf.items.find((i) => i.id === contextMenu.item.id) ?? contextMenu.item,
                        };
                      })()
                    : {
                        ...contextMenu,
                        folder:
                          folders.find((f) => f.id === contextMenu.folder.id) ??
                          contextMenu.folder,
                      }
                }
                settings={settings}
                workAreaWidth={wallpaper.workAreaWidth}
                workAreaHeight={wallpaper.workAreaHeight}
                onPreview={(id, rect) => overlayActionHandlerRef.current({ type: 'resize-preview', id, rect })}
              onResizeAt={(id, box) => overlayActionHandlerRef.current({ type: 'resize-at', id, ...box })}
                onClose={() => setContextMenu(null)}
                onExpandFolder={(id) => void expandCard(id)}
                onResizeFolder={handleResizeFolder}
                onToggleFolderItemLabels={handleToggleFolderItemLabels}
                onSetFolderSortMode={handleSetFolderSortMode}
                onToggleItemPin={handleToggleItemPin}
                onExtractItemToDesktop={(fid, item) => handleExtractFolderItemToDesktop(fid, item)}
                onOpenPicker={(id) => setPickerRef({ kind: 'folder', id })}
                onOpenDesktopIconPicker={() =>
                  setPickerRef({ kind: 'desktop-icons', id: 'desktop-icons' })
                }
                onPickFiles={handlePickLocalFiles}
                onRenameFolder={(id) => {
                  const target = folders.find((f) => f.id === id);
                  if (target) {
                    setRenameDraft(target.title);
                    setRenamingRef({ kind: 'folder', id });
                  }
                }}
                onDeleteFolder={handleDeleteFolder}
                onCreateFolder={(c, r) => createFolder(c, r)}
                onCreateFileCabinet={() => createFileCabinetWidget()}
                onCreateWeatherWidget={() => createWeatherClockWidget()}
                onOpenWeatherDetail={(id) => expandWeather(id)}
                onOpenWidgetGallery={(target) => setWidgetGalleryTarget(target)}
                onSwitchWidgetStyle={handleSwitchWidgetStyle}
                onResizeWidget={handleResizeWidget}
                onSaveUtility={updateUtility}
                onSaveCustomConfig={handleUpdateCustomWidgetConfig}
                onUpdateWidgetConfig={handleUpdateWidgetConfig}
                onUpdateCabinetConfig={handleUpdateCabinetConfig}
                onMapCabinet={mapCabinet}
                onOpenCabinetPicker={(id) => setPickerRef({ kind: 'cabinet', id })}
                onPickCabinetFiles={handlePickCabinetFiles}
                onPickCabinetFolders={handlePickCabinetFolders}
                onTool={t => ws.trays.get(area.id)?.('open-' + t)}
                onRenameCabinet={(id) => {
                  const target = widgets.find((w) => w.id === id);
                  if (target) {
                    setRenameDraft(getCabinetConfig(target).title);
                    setRenamingRef({ kind: 'cabinet', id });
                  }
                }}
                onRemoveCabinetItem={handleRemoveCabinetItem}
                onOpenCityPicker={(id) => setCityPickerWidgetId(id)}
                onRefreshWeather={() => setWeatherRefreshNonce((n) => n + 1)}
                onDeleteWidget={handleDeleteWidget}
                onToggleExpandMode={handleToggleExpandMode}
                onOpenSettings={() => setSettingsOpen(true)}
                onLaunchItem={handleLaunchItem}
                onLaunchDesktopIcon={handleLaunchDesktopIcon}
                onRenameDesktopIcon={(id) => {
                  const target = icons.find((ic) => ic.id === id);
                  if (target) {
                    setRenameDraft(target.item.name);
                    setRenamingRef({ kind: 'icon', id });
                  }
                }}
                onFolderizeDesktopIcon={handleFolderizeDesktopIcon}
                onRemoveDesktopIcon={handleRemoveDesktopIcon}
                onOpenItemLocation={(it) => window.aura.openItemLocation(it.targetPath)}
                onRemoveItem={handleRemoveItem}
              />
            )}
          </AnimatePresence>

          {/* Settings Panel */}
          <AnimatePresence onExitComplete={settingsPresence.onExitComplete}>
            {settingsOpen && tool && toolState && <DesktopTools key={tool} mode={tool} state={toolState} displayId={area.id} command={desktopCommand}
              onClose={closeSettings} onRestore={restoreLayout} />}
            {settingsOpen && !tool && (
              <SettingsModal
                onGuide={()=>{closeSettings();setOnboardingOpen(true);}}
                settings={settings}
                palette={palettePreview}
                onChange={updateSettings}
                onCreateFolder={(c, r) => createFolder(c, r)}
                onAddDesktopIcons={() =>
                  setPickerRef({ kind: 'desktop-icons', id: 'desktop-icons' })
                }
                onCreateFileCabinet={() => createFileCabinetWidget()}
                onCreateWeatherWidget={() => createWeatherClockWidget()}
                onOpenWidgetGallery={(kind) =>
                  setWidgetGalleryTarget({ mode: 'create', kind })
                }
                onCreateCustomWidget={(widgetId, styleId, cols, rows) =>
                  createCustomWidget(widgetId, styleId, cols, rows)
                }
                onRefreshWallpaper={handleRefreshWallpaper}
                onClose={closeSettings}
              />
            )}
          </AnimatePresence>

          {/* First-Launch Onboarding (Lazy loaded once; never mounted again after first run) */}
          {onboardingPresence.active && (
            <React.Suspense fallback={null}>
              <AnimatePresence onExitComplete={onboardingPresence.onExitComplete}>
                {onboardingOpen && (
                  <LazyOnboardingModal
                    key="onboarding-modal"
                    settings={settings}
                    palette={palettePreview}
                    folders={folders}
                    widgets={widgets}
                    onChangeSettings={updateSettings}
                    onCreateFolder={(c, r) => createFolder(c, r)}
                    onCreateFileCabinet={() => createFileCabinetWidget()}
                    onCreateStyledWidget={(kind, styleId, cols, rows) =>
                      createStyledWidget(kind, styleId, cols, rows)
                    }
                    onComplete={completeOnboarding}
                  />
                )}
              </AnimatePresence>
            </React.Suspense>
          )}

          {/* MCP Sensitive Operation Confirmation */}
          <AnimatePresence onExitComplete={mcpConfirmPresence.onExitComplete}>
            {mcpConfirm && (
              <McpConfirmModal
                key={`mcp-confirm-${mcpConfirm.id}`}
                request={mcpConfirm}
                onResolve={handleResolveMcpConfirm}
              />
            )}
          </AnimatePresence>

          {/* Desktop Icon / File Picker (Shared by Folders, File Cabinets & Standalone Icons) */}
          <AnimatePresence onExitComplete={pickerPresence.onExitComplete}>
            {pickerTarget && (
              <DesktopPickerModal
                target={pickerTarget}
                onAddPaths={(t, paths) => {
                  if (t.kind === 'cabinet') void handleAddCabinetPaths(t.id, paths);
                  else if (t.kind === 'desktop-icons') void handleAddDesktopIconPaths(paths);
                  else void handleAddPaths(t.id, paths);
                }}
                onPickLocalFiles={(t) => {
                  if (t.kind === 'cabinet') void handlePickCabinetFiles(t.id);
                  else if (t.kind === 'desktop-icons') void handlePickDesktopIconFiles();
                  else void handlePickLocalFiles(t.id);
                }}
                onPickLocalFolders={
                  pickerTarget.kind === 'desktop-icons'
                    ? undefined
                    : (t) => {
                        if (t.kind === 'cabinet') void handlePickCabinetFolders(t.id);
                        else void handlePickLocalFolders(t.id);
                      }
                }
                onClose={closePicker}
              />
            )}
          </AnimatePresence>

          {/* Widget Style Preview & Switcher Gallery */}
          <AnimatePresence onExitComplete={galleryPresence.onExitComplete}>
            {widgetGalleryTarget && (
              <WidgetGalleryModal
                target={widgetGalleryTarget}
                widget={galleryWidget}
                settings={settings}
                wallpaper={wallpaper}
                cachedWeather={getCachedWeatherSnapshot(
                  ((galleryWidget?.config as WeatherClockConfig | undefined) ?? {})
                )}
                onCreateWidget={(kind, styleId, cols, rows) =>
                  createStyledWidget(kind, styleId, cols, rows)
                }
                onCreateCustomWidget={(widgetId, styleId, cols, rows) =>
                  createCustomWidget(widgetId, styleId, cols, rows)
                }
                onSwitchWidgetStyle={handleSwitchWidgetStyle}
                onApplyMaterial={(material) => updateSettings({ material })}
                onClose={() => setWidgetGalleryTarget(null)}
              />
            )}
          </AnimatePresence>

          {/* Weather City Picker */}
          <AnimatePresence onExitComplete={cityPickerPresence.onExitComplete}>
            {cityPickerWidget && (
              <CityPickerModal
                widget={cityPickerWidget}
                onSelectCity={handleUpdateWidgetConfig}
                onClose={closeCityPicker}
              />
            )}
          </AnimatePresence>

          {/* Quick Rename MD3 Dialog (Shared by Folders & File Cabinets) */}
          <AnimatePresence onExitComplete={renamePresence.onExitComplete}>
            {renamingTarget && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.14 }}
                onClick={() => setRenamingRef(null)}
                data-overlay="rename"
                className="md3-scrim fixed inset-0 z-[90] flex items-center justify-center"
              >
                <motion.form
                  initial={{ opacity: 0, scale: 0.94, y: 8 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96, y: 4 }}
                  transition={SPRINGS.snappy}
                  onClick={(e) => e.stopPropagation()}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const trimmed = renameDraft.trim();
                    if (trimmed) {
                      if (renamingTarget.kind === 'cabinet') {
                        handleUpdateCabinetConfig(renamingTarget.id, { title: trimmed });
                      } else if (renamingTarget.kind === 'icon') {
                        handleRenameDesktopIcon(renamingTarget.id, trimmed);
                      } else {
                        handleRenameFolder(renamingTarget.id, trimmed);
                      }
                    }
                    setRenamingRef(null);
                  }}
                  className="md3-dialog w-[340px] max-w-[92vw] p-6"
                >
                  <h3 className="mb-4 text-[20px] font-medium tracking-tight">
                    {renamingTarget.kind === 'cabinet'
                      ? '重命名文件柜'
                      : renamingTarget.kind === 'icon'
                      ? '重命名图标'
                      : '重命名文件夹'}
                  </h3>
                  <input
                    autoFocus
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setRenamingRef(null);
                    }}
                    placeholder={
                      renamingTarget.kind === 'cabinet'
                        ? '输入文件柜名称'
                        : renamingTarget.kind === 'icon'
                        ? '输入图标名称'
                        : '输入文件夹名称'
                    }
                    className="md3-input w-full"
                  />
                  <div className="mt-6 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setRenamingRef(null)}
                      className="md3-btn md3-btn-text"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      className="md3-btn md3-btn-filled"
                    >
                      保存
                    </button>
                  </div>
                </motion.form>
              </motion.div>
            )}
          </AnimatePresence>
            </React.Suspense>
          )}
          <React.Suspense fallback={null}>
            <AnimatePresence>
              {previewTrayOpen && !hasOverlayWindow && (
                <TrayMenu
                  data={{
                    id: 1,
                    anchorX: wallpaper.workAreaWidth - 68,
                    anchorY: wallpaper.workAreaHeight - 10,
                    monitorWidth: wallpaper.screenWidth,
                    monitorHeight: wallpaper.screenHeight,
                    workArea: {
                      x: 0,
                      y: 0,
                      width: wallpaper.workAreaWidth,
                      height: wallpaper.workAreaHeight,
                    },
                    expandMode: settings.expandMode,
                    material: settings.material,
                    desktopIconsHidden: false,
                    pinToDesktop: settings.pinToDesktop,
                    wallpaperSeed,
                    isDark: uiDark,
                    iconPalette,
                  } satisfies TrayMenuOpenPayload}
                  onClose={() => setPreviewTrayOpen(false)}
                  onCommand={async (cmd, payload) => {
                    if (cmd === 'set-expand-mode' && (payload === 'hyperos' || payload === 'bubble')) {
                      updateSettings({ expandMode: payload });
                    } else if (cmd === 'toggle-google-material') {
                      const next = settings.material === 'google' ? 'liquid' : 'google';
                      updateSettings({ material: next });
                      return { material: next };
                    } else {
                      ws.trays.get(area.id)?.(cmd);
                    }
                  }}
                />
              )}
            </AnimatePresence>
          </React.Suspense>
        </div>
        </TooltipProvider>
      </LayoutGroup>
    </MotionConfig>
  );
};

export default App;
