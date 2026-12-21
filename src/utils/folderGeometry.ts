import { AppSettings, ExpandOriginGeometry, FolderWidget, Rect } from '../types';
import { computeFolderMetrics } from './layout';

/**
 * Captures or computes pixel-exact screen rectangles for a collapsed FolderCard and every
 * preview icon inside it, enabling true cross-window FLIP expand/collapse animations
 * while preserving the two-window Z-order architecture.
 */
export function captureFolderOriginGeometry(
  folder: FolderWidget,
  settings: AppSettings
): ExpandOriginGeometry {
  const m = computeFolderMetrics(folder, settings);
  const cardRadius = m.isSmall
    ? Math.min(22, Math.round(m.width * 0.27))
    : settings.cardRadius;

  // Deterministic math fallback (exact even if DOM isn't measured).
  let cardRect: Rect = { x: folder.x, y: folder.y, width: m.width, height: m.height };
  const iconRects: Record<string, Rect> = {};
  let clusterRect: Rect | undefined;

  // Try measuring live DOM rects first so any visual transform/DPI rounding matches 1:1.
  if (typeof document !== 'undefined') {
    const cardRoot = document.querySelector<HTMLElement>(`[data-folder-id="${CSS.escape(folder.id)}"]`);
    const shellEl = cardRoot?.querySelector<HTMLElement>('[data-folder-shell]');
    // Ignore transient press/hover transforms on the shell and the 2x2 cluster.
    const restingRect = (el: HTMLElement): Rect => {
      let x = folder.x, y = folder.y;
      for (let node: HTMLElement | null = el; node && node !== cardRoot; node = node.offsetParent as HTMLElement | null) {
        x += node.offsetLeft;
        y += node.offsetTop;
      }
      return { x, y, width: el.offsetWidth, height: el.offsetHeight };
    };
    if (shellEl) {
      const r = shellEl.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        cardRect = restingRect(shellEl);
      }
    }
    if (cardRoot) {
      const iconEls = cardRoot.querySelectorAll<HTMLElement>('[data-folder-icon-id]');
      iconEls.forEach((el) => {
        const id = el.dataset.folderIconId;
        if (!id) return;
        const glyph = el.querySelector<HTMLElement>('[data-icon-glyph]') ?? el;
        const r = glyph.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          iconRects[id] = restingRect(glyph);
        }
      });
      const clusterEl = cardRoot.querySelector<HTMLElement>('[data-folder-cluster]');
      if (clusterEl) {
        const r = clusterEl.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          clusterRect = restingRect(clusterEl);
        }
      }
    }
  }

  // Fill any missing icon rects mathematically so FLIP never drops a preview slot.
  if (Object.keys(iconRects).length === 0 && folder.items.length > 0) {
    if (m.isSmall) {
      const smallTilePx = Math.max(12, Math.floor((m.width - m.pad * 2 - m.gap * 2) / 3));
      folder.items.slice(0, 9).forEach((item, idx) => {
        const col = idx % 3;
        const row = Math.floor(idx / 3);
        iconRects[item.id] = {
          x: cardRect.x + m.pad + col * (smallTilePx + m.gap),
          y: cardRect.y + m.pad + row * (smallTilePx + m.gap),
          width: smallTilePx,
          height: smallTilePx,
        };
      });
    } else {
      const showLabels = !!folder.showItemLabels;
      const largeIconPx = showLabels
        ? Math.max(30, Math.round(m.cellSize * 0.64))
        : Math.round(m.cellSize * 0.84);
      const cellOffsetX = (m.cellSize - largeIconPx) / 2;
      const cellOffsetY = showLabels ? 2 : (m.cellSize - largeIconPx) / 2;

      const directItems = folder.items.slice(0, m.directCount);
      directItems.forEach((item, idx) => {
        const col = idx % folder.cols;
        const row = Math.floor(idx / folder.cols);
        iconRects[item.id] = {
          x: cardRect.x + m.pad + col * (m.cellSize + m.gap) + cellOffsetX,
          y: cardRect.y + m.pad + row * (m.cellSize + m.gap) + cellOffsetY,
          width: largeIconPx,
          height: largeIconPx,
        };
      });

      if (m.hasMiniCluster) {
        const lastIdx = m.capacity - 1;
        const cCol = lastIdx % folder.cols;
        const cRow = Math.floor(lastIdx / folder.cols);
        const cx = cardRect.x + m.pad + cCol * (m.cellSize + m.gap) + cellOffsetX;
        const cy = cardRect.y + m.pad + cRow * (m.cellSize + m.gap) + cellOffsetY;
        clusterRect = { x: cx, y: cy, width: largeIconPx, height: largeIconPx };
        const miniPx = Math.max(12, Math.floor((largeIconPx - 4) / 2));
        folder.items.slice(m.directCount, m.directCount + 4).forEach((item, idx) => {
          const mc = idx % 2;
          const mr = Math.floor(idx / 2);
          iconRects[item.id] = {
            x: cx + mc * (miniPx + 4),
            y: cy + mr * (miniPx + 4),
            width: miniPx,
            height: miniPx,
          };
        });
      }
    }
  }

  return {
    cardRect,
    cardRadius,
    iconRects,
    clusterRect,
  };
}
