export type ControlTileId =
  | 'wifi'
  | 'bluetooth'
  | 'mic'
  | 'theme'
  | 'dnd'
  | 'mute'
  | 'recycle'
  | 'taskmgr'
  | import('../types').DesktopTool
  | 'clipboard'
  | 'screenshot'
  | 'lock'
  | 'sleep'
  | 'settings';

export interface ControlTileMeta {
  id: ControlTileId;
  label: string;
  stateful: boolean;
}

export const ALL_CONTROL_TILES: ReadonlyArray<ControlTileMeta> = [
  { id: 'wifi', label: 'Wi-Fi', stateful: true },
  { id: 'bluetooth', label: '蓝牙', stateful: true },
  { id: 'mic', label: '麦克风', stateful: true },
  { id: 'theme', label: '主题', stateful: true },
  { id: 'dnd', label: '请勿打扰', stateful: true },
  { id: 'mute', label: '静音', stateful: true },
  { id: 'recycle', label: '回收站', stateful: true },
  { id: 'inbox', label: '通知中心', stateful: false },
  { id: 'files', label: '智能文件管理', stateful: false },
  { id: 'search', label: '全局搜索', stateful: false },
  { id: 'layouts', label: '切换布局', stateful: false },
  { id: 'clipboard', label: '剪贴板', stateful: false },
  { id: 'taskmgr', label: '任务管理', stateful: false },
  { id: 'screenshot', label: '截图', stateful: false },
  { id: 'lock', label: '锁屏', stateful: false },
  { id: 'sleep', label: '休眠', stateful: false },
  { id: 'settings', label: '设置', stateful: false },
];

export const DEFAULT_CONTROL_TILES: ControlTileId[] = [
  'wifi',
  'bluetooth',
  'mic',
  'theme',
  'clipboard',
  'taskmgr',
  'recycle',
  'screenshot',
  'lock',
  'settings',
];

const VALID_IDS = new Set<string>(ALL_CONTROL_TILES.map((t) => t.id));

export function resolveControlTiles(raw?: string[]): ControlTileId[] {
  if (!Array.isArray(raw)) return [...DEFAULT_CONTROL_TILES];
  const seen = new Set<ControlTileId>();
  const out: ControlTileId[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && VALID_IDS.has(item)) {
      const id = item as ControlTileId;
      if (!seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
  }
  return out.length ? out : [...DEFAULT_CONTROL_TILES];
}

export function moveControlTile<T>(
  tiles: T[],
  index: number,
  delta: -1 | 1,
): T[] {
  const target = index + delta;
  if (index < 0 || index >= tiles.length || target < 0 || target >= tiles.length) {
    return tiles;
  }
  const next = [...tiles];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

export type CardId = ControlTileId | 'brightness' | 'volume' | 'media' | 'battery';
export type ControlCard = { id: CardId; size: 1 | 2 | 4 };
export const CARD_OPTIONS: {id: CardId; label: string}[] = [
  ...ALL_CONTROL_TILES,
  {id: 'brightness', label: '亮度'}, {id: 'volume', label: '音量'},
  {id: 'media', label: '媒体'}, {id: 'battery', label: '电量'},
];

export function newCard(id: CardId): ControlCard {
  return {id, size: id === 'volume' || id === 'brightness' || id === 'media' ? 4
    : id === 'wifi' || id === 'bluetooth' ? 2 : 1};
}

export function controlCards(style: string, cols: number, rows: number,
  config?: { controlLayout?: ControlCard[]; tiles?: string[]; showMedia?: boolean }) {
  const saved = config?.controlLayout;
  if (Array.isArray(saved)) {
    const seen = new Set<CardId>();
    const valid = saved.filter(card => {
      if (!card || !CARD_OPTIONS.some(o => o.id === card.id) || seen.has(card.id)
        || ![1, 2, 4].includes(card.size)) return false;
      seen.add(card.id);
      return true;
    });
    if (valid.length) return valid;
  }
  // Start editing with the shortcuts actually visible in older layouts.
  const ids = resolveControlTiles(config?.tiles);
  const small = (id: ControlTileId): ControlCard => ({id, size: 1});
  if (style === 'dock') return ids.slice(0, cols + 2).map(small);
  const sliders = [newCard('brightness'), newCard('volume')];
  if (style === 'pills') {
    return [...ids.slice(0, cols <= 2 && rows <= 2 ? 2 : cols >= 4 ? 6 : 4).map(small), ...sliders];
  }
  const media = config?.showMedia ?? rows >= 3;
  const width = Math.max(3, cols);
  const count = rows <= 2 ? (!media && cols >= 4 ? width : 0)
    : rows === 3 && media ? width - 1 : width * 2;
  const result: ControlCard[] = ids.slice(0, 2).map(id => ({id, size: 2}));
  result.push(...sliders);
  if (media) result.push(newCard('media'));
  result.push(...ids.slice(2, 2 + count).map(small));
  if (media && rows === 3) result.push(newCard('battery'));
  return result;
}

export function isSlider(id: CardId) {
  return id === 'brightness' || id === 'volume';
}

// Partition in reading order. Every row distributes its full width, including
// the final row. Minimise distortion when the available height limits row count.
export function cardRows(cards: ControlCard[], cols: number, rows: number) {
  const capacity = rows === 1 ? cols * 2 : cols;
  // Keep a previously customised layout usable after switching to a smaller dock.
  const limit = rows === 1 ? (cards.length > capacity ? 2 : 1) : rows * 2;
  const costs = Array.from({length: limit + 1}, () => Array(cards.length + 1).fill(Infinity));
  const split = costs.map(row => row.slice());
  costs[0][0] = 0;
  for (let r = 1; r <= limit; r++) {
    for (let end = r; end <= cards.length; end++) {
      let width = 0;
      for (let start = end - 1; start >= r - 1; start--) {
        width += Math.min(capacity, cards[start].size);
        const cost = costs[r - 1][start] + (width - capacity) ** 2 + 0.2;
        if (cost < costs[r][end]) {
          costs[r][end] = cost;
          split[r][end] = start;
        }
      }
    }
  }
  const result: ControlCard[][] = [];
  let end = cards.length;
  let r = costs.reduce((best, row, i) => row[end] < costs[best][end] ? i : best, 0);
  while (end > 0) {
    const start = split[r--][end];
    result.unshift(cards.slice(start, end));
    end = start;
  }
  return result;
}
