import { AppSettings, FolderWidget, Rect, WallpaperInfo } from '../types';

export interface FolderMetrics {
  width: number;
  height: number;
  isSmall: boolean;
  cellSize: number;
  pad: number;
  gap: number;
  capacity: number;
  directCount: number;
  hasMiniCluster: boolean;
}

export function computeFolderMetrics(
  folder: FolderWidget,
  settings: AppSettings
): FolderMetrics {
  const cols = Math.max(1, Math.min(6, Math.round(folder.cols)));
  const rows = Math.max(1, Math.min(6, Math.round(folder.rows)));
  const isSmall = cols === 1 && rows === 1;
  const iconSize = settings.iconSize;

  if (isSmall) {
    const size = Math.round(iconSize * 1.44); // ~80px at 56px iconSize
    return {
      width: size,
      height: size,
      isSmall: true,
      cellSize: size,
      pad: Math.round(size * 0.13),
      gap: Math.max(3, Math.round(size * 0.055)),
      capacity: 1,
      directCount: 0,
      hasMiniCluster: false,
    };
  }

  const cellSize = Math.round(iconSize * 1.18); // ~66px at 56px iconSize
  const pad = Math.round(iconSize * 0.25); // ~14px
  const gap = Math.round(iconSize * 0.18); // ~10px
  const width = pad * 2 + cols * cellSize + (cols - 1) * gap;
  const height = pad * 2 + rows * cellSize + (rows - 1) * gap;
  const capacity = cols * rows;
  const hasMiniCluster = folder.items.length > capacity;
  const directCount = hasMiniCluster ? capacity - 1 : folder.items.length;

  return {
    width,
    height,
    isSmall: false,
    cellSize,
    pad,
    gap,
    capacity,
    directCount,
    hasMiniCluster,
  };
}

export function getFolderHitRect(
  folder: FolderWidget,
  settings: AppSettings
): Rect {
  const m = computeFolderMetrics(folder, settings);
  const titleHeight = settings.showFolderTitle ? 26 : 0;
  return {
    x: folder.x,
    y: folder.y,
    width: m.width,
    height: m.height + titleHeight,
  };
}

export function clampFolderPosition(
  x: number,
  y: number,
  width: number,
  height: number,
  workAreaWidth: number,
  workAreaHeight: number,
  snap: boolean
): { x: number; y: number } {
  const margin = 12;
  let nx = Math.max(margin, Math.min(workAreaWidth - width - margin, x));
  let ny = Math.max(margin, Math.min(workAreaHeight - height - margin, y));
  if (snap) {
    nx = Math.round(nx / 16) * 16;
    ny = Math.round(ny / 16) * 16;
    nx = Math.max(margin, Math.min(workAreaWidth - width - margin, nx));
    ny = Math.max(margin, Math.min(workAreaHeight - height - margin, ny));
  }
  return { x: nx, y: ny };
}

export function computeBubbleRect(
  folder: FolderWidget,
  settings: AppSettings,
  wallpaper: WallpaperInfo
): Rect & { gridCols: number; gridRows: number; perPage: number } {
  const m = computeFolderMetrics(folder, settings);
  const count = Math.max(1, folder.items.length);
  const gridCols = count <= 4 ? Math.max(2, count) : count <= 9 ? 3 : 4;
  const maxRows = 3;
  const gridRows = Math.min(maxRows, Math.max(1, Math.ceil(count / gridCols)));
  const perPage = gridCols * maxRows;

  const tileW = Math.round(settings.iconSize * 1.52);
  const tileH = Math.round(settings.iconSize * 1.62);
  const gapX = 14;
  const gapY = 14;
  const padX = 24;
  const headerH = 54;
  const footerH = count > perPage ? 34 : 20;

  const width = Math.max(260, padX * 2 + gridCols * tileW + (gridCols - 1) * gapX);
  const height = headerH + gridRows * tileH + (gridRows - 1) * gapY + footerH;

  // Anchor near the folder's center, clamped cleanly inside viewport
  const cx = folder.x + m.width / 2;
  const cy = folder.y + m.height / 2;
  const margin = 24;
  const x = Math.max(
    margin,
    Math.min(wallpaper.workAreaWidth - width - margin, Math.round(cx - width / 2))
  );
  const y = Math.max(
    margin,
    Math.min(wallpaper.workAreaHeight - height - margin, Math.round(cy - height / 2))
  );

  return { x, y, width, height, gridCols, gridRows, perPage };
}
