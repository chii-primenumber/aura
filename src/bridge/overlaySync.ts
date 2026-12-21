import {
  AppSettings,
  DesktopIcon,
  DesktopWidget,
  ExpandOriginGeometry,
  FileCabinetConfig,
  FolderItem,
  FolderSortMode,
  FolderWidget,
  McpConfirmRequest,
  WallpaperInfo,
  WeatherClockConfig,
  WeatherExpandOrigin,
  WidgetKind,
  UtilityConfig,
} from '../types';
import { ContextMenuState } from '../components/ContextMenu';
import { PickerTarget } from '../components/DesktopPickerModal';
import { WidgetGalleryTarget } from '../components/WidgetGalleryModal';
import { DropHit } from '../utils/layout';
import { Md3PalettePreview } from '../utils/md3Theme';
import { WeatherSnapshot } from '../utils/weather';

export const OVERLAY_SYNC_EVENT = 'aura://overlay-sync';
export const OVERLAY_ACTION_EVENT = 'aura://overlay-action';
export const OVERLAY_READY_EVENT = 'aura://overlay-ready';

export interface OverlaySnapshot {
  displayId: string;
  displayNames: string[];
  folders: FolderWidget[];
  widgets: DesktopWidget[];
  icons: DesktopIcon[];
  settings: AppSettings;
  wallpaper: WallpaperInfo;
  wallpaperSeed: string;
  palettePreview: Md3PalettePreview;
  expandedFolderId: string | null;
  expandOrigin: ExpandOriginGeometry | null;
  expandedWeatherId: string | null;
  weatherExpandOrigin: WeatherExpandOrigin | null;
  weatherRefreshNonce: number;
  weatherSnapshots: Record<string, WeatherSnapshot>;
  widgetGalleryTarget: WidgetGalleryTarget | null;
  contextMenu: ContextMenuState;
  settingsOpen: boolean;
  tool?: import('../types').DesktopTool;
  workspace?: import('../types').AppState;
  onboardingOpen?: boolean;
  pickerTarget: PickerTarget | null;
  cityPickerWidgetId: string | null;
  renamingTarget: { kind: 'folder' | 'cabinet' | 'icon'; id: string; title: string } | null;
  dropHit: DropHit | null;
  initError: boolean;
  mcpConfirm?: McpConfirmRequest | null;
}

export type OverlayFrame = OverlaySnapshot & { requestId: number };

export type OverlayAction =
  | { type: 'overlay-painted'; requestId: number }
  | { type: 'overlay-failed'; requestId: number }
  | { type: 'close-all' }
  | { type: 'copy-screen'; id: string; destination: string }
  | { type: 'resize-preview'; id: string; rect: import('../utils/resize').PreviewRect | null }
  | { type: 'resize-at'; id: string; x: number; y: number; cols: number; rows: number }
  | { type: 'close-expanded' }
  | { type: 'close-weather-detail' }
  | { type: 'close-widget-gallery' }
  | { type: 'preview-outside'; folderId: string; itemId: string | null }
  | { type: 'open-mail-detail'; widgetId: string; mode: 'inbox' | 'setup' | 'compose'; accountId?: string }
  | { type: 'open-calendar-detail'; widgetId: string; date?: string; view?: 'month' | 'week' | 'agenda' }
  | { type: 'edit-todo'; widgetId: string }
  | { type: 'close-context-menu' }
  | { type: 'close-settings' }
  | { type: 'show-guide' }
  | { type: 'complete-onboarding' }
  | { type: 'close-picker' }
  | { type: 'close-city-picker' }
  | { type: 'close-rename' }
  | { type: 'open-settings' }
  | { type: 'open-folder-picker'; folderId: string }
  | { type: 'map-cabinet'; widgetId: string }
  | { type: 'open-cabinet-picker'; widgetId: string }
  | { type: 'open-desktop-icon-picker' }
  | { type: 'open-city-picker'; widgetId: string }
  | { type: 'open-widget-gallery'; target: WidgetGalleryTarget }
  | { type: 'open-weather-detail'; widgetId: string }
  | { type: 'open-rename'; kind: 'folder' | 'cabinet' | 'icon'; id: string }
  | { type: 'open-item-context-menu'; x: number; y: number; folderId: string; item: FolderItem }
  | { type: 'expand-folder'; folderId: string }
  | { type: 'resize-folder'; folderId: string; cols: number; rows: number }
  | { type: 'toggle-folder-item-labels'; folderId: string }
  | { type: 'toggle-folder-sort-mode'; folderId: string }
  | { type: 'set-folder-sort-mode'; folderId: string; mode: FolderSortMode }
  | { type: 'toggle-item-pin'; folderId: string; itemId: string }
  | { type: 'extract-item-to-desktop'; folderId: string; item: FolderItem; x?: number; y?: number }
  | {
      type: 'drop-folder-item-outside';
      sourceFolderId: string;
      item: FolderItem;
      target: DropHit | null;
      dropX: number;
      dropY: number;
    }
  | { type: 'rename-folder'; folderId: string; title: string }
  | { type: 'delete-folder'; folderId: string }
  | { type: 'reorder-folder-items'; folderId: string; fromIndex: number; toIndex: number }
  | { type: 'remove-folder-item'; folderId: string; itemId: string }
  | { type: 'create-folder'; cols: number; rows: number }
  | { type: 'create-file-cabinet' }
  | { type: 'create-weather-widget' }
  | { type: 'create-styled-widget'; kind: WidgetKind; styleId: string; cols: number; rows: number }
  | { type: 'create-custom-widget'; widgetId: string; styleId: string; cols: number; rows: number }
  | { type: 'switch-widget-style'; widgetId: string; styleId: string; cols: number; rows: number }
  | { type: 'resize-widget'; widgetId: string; cols: number; rows: number }
  | { type: 'save-utility'; widgetId: string; patch: Partial<UtilityConfig> }
  | { type: 'update-custom-widget-config'; widgetId: string; settings: Record<string, unknown> }
  | { type: 'update-weather-config'; widgetId: string; patch: Partial<WeatherClockConfig> }
  | { type: 'update-cabinet-config'; widgetId: string; patch: Partial<FileCabinetConfig> }
  | { type: 'tool'; tool: import('../types').DesktopTool }
  | { type: 'desktop-command'; command: import('../types').DesktopCommand }
  | { type: 'restore-layout'; data: import('../types').AppState }
  | { type: 'remove-cabinet-item'; widgetId: string; itemId: string }
  | { type: 'delete-widget'; widgetId: string }
  | { type: 'refresh-weather' }
  | { type: 'update-settings'; patch: Partial<AppSettings> }
  | { type: 'toggle-expand-mode' }
  | { type: 'refresh-wallpaper' }
  | { type: 'launch-item'; item: FolderItem; folderId?: string }
  | { type: 'launch-desktop-icon'; iconId: string; item: FolderItem }
  | { type: 'rename-desktop-icon'; iconId: string; name: string }
  | { type: 'folderize-desktop-icon'; iconId: string }
  | { type: 'remove-desktop-icon'; iconId: string }
  | { type: 'open-item-location'; targetPath: string }
  | { type: 'add-paths'; kind: 'folder' | 'cabinet' | 'desktop-icons'; id: string; paths: string[] }
  | { type: 'pick-files'; kind: 'folder' | 'cabinet' | 'desktop-icons'; id: string }
  | { type: 'pick-folders'; kind: 'folder' | 'cabinet'; id: string }
  | { type: 'resolve-mcp-confirm'; id: string; approved: boolean }
  | { type: 'reload-app' };
