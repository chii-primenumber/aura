import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../src/utils/smartSort.ts', import.meta.url), 'utf8');
const js = ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 });
const {
  applyLaunchToFolder,
  computeSmartScore,
  reorderFolderItems,
  setFolderSortMode,
  sortFolderItemsSmart,
  toggleFolderItemPin,
} = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

const NOW = 1_750_000_000_000;
const DAY = 24 * 3_600_000;

const mkItem = (id, overrides = {}) => ({
  id,
  name: id,
  targetPath: `C:\\Apps\\${id}.exe`,
  iconUrl: '',
  kind: 'app',
  ...overrides,
});

test('computeSmartScore combines frequency and recency while returning 0 for unused items', () => {
  assert.equal(computeSmartScore(mkItem('unused'), NOW), 0);
  const recent = computeSmartScore(mkItem('recent', { launchCount: 2, lastLaunchedAt: NOW - 1000 }), NOW);
  const stale = computeSmartScore(mkItem('stale', { launchCount: 2, lastLaunchedAt: NOW - 30 * DAY }), NOW);
  const staple = computeSmartScore(mkItem('staple', { launchCount: 25, lastLaunchedAt: NOW - 2 * DAY }), NOW);
  assert.ok(recent > stale, 'recent usage should score higher than stale usage with same count');
  assert.ok(staple > recent, 'high-frequency recent staple should outscore low-count recent item');
});

test('sortFolderItemsSmart keeps pinned items at their exact indices while sorting unpinned slots', () => {
  const items = [
    mkItem('a', { launchCount: 1, lastLaunchedAt: NOW - 10 * DAY }),
    mkItem('pinned-slot-1', { pinned: true, launchCount: 0 }),
    mkItem('b', { launchCount: 12, lastLaunchedAt: NOW - 1000 }),
    mkItem('pinned-slot-3', { pinned: true, launchCount: 0 }),
    mkItem('c', { launchCount: 5, lastLaunchedAt: NOW - DAY }),
  ];
  const sorted = sortFolderItemsSmart(items, NOW);
  assert.deepEqual(
    sorted.map((i) => i.id),
    ['b', 'pinned-slot-1', 'c', 'pinned-slot-3', 'a']
  );
});

test('applyLaunchToFolder tracks local launches and only auto-sorts when folder sortMode is smart', () => {
  const baseItems = [mkItem('first'), mkItem('second'), mkItem('third')];
  const manualFolder = { id: 'f1', title: 'Manual', x: 0, y: 0, cols: 2, rows: 2, items: baseItems, sortMode: 'manual' };
  const afterManual = applyLaunchToFolder(manualFolder, 'third', NOW);
  assert.deepEqual(afterManual.items.map((i) => i.id), ['first', 'second', 'third']);
  assert.equal(afterManual.items[2].launchCount, 1);

  const smartFolder = setFolderSortMode(manualFolder, 'smart', NOW);
  const afterSmart = applyLaunchToFolder(smartFolder, 'third', NOW);
  assert.equal(afterSmart.items[0].id, 'third');
  assert.equal(afterSmart.items[0].launchCount, 1);
});

test('reorderFolderItems pins dragged item in smart mode and toggleFolderItemPin unlocks it cleanly', () => {
  const folder = {
    id: 'f2',
    title: 'Smart',
    x: 0,
    y: 0,
    cols: 2,
    rows: 2,
    sortMode: 'smart',
    items: [
      mkItem('hot', { launchCount: 10, lastLaunchedAt: NOW }),
      mkItem('cold', { launchCount: 0 }),
    ],
  };
  const moved = reorderFolderItems(folder, 1, 0, true);
  assert.equal(moved.items[0].id, 'cold');
  assert.equal(moved.items[0].pinned, true);

  // Subsequent launch of 'hot' must NOT displace pinned 'cold' at slot 0.
  const afterLaunch = applyLaunchToFolder(moved, 'hot', NOW + 1000);
  assert.equal(afterLaunch.items[0].id, 'cold');

  // Unpinning 'cold' allows 'hot' to reclaim slot 0 immediately.
  const unpinned = toggleFolderItemPin(afterLaunch, 'cold', NOW + 2000);
  assert.equal(unpinned.items[0].id, 'hot');
});
