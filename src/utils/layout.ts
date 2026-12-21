import { AppSettings, DesktopIcon, DesktopWidget, FolderWidget, Rect, WallpaperInfo } from '../types';

export const MAX_CARD_SPAN = 12;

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
  const cols = Math.max(1, Math.min(MAX_CARD_SPAN, Math.round(folder.cols)));
  const rows = Math.max(1, Math.min(MAX_CARD_SPAN, Math.round(folder.rows)));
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

export interface DesktopGrid {
  originX: number;
  originY: number;
  stepX: number;
  fittedX?: boolean;
  stepY: number;
}

type GridSettings = Pick<AppSettings, 'iconSize' | 'showFolderTitle'> & {
  gridStepX?: number;
  gridStepY?: number;
};

// Fit each axis independently in display-local DIPs. Never shrink the tile itself.
export function forWorkArea(settings: AppSettings, wp: Pick<WallpaperInfo, 'workAreaWidth' | 'workAreaHeight'>): AppSettings & GridSettings {
  const base = getDesktopGrid({ iconSize: settings.iconSize, showFolderTitle: settings.showFolderTitle });
  const tile = Math.round(settings.iconSize * 1.44);
  const slack = Math.floor((base.stepX - tile) / 3);
  function fit(size: number, origin: number, step: number) {
    const available = size - origin - 12 - tile;
    const intervals = Math.ceil(available / step);
    const pitch = intervals > 0 ? Math.floor(available / intervals) : step;
    return settings.snapToGrid && pitch >= step - slack ? pitch : step;
  }
  return {
    ...settings,
    gridStepX: fit(wp.workAreaWidth, base.originX, base.stepX),
    gridStepY: fit(wp.workAreaHeight, base.originY, base.stepY),
  };
}

export function getDesktopGrid(settings: GridSettings): DesktopGrid {
  const smallSize = Math.round(settings.iconSize * 1.44);
  const gap = Math.max(10, Math.round(settings.iconSize * 0.22));
  return {
    originX: 16,
    originY: 16,
    stepX: settings.gridStepX ?? smallSize + gap,
    fittedX: settings.gridStepX !== undefined && settings.gridStepX < smallSize + gap,
    stepY: settings.gridStepY ?? smallSize + gap + (settings.showFolderTitle ? 26 : 0),
  };
}

export function clampFolderPosition(
  x: number,
  y: number,
  width: number,
  height: number,
  workAreaWidth: number,
  workAreaHeight: number,
  snap: boolean,
  grid?: DesktopGrid
): { x: number; y: number } {
  const margin = 12;
  const maxX = Math.max(margin, workAreaWidth - width - margin);
  const maxY = Math.max(margin, workAreaHeight - height - margin);
  let nx = Math.max(margin, Math.min(maxX, x));
  let ny = Math.max(margin, Math.min(maxY, y));
  if (snap) {
    const g = grid ?? { originX: 16, originY: 16, stepX: 92, stepY: 92 };
    const maxCol = Math.max(0, Math.floor((maxX - g.originX) / g.stepX));
    const maxRow = Math.max(0, Math.floor((maxY - g.originY) / g.stepY));
    const col = Math.max(0, Math.min(maxCol, Math.round((nx - g.originX) / g.stepX)));
    const row = Math.max(0, Math.min(maxRow, Math.round((ny - g.originY) / g.stepY)));
    let snappedX = g.originX + col * g.stepX;
    let snappedY = g.originY + row * g.stepY;
    // Allow flush right-edge and bottom-edge snapping when grid step leaves a remainder strip.
    const lastGridX = g.originX + maxCol * g.stepX;
    if (!g.fittedX && maxX - lastGridX >= 8 && Math.abs(nx - maxX) < Math.abs(nx - snappedX)) {
      snappedX = Math.round(maxX);
    }
    const lastGridY = g.originY + maxRow * g.stepY;
    if (maxY - lastGridY >= 8 && Math.abs(ny - maxY) < Math.abs(ny - snappedY)) {
      snappedY = Math.round(maxY);
    }
    nx = snappedX;
    ny = snappedY;
  } else {
    nx = Math.round(nx);
    ny = Math.round(ny);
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
  const tileH = Math.round(settings.iconSize * 1.62) - (settings.showExpandedLabels === false ? 23 : 0);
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

export function dropTarget(folders: FolderWidget[], settings: AppSettings, x: number, y: number) {
  // Later cards paint above earlier cards. Always prefer an exact hit.
  let nearest: FolderWidget | undefined;
  let distance = 7;
  for (let i = folders.length - 1; i >= 0; i--) {
    const r = getFolderHitRect(folders[i], settings);
    const dx = Math.max(r.x - x, x - r.x - r.width, 0);
    const dy = Math.max(r.y - y, y - r.y - r.height, 0);
    if (!dx && !dy) return folders[i];
    const d = Math.max(dx, dy);
    if (d < distance) { nearest = folders[i]; distance = d; }
  }
  return nearest;
}

export type DropHit =
  | { kind: 'folder'; id: string }
  | { kind: 'cabinet'; id: string }
  | { kind: 'icon'; id: string };

export function computeDesktopIconMetrics(
  settings: Pick<AppSettings, 'iconSize' | 'showFolderTitle'>
): { width: number; height: number; iconBoxSize: number } {
  const smallSize = Math.round(settings.iconSize * 1.44);
  return {
    width: smallSize,
    height: smallSize + 24,
    iconBoxSize: smallSize,
  };
}

export function getDesktopIconHitRect(
  icon: DesktopIcon,
  settings: Pick<AppSettings, 'iconSize' | 'showFolderTitle'>
): Rect {
  const m = computeDesktopIconMetrics(settings);
  return {
    x: icon.x,
    y: icon.y,
    width: m.width,
    height: m.height,
  };
}

export function findDropTarget(
  folders: FolderWidget[],
  widgets: DesktopWidget[],
  settings: AppSettings,
  x: number,
  y: number,
  icons: DesktopIcon[] = [],
  exclude?: { kind: 'folder' | 'cabinet' | 'icon'; id: string }
): DropHit | undefined {
  let nearest: DropHit | undefined;
  let distance = 7;
  // Widgets render above folders in DOM stacking order, so check file cabinets first.
  for (let i = widgets.length - 1; i >= 0; i--) {
    const w = widgets[i];
    if (w.kind !== 'file-cabinet' || (w.config && 'mappedPath' in w.config && w.config.mappedPath)) continue;
    if (exclude?.kind === 'cabinet' && exclude.id === w.id) continue;
    const r = getWidgetHitRect(w, settings);
    const dx = Math.max(r.x - x, x - r.x - r.width, 0);
    const dy = Math.max(r.y - y, y - r.y - r.height, 0);
    if (!dx && !dy) return { kind: 'cabinet', id: w.id };
    const d = Math.max(dx, dy);
    if (d < distance) {
      nearest = { kind: 'cabinet', id: w.id };
      distance = d;
    }
  }
  for (let i = folders.length - 1; i >= 0; i--) {
    const f = folders[i];
    if (exclude?.kind === 'folder' && exclude.id === f.id) continue;
    const r = getFolderHitRect(f, settings);
    const dx = Math.max(r.x - x, x - r.x - r.width, 0);
    const dy = Math.max(r.y - y, y - r.y - r.height, 0);
    if (!dx && !dy) return { kind: 'folder', id: f.id };
    const d = Math.max(dx, dy);
    if (d < distance) {
      nearest = { kind: 'folder', id: f.id };
      distance = d;
    }
  }
  for (let i = icons.length - 1; i >= 0; i--) {
    const ic = icons[i];
    if (exclude?.kind === 'icon' && exclude.id === ic.id) continue;
    const r = getDesktopIconHitRect(ic, settings);
    const dx = Math.max(r.x - x, x - r.x - r.width, 0);
    const dy = Math.max(r.y - y, y - r.y - r.height, 0);
    if (!dx && !dy) return { kind: 'icon', id: ic.id };
    const d = Math.max(dx, dy);
    if (d < distance) {
      nearest = { kind: 'icon', id: ic.id };
      distance = d;
    }
  }
  return nearest;
}

export interface WidgetMetrics {
  width: number;
  height: number;
  cols: number;
  rows: number;
}

export function computeWidgetMetrics(
  widget: Pick<DesktopWidget, 'cols' | 'rows'>,
  settings: GridSettings
): WidgetMetrics {
  const g = getDesktopGrid(settings);
  const smallSize = Math.round(settings.iconSize * 1.44);
  const gapX = g.stepX - smallSize;
  const gapY = g.stepY - smallSize;
  const cols = Math.max(1, Math.min(MAX_CARD_SPAN, Math.round(widget.cols)));
  const rows = Math.max(1, Math.min(MAX_CARD_SPAN, Math.round(widget.rows)));
  return {
    width: cols * smallSize + (cols - 1) * gapX,
    height: rows * smallSize + (rows - 1) * gapY,
    cols,
    rows,
  };
}

export function getWidgetHitRect(
  widget: DesktopWidget,
  settings: Pick<AppSettings, 'iconSize' | 'showFolderTitle'>
): Rect {
  const m = computeWidgetMetrics(widget, settings);
  return {
    x: widget.x,
    y: widget.y,
    width: m.width,
    height: m.height,
  };
}

export function fitWidgets(
  widgets: DesktopWidget[],
  folders: FolderWidget[],
  settings: AppSettings,
  wp: WallpaperInfo
): DesktopWidget[] {
  const used: Rect[] = folders.map((f) => getFolderHitRect(f, settings));
  let changed = false;
  const result = widgets.map((w) => {
    const r = getWidgetHitRect(w, settings);
    const g = getDesktopGrid(settings);
    let pos = clampFolderPosition(
      w.x,
      w.y,
      r.width,
      r.height,
      wp.workAreaWidth,
      wp.workAreaHeight,
      false,
      g
    );
    const free = (x: number, y: number) =>
      used.every(
        (b) =>
          x >= b.x + b.width ||
          x + r.width <= b.x ||
          y >= b.y + b.height ||
          y + r.height <= b.y
      );
    if (!free(pos.x, pos.y)) {
      let best = Infinity;
      let candidate = pos;
      const stepX = settings.snapToGrid ? g.stepX : 16;
      const stepY = settings.snapToGrid ? g.stepY : 16;
      for (let y = g.originY; y + r.height <= wp.workAreaHeight - 12; y += stepY) {
        for (let x = g.originX; x + r.width <= wp.workAreaWidth - 12; x += stepX) {
          const d = (x - pos.x) ** 2 + (y - pos.y) ** 2;
          if (d < best && free(x, y)) {
            best = d;
            candidate = { x, y };
          }
        }
      }
      pos = candidate;
    }
    used.push({ ...r, ...pos });
    if (pos.x === w.x && pos.y === w.y) return w;
    changed = true;
    return { ...w, ...pos };
  });
  return changed ? result : widgets;
}

export function fitFolders(folders: FolderWidget[], settings: AppSettings, wp: WallpaperInfo) {
  const used: Rect[] = [];
  let changed = false;
  const result = folders.map(f => {
    const r = getFolderHitRect(f, settings);
    const fit = (x: number, y: number) => clampFolderPosition(x, y, r.width, r.height,
      wp.workAreaWidth, wp.workAreaHeight, false);
    let pos = fit(f.x, f.y);
    const free = (x: number, y: number) => used.every(b =>
      x >= b.x + b.width || x + r.width <= b.x ||
      y >= b.y + b.height || y + r.height <= b.y);
    if (!free(pos.x, pos.y)) {
      let best = Infinity;
      let candidate = pos;
      const g = getDesktopGrid(settings);
      const stepX = settings.snapToGrid ? g.stepX : 16;
      const stepY = settings.snapToGrid ? g.stepY : 16;
      for (let y = g.originY; y + r.height <= wp.workAreaHeight - 12; y += stepY) {
        for (let x = g.originX; x + r.width <= wp.workAreaWidth - 12; x += stepX) {
          const d = (x - pos.x) ** 2 + (y - pos.y) ** 2;
          if (d < best && free(x, y)) { best = d; candidate = { x, y }; }
        }
      }
      pos = candidate;
    }
    used.push({ ...r, ...pos });
    if (pos.x === f.x && pos.y === f.y) return f;
    changed = true;
    return { ...f, ...pos };
  });
  return changed ? result : folders;
}

export interface ReflowTarget {
  kind: 'folder' | 'widget' | 'icon';
  id: string;
}

export interface DesktopLayoutResult {
  ok: boolean;
  folders: FolderWidget[];
  widgets: DesktopWidget[];
  icons: DesktopIcon[];
  moved: boolean;
}

interface LayoutBox {
  kind: 'folder' | 'widget' | 'icon';
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

function boxesOverlap(a: Rect, b: Rect, pad = 0): boolean {
  return (
    a.x < b.x + b.width + pad &&
    a.x + a.width + pad > b.x &&
    a.y < b.y + b.height + pad &&
    a.y + a.height + pad > b.y
  );
}

function clampIntoWorkArea(
  x: number,
  y: number,
  width: number,
  height: number,
  wp: WallpaperInfo,
  snap: boolean,
  grid: DesktopGrid
): { x: number; y: number } {
  const margin = 12;
  const maxX = Math.max(margin, wp.workAreaWidth - width - margin);
  const maxY = Math.max(margin, wp.workAreaHeight - height - margin);
  const pos = clampFolderPosition(x, y, width, height, wp.workAreaWidth, wp.workAreaHeight, snap, grid);
  return {
    x: Math.max(margin, Math.min(maxX, pos.x)),
    y: Math.max(margin, Math.min(maxY, pos.y)),
  };
}

function findNearestFreeSlot(
  box: LayoutBox,
  occupied: Rect[],
  prefX: number,
  prefY: number,
  settings: AppSettings,
  wp: WallpaperInfo,
  grid: DesktopGrid,
  blockers: Rect[] = []
): { x: number; y: number } | null {
  const margin = 12;
  const maxX = wp.workAreaWidth - box.width - margin;
  const maxY = wp.workAreaHeight - box.height - margin;
  if (maxX < margin - 0.5 || maxY < margin - 0.5) {
    return null;
  }
  const safeMaxX = Math.max(margin, Math.floor(maxX));
  const safeMaxY = Math.max(margin, Math.floor(maxY));

  // Stream candidates in the original order. Strict score improvement keeps
  // the first tie, so duplicate positions need no string keys or storage.
  const probe = { x: 0, y: 0, width: box.width, height: box.height };
  for (const pad of [6, 0]) {
    for (const alignedOnly of settings.snapToGrid ? [true, false] : [false]) {
      let bestScore = Infinity;
      let best: { x: number; y: number } | null = null;
      const pushCandidate = (rawX: number, rawY: number, snap: boolean) => {
        const pos = clampIntoWorkArea(rawX, rawY, box.width, box.height, wp, snap, grid);
        const dx = pos.x - prefX;
        const dy = pos.y - prefY;
        const score = (dx * dx + dy * dy) * (Math.abs(dy) < 4 || Math.abs(dx) < 4 ? 0.92 : 1);
        if (score >= bestScore) return;
        if (alignedOnly) {
          const aligned = clampIntoWorkArea(pos.x, pos.y, box.width, box.height, wp, true, grid);
          if (aligned.x !== pos.x || aligned.y !== pos.y) return;
        }
        probe.x = pos.x;
        probe.y = pos.y;
        for (const other of occupied) {
          if (boxesOverlap(probe, other, pad)) return;
        }
        bestScore = score;
        best = pos;
      };

      // 1. Keep original / preferred position first if valid.
      pushCandidate(prefX, prefY, false);
      if (settings.snapToGrid) {
        pushCandidate(prefX, prefY, true);
      }

      if (bestScore === 0) return best;

      // 2. Natural directional push candidates adjacent to each blocker (right, down, left, up).
      const pushGap = Math.max(10, Math.round(settings.iconSize * 0.22));
      for (const b of blockers) {
        pushCandidate(b.x + b.width + pushGap, prefY, settings.snapToGrid);
        pushCandidate(b.x + b.width + pushGap, b.y, settings.snapToGrid);
        pushCandidate(prefX, b.y + b.height + pushGap, settings.snapToGrid);
        pushCandidate(b.x, b.y + b.height + pushGap, settings.snapToGrid);
        pushCandidate(b.x - box.width - pushGap, prefY, settings.snapToGrid);
        pushCandidate(prefX, b.y - box.height - pushGap, settings.snapToGrid);
        // Also test exact un-snapped tight push in case grid step slightly overflows a dense edge
        pushCandidate(b.x + b.width + 8, prefY, false);
        pushCandidate(prefX, b.y + b.height + 8, false);
        pushCandidate(b.x - box.width - 8, prefY, false);
        pushCandidate(prefX, b.y - box.height - 8, false);
      }

      // 3. Full desktop work area scan (grid-aligned when snapToGrid, 16px fine grid when free).
      const stepX = settings.snapToGrid ? grid.stepX : 16;
      const stepY = settings.snapToGrid ? grid.stepY : 16;
      const startX = settings.snapToGrid ? grid.originX : margin;
      const startY = settings.snapToGrid ? grid.originY : margin;

      for (let y = startY; y <= safeMaxY; y += stepY) {
        // Even the maximum axis bonus cannot make a distant row competitive.
        if (Number.isInteger(y) && y >= margin && (y - prefY) ** 2 * 0.92 >= bestScore) continue;
        for (let x = startX; x <= safeMaxX; x += stepX) {
          pushCandidate(x, y, false);
        }
        pushCandidate(safeMaxX, y, false);
      }
      for (let x = startX; x <= safeMaxX; x += stepX) {
        pushCandidate(x, safeMaxY, false);
      }
      pushCandidate(safeMaxX, safeMaxY, false);

      if (best) return best;
    }
  }

  return null;
}

/**
 * Unified smartphone-launcher desktop layout solver covering Folders + all DesktopWidgets.
 * - Anchors the active item (on resize / move / create) and minimally displaces only colliding neighbors.
 * - Shrinking or non-colliding updates leave every other item untouched.
 * - Returns ok: false without mutating layout if the desktop truly has no space for a resize.
 */
export function resolveDesktopLayout(
  folders: FolderWidget[],
  widgets: DesktopWidget[],
  settings: AppSettings,
  wp: WallpaperInfo,
  options?: {
    anchor?: ReflowTarget;
    mode?: 'resize' | 'move' | 'create' | 'fit';
    icons?: DesktopIcon[];
  }
): DesktopLayoutResult {
  settings = forWorkArea(settings, wp);
  const mode = options?.mode ?? 'fit';
  const anchorRef = options?.anchor;
  const icons = options?.icons ?? [];
  const grid = getDesktopGrid(settings);
  const margin = 12;

  const boxes: LayoutBox[] = [
    ...folders.map((f) => {
      const r = getFolderHitRect(f, settings);
      return { kind: 'folder' as const, id: f.id, ...r };
    }),
    ...widgets.map((w) => {
      const r = getWidgetHitRect(w, settings);
      return { kind: 'widget' as const, id: w.id, ...r };
    }),
    ...icons.map((ic) => {
      const r = getDesktopIconHitRect(ic, settings);
      return { kind: 'icon' as const, id: ic.id, ...r };
    }),
  ];

  const isAnchor = (b: LayoutBox) =>
    !!anchorRef && b.kind === anchorRef.kind && b.id === anchorRef.id;

  const applyPositions = (finalBoxes: LayoutBox[]): DesktopLayoutResult => {
    const posMap = new Map(finalBoxes.map((b) => [`${b.kind}:${b.id}`, b]));
    let moved = false;
    const nextFolders = folders.map((f) => {
      const b = posMap.get(`folder:${f.id}`);
      if (!b || (b.x === f.x && b.y === f.y)) return f;
      moved = true;
      return { ...f, x: b.x, y: b.y };
    });
    const nextWidgets = widgets.map((w) => {
      const b = posMap.get(`widget:${w.id}`);
      if (!b || (b.x === w.x && b.y === w.y)) return w;
      moved = true;
      return { ...w, x: b.x, y: b.y };
    });
    const nextIcons = icons.map((ic) => {
      const b = posMap.get(`icon:${ic.id}`);
      if (!b || (b.x === ic.x && b.y === ic.y)) return ic;
      moved = true;
      return { ...ic, x: b.x, y: b.y };
    });
    return {
      ok: true,
      folders: moved ? nextFolders : folders,
      widgets: moved ? nextWidgets : widgets,
      icons: moved ? nextIcons : icons,
      moved,
    };
  };

  if (anchorRef && (mode === 'resize' || mode === 'move' || mode === 'create')) {
    const rawAnchor = boxes.find(isAnchor);
    if (!rawAnchor) {
      return { ok: true, folders, widgets, icons, moved: false };
    }
    // Reject immediately if the requested resized card exceeds the entire work area.
    if (
      rawAnchor.width > wp.workAreaWidth - margin * 2 + 0.5 ||
      rawAnchor.height > wp.workAreaHeight - margin * 2 + 0.5
    ) {
      return { ok: false, folders, widgets, icons, moved: false };
    }

    const others = boxes.filter((b) => !isAnchor(b));
    const maxX = Math.max(margin, wp.workAreaWidth - rawAnchor.width - margin);
    const maxY = Math.max(margin, wp.workAreaHeight - rawAnchor.height - margin);
    const alreadyInBounds =
      rawAnchor.x >= margin &&
      rawAnchor.y >= margin &&
      rawAnchor.x <= maxX &&
      rawAnchor.y <= maxY;

    // On resize, preserve top-left if already in bounds so shrinking/growing feels rock steady.
    const anchorPos =
      mode === 'resize' && alreadyInBounds
        ? { x: Math.round(rawAnchor.x), y: Math.round(rawAnchor.y) }
        : clampIntoWorkArea(
            rawAnchor.x,
            rawAnchor.y,
            rawAnchor.width,
            rawAnchor.height,
            wp,
            settings.snapToGrid,
            grid
          );
    const anchorBox: LayoutBox = { ...rawAnchor, ...anchorPos };

    // On create, find the nearest free slot for the new item without disturbing existing items.
    if (mode === 'create') {
      const slot = findNearestFreeSlot(
        anchorBox,
        others,
        anchorBox.x,
        anchorBox.y,
        settings,
        wp,
        grid,
        others
      );
      if (!slot) {
        return { ok: false, folders, widgets, icons, moved: false };
      }
      return applyPositions([...others, { ...anchorBox, ...slot }]);
    }

    // Fast path: anchor collides with nobody -> zero neighbors move!
    const directColliders = others.filter((o) => boxesOverlap(anchorBox, o, 0));
    if (directColliders.length === 0) {
      return applyPositions([anchorBox, ...others]);
    }

    // Attempt 1: Pin unaffected items in place and displace ONLY colliding neighbors.
    const solveWithAnchor = (fixedAnchor: LayoutBox): LayoutBox[] | null => {
      const pinned: LayoutBox[] = [fixedAnchor];
      const displaced: LayoutBox[] = [];

      for (const o of others) {
        const outOfBounds =
          o.x < margin ||
          o.y < margin ||
          o.x + o.width > wp.workAreaWidth - margin + 0.5 ||
          o.y + o.height > wp.workAreaHeight - margin + 0.5;
        const collides = pinned.some((p) => boxesOverlap(p, o, 0));
        if (!outOfBounds && !collides) {
          pinned.push(o);
        } else {
          displaced.push(o);
        }
      }

      // Sort displaced items closest to the anchor so immediate neighbors claim closest adjacent slots.
      displaced.sort((a, b) => {
        const da = (a.x - fixedAnchor.x) ** 2 + (a.y - fixedAnchor.y) ** 2;
        const db = (b.x - fixedAnchor.x) ** 2 + (b.y - fixedAnchor.y) ** 2;
        return da - db;
      });

      const placedLocal = [...pinned];
      let localOk = true;
      for (const d of displaced) {
        const slot = findNearestFreeSlot(
          d,
          placedLocal,
          d.x,
          d.y,
          settings,
          wp,
          grid,
          [fixedAnchor]
        );
        if (!slot) {
          localOk = false;
          break;
        }
        placedLocal.push({ ...d, ...slot });
      }
      if (localOk) return placedLocal;

      // Attempt 2 (crowded desktop): keep anchor fixed and repack all other items with minimal movement.
      const repacked: LayoutBox[] = [fixedAnchor];
      const orderedOthers = [...others].sort((a, b) => {
        const areaDiff = b.width * b.height - a.width * a.height;
        if (areaDiff !== 0) return areaDiff;
        return a.y - b.y || a.x - b.x;
      });
      for (const o of orderedOthers) {
        const slot = findNearestFreeSlot(o, repacked, o.x, o.y, settings, wp, grid, [fixedAnchor]);
        if (!slot) return null;
        repacked.push({ ...o, ...slot });
      }
      return repacked;
    };

    const solved = solveWithAnchor(anchorBox);
    if (solved) return applyPositions(solved);

    // Attempt 3: try shifting anchor slightly to a free spot (e.g. near crowded corner) and re-solve.
    const altAnchorSlot = findNearestFreeSlot(
      anchorBox,
      [],
      anchorBox.x,
      anchorBox.y,
      settings,
      wp,
      grid,
      directColliders
    );
    if (altAnchorSlot) {
      const solvedAlt = solveWithAnchor({ ...anchorBox, ...altAnchorSlot });
      if (solvedAlt) return applyPositions(solvedAlt);
    }

    return { ok: false, folders, widgets, icons, moved: false };
  }

  // Global 'fit' mode: preserve valid non-overlapping items; relocate only out-of-bounds or colliding ones.
  const placed: LayoutBox[] = [];
  const base = getDesktopGrid({ iconSize: settings.iconSize, showFolderTitle: settings.showFolderTitle });
  function migrate(pos: number, size: number, extent: number, origin: number,
                   oldStep: number, step: number, widget: boolean) {
    if (step === oldStep || Number.isInteger((pos - origin) / step)) return pos;
    const index = (pos - origin) / oldStep;
    if (Number.isInteger(index)) return origin + index * step;
    // Old flush-edge positions used the old span width/height. Preserve custom positions.
    const oldSize = size + (widget ? Math.floor(size / step) * (oldStep - step) : 0);
    if (Math.abs(pos + oldSize + margin - extent) < 1) {
      return origin + Math.max(0, Math.floor((extent - margin - size - origin) / step)) * step;
    }
    return pos;
  }
  for (const box of boxes) {
    const x = migrate(box.x, box.width, wp.workAreaWidth, grid.originX, base.stepX, grid.stepX, box.kind === 'widget');
    const y = migrate(box.y, box.height, wp.workAreaHeight, grid.originY, base.stepY, grid.stepY, box.kind === 'widget');
    const clamped = clampIntoWorkArea(x, y, box.width, box.height, wp, false, grid);
    const testRect: Rect = { x: clamped.x, y: clamped.y, width: box.width, height: box.height };
    if (placed.every((p) => !boxesOverlap(testRect, p, 0))) {
      placed.push({ ...box, ...clamped });
    } else {
      const slot = findNearestFreeSlot(box, placed, clamped.x, clamped.y, settings, wp, grid, placed);
      placed.push(slot ? { ...box, ...slot } : { ...box, ...clamped });
    }
  }
  return applyPositions(placed);
}
