/**
 * Material Design 3 (Material You) Dynamic Color Engine.
 * Extracts a vibrant representative seed color from the current desktop wallpaper
 * and derives full MD3 tonal palettes & semantic color roles in perceptual OKLCH space.
 */

export interface Md3PalettePreview {
  seed: string;
  primary: string;
  secondary: string;
  tertiary: string;
}

export interface DynamicIconPalette {
  seed: string;
  isDark: boolean;
  gradStart: string;
  gradEnd: string;
  glow: string;
  tileTint: string;
  rimTint: string;
}

export interface Md3ColorScheme {
  primary: string;
  onPrimary: string;
  primaryContainer: string;
  onPrimaryContainer: string;
  secondary: string;
  onSecondary: string;
  secondaryContainer: string;
  onSecondaryContainer: string;
  tertiary: string;
  onTertiary: string;
  tertiaryContainer: string;
  onTertiaryContainer: string;
  surface: string;
  surfaceDim: string;
  surfaceBright: string;
  surfaceContainerLowest: string;
  surfaceContainerLow: string;
  surfaceContainer: string;
  surfaceContainerHigh: string;
  surfaceContainerHighest: string;
  onSurface: string;
  onSurfaceVariant: string;
  outline: string;
  outlineVariant: string;
  inverseSurface: string;
  inverseOnSurface: string;
  error: string;
  onError: string;
  errorContainer: string;
  onErrorContainer: string;
  scrim: string;
}

export const DEFAULT_MD3_SEED = '#4285F4';

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearToSrgb(c: number): number {
  const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(Math.max(0, c), 1 / 2.4) - 0.055;
  return clamp(Math.round(v * 255), 0, 255);
}

export function rgbToOklch(r: number, g: number, b: number): [number, number, number] {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);

  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);

  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;

  const C = Math.hypot(A, B);
  let H = (Math.atan2(B, A) * 180) / Math.PI;
  if (H < 0) H += 360;
  return [L, C, H];
}

function oklchToLinearRgb(L: number, C: number, H: number): [number, number, number] {
  const rad = (H * Math.PI) / 180;
  const a = C * Math.cos(rad);
  const b = C * Math.sin(rad);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  return [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

function inSrgbGamut(rgb: [number, number, number]): boolean {
  const eps = 0.0005;
  return (
    rgb[0] >= -eps && rgb[0] <= 1 + eps &&
    rgb[1] >= -eps && rgb[1] <= 1 + eps &&
    rgb[2] >= -eps && rgb[2] <= 1 + eps
  );
}

/**
 * Convert OKLCH to a gamut-safe #rrggbb hex string while preserving perceptual lightness and hue.
 */
export function oklchToHex(L: number, C: number, H: number): string {
  const clampedL = clamp(L, 0, 1);
  if (clampedL <= 0.001) return '#000000';
  if (clampedL >= 0.999) return '#ffffff';

  let rgb = oklchToLinearRgb(clampedL, Math.max(0, C), H);
  if (!inSrgbGamut(rgb)) {
    let lo = 0;
    let hi = Math.max(0, C);
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) * 0.5;
      const test = oklchToLinearRgb(clampedL, mid, H);
      if (inSrgbGamut(test)) {
        lo = mid;
        rgb = test;
      } else {
        hi = mid;
      }
    }
  }
  const r = linearToSrgb(rgb[0]);
  const g = linearToSrgb(rgb[1]);
  const b = linearToSrgb(rgb[2]);
  return '#' + [r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('');
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  const full = clean.length === 3
    ? clean.split('').map((c) => c + c).join('')
    : clean.padEnd(6, '0').slice(0, 6);
  const num = Number.parseInt(full, 16);
  if (Number.isNaN(num)) return [66, 133, 244];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

/**
 * Score RGBA pixel data using a Material You-inspired hue-population + chroma weighting model.
 */
export function extractSeedFromPixels(data: Uint8ClampedArray): string {
  const huePop = new Float64Array(360);
  const hueSumC = new Float64Array(360);
  const hueSumL = new Float64Array(360);
  const hueCount = new Uint32Array(360);

  let vibrantTotal = 0;
  let fallbackR = 0;
  let fallbackG = 0;
  let fallbackB = 0;
  let fallbackCount = 0;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    fallbackR += r;
    fallbackG += g;
    fallbackB += b;
    fallbackCount++;

    const [L, C, H] = rgbToOklch(r, g, b);
    // Filter near-grayscale and extreme shadows/highlights (same philosophy as Material You Score).
    if (C < 0.035 || L < 0.14 || L > 0.93) continue;

    const bucket = Math.floor(H) % 360;
    const weight = 0.45 + Math.min(1.6, C * 7.5);
    huePop[bucket] += weight;
    hueSumC[bucket] += C * weight;
    hueSumL[bucket] += L * weight;
    hueCount[bucket] += 1;
    vibrantTotal += weight;
  }

  if (vibrantTotal <= 0) {
    if (fallbackCount > 0) {
      const [L, C, H] = rgbToOklch(
        fallbackR / fallbackCount,
        fallbackG / fallbackCount,
        fallbackB / fallbackCount
      );
      if (C >= 0.015) return oklchToHex(clamp(L, 0.48, 0.62), Math.max(0.08, C), H);
    }
    return DEFAULT_MD3_SEED;
  }

  // Smooth over a 30-degree neighborhood so dominant hue families win over single-pixel noise.
  let bestHue = 258;
  let bestScore = -1;
  let bestChroma = 0.14;

  for (let h = 0; h < 360; h++) {
    if (hueCount[h] === 0) continue;
    let neighborhood = 0;
    for (let d = -15; d <= 15; d++) {
      neighborhood += huePop[(h + d + 360) % 360];
    }
    const proportion = neighborhood / vibrantTotal;
    const avgC = hueSumC[h] / huePop[h];
    const avgL = hueSumL[h] / huePop[h];
    const lightnessBonus = 1 - Math.abs(avgL - 0.58) * 0.45;
    const score = (proportion * 0.68 + Math.min(1, avgC / 0.22) * 0.32) * lightnessBonus;
    if (score > bestScore) {
      bestScore = score;
      bestHue = h;
      bestChroma = avgC;
    }
  }

  return oklchToHex(0.56, clamp(bestChroma, 0.11, 0.19), bestHue);
}

const seedCache = new Map<string, string>();

/**
 * Loads the wallpaper URL into a tiny 64x64 canvas and extracts its Material You seed color.
 */
export async function extractWallpaperSeed(url: string | null): Promise<string> {
  if (!url) return DEFAULT_MD3_SEED;
  const cached = seedCache.get(url);
  if (cached) return cached;

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const size = 64;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve(DEFAULT_MD3_SEED);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);
        const seed = extractSeedFromPixels(data);
        if (seedCache.size >= 12) seedCache.delete(seedCache.keys().next().value!);
        seedCache.set(url, seed);
        resolve(seed);
      } catch {
        resolve(DEFAULT_MD3_SEED);
      }
    };
    img.onerror = () => resolve(DEFAULT_MD3_SEED);
    img.src = url;
  });
}

/**
 * Generates the complete Material Design 3 semantic color roles from a wallpaper seed color.
 */
export function generateMd3Scheme(seedHex: string, isDark: boolean): {
  scheme: Md3ColorScheme;
  preview: Md3PalettePreview;
} {
  const [r, g, b] = hexToRgb(seedHex);
  const [, rawC, H] = rgbToOklch(r, g, b);

  // Material 3 Tonal Spot palette parameters
  const cPrimary = clamp(rawC, 0.115, 0.175);
  const cSecondary = clamp(rawC * 0.34, 0.028, 0.052);
  const hTertiary = (H + 60) % 360;
  const cTertiary = clamp(rawC * 0.56, 0.065, 0.115);
  const cNeutral = clamp(rawC * 0.065, 0.006, 0.012);
  const cNeutralVar = clamp(rawC * 0.16, 0.016, 0.028);

  const scheme: Md3ColorScheme = isDark
    ? {
        primary: oklchToHex(0.81, cPrimary * 0.78, H),
        onPrimary: oklchToHex(0.25, cPrimary * 0.85, H),
        primaryContainer: oklchToHex(0.36, cPrimary * 0.88, H),
        onPrimaryContainer: oklchToHex(0.92, cPrimary * 0.45, H),

        secondary: oklchToHex(0.80, cSecondary, H),
        onSecondary: oklchToHex(0.26, cSecondary, H),
        secondaryContainer: oklchToHex(0.35, cSecondary * 1.15, H),
        onSecondaryContainer: oklchToHex(0.91, cSecondary * 0.7, H),

        tertiary: oklchToHex(0.82, cTertiary * 0.75, hTertiary),
        onTertiary: oklchToHex(0.26, cTertiary * 0.8, hTertiary),
        tertiaryContainer: oklchToHex(0.37, cTertiary * 0.85, hTertiary),
        onTertiaryContainer: oklchToHex(0.92, cTertiary * 0.45, hTertiary),

        surface: oklchToHex(0.175, cNeutral, H),
        surfaceDim: oklchToHex(0.16, cNeutral, H),
        surfaceBright: oklchToHex(0.31, cNeutral, H),
        surfaceContainerLowest: oklchToHex(0.14, cNeutral, H),
        surfaceContainerLow: oklchToHex(0.205, cNeutral, H),
        surfaceContainer: oklchToHex(0.23, cNeutral, H),
        surfaceContainerHigh: oklchToHex(0.265, cNeutral, H),
        surfaceContainerHighest: oklchToHex(0.305, cNeutral, H),

        onSurface: oklchToHex(0.925, cNeutral * 0.6, H),
        onSurfaceVariant: oklchToHex(0.79, cNeutralVar, H),
        outline: oklchToHex(0.62, cNeutralVar, H),
        outlineVariant: oklchToHex(0.37, cNeutralVar, H),

        inverseSurface: oklchToHex(0.92, cNeutral, H),
        inverseOnSurface: oklchToHex(0.25, cNeutral, H),

        error: '#f2b8b5',
        onError: '#601410',
        errorContainer: '#8c1d18',
        onErrorContainer: '#f9dedc',
        scrim: 'rgba(0, 0, 0, 0.46)',
      }
    : {
        primary: oklchToHex(0.49, cPrimary, H),
        onPrimary: '#ffffff',
        primaryContainer: oklchToHex(0.915, cPrimary * 0.42, H),
        onPrimaryContainer: oklchToHex(0.23, cPrimary * 0.9, H),

        secondary: oklchToHex(0.49, cSecondary, H),
        onSecondary: '#ffffff',
        secondaryContainer: oklchToHex(0.905, cSecondary * 0.95, H),
        onSecondaryContainer: oklchToHex(0.24, cSecondary * 1.1, H),

        tertiary: oklchToHex(0.50, cTertiary, hTertiary),
        onTertiary: '#ffffff',
        tertiaryContainer: oklchToHex(0.915, cTertiary * 0.45, hTertiary),
        onTertiaryContainer: oklchToHex(0.24, cTertiary * 0.9, hTertiary),

        surface: oklchToHex(0.985, cNeutral, H),
        surfaceDim: oklchToHex(0.895, cNeutral, H),
        surfaceBright: oklchToHex(0.99, cNeutral, H),
        surfaceContainerLowest: '#ffffff',
        surfaceContainerLow: oklchToHex(0.968, cNeutral, H),
        surfaceContainer: oklchToHex(0.948, cNeutral, H),
        surfaceContainerHigh: oklchToHex(0.928, cNeutral, H),
        surfaceContainerHighest: oklchToHex(0.902, cNeutral, H),

        onSurface: oklchToHex(0.20, cNeutral, H),
        onSurfaceVariant: oklchToHex(0.42, cNeutralVar, H),
        outline: oklchToHex(0.56, cNeutralVar, H),
        outlineVariant: oklchToHex(0.835, cNeutralVar, H),

        inverseSurface: oklchToHex(0.27, cNeutral, H),
        inverseOnSurface: oklchToHex(0.955, cNeutral, H),

        error: '#b3261e',
        onError: '#ffffff',
        errorContainer: '#f9dedc',
        onErrorContainer: '#410e0b',
        scrim: 'rgba(0, 0, 0, 0.28)',
      };

  return {
    scheme,
    preview: {
      seed: seedHex,
      primary: scheme.primary,
      secondary: scheme.secondary,
      tertiary: scheme.tertiary,
    },
  };
}

export function deriveDynamicIconPalette(
  seedHex: string,
  isDark: boolean
): DynamicIconPalette {
  const [r, g, b] = hexToRgb(seedHex);
  const [, rawC, H] = rgbToOklch(r, g, b);
  const cIcon = clamp(rawC, 0.12, 0.185);
  const hStart = (H - 8 + 360) % 360;
  const hEnd = (H + 14) % 360;
  const hGlow = (H - 14 + 360) % 360;

  if (isDark) {
    return {
      seed: seedHex,
      isDark: true,
      gradStart: oklchToHex(0.60, cIcon * 0.96, hStart),
      gradEnd: oklchToHex(0.40, cIcon * 1.04, hEnd),
      glow: oklchToHex(0.82, cIcon * 0.58, hGlow),
      tileTint: oklchToHex(0.975, cIcon * 0.10, H),
      rimTint: oklchToHex(0.90, cIcon * 0.28, hStart),
    };
  }

  return {
    seed: seedHex,
    isDark: false,
    gradStart: oklchToHex(0.67, cIcon * 0.94, hStart),
    gradEnd: oklchToHex(0.47, cIcon * 1.05, hEnd),
    glow: oklchToHex(0.86, cIcon * 0.55, hGlow),
    tileTint: oklchToHex(0.985, cIcon * 0.08, H),
    rimTint: oklchToHex(0.95, cIcon * 0.22, hStart),
  };
}

export function applyMd3Scheme(
  el: HTMLElement,
  seedHex: string,
  isDark: boolean
): Md3PalettePreview {
  const { scheme, preview } = generateMd3Scheme(seedHex, isDark);
  const vars: Record<string, string> = {
    '--md-sys-color-primary': scheme.primary,
    '--md-sys-color-on-primary': scheme.onPrimary,
    '--md-sys-color-primary-container': scheme.primaryContainer,
    '--md-sys-color-on-primary-container': scheme.onPrimaryContainer,
    '--md-sys-color-secondary': scheme.secondary,
    '--md-sys-color-on-secondary': scheme.onSecondary,
    '--md-sys-color-secondary-container': scheme.secondaryContainer,
    '--md-sys-color-on-secondary-container': scheme.onSecondaryContainer,
    '--md-sys-color-tertiary': scheme.tertiary,
    '--md-sys-color-on-tertiary': scheme.onTertiary,
    '--md-sys-color-tertiary-container': scheme.tertiaryContainer,
    '--md-sys-color-on-tertiary-container': scheme.onTertiaryContainer,
    '--md-sys-color-surface': scheme.surface,
    '--md-sys-color-surface-dim': scheme.surfaceDim,
    '--md-sys-color-surface-bright': scheme.surfaceBright,
    '--md-sys-color-surface-container-lowest': scheme.surfaceContainerLowest,
    '--md-sys-color-surface-container-low': scheme.surfaceContainerLow,
    '--md-sys-color-surface-container': scheme.surfaceContainer,
    '--md-sys-color-surface-container-high': scheme.surfaceContainerHigh,
    '--md-sys-color-surface-container-highest': scheme.surfaceContainerHighest,
    '--md-sys-color-on-surface': scheme.onSurface,
    '--md-sys-color-on-surface-variant': scheme.onSurfaceVariant,
    '--md-sys-color-outline': scheme.outline,
    '--md-sys-color-outline-variant': scheme.outlineVariant,
    '--md-sys-color-inverse-surface': scheme.inverseSurface,
    '--md-sys-color-inverse-on-surface': scheme.inverseOnSurface,
    '--md-sys-color-error': scheme.error,
    '--md-sys-color-on-error': scheme.onError,
    '--md-sys-color-error-container': scheme.errorContainer,
    '--md-sys-color-on-error-container': scheme.onErrorContainer,
    '--md-sys-color-scrim': scheme.scrim,
  };
  for (const [k, v] of Object.entries(vars)) {
    el.style.setProperty(k, v);
  }
  el.dataset.mdTone = isDark ? 'dark' : 'light';
  return preview;
}
