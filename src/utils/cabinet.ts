import { CabinetSort, CabinetLayout, DesktopWidget, FileCabinetConfig, FolderItem } from '../types';

export const DEFAULT_CABINET_CONFIG: FileCabinetConfig = {
  title: '文件柜',
  layout: 'list',
  items: [],
};

export function isFileCabinetWidget(widget: DesktopWidget): boolean {
  return widget.kind === 'file-cabinet';
}

export function getCabinetConfig(widget: DesktopWidget): FileCabinetConfig {
  const raw = widget.config as Partial<FileCabinetConfig> | undefined;
  const layout: CabinetLayout =
    raw?.layout === 'list' || raw?.layout === 'card' || raw?.layout === 'compact'
      ? raw.layout
      : 'list';
  return {
    title: typeof raw?.title === 'string' && raw.title.trim() ? raw.title : DEFAULT_CABINET_CONFIG.title,
    layout,
    ...(raw?.sort && raw.sort in SORT_LABELS ? { sort: raw.sort } : {}),
    ...(raw?.descending ? { descending: true } : {}),
    ...(typeof raw?.mappedPath === 'string' && raw.mappedPath ? { mappedPath: raw.mappedPath } : {}),
    items: Array.isArray(raw?.items) ? raw.items : [],
  };
}

export function getMappedFolderName(mappedPath: string): string {
  const cleaned = mappedPath
    .trim()
    .replace(/^\\\\\?\\/, '')
    .replace(/[\\/]+$/, '');
  if (!cleaned) return '';
  const parts = cleaned.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? '';
}

export function buildMappedCabinetPatch(mappedPath: string): Partial<FileCabinetConfig> {
  const title = getMappedFolderName(mappedPath);
  return title ? { mappedPath, title } : { mappedPath };
}

/**
 * Concise file type / extension badge derived purely from metadata & path string (zero disk I/O).
 */
export function getItemTypeBadge(item: Pick<FolderItem, 'kind' | 'name' | 'targetPath'>): string {
  if (item.kind === 'folder') return '文件夹';
  if (item.kind === 'url') return '链接';
  if (item.kind === 'app') return '应用';

  const source = item.targetPath || item.name;
  const leaf = source.split(/[\\/]/).pop() ?? '';
  const dot = leaf.lastIndexOf('.');
  if (dot > 0 && dot < leaf.length - 1) {
    const ext = leaf.slice(dot + 1).toUpperCase();
    if (ext.length <= 5 && /^[A-Z0-9]+$/.test(ext)) {
      return ext;
    }
  }
  return '文件';
}

/**
 * Short parent folder label for disambiguating similarly named files across directories.
 */
export function getParentFolderLabel(targetPath: string): string {
  const normalized = targetPath.replace(/[\\/]+$/, '');
  const parts = normalized.split(/[\\/]/).filter(Boolean);
  if (parts.length < 2) return '';
  const parent = parts[parts.length - 2];
  if (parent.toLowerCase() === 'desktop') return '桌面';
  if (parent.toLowerCase() === 'documents') return '文档';
  if (parent.toLowerCase() === 'downloads') return '下载';
  return parent;
}

const nameCollator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

export const DESKTOP = 'aura:desktop';
export const SORT_LABELS = { manual: '手动', name: '名称', kind: '类型', modified: '修改时间', size: '大小' };
export const pathKey = (path: string) => path.replace(/^\\\\\?\\/, '').replaceAll('/', '\\').toLowerCase();

export function shortcutKeys(layouts: Record<string, import('./displays').Layout>) {
  const keys = new Set<string>();
  const add = (item: FolderItem) => {
    if (/\.(lnk|url|appref-ms)$/i.test(item.targetPath)) keys.add(pathKey(item.targetPath));
  };
  for (const l of Object.values(layouts)) {
    l.icons.forEach(i => add(i.item));
    l.folders.forEach(f => f.items.forEach(add));
    l.widgets.forEach(w => { if (isFileCabinetWidget(w)) getCabinetConfig(w).items.forEach(add); });
  }
  return keys;
}

export function sortCabinetItems(items: FolderItem[], mode: CabinetSort, descending = false): FolderItem[] {
  if (mode === 'manual') return items;
  if (mode === 'modified' || mode === 'size') {
    return [...items].sort((a,b) => {
      const x = a[mode], y = b[mode];
      if (x == null || y == null) return Number(x == null) - Number(y == null);
      return (descending ? y - x : x - y) || nameCollator.compare(a.name, b.name);
    });
  }
  if (descending) return sortCabinetItems(items, mode).reverse();
  const next = [...items];
  if (mode === 'name') {
    return next.sort((a, b) => nameCollator.compare(a.name, b.name));
  }
  const rank = (item: FolderItem) =>
    item.kind === 'folder' ? 0 : item.kind === 'file' ? 1 : item.kind === 'url' ? 2 : 3;
  return next.sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    const ba = getItemTypeBadge(a);
    const bb = getItemTypeBadge(b);
    const badgeCmp = nameCollator.compare(ba, bb);
    if (badgeCmp !== 0) return badgeCmp;
    return nameCollator.compare(a.name, b.name);
  });
}
