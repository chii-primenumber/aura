import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

function loadTsModule(path, stubs = {}) {
  const src = fs.readFileSync(path, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  const mod = { exports: {} };
  const req = (id) => {
    if (id in stubs) return stubs[id];
    throw new Error(`Unexpected import in test: ${id}`);
  };
  new Function('require', 'module', 'exports', transpiled)(req, mod, mod.exports);
  return mod.exports;
}

test('buildCustomMaterialCss scopes light/dark rules and strips @import', () => {
  const ext = loadTsModule(new URL('../src/bridge/extensions.ts', import.meta.url), {
    react: { useEffect: () => {}, useState: (v) => [typeof v === 'function' ? v() : v, () => {}] },
    '@tauri-apps/api/core': { invoke: async () => null, isTauri: () => false },
    '@tauri-apps/api/event': { listen: async () => () => {} },
    '../../CUSTOM-EXTENSIONS.md?raw': '# spec',
  });

  const css = ext.buildCustomMaterialCss([
    {
      id: 'amber',
      fullId: 'custom:amber',
      dirPath: 'C:/amber',
      manifest: {
        schemaVersion: 1,
        id: 'amber',
        name: '琥珀',
        author: 'u',
        version: '1.0.0',
        usesWallpaper: true,
        refraction: false,
        blurFactor: 1,
        opacityFactor: 1,
        saturate: 1.2,
        glint: false,
        inkMode: 'auto',
        light: {
          background: 'rgba(255,240,210,0.3)',
          boxShadow: 'inset 0 1px 0 #fff',
        },
        dark: {
          background: 'rgba(50,30,10,0.4)',
        },
      },
      cssContent: '@import url("https://evil.example/a.css");\n[data-material="custom:amber"] .glass-finish::after { opacity: 0.5; }',
    },
  ]);

  assert.match(css, /\[data-material="custom:amber"\] \.glass-finish/);
  assert.match(css, /\[data-material="custom:amber"\]\[data-tone="dark"\] \.glass-finish/);
  assert.match(css, /inset 0 1px 0 #fff/);
  assert.doesNotMatch(css, /@import/i);
  assert.match(css, /glass-finish::after/);
});

test('resolveMaterialMeta renames google to Material 3 and resolves custom materials with fallback', () => {
  const wg = loadTsModule(new URL('../src/components/WallpaperGlass.tsx', import.meta.url), {
    react: { createElement: () => null, useId: () => 'x', useLayoutEffect: () => {}, useMemo: (f) => f(), useRef: () => ({ current: null }), useState: (v) => [v, () => {}] },
    'react/jsx-runtime': { jsx: () => null, jsxs: () => null },
    'motion/react': { motion: {}, useMotionValue: () => 0, useReducedMotion: () => false, useTransform: () => 0 },
    '../utils/refraction': { displacementMap: () => '' },
    '../bridge/extensions': { useCustomExtensions: () => ({ materials: [] }) },
  });

  const googleEntry = wg.materials.find(([id]) => id === 'google');
  assert.equal(googleEntry?.[1], 'Material 3');

  const googleMeta = wg.resolveMaterialMeta('google', []);
  assert.equal(googleMeta.name, 'Material 3');
  assert.equal(googleMeta.id, 'google');
  assert.equal(googleMeta.usesWallpaper, false);

  const customList = [
    {
      id: 'neon-aurora',
      fullId: 'custom:neon-aurora',
      dirPath: 'C:/neon',
      manifest: {
        schemaVersion: 1,
        id: 'neon-aurora',
        name: '霓虹极光',
        author: 'Aura',
        version: '1.0.0',
        usesWallpaper: true,
        refraction: true,
        blurFactor: 0.75,
        opacityFactor: 0.9,
        saturate: 1.4,
        glint: true,
        inkMode: 'light',
        cornerRadiusCss: '{{r}}px 8px',
        light: {},
        dark: {},
      },
    },
  ];

  const cm = wg.resolveMaterialMeta('custom:neon-aurora', customList);
  assert.equal(cm.isCustom, true);
  assert.equal(cm.name, '霓虹极光');
  assert.equal(cm.refraction, true);
  assert.equal(cm.blurFactor, 0.75);
  assert.equal(cm.inkMode, 'light');
  assert.equal(wg.folderCorners('custom:neon-aurora', 20, customList), '20px 8px');

  const fallback = wg.resolveMaterialMeta('custom:deleted-one', customList);
  assert.equal(fallback.id, 'liquid');
  assert.equal(fallback.isCustom, false);
});

test('widget registry includes custom kind and resolves styles', () => {
  const reg = loadTsModule(new URL('../src/widgets/registry.ts', import.meta.url));
  assert.equal(reg.WIDGET_REGISTRY.custom.kind, 'custom');
  assert.equal(reg.getWidgetStyleId({ id: '1', kind: 'custom', x: 0, y: 0, cols: 2, rows: 2, config: { widgetId: 'focus-timer', style: 'bar' } }), 'bar');

  const styles = reg.resolveCustomWidgetStyles({
    id: 'demo',
    entryUrl: 'http://aura-media.localhost/ext/widgets/demo/index.html',
    dirPath: 'C:/demo',
    manifest: {
      schemaVersion: 1,
      id: 'demo',
      name: '示例',
      author: '',
      version: '1.0.0',
      entry: 'index.html',
      transparent: true,
      defaultCols: 3,
      defaultRows: 2,
      minCols: 2,
      minRows: 1,
      maxCols: 4,
      maxRows: 3,
      styles: [],
      configSchema: [],
      defaultConfig: {},
    },
  });
  assert.equal(styles.length, 1);
  assert.equal(styles[0].defaultCols, 3);
  assert.equal(styles[0].defaultRows, 2);
});
