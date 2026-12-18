import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion, MotionConfig } from 'motion/react';
import {
  AppSettings,
  AppState,
  FolderItem,
  FolderWidget,
  WallpaperInfo,
} from './types';
import { clampFolderPosition, computeFolderMetrics, getFolderHitRect } from './utils/layout';
import { FolderCard } from './components/FolderCard';
import { ExpandedFolderOverlay } from './components/ExpandedFolderOverlay';
import { ContextMenu, ContextMenuState } from './components/ContextMenu';
import { SettingsModal } from './components/SettingsModal';
import { DesktopPickerModal } from './components/DesktopPickerModal';
import { SPRINGS } from './motion/tokens';
import { onNativeFileDrop } from './bridge/tauriBridge';

const DEFAULT_WALLPAPER: WallpaperInfo = {
  url: null,
  screenWidth: window.screen.width,
  screenHeight: window.screen.height,
  workAreaX: 0,
  workAreaY: 0,
  workAreaWidth: window.innerWidth,
  workAreaHeight: window.innerHeight,
  isDark: false,
};

const DEFAULT_SETTINGS: AppSettings = {
  expandMode: 'hyperos',
  glassTheme: 'auto',
  cardRadius: 24,
  glassOpacity: 0.34,
  blurAmount: 24,
  iconSize: 56,
  showFolderTitle: true,
  snapToGrid: true,
  launchAtLogin: false,
  pinToDesktop: true,
};

export const App: React.FC = () => {
  const [folders, setFolders] = useState<FolderWidget[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [wallpaper, setWallpaper] = useState<WallpaperInfo>(DEFAULT_WALLPAPER);
  const [loaded, setLoaded] = useState(false);

  const [expandedFolderId, setExpandedFolderId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pickerFolderId, setPickerFolderId] = useState<string | null>(null);
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [isDraggingFolder, setIsDraggingFolder] = useState(false);

  const saveTimerRef = useRef<number | null>(null);

  // Initial load from Electron main process
  useEffect(() => {
    let active = true;
    Promise.all([window.aura.getState(), window.aura.getWallpaper()])
      .then(([st, wp]) => {
        if (!active) return;
        setFolders(st.folders || []);
        setSettings({ ...DEFAULT_SETTINGS, ...(st.settings || {}) });
        setWallpaper(wp);
        setLoaded(true);
      })
      .catch((err) => {
        console.error('Init failed:', err);
        setLoaded(true);
      });

    const unsubWp = window.aura.onWallpaperChanged((wp) => setWallpaper(wp));
    return () => {
      active = false;
      unsubWp();
    };
  }, []);

  // Persist state debounced
  const scheduleSave = useCallback((nextFolders: FolderWidget[], nextSettings: AppSettings) => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      const payload: AppState = { folders: nextFolders, settings: nextSettings };
      window.aura.saveState(payload).catch(() => {});
    }, 180);
  }, []);

  const updateFolders = useCallback(
    (updater: (prev: FolderWidget[]) => FolderWidget[]) => {
      setFolders((prev) => {
        const next = updater(prev);
        scheduleSave(next, settings);
        return next;
      });
    },
    [scheduleSave, settings]
  );

  const updateSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        scheduleSave(folders, next);
        return next;
      });
    },
    [folders, scheduleSave]
  );

  // Sync desktop folder hit-rects with Electron main process for 100% native Win11 click-through!
  useEffect(() => {
    if (!loaded) return;
    const rects = folders.map((f) => getFolderHitRect(f, settings));
    window.aura.updateHitRects(rects);
  }, [folders, settings, loaded]);

  // Sync modal active flag (expanded folder / context menu / settings / picker / drag)
  const isModalActive =
    expandedFolderId !== null ||
    contextMenu !== null ||
    settingsOpen ||
    pickerFolderId !== null ||
    renamingFolderId !== null ||
    isDraggingFolder;

  useEffect(() => {
    window.aura.setModalActive(isModalActive);
  }, [isModalActive]);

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
        m.height + 26,
        wallpaper.workAreaWidth,
        wallpaper.workAreaHeight,
        settings.snapToGrid
      );
      const created: FolderWidget = { ...tempFolder, x: pos.x, y: pos.y };
      updateFolders((prev) => [...prev, created]);
      // Open picker right away so user can fill it effortlessly
      setPickerFolderId(id);
    },
    [folders.length, settings, updateFolders, wallpaper]
  );

  // Listen to System Tray & Native Windows Context Menu actions
  useEffect(() => {
    return window.aura.onTrayAction((action, payload) => {
      const pos =
        payload && typeof payload === 'object' && 'x' in (payload as Record<string, unknown>)
          ? (payload as { x: number; y: number })
          : undefined;
      if (action === 'new-large') {
        createFolder(2, 2, pos);
      } else if (action === 'new-small') {
        createFolder(1, 1, pos);
      } else if (action === 'open-settings') {
        setExpandedFolderId(null);
        setContextMenu(null);
        setSettingsOpen(true);
      } else if (action === 'set-expand-mode' && (payload === 'hyperos' || payload === 'bubble')) {
        updateSettings({ expandMode: payload });
      }
    });
  }, [createFolder, updateSettings]);

  // Folder operations
  const handleMoveFolder = useCallback(
    (folderId: string, x: number, y: number) => {
      updateFolders((prev) =>
        prev.map((f) => (f.id === folderId ? { ...f, x, y } : f))
      );
    },
    [updateFolders]
  );

  const handleResizeFolder = useCallback(
    (folderId: string, cols: number, rows: number) => {
      updateFolders((prev) =>
        prev.map((f) => {
          if (f.id !== folderId) return f;
          const updated = { ...f, cols, rows };
          const m = computeFolderMetrics(updated, settings);
          const clamped = clampFolderPosition(
            updated.x,
            updated.y,
            m.width,
            m.height + 26,
            wallpaper.workAreaWidth,
            wallpaper.workAreaHeight,
            settings.snapToGrid
          );
          return { ...updated, x: clamped.x, y: clamped.y };
        })
      );
    },
    [settings, updateFolders, wallpaper]
  );

  const handleRenameFolder = useCallback(
    (folderId: string, title: string) => {
      updateFolders((prev) =>
        prev.map((f) => (f.id === folderId ? { ...f, title } : f))
      );
    },
    [updateFolders]
  );

  const handleDeleteFolder = useCallback(
    (folderId: string) => {
      if (expandedFolderId === folderId) setExpandedFolderId(null);
      updateFolders((prev) => prev.filter((f) => f.id !== folderId));
    },
    [expandedFolderId, updateFolders]
  );

  const handleAddPaths = useCallback(
    async (folderId: string, paths: string[]) => {
      if (!paths.length) return;
      const newItems = await window.aura.importPaths(paths);
      if (!newItems.length) return;
      updateFolders((prev) =>
        prev.map((f) => {
          if (f.id !== folderId) return f;
          const existing = new Set(f.items.map((i) => i.targetPath.toLowerCase()));
          const deduped = newItems.filter(
            (n) => !existing.has(n.targetPath.toLowerCase())
          );
          return { ...f, items: [...f.items, ...deduped] };
        })
      );
    },
    [updateFolders]
  );

  const handleDropFiles = useCallback(
    (folderId: string, fileList: FileList) => {
      const paths: string[] = [];
      for (let i = 0; i < fileList.length; i++) {
        const p = window.aura.getPathForFile(fileList[i]);
        if (p) paths.push(p);
      }
      if (paths.length > 0) {
        handleAddPaths(folderId, paths);
      }
    },
    [handleAddPaths]
  );

  // Listen to native Tauri v2 OS drag-and-drop events (exact file paths + DIP coordinates)
  useEffect(() => {
    return onNativeFileDrop(({ paths, x, y }) => {
      if (!paths.length) return;
      if (expandedFolderId) {
        handleAddPaths(expandedFolderId, paths);
        return;
      }
      const target = folders.find((f) => {
        const r = getFolderHitRect(f, settings);
        return (
          x >= r.x - 16 &&
          x <= r.x + r.width + 16 &&
          y >= r.y - 16 &&
          y <= r.y + r.height + 16
        );
      });
      if (target) {
        handleAddPaths(target.id, paths);
      }
    });
  }, [expandedFolderId, folders, handleAddPaths, settings]);

  const handlePickLocalFiles = useCallback(
    async (folderId: string) => {
      const items = await window.aura.pickFiles();
      if (!items.length) return;
      updateFolders((prev) =>
        prev.map((f) => {
          if (f.id !== folderId) return f;
          const existing = new Set(f.items.map((i) => i.targetPath.toLowerCase()));
          const deduped = items.filter(
            (n) => !existing.has(n.targetPath.toLowerCase())
          );
          return { ...f, items: [...f.items, ...deduped] };
        })
      );
    },
    [updateFolders]
  );

  const handleReorderItems = useCallback(
    (folderId: string, fromIdx: number, toIdx: number) => {
      updateFolders((prev) =>
        prev.map((f) => {
          if (f.id !== folderId) return f;
          const next = [...f.items];
          const [moved] = next.splice(fromIdx, 1);
          next.splice(toIdx, 0, moved);
          return { ...f, items: next };
        })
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

  const handleLaunchItem = useCallback((item: FolderItem) => {
    window.aura.launchItem(item.targetPath).catch(() => {});
  }, []);

  const handleToggleExpandMode = useCallback(() => {
    updateSettings({
      expandMode: settings.expandMode === 'hyperos' ? 'bubble' : 'hyperos',
    });
  }, [settings.expandMode, updateSettings]);

  const handleRefreshWallpaper = useCallback(async () => {
    const wp = await window.aura.refreshWallpaper();
    setWallpaper(wp);
  }, []);

  const expandedFolder = useMemo(
    () => folders.find((f) => f.id === expandedFolderId) || null,
    [folders, expandedFolderId]
  );

  const pickerFolder = useMemo(
    () => folders.find((f) => f.id === pickerFolderId) || null,
    [folders, pickerFolderId]
  );

  const renamingFolder = useMemo(
    () => folders.find((f) => f.id === renamingFolderId) || null,
    [folders, renamingFolderId]
  );

  if (!loaded) return null;

  return (
    <MotionConfig reducedMotion="user">
      <LayoutGroup>
        <div className="relative h-screen w-screen overflow-hidden bg-transparent">
          {/* Desktop Folder Cards (Independent widgets; empty areas pass right-clicks to native Win11!) */}
          {folders.map((folder) => (
            <FolderCard
              key={folder.id}
              folder={folder}
              settings={settings}
              wallpaper={wallpaper}
              isExpanded={expandedFolderId === folder.id}
              onExpand={(id) => {
                setContextMenu(null);
                setExpandedFolderId(id);
              }}
              onLaunchItem={handleLaunchItem}
              onMoveFolder={handleMoveFolder}
              onDragActiveChange={setIsDraggingFolder}
              onDropFiles={handleDropFiles}
              onFolderContextMenu={(e, f) =>
                setContextMenu({ type: 'folder', x: e.clientX, y: e.clientY, folder: f })
              }
              onItemContextMenu={(e, f, item) =>
                setContextMenu({
                  type: 'item',
                  x: e.clientX,
                  y: e.clientY,
                  folder: f,
                  item,
                })
              }
            />
          ))}

          {/* Expanded Folder Overlay (HyperOS Full-Screen Blur OR Frosted Glass Bubble) */}
          <AnimatePresence>
            {expandedFolder && (
              <ExpandedFolderOverlay
                key={`expanded-${expandedFolder.id}`}
                folder={expandedFolder}
                settings={settings}
                wallpaper={wallpaper}
                onClose={() => setExpandedFolderId(null)}
                onLaunchItem={handleLaunchItem}
                onRename={handleRenameFolder}
                onReorderItems={handleReorderItems}
                onOpenPicker={(fid) => setPickerFolderId(fid)}
                onDropFiles={handleDropFiles}
                onItemContextMenu={(e, f, item) =>
                  setContextMenu({
                    type: 'item',
                    x: e.clientX,
                    y: e.clientY,
                    folder: f,
                    item,
                  })
                }
                onToggleExpandMode={handleToggleExpandMode}
              />
            )}
          </AnimatePresence>

          {/* Sleek Frosted Glass Context Menu (only for our folders & icons) */}
          <AnimatePresence>
            {contextMenu && (
              <ContextMenu
                menu={contextMenu}
                settings={settings}
                workAreaWidth={wallpaper.workAreaWidth}
                workAreaHeight={wallpaper.workAreaHeight}
                onClose={() => setContextMenu(null)}
                onExpandFolder={(id) => setExpandedFolderId(id)}
                onResizeFolder={handleResizeFolder}
                onOpenPicker={(id) => setPickerFolderId(id)}
                onPickFiles={handlePickLocalFiles}
                onRenameFolder={(id) => {
                  const target = folders.find((f) => f.id === id);
                  if (target) {
                    setRenameDraft(target.title);
                    setRenamingFolderId(id);
                  }
                }}
                onDeleteFolder={handleDeleteFolder}
                onCreateFolder={(c, r) => createFolder(c, r)}
                onToggleExpandMode={handleToggleExpandMode}
                onOpenSettings={() => setSettingsOpen(true)}
                onLaunchItem={handleLaunchItem}
                onOpenItemLocation={(it) => window.aura.openItemLocation(it.targetPath)}
                onRemoveItem={handleRemoveItem}
              />
            )}
          </AnimatePresence>

          {/* Settings Panel */}
          <AnimatePresence>
            {settingsOpen && (
              <SettingsModal
                settings={settings}
                onChange={updateSettings}
                onCreateFolder={(c, r) => createFolder(c, r)}
                onRefreshWallpaper={handleRefreshWallpaper}
                onClose={() => setSettingsOpen(false)}
              />
            )}
          </AnimatePresence>

          {/* Desktop Icon Picker */}
          <AnimatePresence>
            {pickerFolder && (
              <DesktopPickerModal
                folder={pickerFolder}
                onAddPaths={handleAddPaths}
                onPickLocalFiles={handlePickLocalFiles}
                onClose={() => setPickerFolderId(null)}
              />
            )}
          </AnimatePresence>

          {/* Quick Rename Glass Dialog */}
          <AnimatePresence>
            {renamingFolder && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setRenamingFolderId(null)}
                className="fixed inset-0 z-[90] flex items-center justify-center bg-black/25 backdrop-blur-[2px]"
              >
                <motion.form
                  initial={{ opacity: 0, scale: 0.92, filter: 'blur(4px)' }}
                  animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
                  exit={{ opacity: 0, scale: 0.94, filter: 'blur(4px)' }}
                  transition={SPRINGS.snappy}
                  onClick={(e) => e.stopPropagation()}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const trimmed = renameDraft.trim();
                    if (trimmed) handleRenameFolder(renamingFolder.id, trimmed);
                    setRenamingFolderId(null);
                  }}
                  className="w-[320px] rounded-3xl p-5 text-white"
                  style={{
                    background: 'rgba(22, 26, 36, 0.9)',
                    backdropFilter: 'blur(28px)',
                    boxShadow:
                      '0 24px 64px rgba(0, 0, 0, 0.5), inset 0 1px 0 rgba(255, 255, 255, 0.2)',
                  }}
                >
                  <div className="mb-3 text-[14px] font-semibold">重命名文件夹</div>
                  <input
                    autoFocus
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setRenamingFolderId(null);
                    }}
                    className="w-full rounded-xl bg-white/12 px-3.5 py-2 text-[14px] text-white outline-none ring-1 ring-white/20 focus:ring-blue-400"
                  />
                  <div className="mt-4 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setRenamingFolderId(null)}
                      className="cursor-pointer rounded-xl bg-white/10 px-3.5 py-1.5 text-[12px] font-medium hover:bg-white/18"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      className="cursor-pointer rounded-xl bg-blue-500 px-4 py-1.5 text-[12px] font-semibold hover:bg-blue-400"
                    >
                      保存
                    </button>
                  </div>
                </motion.form>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </LayoutGroup>
    </MotionConfig>
  );
};

export default App;
