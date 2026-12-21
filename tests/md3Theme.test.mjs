import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../src/utils/md3Theme.ts', import.meta.url), 'utf8');
const js = ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 });
const {
  DEFAULT_MD3_SEED,
  deriveDynamicIconPalette,
  extractSeedFromPixels,
  generateMd3Scheme,
  hexToRgb,
  rgbToOklch,
} = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

function makeSolidPixels(r, g, b, count = 64) {
  const arr = new Uint8ClampedArray(count * 4);
  for (let i = 0; i < count; i++) {
    arr[i * 4] = r;
    arr[i * 4 + 1] = g;
    arr[i * 4 + 2] = b;
    arr[i * 4 + 3] = 255;
  }
  return arr;
}

test('extractSeedFromPixels prefers vibrant hue over gray background', () => {
  const arr = new Uint8ClampedArray(100 * 4);
  for (let i = 0; i < 80; i++) {
    arr[i * 4] = 128;
    arr[i * 4 + 1] = 128;
    arr[i * 4 + 2] = 128;
    arr[i * 4 + 3] = 255;
  }
  // 20 emerald green pixels
  for (let i = 80; i < 100; i++) {
    arr[i * 4] = 24;
    arr[i * 4 + 1] = 185;
    arr[i * 4 + 2] = 110;
    arr[i * 4 + 3] = 255;
  }
  const seed = extractSeedFromPixels(arr);
  assert.match(seed, /^#[0-9a-f]{6}$/);
  const [, c, h] = rgbToOklch(...hexToRgb(seed));
  assert.ok(c > 0.08, `expected vivid chroma, got ${c}`);
  assert.ok(h > 130 && h < 185, `expected emerald hue (~155), got ${h}`);
});

test('extractSeedFromPixels falls back cleanly for pure monochrome grayscale', () => {
  const seed = extractSeedFromPixels(makeSolidPixels(20, 20, 20));
  assert.equal(seed, DEFAULT_MD3_SEED);
});

test('generateMd3Scheme produces valid light and dark schemes with strong surface contrast', () => {
  for (const isDark of [false, true]) {
    const { scheme, preview } = generateMd3Scheme('#e86a42', isDark);
    assert.match(preview.primary, /^#[0-9a-f]{6}$/);
    for (const [key, val] of Object.entries(scheme)) {
      if (key === 'scrim') continue;
      assert.match(val, /^#[0-9a-f]{6}$/, `${key} should be valid hex, got ${val}`);
    }
    const [surfaceL] = rgbToOklch(...hexToRgb(scheme.surfaceContainerHigh));
    const [onSurfaceL] = rgbToOklch(...hexToRgb(scheme.onSurface));
    const [primaryL] = rgbToOklch(...hexToRgb(scheme.primary));
    const [onPrimaryL] = rgbToOklch(...hexToRgb(scheme.onPrimary));
    assert.ok(Math.abs(surfaceL - onSurfaceL) > 0.55, 'surface vs onSurface must have high lightness separation');
    assert.ok(Math.abs(primaryL - onPrimaryL) > 0.45, 'primary vs onPrimary must have high lightness separation');
  }
});

test('deriveDynamicIconPalette produces valid, distinct, non-muddy icon palettes', () => {
  const colorKeys = ['gradStart', 'gradEnd', 'glow', 'tileTint', 'rimTint'];
  for (const isDark of [false, true]) {
    const p = deriveDynamicIconPalette('#4285f4', isDark);
    assert.equal(p.isDark, isDark);
    for (const k of colorKeys) {
      assert.match(p[k], /^#[0-9a-f]{6}$/, `${k} should be valid hex, got ${p[k]}`);
    }
  }

  const blue = deriveDynamicIconPalette('#2563eb', false);
  const green = deriveDynamicIconPalette('#16a34a', false);
  const coral = deriveDynamicIconPalette('#e11d48', false);
  assert.notEqual(blue.gradStart, green.gradStart);
  assert.notEqual(green.gradStart, coral.gradStart);
  assert.notEqual(blue.gradEnd, coral.gradEnd);

  const gray = deriveDynamicIconPalette('#808080', false);
  for (const k of colorKeys) {
    assert.match(gray[k], /^#[0-9a-f]{6}$/, `${k} should be valid hex, got ${gray[k]}`);
  }
  const [startL, startC] = rgbToOklch(...hexToRgb(gray.gradStart));
  assert.ok(startL > 0.5 && startL < 0.8, `expected balanced lightness, got ${startL}`);
  assert.ok(startC > 0.08, `expected clamped vivid chroma for gray seed, got ${startC}`);
});
