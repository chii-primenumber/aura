export type DesktopTool = 'search' | 'layouts' | 'files';
export type DesktopCommand = { action: 'open-guide' | 'open-settings' | 'open-files' | 'open-layouts' | 'open-search' | 'open-widget-gallery' } | { action: 'collect'; title: string; paths: string[]; cabinet?: string };
export type ExpandMode = 'hyperos' | 'bubble';
export type GlassTheme = 'auto' | 'light' | 'dark';
export type WeekStartsOn = 'monday' | 'sunday';
export type BuiltInMaterialId = 'liquid' | 'clear' | 'frost' | 'google' | 'aurora' | 'ceramic';
export type MaterialId = BuiltInMaterialId | `custom:${string}`;
export type UtilityKind = 'calendar' | 'music' | 'resources' | 'controls' | 'notifications' | 'mail' | 'memo' | 'todo';
export type WidgetKind = 'weather-clock' | 'file-cabinet' | 'custom' | UtilityKind;

export interface CustomWidgetConfig {
  widgetId: string;
  style: string;
  settings?: Record<string, unknown>;
}

export interface CustomMaterialTone {
  background?: string | null;
  boxShadow?: string | null;
  overlayBackground?: string | null;
  overlayOpacity?: string | null;
}

export interface CustomMaterialManifest {
  schemaVersion: number;
  id: string;
  name: string;
  author: string;
  version: string;
  usesWallpaper: boolean;
  refraction: boolean;
  blurFactor: number;
  opacityFactor: number;
  saturate: number;
  glint: boolean;
  inkMode: 'auto' | 'light' | 'dark' | string;
  cornerRadiusCss?: string | null;
  light: CustomMaterialTone;
  dark: CustomMaterialTone;
  cssFile?: string | null;
}

export interface CustomMaterialEntry {
  id: string;
  fullId: `custom:${string}`;
  manifest: CustomMaterialManifest;
  cssContent?: string | null;
  dirPath: string;
}

export interface CustomWidgetSize {
  cols: number;
  rows: number;
  label?: string | null;
}

export interface CustomWidgetStyle {
  id: string;
  name: string;
  shapeLabel?: string | null;
  defaultCols: number;
  defaultRows: number;
  supportedSizes: CustomWidgetSize[];
}

export interface CustomWidgetSelectOption {
  value: string;
  label: string;
}

export interface CustomWidgetConfigField {
  key: string;
  label: string;
  type: 'text' | 'number' | 'boolean' | 'select' | 'color' | string;
  default?: unknown;
  min?: number | null;
  max?: number | null;
  options?: CustomWidgetSelectOption[];
}

export interface CustomWidgetManifest {
  schemaVersion: number;
  id: string;
  name: string;
  author: string;
  version: string;
  entry: string;
  transparent: boolean;
  defaultCols: number;
  defaultRows: number;
  minCols: number;
  minRows: number;
  maxCols: number;
  maxRows: number;
  styles: CustomWidgetStyle[];
  configSchema: CustomWidgetConfigField[];
  defaultConfig: Record<string, unknown>;
}

export interface CustomWidgetEntry {
  id: string;
  manifest: CustomWidgetManifest;
  entryUrl: string;
  dirPath: string;
}

export interface ExtensionError {
  kind: 'material' | 'widget' | string;
  path: string;
  message: string;
}

export interface ExtensionsSnapshot {
  revision: number;
  materialsDir: string;
  widgetsDir: string;
  specPath: string;
  materials: CustomMaterialEntry[];
  widgets: CustomWidgetEntry[];
  errors: ExtensionError[];
}

export interface ExtensionSpecInfo {
  markdown: string;
  specPath: string;
  materialsDir: string;
  widgetsDir: string;
}
export interface Task { id: string; text: string; done: boolean }
export interface UtilityConfig {
  style: string;
  text?: string;
  tasks?: Task[];
  tiles?: string[];
  controlLayout?: import('./widgets/controlTiles').ControlCard[];
  showMedia?: boolean;
  calendarList?: boolean;
  mailAccountId?: string;
  todoFilter?: string;
  calendarShowLunar?: boolean;
}

export interface DataDirInfo {
  currentDir: string;
  defaultDir: string;
  isCustom: boolean;
}

export interface DataDirInspection {
  path: string;
  writable: boolean;
  hasExistingData: boolean;
  existingFiles: string[];
}

export type McpScopePermission = 'none' | 'read' | 'write';

export interface McpScopeMeta {
  id: string;
  name: string;
  description: string;
}

export interface McpClientPublic {
  id: string;
  name: string;
  clientType: string;
  enabled: boolean;
  tokenPreview: string;
  permissions: Record<string, McpScopePermission>;
  requireConfirm: boolean;
  createdAt: number;
  lastUsedAt: number | null;
  callCount: number;
}

export interface McpAuditEntry {
  ts: number;
  clientId: string;
  clientName: string;
  tool: string;
  ok: boolean;
  durationMs: number;
  error: string | null;
}

export interface McpStatusSnapshot {
  enabled: boolean;
  running: boolean;
  bindAddr: string;
  endpointUrl: string;
  port: number;
  lastError: string | null;
  confirmSensitive: boolean;
  confirmTimeoutSecs: number;
  exePath: string;
  scopes: McpScopeMeta[];
  clients: McpClientPublic[];
  recentLogs: McpAuditEntry[];
}

export interface McpClientCreated {
  client: McpClientPublic;
  status: McpStatusSnapshot;
}

export interface McpClientConfigSnippet {
  format: string;
  transport: string;
  fileHint: string;
  language: string;
  content: string;
  cliCommand: string | null;
}

export interface McpConfirmRequest {
  id: string;
  clientId: string;
  clientName: string;
  toolName: string;
  toolTitle: string;
  actionLabel: string;
  summary: string;
  scope: string;
  createdAt: number;
  expiresAt: number;
}
export type CabinetLayout = 'list' | 'card' | 'compact';
export type FolderSortMode = 'manual' | 'smart';

export type WeatherClockStyleId =
  | 'bento-hero'
  | 'pixel-scallop'
  | 'kinetic-pill'
  | 'sunburst-dial'
  | 'stacked-editorial'
  | 'atmospheric-ribbon';

export interface WeatherClockConfig {
  style?: WeatherClockStyleId;
  city?: string;
  latitude?: number;
  longitude?: number;
  use24Hour?: boolean;
  showSeconds?: boolean;
  unit?: 'C' | 'F';
}

export interface WeatherExpandOrigin {
  widgetId: string;
  cardRect: Rect;
  cardRadius: number;
  styleId: WeatherClockStyleId;
}

export type CabinetSort = 'manual' | 'name' | 'kind' | 'modified' | 'size';
export interface FileCabinetConfig {
  sort?: CabinetSort;
  descending?: boolean;
  mappedPath?: string;
  title: string;
  layout: CabinetLayout;
  items: FolderItem[];
}

export interface DesktopWidget {
  monitor?: string;
  id: string;
  kind: WidgetKind;
  x: number;
  y: number;
  /** Unified desktop grid columns (e.g. 2, 3, 4) */
  cols: number;
  /** Unified desktop grid rows (e.g. 1, 2, 3) */
  rows: number;
  config?: WeatherClockConfig | FileCabinetConfig | UtilityConfig | CustomWidgetConfig;
}

export interface FolderItem {
  modified?: number;
  size?: number;
  id: string;
  name: string;
  targetPath: string;
  iconUrl: string;
  kind: 'app' | 'folder' | 'file' | 'url';
  /** Local Aura launch count used by per-folder smart sorting. */
  launchCount?: number;
  /** Last launched timestamp (ms) inside Aura. */
  lastLaunchedAt?: number;
  /** Pin icon at its current slot so smart sorting keeps spatial memory. */
  pinned?: boolean;
}

export interface DesktopIcon {
  monitor?: string;
  id: string;
  x: number;
  y: number;
  item: FolderItem;
}

export interface FolderWidget {
  monitor?: string;
  id: string;
  title: string;
  x: number;
  y: number;
  /** 1..12 columns. When cols===1 && rows===1 it renders as a 1x1 small popup folder. */
  cols: number;
  /** 1..12 rows. */
  rows: number;
  items: FolderItem[];
  /** Optional per-folder toggle to display item names beneath icons inside large folders. */
  showItemLabels?: boolean;
  /** Independent per-folder sort mode ('manual' by default, or 'smart' frecency). */
  sortMode?: FolderSortMode;
}

export interface ExpandOriginGeometry {
  cardRect: Rect;
  cardRadius: number;
  iconRects: Record<string, Rect>;
  clusterRect?: Rect;
}

export interface AppSettings {
  expandMode: ExpandMode;
  glassTheme: GlassTheme;
  material: MaterialId;
  refraction: number;
  cardRadius: number;
  glassOpacity: number;
  blurAmount: number;
  iconSize: number;
  showFolderTitle: boolean;
  showExpandedLabels: boolean;
  snapToGrid: boolean;
  launchAtLogin: boolean;
  pinToDesktop: boolean;
  weekStartsOn?: WeekStartsOn;
  monitor?: string | null;
  onboardingCompleted?: boolean;
}

export interface AppState {
  folders: FolderWidget[];
  widgets?: DesktopWidget[];
  icons?: DesktopIcon[];
  settings: AppSettings;
}

export interface Rect {
  animationId?: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WallpaperInfo {
  url: string | null;
  fit?: 'fill' | 'fit' | 'stretch' | 'tile' | 'center' | 'span';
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
  pickMapping: () => Promise<string | null>;
  listDirectory: (path: string, previous: string) => Promise<{ revision: string; items: FolderItem[] } | null>;
  pickFolders: () => Promise<FolderItem[]>;
  launchItem: (targetPath: string) => Promise<{ ok: boolean; error?: string }>;
  openItemLocation: (targetPath: string) => Promise<void>;
  updateHitRects: (rects: Rect[]) => void;
  setDragActive: (active: boolean) => void;
  setInlineEditActive?: (active: boolean) => Promise<void> | void;
  setModalActive: (active: boolean, monitor?: string) => void;
  dismissToDesktopRightClick?: () => Promise<void>;
  getDesktopIconsVisible: () => Promise<boolean>;
  setDesktopIconsVisible: (visible: boolean) => Promise<boolean>;
  getContextMenuRegistered: () => Promise<boolean>;
  setContextMenuRegistered: (enabled: boolean) => Promise<boolean>;
  syncDynamicAppIcon?: (palette: import('./utils/md3Theme').DynamicIconPalette) => Promise<void>;
  getDesktopShortcutExists?: () => Promise<boolean>;
  setDesktopShortcut?: (enabled: boolean) => Promise<boolean>;
  onTrayAction: (cb: (action: string, payload?: unknown) => void) => () => void;
  onWallpaperChanged: (cb: (info: WallpaperInfo) => void) => () => void;
  getDataDirInfo?: () => Promise<DataDirInfo>;
  pickDataDir?: () => Promise<string | null>;
  inspectDataDir?: (path: string) => Promise<DataDirInspection>;
  setDataDir?: (path: string, migrate: boolean) => Promise<DataDirInfo>;
  resetDataDir?: (migrate: boolean) => Promise<DataDirInfo>;
  openDataDir?: () => Promise<void>;
  quitApp: () => void;
}

declare global {
  interface Window {
    aura: AuraBridge;
  }
}
