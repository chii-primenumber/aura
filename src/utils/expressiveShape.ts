import type { AppSettings, WidgetKind } from '../types';

export type ExpressiveComponentKind = WidgetKind | 'folder' | 'desktop-icon';
export type ExpressiveSurfaceTone = 'primary' | 'secondary' | 'tertiary' | 'neutral' | 'warm';

export function isExpressiveMaterial(material?: AppSettings['material']): boolean {
  return material === 'google';
}

/**
 * Computes per-component Google Material 3 Expressive corner geometry.
 * Each component kind & style owns a distinct architectural silhouette rather
 * than sharing a single uniform leaf corner.
 */
export function getExpressiveRadius(
  material: AppSettings['material'],
  kind: ExpressiveComponentKind,
  styleId: string | undefined,
  baseRadius: number,
  dims?: { cols?: number; rows?: number; width?: number; height?: number }
): string {
  const r = Math.max(8, Math.round(baseRadius));
  if (material !== 'google') {
    return `${r}px`;
  }

  const rows = dims?.rows ?? 2;
  const cols = dims?.cols ?? 2;
  const maxHalf = dims?.height ? Math.round(dims.height / 2) : r * 2;
  const soft = Math.min(maxHalf, Math.round(r * 1.15));
  const full = Math.min(maxHalf, Math.round(r * 1.28));
  const tight = Math.max(8, Math.round(r * 0.36));
  const mid = Math.max(10, Math.round(r * 0.56));
  const struct = Math.max(12, Math.round(r * 0.84));

  switch (kind) {
    case 'folder':
      if (styleId === 'small' || (cols === 1 && rows === 1)) {
        // 1x1 popup folder: organic soft-pill diamond
        return `${Math.round(r * 0.96)}px ${Math.round(r * 0.64)}px ${Math.round(r * 0.96)}px ${Math.round(r * 0.64)}px`;
      }
      // Large folder: signature asymmetric expressive leaf
      return `${r}px ${tight}px`;

    case 'desktop-icon':
      return `${Math.round(r * 0.9)}px ${Math.round(r * 0.58)}px ${Math.round(r * 0.9)}px ${Math.round(r * 0.58)}px`;

    case 'file-cabinet':
      if (styleId === 'card') {
        // Arch-top editorial sheet
        return `${soft}px ${soft}px ${mid}px ${mid}px`;
      }
      if (styleId === 'compact') {
        // Inverted soft-bento corners
        return `${struct}px ${soft}px ${struct}px ${soft}px`;
      }
      // List folio: tucked bottom-right sheet corner
      return `${r}px ${r}px ${tight}px ${r}px`;

    case 'calendar':
      if (styleId === 'week') {
        return rows === 1 ? '999px' : `${full}px`;
      }
      if (styleId === 'date') {
        // Expressive tear-off ticket silhouette
        return `${full}px ${tight}px ${full}px ${tight}px`;
      }
      if (styleId === 'agenda') {
        // Left-pill / right-sheet split folio
        return `${soft}px ${mid}px ${mid}px ${soft}px`;
      }
      // Month: arch-top calendar card
      return `${soft}px ${soft}px ${mid}px ${mid}px`;

    case 'music':
      if (styleId === 'bar') {
        return rows === 1 ? '999px' : `${soft}px`;
      }
      if (styleId === 'pill') {
        // Sculpted wave capsule (top-right tuck)
        return `${full}px ${Math.max(10, Math.round(r * 0.48))}px ${full}px ${full}px`;
      }
      // Record turntable: bottom-left structural anchor
      return `${soft}px ${soft}px ${soft}px ${tight}px`;

    case 'resources':
      if (styleId === 'bento') {
        return `${soft}px ${mid}px ${soft}px ${mid}px`;
      }
      if (styleId === 'graph') {
        return `${r}px ${r}px ${Math.max(10, Math.round(r * 0.46))}px ${Math.max(10, Math.round(r * 0.46))}px`;
      }
      // Technical instrumentation: crisp symmetric rounded-rect
      return `${struct}px`;

    case 'controls':
      if (styleId === 'dock') {
        return '999px';
      }
      if (styleId === 'pills') {
        return `${full}px`;
      }
      return `${soft}px`;

    case 'mail':
      if (styleId === 'badge') {
        // Expressive notification squircle with tucked top-right
        return `${full}px ${tight}px ${full}px ${full}px`;
      }
      // Editorial envelope reading sheet
      return `${soft}px ${soft}px ${mid}px ${mid}px`;

    case 'memo':
      if (styleId === 'plain') {
        // Sticky note with tucked bottom-right fold
        return `${soft}px ${soft}px ${Math.max(8, Math.round(r * 0.30))}px ${soft}px`;
      }
      // Ruled notepad with tucked top-left binding corner
      return `${tight}px ${soft}px ${soft}px ${soft}px`;

    case 'todo':
      if (styleId === 'progress') {
        return `${soft}px ${mid}px ${soft}px ${soft}px`;
      }
      if (styleId === 'cards') {
        return `${soft}px`;
      }
      // Check list: soft sheet with bottom-left anchor
      return `${r}px ${r}px ${r}px ${tight}px`;

    case 'weather-clock':
      if (styleId === 'kinetic-pill') return '999px';
      if (styleId === 'stacked-editorial') return `${full}px ${mid}px ${full}px ${mid}px`;
      // Bento hero & atmospheric ribbon: expressive arch-top editorial card
      return `${soft}px ${soft}px ${mid}px ${mid}px`;

    default:
      return `${r}px ${tight}px`;
  }
}

/**
 * Maps each component family to a distinct MD3 Expressive tonal surface role
 * so widgets on the same desktop form a cohesive multi-tone rhythm.
 */
export function getExpressiveSurfaceTone(
  kind: ExpressiveComponentKind,
  styleId?: string
): ExpressiveSurfaceTone {
  switch (kind) {
    case 'memo':
      return styleId === 'plain' ? 'warm' : 'tertiary';
    case 'music':
      return 'tertiary';
    case 'file-cabinet':
    case 'controls':
      return 'secondary';
    case 'resources':
    case 'mail':
      return 'neutral';
    case 'calendar':
    case 'todo':
    case 'weather-clock':
    case 'folder':
    case 'desktop-icon':
    default:
      return 'primary';
  }
}
