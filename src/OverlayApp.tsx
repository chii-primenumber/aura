import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import {
  OVERLAY_ACTION_EVENT,
  OVERLAY_READY_EVENT,
  OVERLAY_SYNC_EVENT,
  OverlayAction,
  OverlayFrame,
} from './bridge/overlaySync';
import { ExpandedFolderOverlay } from './components/ExpandedFolderOverlay';
import { ExpandedWeatherOverlay } from './components/ExpandedWeatherOverlay';
import { TooltipProvider } from './components/TooltipProvider';
import { ContextMenu } from './components/ContextMenu';
import { TrayMenu, TrayMenuOpenPayload } from './components/TrayMenu';
import { applyMd3Scheme } from './utils/md3Theme';

const LazyOnboardingModal = React.lazy(() => import('./components/OnboardingModal'));
const DesktopTools = React.lazy(() => import('./components/DesktopTools'));
const LazySettingsModal = React.lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);
const LazyWidgetGalleryModal = React.lazy(() =>
  import('./components/WidgetGalleryModal').then((m) => ({ default: m.WidgetGalleryModal }))
);
const LazyDesktopPickerModal = React.lazy(() =>
  import('./components/DesktopPickerModal').then((m) => ({ default: m.DesktopPickerModal }))
);
const LazyCityPickerModal = React.lazy(() =>
  import('./components/CityPickerModal').then((m) => ({ default: m.CityPickerModal }))
);
const LazyMcpConfirmModal = React.lazy(() =>
  import('./components/McpConfirmModal').then((m) => ({ default: m.McpConfirmModal }))
);
import { getCachedWeatherSnapshot, seedWeatherCache } from './utils/weather';
import { WeatherClockConfig } from './types';
import { useModalPresence } from './utils/useModalPresence';
import { SPRINGS } from './motion/tokens';

export const OverlayApp: React.FC = () => {
  const [snap, setSnap] = useState<OverlayFrame | null>(null);
  const [trayMenu, setTrayMenu] = useState<TrayMenuOpenPayload | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const snapRef = useRef<OverlayFrame | null>(null);
  snapRef.current = snap;
  const trayMenuRef = useRef<TrayMenuOpenPayload | null>(null);
  trayMenuRef.current = trayMenu;
  const trayOpenedAtRef = useRef(0);
  const wasOverlayActiveRef = useRef(false);
  const lastRequestIdRef = useRef(0);

  const dispatch = useCallback((action: OverlayAction) => {
    void invoke('overlay_dispatch', { action }).catch(() => {
      void emit(OVERLAY_ACTION_EVENT, action);
    });
  }, []);

  useEffect(() => {
    let unSync: (() => void) | null = null;
    let unCloseReq: (() => void) | null = null;
    let unBlur: (() => void) | null = null;
    let unTrayOpen: (() => void) | null = null;
    let unTrayClose: (() => void) | null = null;
    let disposed = false;

    void listen<TrayMenuOpenPayload>('aura://tray-menu-open', (evt) => {
      if (!disposed) {
        trayOpenedAtRef.current = performance.now();
        setTrayMenu(evt.payload);
      }
    }).then((fn) => {
      if (disposed) fn();
      else unTrayOpen = fn;
    });

    void listen('aura://tray-menu-close', () => {
      if (!disposed) setTrayMenu(null);
    }).then((fn) => {
      if (disposed) fn();
      else unTrayClose = fn;
    });

    void listen<OverlayFrame>(OVERLAY_SYNC_EVENT, (evt) => {
      if (disposed) return;
      if (evt.payload.requestId < lastRequestIdRef.current) return;
      lastRequestIdRef.current = evt.payload.requestId;
      setSnap(evt.payload);
    }).then((fn) => {
      if (disposed) fn();
      else {
        unSync = fn;
        void emit(OVERLAY_READY_EVENT, {});
      }
    });

    void listen( 'aura://overlay-close-request', () => {
      if (!disposed) dispatch({ type: 'close-all' });
    }).then((fn) => {
      if (disposed) fn();
      else unCloseReq = fn;
    });

    // Auto-dismiss transient ContextMenu if user focuses another app (e.g. clicks Explorer / Alt+Tab).
    // Never dismiss dialogs on blur because native file/folder pickers temporarily take focus.
    void listen('aura://overlay-blur', () => {
      if (disposed) return;
      if (trayMenuRef.current && performance.now() - trayOpenedAtRef.current > 160) {
        setTrayMenu(null);
      }
      const cur = snapRef.current;
      if (
        cur &&
        cur.contextMenu &&
        !(cur.contextMenu.type === 'widget' && cur.contextMenu.editor) &&
        !cur.settingsOpen &&
        !cur.onboardingOpen &&
        !cur.pickerTarget &&
        !cur.cityPickerWidgetId &&
        !cur.renamingTarget &&
        !cur.expandedFolderId &&
        !cur.expandedWeatherId &&
        !cur.widgetGalleryTarget
      ) {
        dispatch({ type: 'close-context-menu' });
      }
    }).then((fn) => {
      if (disposed) fn();
      else unBlur = fn;
    });

    return () => {
      disposed = true;
      unSync?.();
      unCloseReq?.();
      unBlur?.();
      unTrayOpen?.();
      unTrayClose?.();
    };
  }, [dispatch]);

  const renamingTarget = snap?.renamingTarget ?? null;
  useEffect(() => {
    if (renamingTarget) setRenameDraft(renamingTarget.title);
  }, [renamingTarget?.id, renamingTarget?.kind, renamingTarget?.title]);

  const uiDark = snap
    ? snap.settings.glassTheme === 'dark' ||
      (snap.settings.glassTheme === 'auto' && snap.wallpaper.isDark)
    : false;
  const effectiveSeed = trayMenu?.wallpaperSeed ?? snap?.wallpaperSeed ?? null;
  const effectiveDark = trayMenu ? trayMenu.isDark : uiDark;

  React.useLayoutEffect(() => {
    if (!effectiveSeed) return;
    applyMd3Scheme(document.documentElement, effectiveSeed, effectiveDark);
  }, [effectiveSeed, effectiveDark]);

  React.useLayoutEffect(() => {
    if (snap?.weatherSnapshots) {
      seedWeatherCache(snap.weatherSnapshots);
    }
  }, [snap?.weatherSnapshots]);

  const expandedFolder = useMemo(
    () => (snap ? snap.folders.find((f) => f.id === snap.expandedFolderId) ?? null : null),
    [snap]
  );

  const expandedWeatherWidget = useMemo(
    () =>
      snap
        ? snap.widgets.find(
            (w) => w.id === snap.expandedWeatherId && w.kind === 'weather-clock'
          ) ?? null
        : null,
    [snap]
  );

  const galleryWidget = useMemo(() => {
    const target = snap?.widgetGalleryTarget;
    if (!snap || !target || target.mode !== 'switch') return null;
    return snap.widgets.find((w) => w.id === target.widgetId) ?? null;
  }, [snap]);

  const cityPickerWidget = useMemo(
    () => (snap ? snap.widgets.find((w) => w.id === snap.cityPickerWidgetId) ?? null : null),
    [snap]
  );

  const resolvedContextMenu = useMemo(() => {
    const m = snap?.contextMenu;
    if (!snap || !m) return null;
    if (m.type === 'desktop-icon') {
      return {
        ...m,
        icon: snap.icons.find((ic) => ic.id === m.icon.id) ?? m.icon,
      };
    }
    if (m.type === 'widget' || m.type === 'cabinet' || m.type === 'cabinet-item') {
      return {
        ...m,
        widget: snap.widgets.find((w) => w.id === m.widget.id) ?? m.widget,
      };
    }
    const latestFolder = snap.folders.find((f) => f.id === m.folder.id) ?? m.folder;
    if (m.type === 'item') {
      return {
        ...m,
        folder: latestFolder,
        item: latestFolder.items.find((i) => i.id === m.item.id) ?? m.item,
      };
    }
    return {
      ...m,
      folder: latestFolder,
    };
  }, [snap]);

  const folderPresence = useModalPresence(!!expandedFolder);
  const weatherPresence = useModalPresence(!!expandedWeatherWidget);
  const galleryPresence = useModalPresence(!!snap?.widgetGalleryTarget);
  const menuPresence = useModalPresence(!!snap?.contextMenu);
  const settingsPresence = useModalPresence(!!snap?.settingsOpen);
  const onboardingPresence = useModalPresence(!!snap?.onboardingOpen);
  const pickerPresence = useModalPresence(!!snap?.pickerTarget);
  const cityPickerPresence = useModalPresence(!!cityPickerWidget);
  const renamePresence = useModalPresence(!!renamingTarget);
  const mcpConfirmPresence = useModalPresence(!!snap?.mcpConfirm);
  const trayMenuPresence = useModalPresence(!!trayMenu, 260);

  const regularModalActive = !!(
    folderPresence.active ||
    weatherPresence.active ||
    galleryPresence.active ||
    menuPresence.active ||
    settingsPresence.active ||
    onboardingPresence.active ||
    pickerPresence.active ||
    cityPickerPresence.active ||
    renamePresence.active ||
    mcpConfirmPresence.active ||
    snap?.initError
  );
  const isOverlayActive = regularModalActive || trayMenuPresence.active;

  React.useLayoutEffect(() => {
    if (regularModalActive) {
      wasOverlayActiveRef.current = true;
      window.aura?.setModalActive(true, snap?.displayId);
    } else if (trayMenuPresence.active) {
      // Rust open_tray_menu already positioned and raised overlay as HWND_TOPMOST on the clicked monitor.
      wasOverlayActiveRef.current = true;
    } else if (wasOverlayActiveRef.current) {
      wasOverlayActiveRef.current = false;
      window.aura?.setModalActive(false);
      // Release retained snapshot & unmount idle overlay tree once all exit animations complete.
      setSnap(null);
    }
  }, [
    regularModalActive,
    trayMenuPresence.active,
    snap?.displayId,
    snap?.wallpaper.workAreaWidth,
    snap?.wallpaper.workAreaHeight,
  ]);

  // Acknowledge after the native window is actually visible and the compositor
  // has had a frame to present the new React tree. Cancel stale acknowledgements.
  React.useLayoutEffect(() => {
    if (!snap || !regularModalActive) return;
    const { requestId } = snap;
    let cancelled = false;
    let raf = requestAnimationFrame(() => {
      raf = requestAnimationFrame(async () => {
        try {
          const visible = await invoke<boolean>('overlay_visible');
          if (visible && !cancelled) dispatch({ type: 'overlay-painted', requestId });
        } catch (error) { console.error(error); }
      });
    });
    return () => { cancelled = true; cancelAnimationFrame(raf); };
  }, [snap?.requestId, regularModalActive, dispatch]);

  const handleTrayCommand = useCallback(
    async (command: string, payload?: unknown): Promise<Record<string, unknown> | void> => {
      try {
        const res = await invoke<unknown>('tray_menu_command', { command, payload });
        if (res && typeof res === 'object') return res as Record<string, unknown>;
      } catch (error) {
        console.error(error);
      }
    },
    []
  );

  if (!snap && !trayMenuPresence.active) return null;

  if (!snap) {
    return (
      <MotionConfig reducedMotion="user">
        <div
          className="relative h-screen w-screen overflow-hidden bg-transparent"
          onContextMenu={(e) => e.preventDefault()}
        >
          <AnimatePresence onExitComplete={trayMenuPresence.onExitComplete}>
            {trayMenu && (
              <TrayMenu
                key={`tray-menu-${trayMenu.id}`}
                data={trayMenu}
                onClose={() => setTrayMenu(null)}
                onCommand={handleTrayCommand}
              />
            )}
          </AnimatePresence>
        </div>
      </MotionConfig>
    );
  }

  if (snap.initError) {
    return (
      <div className="grid h-screen place-items-center">
        <button
          className="md3-dialog md3-btn-filled px-6 py-4 text-sm font-medium"
          onClick={() => dispatch({ type: 'reload-app' })}
        >
          加载失败，已暂停写入。点击重试
        </button>
      </div>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider workAreaWidth={snap.wallpaper.workAreaWidth} workAreaHeight={snap.wallpaper.workAreaHeight}
        disabled={(!expandedFolder && !expandedWeatherWidget) || !!snap.contextMenu || snap.settingsOpen || !!snap.onboardingOpen || !!snap.pickerTarget || !!snap.widgetGalleryTarget || !!cityPickerWidget}>
      <div
        className="relative h-screen w-screen overflow-hidden bg-transparent"
        onContextMenu={(e) => e.preventDefault()}
      >
        <AnimatePresence onExitComplete={folderPresence.onExitComplete}>
          {expandedFolder && (
            <ExpandedFolderOverlay
              key={`expanded-${expandedFolder.id}`}
              folder={expandedFolder}
              allFolders={snap.folders}
              allWidgets={snap.widgets}
              allIcons={snap.icons}
              originGeometry={snap.expandOrigin}
              settings={snap.settings}
              wallpaper={snap.wallpaper}
              crossWindow
              onPreviewOutside={(folderId, itemId) => dispatch({ type: 'preview-outside', folderId, itemId })}
              onClose={() => dispatch({ type: 'close-expanded' })}
              onLaunchItem={(folderId, item) => dispatch({ type: 'launch-item', item, folderId })}
              onRename={(folderId, title) => dispatch({ type: 'rename-folder', folderId, title })}
              onReorderItems={(folderId, fromIndex, toIndex) =>
                dispatch({ type: 'reorder-folder-items', folderId, fromIndex, toIndex })
              }
              onToggleSortMode={(folderId) =>
                dispatch({ type: 'toggle-folder-sort-mode', folderId })
              }
              onDropOutside={(sourceFolderId, item, target, dropX, dropY) =>
                dispatch({
                  type: 'drop-folder-item-outside',
                  sourceFolderId,
                  item,
                  target,
                  dropX,
                  dropY,
                })
              }
              onOpenPicker={(folderId) => dispatch({ type: 'open-folder-picker', folderId })}
              isFileDragOver={
                snap.dropHit?.kind === 'folder' && snap.dropHit.id === expandedFolder.id
              }
              onItemContextMenu={(e, f, item) =>
                dispatch({
                  type: 'open-item-context-menu',
                  x: e.clientX,
                  y: e.clientY,
                  folderId: f.id,
                  item,
                })
              }
              onToggleExpandMode={() => dispatch({ type: 'toggle-expand-mode' })}
            />
          )}
        </AnimatePresence>

        <AnimatePresence onExitComplete={weatherPresence.onExitComplete}>
          {expandedWeatherWidget && (
            <ExpandedWeatherOverlay
              key={`weather-detail-${expandedWeatherWidget.id}`}
              widget={expandedWeatherWidget}
              origin={snap.weatherExpandOrigin}
              initialSnapshot={getCachedWeatherSnapshot(
                (expandedWeatherWidget.config as WeatherClockConfig | undefined) ?? {}
              )}
              settings={snap.settings}
              wallpaper={snap.wallpaper}
              refreshNonce={snap.weatherRefreshNonce}
              crossWindow
              onClose={() => dispatch({ type: 'close-weather-detail' })}
              onRefresh={() => dispatch({ type: 'refresh-weather' })}
              onOpenCityPicker={(widgetId) => dispatch({ type: 'open-city-picker', widgetId })}
              onOpenStyleGallery={(widgetId) =>
                dispatch({ type: 'open-widget-gallery', target: { mode: 'switch', widgetId } })
              }
              onUpdateConfig={(widgetId, patch) =>
                dispatch({ type: 'update-weather-config', widgetId, patch })
              }
              onToggleExpandMode={() => dispatch({ type: 'toggle-expand-mode' })}
            />
          )}
        </AnimatePresence>

        <AnimatePresence onExitComplete={menuPresence.onExitComplete}>
          {resolvedContextMenu && (
            <ContextMenu
              menu={resolvedContextMenu}
              wallpaper={snap.wallpaper}
              onOpenMail={(widgetId, mode, accountId) => dispatch({type:'open-mail-detail', widgetId, mode, accountId})}
              onOpenCalendar={(widgetId, date, view) => dispatch({type:'open-calendar-detail', widgetId, date, view})}
              onEditTodo={widgetId => dispatch({type:'edit-todo', widgetId})}
              settings={snap.settings}
              workAreaWidth={snap.wallpaper.workAreaWidth}
              workAreaHeight={snap.wallpaper.workAreaHeight}
              displayId={snap.displayId}
              displayNames={snap.displayNames}
              onCopyScreen={(id, destination) => dispatch({ type: 'copy-screen', id, destination })}
              onPreview={(id, rect) => dispatch({ type: 'resize-preview', id, rect })}
              onResizeAt={(id, box) => dispatch({ type: 'resize-at', id, ...box })}
              onClose={() => dispatch({ type: 'close-context-menu' })}
              onExpandFolder={(folderId) => dispatch({ type: 'expand-folder', folderId })}
              onResizeFolder={(folderId, cols, rows) =>
                dispatch({ type: 'resize-folder', folderId, cols, rows })
              }
              onToggleFolderItemLabels={(folderId) =>
                dispatch({ type: 'toggle-folder-item-labels', folderId })
              }
              onSetFolderSortMode={(folderId, mode) =>
                dispatch({ type: 'set-folder-sort-mode', folderId, mode })
              }
              onToggleItemPin={(folderId, itemId) =>
                dispatch({ type: 'toggle-item-pin', folderId, itemId })
              }
              onExtractItemToDesktop={(folderId, item) =>
                dispatch({ type: 'extract-item-to-desktop', folderId, item })
              }
              onOpenPicker={(folderId) => dispatch({ type: 'open-folder-picker', folderId })}
              onOpenDesktopIconPicker={() => dispatch({ type: 'open-desktop-icon-picker' })}
              onPickFiles={(id) => dispatch({ type: 'pick-files', kind: 'folder', id })}
              onRenameFolder={(id) => dispatch({ type: 'open-rename', kind: 'folder', id })}
              onDeleteFolder={(folderId) => dispatch({ type: 'delete-folder', folderId })}
              onCreateFolder={(cols, rows) => dispatch({ type: 'create-folder', cols, rows })}
              onCreateFileCabinet={() => dispatch({ type: 'create-file-cabinet' })}
              onCreateWeatherWidget={() => dispatch({ type: 'create-weather-widget' })}
              onOpenWeatherDetail={(widgetId) =>
                dispatch({ type: 'open-weather-detail', widgetId })
              }
              onOpenWidgetGallery={(target) =>
                dispatch({ type: 'open-widget-gallery', target })
              }
              onSwitchWidgetStyle={(widgetId, styleId, cols, rows) =>
                dispatch({ type: 'switch-widget-style', widgetId, styleId, cols, rows })
              }
              onResizeWidget={(widgetId, cols, rows) =>
                dispatch({ type: 'resize-widget', widgetId, cols, rows })
              }
              onSaveUtility={(widgetId, patch) => dispatch({type:'save-utility', widgetId, patch})}
              onSaveCustomConfig={(widgetId, settings) =>
                dispatch({ type: 'update-custom-widget-config', widgetId, settings })
              }
              onUpdateWidgetConfig={(widgetId, patch) =>
                dispatch({ type: 'update-weather-config', widgetId, patch })
              }
              onUpdateCabinetConfig={(widgetId, patch) =>
                dispatch({ type: 'update-cabinet-config', widgetId, patch })
              }
              onMapCabinet={(widgetId) => dispatch({ type: 'map-cabinet', widgetId })}
              onOpenCabinetPicker={(widgetId) =>
                dispatch({ type: 'open-cabinet-picker', widgetId })
              }
              onPickCabinetFiles={(id) => dispatch({ type: 'pick-files', kind: 'cabinet', id })}
              onPickCabinetFolders={(id) =>
                dispatch({ type: 'pick-folders', kind: 'cabinet', id })
              }
              onTool={tool => dispatch({ type: 'tool', tool })}
              onRenameCabinet={(id) => dispatch({ type: 'open-rename', kind: 'cabinet', id })}
              onRemoveCabinetItem={(widgetId, itemId) =>
                dispatch({ type: 'remove-cabinet-item', widgetId, itemId })
              }
              onOpenCityPicker={(widgetId) => dispatch({ type: 'open-city-picker', widgetId })}
              onRefreshWeather={() => dispatch({ type: 'refresh-weather' })}
              onDeleteWidget={(widgetId) => dispatch({ type: 'delete-widget', widgetId })}
              onToggleExpandMode={() => dispatch({ type: 'toggle-expand-mode' })}
              onOpenSettings={() => dispatch({ type: 'open-settings' })}
              onLaunchItem={(item, folderId) => dispatch({ type: 'launch-item', item, folderId })}
              onLaunchDesktopIcon={(iconId, item) =>
                dispatch({ type: 'launch-desktop-icon', iconId, item })
              }
              onRenameDesktopIcon={(id) => dispatch({ type: 'open-rename', kind: 'icon', id })}
              onFolderizeDesktopIcon={(iconId) =>
                dispatch({ type: 'folderize-desktop-icon', iconId })
              }
              onRemoveDesktopIcon={(iconId) => dispatch({ type: 'remove-desktop-icon', iconId })}
              onOpenItemLocation={(it) =>
                dispatch({ type: 'open-item-location', targetPath: it.targetPath })
              }
              onRemoveItem={(folderId, itemId) =>
                dispatch({ type: 'remove-folder-item', folderId, itemId })
              }
            />
          )}
        </AnimatePresence>

        {settingsPresence.active && (
          <React.Suspense fallback={null}>
            <AnimatePresence onExitComplete={settingsPresence.onExitComplete}>
              {snap.settingsOpen && snap.tool && snap.workspace && <DesktopTools key={snap.tool} mode={snap.tool}
                state={snap.workspace} displayId={snap.displayId} command={command=>dispatch({type:'desktop-command',command})} onClose={() => dispatch({ type: 'close-settings' })}
                onRestore={data => dispatch({ type: 'restore-layout', data })} />}
              {snap.settingsOpen && !snap.tool && (
                <LazySettingsModal
                  onGuide={()=>dispatch({type:'show-guide'})}
                  settings={snap.settings}
                  palette={snap.palettePreview}
                  onChange={(patch) => dispatch({ type: 'update-settings', patch })}
                  onCreateFolder={(cols, rows) => dispatch({ type: 'create-folder', cols, rows })}
                  onAddDesktopIcons={() => dispatch({ type: 'open-desktop-icon-picker' })}
                  onCreateFileCabinet={() => dispatch({ type: 'create-file-cabinet' })}
                  onCreateWeatherWidget={() => dispatch({ type: 'create-weather-widget' })}
                  onOpenWidgetGallery={(kind) =>
                    dispatch({ type: 'open-widget-gallery', target: { mode: 'create', kind } })
                  }
                  onCreateCustomWidget={(widgetId, styleId, cols, rows) =>
                    dispatch({ type: 'create-custom-widget', widgetId, styleId, cols, rows })
                  }
                  onRefreshWallpaper={() => dispatch({ type: 'refresh-wallpaper' })}
                  onClose={() => dispatch({ type: 'close-settings' })}
                />
              )}
            </AnimatePresence>
          </React.Suspense>
        )}

        {onboardingPresence.active && (
          <React.Suspense fallback={null}>
            <AnimatePresence onExitComplete={onboardingPresence.onExitComplete}>
              {snap.onboardingOpen && (
                <LazyOnboardingModal
                  key="onboarding-modal"
                  settings={snap.settings}
                  palette={snap.palettePreview}
                  folders={snap.folders}
                  widgets={snap.widgets}
                  onChangeSettings={(patch) => dispatch({ type: 'update-settings', patch })}
                  onCreateFolder={(cols, rows) => dispatch({ type: 'create-folder', cols, rows })}
                  onCreateFileCabinet={() => dispatch({ type: 'create-file-cabinet' })}
                  onCreateStyledWidget={(kind, styleId, cols, rows) =>
                    dispatch({ type: 'create-styled-widget', kind, styleId, cols, rows })
                  }
                  onComplete={() => dispatch({ type: 'complete-onboarding' })}
                />
              )}
            </AnimatePresence>
          </React.Suspense>
        )}

        {pickerPresence.active && (
          <React.Suspense fallback={null}>
            <AnimatePresence onExitComplete={pickerPresence.onExitComplete}>
              {snap.pickerTarget && (
                <LazyDesktopPickerModal
                  target={snap.pickerTarget}
                  onAddPaths={(t, paths) =>
                    dispatch({ type: 'add-paths', kind: t.kind, id: t.id, paths })
                  }
                  onPickLocalFiles={(t) => dispatch({ type: 'pick-files', kind: t.kind, id: t.id })}
                  onPickLocalFolders={
                    snap.pickerTarget.kind === 'desktop-icons'
                      ? undefined
                      : (t) =>
                          dispatch({
                            type: 'pick-folders',
                            kind: t.kind === 'cabinet' ? 'cabinet' : 'folder',
                            id: t.id,
                          })
                  }
                  onClose={() => dispatch({ type: 'close-picker' })}
                />
              )}
            </AnimatePresence>
          </React.Suspense>
        )}

        {galleryPresence.active && (
          <React.Suspense fallback={null}>
            <AnimatePresence onExitComplete={galleryPresence.onExitComplete}>
              {snap.widgetGalleryTarget && (
                <LazyWidgetGalleryModal
                  target={snap.widgetGalleryTarget}
                  widget={galleryWidget}
                  settings={snap.settings}
                  wallpaper={snap.wallpaper}
                  cachedWeather={getCachedWeatherSnapshot(
                    ((galleryWidget?.config as WeatherClockConfig | undefined) ?? {})
                  )}
                  onCreateWidget={(kind, styleId, cols, rows) =>
                    dispatch({ type: 'create-styled-widget', kind, styleId, cols, rows })
                  }
                  onCreateCustomWidget={(widgetId, styleId, cols, rows) =>
                    dispatch({ type: 'create-custom-widget', widgetId, styleId, cols, rows })
                  }
                  onSwitchWidgetStyle={(widgetId, styleId, cols, rows) =>
                    dispatch({ type: 'switch-widget-style', widgetId, styleId, cols, rows })
                  }
                  onApplyMaterial={(material) =>
                    dispatch({ type: 'update-settings', patch: { material } })
                  }
                  onClose={() => dispatch({ type: 'close-widget-gallery' })}
                />
              )}
            </AnimatePresence>
          </React.Suspense>
        )}

        {cityPickerPresence.active && (
          <React.Suspense fallback={null}>
            <AnimatePresence onExitComplete={cityPickerPresence.onExitComplete}>
              {cityPickerWidget && (
                <LazyCityPickerModal
                  widget={cityPickerWidget}
                  onSelectCity={(widgetId, patch) =>
                    dispatch({ type: 'update-weather-config', widgetId, patch })
                  }
                  onClose={() => dispatch({ type: 'close-city-picker' })}
                />
              )}
            </AnimatePresence>
          </React.Suspense>
        )}

        <AnimatePresence onExitComplete={renamePresence.onExitComplete}>
          {renamingTarget && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.14 }}
              onClick={() => dispatch({ type: 'close-rename' })}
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
                      dispatch({
                        type: 'update-cabinet-config',
                        widgetId: renamingTarget.id,
                        patch: { title: trimmed },
                      });
                    } else if (renamingTarget.kind === 'icon') {
                      dispatch({
                        type: 'rename-desktop-icon',
                        iconId: renamingTarget.id,
                        name: trimmed,
                      });
                    } else {
                      dispatch({
                        type: 'rename-folder',
                        folderId: renamingTarget.id,
                        title: trimmed,
                      });
                    }
                  }
                  dispatch({ type: 'close-rename' });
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
                    if (e.key === 'Escape') dispatch({ type: 'close-rename' });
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
                    onClick={() => dispatch({ type: 'close-rename' })}
                    className="md3-btn md3-btn-text"
                  >
                    取消
                  </button>
                  <button type="submit" className="md3-btn md3-btn-filled">
                    保存
                  </button>
                </div>
              </motion.form>
            </motion.div>
          )}
        </AnimatePresence>
        {mcpConfirmPresence.active && (
          <React.Suspense fallback={null}>
            <AnimatePresence onExitComplete={mcpConfirmPresence.onExitComplete}>
              {snap.mcpConfirm && (
                <LazyMcpConfirmModal
                  key={`mcp-confirm-${snap.mcpConfirm.id}`}
                  request={snap.mcpConfirm}
                  onResolve={(id, approved) =>
                    dispatch({ type: 'resolve-mcp-confirm', id, approved })
                  }
                />
              )}
            </AnimatePresence>
          </React.Suspense>
        )}
        <AnimatePresence onExitComplete={trayMenuPresence.onExitComplete}>
          {trayMenu && (
            <TrayMenu
              key={`tray-menu-${trayMenu.id}`}
              data={trayMenu}
              onClose={() => setTrayMenu(null)}
              onCommand={handleTrayCommand}
            />
          )}
        </AnimatePresence>
      </div>
      </TooltipProvider>
    </MotionConfig>
  );
};
