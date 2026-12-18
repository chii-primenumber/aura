export type ExpandMode = 'hyperos' | 'bubble';
export type GlassTheme = 'auto' | 'light' | 'dark';

export interface FolderItem {
  id: string;
  name: string;
  targetPath: string;
  iconUrl: string;
  kind: 'app' | 'folder' | 'file' | 'url';
}

export interface FolderWidget {
  id: string;
  title: string;
  x: number;
  y: number;
  /** 1..6 columns. When cols===1 && rows===1 it renders as a 1x1 small popup folder. */
  cols: number;
  /** 1..6 rows. */
  rows: number;
  items: FolderItem[];
}

export interface AppSettings {
  expandMode: ExpandMode;
  glassTheme: GlassTheme;
  cardRadius: number;
  glassOpacity: number;
  blurAmount: number;
  iconSize: number;
  showFolderTitle: boolean;
  snapToGrid: boolean;
  launchAtLogin: boolean;
  pinToDesktop: boolean;
}

export interface AppState {
  folders: FolderWidget[];
  settings: AppSettings;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WallpaperInfo {
  url: string | null;
  screenWidth: number;
  screenHeight: number;
  workAreaX: number;
  workAreaY: number;
  workAreaWidth: number;
  workAreaHeight: number;
  isDark: boolean;
}

export interface DesktopEntry {
  name: string;
  targetPath: string;
  iconUrl: string;
  kind: 'app' | 'folder' | 'file' | 'url';
}

export interface AuraBridge {
  getState: () => Promise<AppState>;
  saveState: (state: AppState) => Promise<void>;
  getWallpaper: () => Promise<WallpaperInfo>;
  refreshWallpaper: () => Promise<WallpaperInfo>;
  listDesktopEntries: () => Promise<DesktopEntry[]>;
  importPaths: (paths: string[]) => Promise<FolderItem[]>;
  pickFiles: () => Promise<FolderItem[]>;
  launchItem: (targetPath: string) => Promise<{ ok: boolean; error?: string }>;
  openItemLocation: (targetPath: string) => Promise<void>;
  updateHitRects: (rects: Rect[]) => void;
  setModalActive: (active: boolean) => void;
  getDesktopIconsVisible: () => Promise<boolean>;
  setDesktopIconsVisible: (visible: boolean) => Promise<boolean>;
  getContextMenuRegistered: () => Promise<boolean>;
  setContextMenuRegistered: (enabled: boolean) => Promise<boolean>;
  getPathForFile: (file: File) => string;
  onTrayAction: (cb: (action: string, payload?: unknown) => void) => () => void;
  onWallpaperChanged: (cb: (info: WallpaperInfo) => void) => () => void;
  quitApp: () => void;
}

declare global {
  interface Window {
    aura: AuraBridge;
  }
}
