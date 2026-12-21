// The red and green channels encode the offset of the wallpaper sample.
// Cache by geometry only. Dragging and strength changes reuse the same map.
const maps = new Map<string, string>();

export function displacementMap(width: number, height: number, radius: number) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const rad = Math.max(0, Math.round(radius));
  const key = [w, h, rad].join('/');
  const hit = maps.get(key);
  if (hit) return hit;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const image = ctx.createImageData(w, h);
  const data = image.data;
  // Prefill neutral flat center (R=128, G=128, B=0, A=255) in one fast pass,
  // then only evaluate pixels inside the outer bevel band and rounded corners.
  new Uint32Array(data.buffer).fill(0xff008080);
  const r = Math.min(rad, w / 2, h / 2);
  const bevel = Math.max(1, Math.min(14, r * 0.58));
  const halfW = w / 2;
  const halfH = h / 2;
  const bevelPad = Math.ceil(bevel) + 1;
  const cornerPad = Math.ceil(Math.max(r, bevel)) + 1;
  const yInnerStart = bevelPad;
  const yInnerEnd = h - bevelPad;
  const yCornerStart = cornerPad;
  const yCornerEnd = h - cornerPad;

  const paintPixel = (x: number, y: number) => {
    const u = x + 0.5 - halfW;
    const v = y + 0.5 - halfH;
    const a = Math.abs(u) - halfW + r;
    const b = Math.abs(v) - halfH + r;
    const dx = a > 0 ? a : 0;
    const dy = b > 0 ? b : 0;
    const d = dx || dy ? Math.sqrt(dx * dx + dy * dy) : 0;
    const depth = r - d - Math.min(0, a > b ? a : b);
    if (depth >= bevel) return;
    const t = depth <= 0 ? 0 : depth / bevel;
    // Follow the inward normal of the rounded rectangle. The center stays completely flat.
    const bend = (1 - t) * (1 - t) * (1 + 2.2 * t);
    const nx = d ? dx / d : Number(a > b);
    const ny = d ? dy / d : Number(b >= a);
    const shiftX = -Math.sign(u) * nx * bend;
    const shiftY = -Math.sign(v) * ny * bend;
    const i = (y * w + x) * 4;
    data[i] = 128 + 90 * shiftX;
    data[i + 1] = 128 + 90 * shiftY;
  };

  for (let y = 0; y < h; y++) {
    if (y < yInnerStart || y >= yInnerEnd) {
      for (let x = 0; x < w; x++) paintPixel(x, y);
    } else {
      const span = y < yCornerStart || y >= yCornerEnd ? cornerPad : bevelPad;
      const leftEnd = Math.min(w, span);
      const rightStart = Math.max(leftEnd, w - span);
      for (let x = 0; x < leftEnd; x++) paintPixel(x, y);
      for (let x = rightStart; x < w; x++) paintPixel(x, y);
    }
  }
  ctx.putImageData(image, 0, 0);
  const url = canvas.toDataURL();
  if (maps.size >= 48) maps.delete(maps.keys().next().value!);
  maps.set(key, url);
  return url;
}
