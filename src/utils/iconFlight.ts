import type { Rect } from '../types';

export interface IconFlight {
  open: Rect;
  closed: Rect;
}

// Intersect the four linear edge inequalities over normalized animation progress.
// Glass and artwork share the same easing, so this also works near screen edges.
function crossing(a: IconFlight, b: IconFlight) {
  let start = 0, end = 1;
  for (const [pos, size] of [['x', 'width'], ['y', 'height']] as const) {
    for (const [u, v] of [[a, b], [b, a]]) {
      const before = u.open[pos] + u.open[size] - v.open[pos];
      const after = u.closed[pos] + u.closed[size] - v.closed[pos];
      if (before <= 0 && after <= 0) return null;
      if (before <= 0) start = Math.max(start, before / (before - after));
      if (after <= 0) end = Math.min(end, before / (before - after));
    }
  }
  return start < end ? { start, end } : null;
}

// Keep short, direct paths visible. Longer diagonal moves fade through the
// crossing, then return at their own destination instead of stacking on top.
export function flightOcclusion(flights: IconFlight[]) {
  const distance = ({ open, closed }: IconFlight) =>
    Math.hypot(open.x + open.width / 2 - closed.x - closed.width / 2,
               open.y + open.height / 2 - closed.y - closed.height / 2);
  const ordered = [...flights].sort((a, b) => distance(a) - distance(b));
  const fades = new Map<IconFlight, { start: number; end: number }>();
  ordered.forEach((flight, i) => {
    for (let j = 0; j < i; j++) {
      const overlap = crossing(flight, ordered[j]);
      if (!overlap) continue;
      const other = fades.get(ordered[j]);
      if (other && other.start <= overlap.start && other.end >= overlap.end) continue;
      const prev = fades.get(flight);
      fades.set(flight, {
        start: Math.min(prev?.start ?? 1, overlap.start),
        end: Math.max(prev?.end ?? 0, overlap.end),
      });
    }
  });
  return fades;
}
