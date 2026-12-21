import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../src/utils/expressiveShape.ts', import.meta.url), 'utf8');
const js = ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 });
const { getExpressiveRadius, getExpressiveSurfaceTone, isExpressiveMaterial } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

test('non-google materials keep uniform radius', () => {
  for (const mat of ['liquid', 'clear', 'frost', 'aurora', 'ceramic']) {
    assert.equal(isExpressiveMaterial(mat), false);
    assert.equal(getExpressiveRadius(mat, 'calendar', 'date', 24), '24px');
    assert.equal(getExpressiveRadius(mat, 'file-cabinet', 'list', 28), '28px');
  }
  assert.equal(isExpressiveMaterial('google'), true);
});

test('google Material 3 Expressive provides distinct component silhouettes', () => {
  const shapes = new Set([
    getExpressiveRadius('google', 'folder', 'large', 24),
    getExpressiveRadius('google', 'folder', 'small', 24, { cols: 1, rows: 1 }),
    getExpressiveRadius('google', 'file-cabinet', 'list', 24),
    getExpressiveRadius('google', 'file-cabinet', 'card', 24),
    getExpressiveRadius('google', 'calendar', 'date', 24),
    getExpressiveRadius('google', 'calendar', 'week', 24, { rows: 1 }),
    getExpressiveRadius('google', 'music', 'record', 24),
    getExpressiveRadius('google', 'resources', 'meters', 24),
    getExpressiveRadius('google', 'controls', 'dock', 24, { rows: 1 }),
    getExpressiveRadius('google', 'mail', 'badge', 24),
    getExpressiveRadius('google', 'memo', 'paper', 24),
    getExpressiveRadius('google', 'memo', 'plain', 24),
    getExpressiveRadius('google', 'todo', 'check', 24),
  ]);
  assert.ok(shapes.size >= 8, `expected rich distinct M3E silhouettes, got ${shapes.size}`);
});

test('google Material 3 Expressive assigns distinct tonal surface roles across families', () => {
  const tones = new Set([
    getExpressiveSurfaceTone('folder'),
    getExpressiveSurfaceTone('file-cabinet'),
    getExpressiveSurfaceTone('music'),
    getExpressiveSurfaceTone('resources'),
    getExpressiveSurfaceTone('memo', 'plain'),
  ]);
  assert.deepEqual(tones, new Set(['primary', 'secondary', 'tertiary', 'neutral', 'warm']));
});
