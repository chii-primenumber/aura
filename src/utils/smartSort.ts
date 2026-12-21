import { FolderItem, FolderWidget } from '../types';

const HALF_LIFE_HOURS = 168; // 7 days

/**
 * Computes a local-only frecency score combining launch frequency and exponential recency decay.
 * Items never launched in Aura return 0 so their original relative order is preserved stably.
 */
export function computeSmartScore(item: FolderItem, nowMs = Date.now()): number {
  const count = Math.max(0, item.launchCount ?? 0);
  const last = item.lastLaunchedAt ?? 0;
  if (count === 0 && last <= 0) return 0;

  const effectiveCount = Math.max(1, count);
  const ageHours = last > 0 ? Math.max(0, (nowMs - last) / 3_600_000) : HALF_LIFE_HOURS * 4;
  const recency = Math.pow(0.5, ageHours / HALF_LIFE_HOURS);

  // Smooth balance: recent usage boosts immediately, frequent staples remain durable without jitter.
  return Math.log2(effectiveCount + 1) * 1.45 + recency * 2.25 + effectiveCount * recency * 0.85;
}

/**
 * Sorts unpinned items by smart frecency score while keeping every pinned item fixed
 * at its exact slot index to preserve spatial memory.
 */
export function sortFolderItemsSmart(items: FolderItem[], nowMs = Date.now()): FolderItem[] {
  if (items.length <= 1) return items;

  const unpinned: Array<{ item: FolderItem; score: number; index: number }> = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item.pinned) {
      unpinned.push({ item, score: computeSmartScore(item, nowMs), index: i });
    }
  }
  if (unpinned.length <= 1) return items;

  unpinned.sort((a, b) => {
    const diff = b.score - a.score;
    if (Math.abs(diff) > 1e-6) return diff;
    return a.index - b.index;
  });

  const next = [...items];
  let cursor = 0;
  let changed = false;
  for (let i = 0; i < next.length; i++) {
    if (next[i].pinned) continue;
    const chosen = unpinned[cursor++].item;
    if (chosen !== next[i]) changed = true;
    next[i] = chosen;
  }
  return changed ? next : items;
}

export function incrementItemLaunch(item: FolderItem, nowMs = Date.now()): FolderItem {
  return {
    ...item,
    launchCount: (item.launchCount ?? 0) + 1,
    lastLaunchedAt: nowMs,
  };
}

export function applyLaunchToFolder(
  folder: FolderWidget,
  itemId: string,
  nowMs = Date.now()
): FolderWidget {
  const idx = folder.items.findIndex((i) => i.id === itemId);
  if (idx < 0) return folder;
  const updated = folder.items.map((item) =>
    item.id === itemId ? incrementItemLaunch(item, nowMs) : item
  );
  const items = folder.sortMode === 'smart' ? sortFolderItemsSmart(updated, nowMs) : updated;
  return { ...folder, items };
}

export function toggleFolderItemPin(
  folder: FolderWidget,
  itemId: string,
  nowMs = Date.now()
): FolderWidget {
  const idx = folder.items.findIndex((i) => i.id === itemId);
  if (idx < 0) return folder;
  const updated = folder.items.map((item) =>
    item.id === itemId ? { ...item, pinned: !item.pinned } : item
  );
  const items = folder.sortMode === 'smart' ? sortFolderItemsSmart(updated, nowMs) : updated;
  return { ...folder, items };
}

export function setFolderSortMode(
  folder: FolderWidget,
  mode: 'manual' | 'smart',
  nowMs = Date.now()
): FolderWidget {
  if ((folder.sortMode ?? 'manual') === mode) return folder;
  const items = mode === 'smart' ? sortFolderItemsSmart(folder.items, nowMs) : folder.items;
  return { ...folder, sortMode: mode, items };
}

/**
 * Reorders an item inside a folder. When the folder uses smart sort, explicitly moving an
 * item pins it at its chosen slot so subsequent smart updates respect the user's intent.
 */
export function reorderFolderItems(
  folder: FolderWidget,
  fromIndex: number,
  toIndex: number,
  pinOnSmartDrag = true
): FolderWidget {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= folder.items.length ||
    toIndex >= folder.items.length
  ) {
    return folder;
  }
  const next = [...folder.items];
  const [moved] = next.splice(fromIndex, 1);
  const placed =
    pinOnSmartDrag && folder.sortMode === 'smart' && !moved.pinned
      ? { ...moved, pinned: true }
      : moved;
  next.splice(toIndex, 0, placed);
  return { ...folder, items: next };
}
