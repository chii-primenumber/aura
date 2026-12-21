import type { AppSettings, DesktopWidget, FolderWidget } from '../types';
import { computeFolderMetrics, computeWidgetMetrics, MAX_CARD_SPAN } from './layout';
import { getWidgetDefinition, getWidgetStyleId } from '../widgets/registry';

export type ResizeBounds = { minCols: number; minRows: number; maxCols: number; maxRows: number };

export type GridBox = { x: number; y: number; cols: number; rows: number };
export type PreviewRect = GridBox & { width: number; height: number; dragging: boolean };
export type Card = FolderWidget | DesktopWidget;

export function measureCard(card: Card, box: GridBox, settings: AppSettings) {
  return 'kind' in card ? computeWidgetMetrics(box, settings) :
    computeFolderMetrics({ ...card, ...box }, settings);
}

function resizeBounds(card: Card, bounds?: ResizeBounds): ResizeBounds {
  const widget = 'kind' in card;
  const sizes = widget && card.kind !== 'file-cabinet' && card.kind !== 'custom'
    ? getWidgetDefinition(card.kind).styles.find(s => s.id === getWidgetStyleId(card))?.supportedSizes ?? [] : [];
  const minCols = bounds ? Math.max(1, bounds.minCols) : widget ? (sizes.length ? Math.min(...sizes.map(s => s.cols)) : 2) : 1;
  const minRows = bounds ? Math.max(1, bounds.minRows) : widget ? (sizes.length ? Math.min(...sizes.map(s => s.rows)) : 2) : 1;
  const maxCols = Math.min(MAX_CARD_SPAN, Math.max(minCols, bounds?.maxCols ?? MAX_CARD_SPAN));
  const maxRows = Math.min(MAX_CARD_SPAN, Math.max(minRows, bounds?.maxRows ?? MAX_CARD_SPAN));
  return { minCols, minRows, maxCols, maxRows };
}

// A step can grow towards the opposite edge when the card touches the work area.
export function resizeStep(card: Card, box: GridBox, axis: 'cols' | 'rows', delta: -1 | 1,
                           settings: AppSettings, width: number, height: number, bounds?: ResizeBounds) {
  const next = { ...box, [axis]: box[axis] + delta };
  const { minCols, minRows, maxCols, maxRows } = resizeBounds(card, bounds);
  if (next.cols < minCols || next.cols > maxCols || next.rows < minRows || next.rows > maxRows) return null;
  const m = measureCard(card, next, settings);
  const maxX = width - 12 - m.width;
  const maxY = height - 12 - m.height - (!('kind' in card) && settings.showFolderTitle ? 26 : 0);
  if (maxX < 12 || maxY < 12) return null;
  return { ...next, x: Math.max(12, Math.min(box.x, maxX)), y: Math.max(12, Math.min(box.y, maxY)) };
}

export function resizeFromEdge(card: Card, start: GridBox, edge: string, dx: number, dy: number,
                               settings: AppSettings, width: number, height: number,
                               bounds?: ResizeBounds): GridBox {
  const initial = measureCard(card, start, settings);
  const west = edge.includes('w'), north = edge.includes('n');
  const horizontal = west || edge.includes('e'), vertical = north || edge.includes('s');
  const desiredW = initial.width + (west ? -dx : dx);
  const desiredH = initial.height + (north ? -dy : dy);
  const widget = 'kind' in card;
  const { minCols, minRows, maxCols, maxRows } = resizeBounds(card, bounds);
  let best = start, distance = Infinity;
  // Measure actual geometry, including the discontinuity at 1x1 and caption space.
  for (let cols = minCols; cols <= maxCols; cols++) {
    if (!horizontal && cols !== start.cols) continue;
    for (let rows = minRows; rows <= maxRows; rows++) {
      if (!vertical && rows !== start.rows) continue;
      const m = measureCard(card, { ...start, cols, rows }, settings);
      const x = start.x + (west ? initial.width - m.width : 0);
      const y = start.y + (north ? initial.height - m.height : 0);
      if (x < 12 || y < 12 || x + m.width > width - 12 ||
          y + m.height + (!widget && settings.showFolderTitle ? 26 : 0) > height - 12) continue;
      const score = (m.width - desiredW) ** 2 + (m.height - desiredH) ** 2;
      if (score < distance) {
        best = { x, y, cols, rows };
        distance = score;
      }
    }
  }
  return best;
}
