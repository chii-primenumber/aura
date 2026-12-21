import type { AppState, AppSettings, DesktopIcon, DesktopWidget, FolderWidget, Rect, WallpaperInfo } from '../types';
import { resolveDesktopLayout } from './layout';

export interface DisplayArea {
  id: string;
  primary: boolean;
  left: number;
  top: number;
  scale: number;
  wallpaper: WallpaperInfo;
}

export type Point = { x: number; y: number };
export type Layout = { folders: FolderWidget[]; widgets: DesktopWidget[]; icons: DesktopIcon[] };
export type WorkspaceState = { settings: AppSettings; layouts: Record<string, Layout> };

export const blank = (): Layout => ({ folders: [], widgets: [], icons: [] });
export function preferred(displays: DisplayArea[], name?: string | null) {
  return displays.find(d => d.id === name) ?? displays.find(d => d.primary) ?? displays[0];
}
export function toLocal(d: DisplayArea, x: number, y: number) {
  return { x: (x - d.left) / d.scale, y: (y - d.top) / d.scale };
}
export function toPhysical(d: DisplayArea, r: Rect): Rect {
  return { x: d.left + r.x * d.scale, y: d.top + r.y * d.scale,
    width: r.width * d.scale, height: r.height * d.scale };
}
export function displayAt(displays: DisplayArea[], x: number, y: number) {
  return displays.find(d => {
    const p = toLocal(d, x, y);
    return p.x >= 0 && p.y >= 0 && p.x < d.wallpaper.workAreaWidth && p.y < d.wallpaper.workAreaHeight;
  });
}

// Untagged items belong to the original selected display. Never discard
// disconnected screens or fit their coordinates to the current primary screen.
export function unpack(state: AppState, displays: DisplayArea[]): WorkspaceState {
  const fallback = preferred(displays, state.settings.monitor).id;
  const layouts: Record<string, Layout> = Object.create(null);
  const group = (id?: string) => layouts[id || fallback] ??= blank();
  for (const f of state.folders) group(f.monitor).folders.push(f);
  for (const w of state.widgets ?? []) group(w.monitor).widgets.push(w);
  for (const i of state.icons ?? []) group(i.monitor).icons.push(i);
  return { layouts, settings: state.settings };
}
export function pack(state: WorkspaceState): AppState {
  const result = blank();
  for (const [monitor, layout] of Object.entries(state.layouts)) {
    result.folders.push(...layout.folders.map(f => ({ ...f, monitor })));
    result.widgets.push(...layout.widgets.map(w => ({ ...w, monitor })));
    result.icons.push(...layout.icons.map(i => ({ ...i, monitor })));
  }
  return { ...result, settings: state.settings };
}

export function transfer(state: WorkspaceState, source: string, dest: DisplayArea, id: string,
                         position: Point | undefined, copy: boolean) {
  const from = state.layouts[source];
  if (!from || source === dest.id) return null;
  const target = state.layouts[dest.id] ?? blank();
  const next = { ...target };
  const anchorId = copy ? crypto.randomUUID() : id;
  const update = { ...position, id: anchorId, monitor: dest.id };
  const folder = from.folders.find(f => f.id === id);
  const widget = from.widgets.find(w => w.id === id);
  const icon = from.icons.find(i => i.id === id);
  if (folder) {
    const f = { ...structuredClone(folder), ...update };
    if (copy) f.items.forEach(i => { i.id = crypto.randomUUID(); });
    next.folders = [...target.folders, f];
  } else if (widget) {
    const w = { ...structuredClone(widget), ...update };
    if (copy && w.config && 'items' in w.config) w.config.items.forEach(i => { i.id = crypto.randomUUID(); });
    next.widgets = [...target.widgets, w];
  } else if (icon) {
    const i = { ...structuredClone(icon), ...update };
    if (copy) i.item.id = crypto.randomUUID();
    next.icons = [...target.icons, i];
  } else return null;
  const fit = resolveDesktopLayout(next.folders, next.widgets, state.settings, dest.wallpaper, {
    mode: 'create', icons: next.icons, anchor: { kind: folder ? 'folder' : widget ? 'widget' : 'icon', id: anchorId },
  });
  if (!fit.ok) return null;
  const layouts = { ...state.layouts, [dest.id]: { folders: fit.folders, widgets: fit.widgets, icons: fit.icons } };
  if (!copy) layouts[source] = {
    folders: from.folders.filter(f => f.id !== id),
    widgets: from.widgets.filter(w => w.id !== id),
    icons: from.icons.filter(i => i.id !== id),
  };
  return { ...state, layouts };
}
