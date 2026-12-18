import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  AppState,
  AuraBridge,
  DesktopEntry,
  FolderItem,
  Rect,
  WallpaperInfo,
} from '../types';

export interface NativeFileDropEvent {
  paths: string[];
  x: number;
  y: number;
}

export function installTauriBridge(): void {
  const bridge: AuraBridge = {
    getState: () => invoke<AppState>('get_state'),
    saveState: (state: AppState) => invoke<void>('save_state', { state }),
    getWallpaper: () => invoke<WallpaperInfo>('get_wallpaper'),
    refreshWallpaper: () => invoke<WallpaperInfo>('refresh_wallpaper'),
    listDesktopEntries: () => invoke<DesktopEntry[]>('list_desktop_entries'),
    importPaths: (paths: string[]) => invoke<FolderItem[]>('import_paths', { paths }),
    pickFiles: () => invoke<FolderItem[]>('pick_files'),
    launchItem: (targetPath: string) =>
      invoke<{ ok: boolean; error?: string }>('launch_item', { targetPath }),
    openItemLocation: (targetPath: string) =>
      invoke<void>('open_item_location', { targetPath }),
    updateHitRects: (rects: Rect[]) => {
      invoke('update_hit_rects', { rects }).catch(() => {});
    },
    setModalActive: (active: boolean) => {
      invoke('set_modal_active', { active }).catch(() => {});
    },
    getDesktopIconsVisible: () => invoke<boolean>('get_desktop_icons_visible'),
    setDesktopIconsVisible: (visible: boolean) =>
      invoke<boolean>('set_desktop_icons_visible', { visible }),
    getContextMenuRegistered: () => invoke<boolean>('get_context_menu_registered'),
    setContextMenuRegistered: (enabled: boolean) =>
      invoke<boolean>('set_context_menu_registered', { enabled }),
    getPathForFile: () => '',
    onTrayAction: (cb) => {
      let unlisten: (() => void) | null = null;
      let disposed = false;
      listen<{ action: string; payload?: unknown }>('aura://tray-action', (evt) => {
        cb(evt.payload.action, evt.payload.payload);
      }).then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      });
      return () => {
        disposed = true;
        unlisten?.();
      };
    },
    onWallpaperChanged: (cb) => {
      let unlisten: (() => void) | null = null;
      let disposed = false;
      listen<WallpaperInfo>('aura://wallpaper-changed', (evt) => {
        cb(evt.payload);
      }).then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      });
      return () => {
        disposed = true;
        unlisten?.();
      };
    },
    quitApp: () => {
      invoke('quit_app').catch(() => {});
    },
  };

  window.aura = bridge;
}

export function onNativeFileDrop(cb: (evt: NativeFileDropEvent) => void): () => void {
  let unlisten: (() => void) | null = null;
  let disposed = false;
  listen<NativeFileDropEvent>('aura://file-drop', (evt) => {
    cb(evt.payload);
  }).then((fn) => {
    if (disposed) fn();
    else unlisten = fn;
  });
  return () => {
    disposed = true;
    unlisten?.();
  };
}
