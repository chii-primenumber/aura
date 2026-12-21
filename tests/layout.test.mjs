import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../src/utils/layout.ts', import.meta.url), 'utf8');
const js = ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 });
const { forWorkArea, clampFolderPosition, computeWidgetMetrics, dropTarget, findDropTarget, fitFolders, fitWidgets, getDesktopGrid, getFolderHitRect, getWidgetHitRect, resolveDesktopLayout } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
const settings = { iconSize: 56, showFolderTitle: true };
const folders = [100, 196].map((x, id) => ({ x, y: 100, cols: 1, rows: 1, items: [], id }));
const screen = { workAreaWidth: 1280, workAreaHeight: 720 };

const moduleUrl = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const transpileModule = file => ts.transpile(readFileSync(new URL(file, import.meta.url), 'utf8'),
  {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022});
const resize = transpileModule('../src/utils/resize.ts')
  .replace('./layout', moduleUrl(js))
  .replace('../widgets/registry', moduleUrl(transpileModule('../src/widgets/registry.ts')));
const { measureCard, resizeStep, resizeFromEdge } = await import(moduleUrl(resize));

test('resize preview uses the full grid beyond six cells and retains custom widget bounds', () => {
  const folder = {...folders[0], items: Array.from({length: 80}, () => ({}))};
  const box = resizeFromEdge(folder, folder, 'se', 5000, 5000, settings, 2300, 1600);
  assert.deepEqual([box.cols, box.rows], [12,12]);
  assert.equal(measureCard(folder, box, settings).directCount, 80);
  assert.equal(resizeStep(folder, box, 'cols', 1, settings, 2300, 1600), null);
  const widget = {kind:'custom', cols:2, rows:2, x:24, y:24};
  const bounds = { minCols:2, minRows:2, maxCols:9, maxRows:4 };
  const wide = resizeFromEdge(widget, widget, 'se', 5000, 5000, settings, 2300, 1600, bounds);
  assert.deepEqual([wide.cols,wide.rows], [9,4]);
  assert.equal(computeWidgetMetrics(wide, settings).cols, 9);
  assert.equal(resizeStep(widget, wide, 'rows', 1, settings, 2300, 1600, bounds), null);
});

test('resize steps respect the caption and shift away from the right edge', () => {
  const f = {...folders[0], x:390, y:12, cols:2, rows:2};
  const wider = resizeStep(f, f, 'cols', 1, settings, 600, 240);
  assert.equal(wider.x + measureCard(f, wider, settings).width, 588);
  assert.equal(resizeStep(f, f, 'rows', 1, settings, 600, 280), null);
  const west = resizeFromEdge(f, f, 'w', -90, 0, settings, 600, 500);
  assert.equal(west.x + measureCard(f, west, settings).width, f.x + measureCard(f, f, settings).width);
});

test('snapToGrid aligns to uniform desktop grid cells while free mode preserves exact position', () => {
  const grid = getDesktopGrid({ iconSize: 56, showFolderTitle: false });
  const snapped = clampFolderPosition(145, 220, 81, 81, 1280, 720, true, grid);
  assert.equal((snapped.x - grid.originX) % grid.stepX, 0);
  assert.equal((snapped.y - grid.originY) % grid.stepY, 0);
  const free = clampFolderPosition(145, 220, 81, 81, 1280, 720, false, grid);
  assert.deepEqual(free, { x: 145, y: 220 });
});

test('a direct drop beats a neighboring card and empty space stays empty', () => {
  assert.equal(dropTarget(folders, settings, 196, 140).id, 1);
  assert.equal(dropTarget(folders, settings, 105, 140).id, 0);
  assert.equal(dropTarget(folders, settings, 300, 140), undefined);
});
test('topmost card wins when overlapping', () => {
  assert.equal(dropTarget([folders[0], { ...folders[0], id: 2 }], settings, 120, 120).id, 2);
});
test('shrinking the work area keeps cards and captions reachable', () => {
  const [card] = fitFolders([{ ...folders[0], x: 1560, y: 800 }], settings, screen);
  const r = getFolderHitRect(card, settings);
  assert.ok(r.x + r.width <= 1280 && r.y + r.height <= 720);
});
test('new cards avoid occupied locations and valid layouts stay stable', () => {
  const placed = fitFolders([folders[0], { ...folders[0], id: 2 }], settings, screen);
  assert.equal(placed[0], folders[0]);
  assert.ok(Math.abs(placed[1].x - 100) >= 81 || Math.abs(placed[1].y - 100) >= 107);
  assert.equal(fitFolders(placed, settings, screen), placed);
});
test('widgets compute unified grid metrics and avoid overlapping folders', () => {
  const m = computeWidgetMetrics({ cols: 4, rows: 2 }, { iconSize: 56, showFolderTitle: false });
  const g = getDesktopGrid({ iconSize: 56, showFolderTitle: false });
  assert.equal(m.width, 4 * Math.round(56 * 1.44) + 3 * (g.stepX - Math.round(56 * 1.44)));
  const placed = fitWidgets(
    [{ id: 'w1', kind: 'weather-clock', x: 100, y: 100, cols: 2, rows: 2 }],
    [folders[0]],
    { iconSize: 56, showFolderTitle: true, snapToGrid: true },
    screen
  );
  assert.ok(placed[0].x !== 100 || placed[0].y !== 100);
});

test('findDropTarget hits file-cabinet widgets while ignoring weather-clock widgets', () => {
  const widgets = [
    { id: 'w-weather', kind: 'weather-clock', x: 300, y: 100, cols: 2, rows: 1 },
    { id: 'w-cab', kind: 'file-cabinet', x: 520, y: 100, cols: 3, rows: 3 },
  ];
  assert.deepEqual(findDropTarget(folders, widgets, settings, 560, 160), { kind: 'cabinet', id: 'w-cab' });
  assert.equal(findDropTarget(folders, widgets, settings, 340, 130), undefined);
  assert.deepEqual(findDropTarget(folders, widgets, settings, 120, 120), { kind: 'folder', id: 0 });
});

function hasAnyOverlap(folderList, widgetList, st) {
  const rects = [
    ...folderList.map((f) => getFolderHitRect(f, st)),
    ...widgetList.map((w) => getWidgetHitRect(w, st)),
  ];
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i], b = rects[j];
      if (a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y) {
        return true;
      }
    }
  }
  return false;
}

test('resolveDesktopLayout reflows adjacent folders and widgets on resize without overlap', () => {
  const st = { iconSize: 56, showFolderTitle: true, snapToGrid: true };
  const fList = [
    { id: 'f1', title: 'A', x: 16, y: 16, cols: 3, rows: 3, items: [] }, // grew from 1x1!
    { id: 'f2', title: 'B', x: 109, y: 16, cols: 2, rows: 2, items: [] },
    { id: 'f3', title: 'C', x: 16, y: 135, cols: 1, rows: 1, items: [] },
    { id: 'f4', title: 'Far', x: 900, y: 400, cols: 2, rows: 2, items: [] },
  ];
  const wList = [
    { id: 'w1', kind: 'file-cabinet', x: 202, y: 135, cols: 2, rows: 2 },
  ];
  const res = resolveDesktopLayout(fList, wList, st, screen, {
    anchor: { kind: 'folder', id: 'f1' },
    mode: 'resize',
  });
  assert.equal(res.ok, true);
  assert.equal(hasAnyOverlap(res.folders, res.widgets, st), false, 'no items may overlap after resize');
  // Resized anchor keeps its top-left when in bounds, and far unaffected item stays untouched.
  assert.equal(res.folders.find((f) => f.id === 'f1').x, 16);
  assert.equal(res.folders.find((f) => f.id === 'f4').x, 900);
  assert.equal(res.folders.find((f) => f.id === 'f4').y, 400);
});

test('resolveDesktopLayout does not disturb any neighbors when shrinking', () => {
  const st = { iconSize: 56, showFolderTitle: true, snapToGrid: true };
  const fList = [
    { id: 'f1', title: 'A', x: 16, y: 16, cols: 1, rows: 1, items: [] }, // shrunk from 2x2
    { id: 'f2', title: 'B', x: 202, y: 16, cols: 2, rows: 2, items: [] },
  ];
  const res = resolveDesktopLayout(fList, [], st, screen, {
    anchor: { kind: 'folder', id: 'f1' },
    mode: 'resize',
  });
  assert.equal(res.ok, true);
  assert.equal(res.moved, false);
  assert.deepEqual(res.folders[1], fList[1]);
});

test('resolveDesktopLayout rejects resize gracefully when work area cannot fit', () => {
  const tiny = { workAreaWidth: 320, workAreaHeight: 320 };
  const st = { iconSize: 56, showFolderTitle: true, snapToGrid: true };
  const fList = [
    { id: 'f1', title: 'Huge', x: 16, y: 16, cols: 5, rows: 5, items: [] },
  ];
  const res = resolveDesktopLayout(fList, [], st, tiny, {
    anchor: { kind: 'folder', id: 'f1' },
    mode: 'resize',
  });
  assert.equal(res.ok, false);
});

test('clampFolderPosition snaps flush to right and bottom edges when grid leaves a remainder strip', () => {
  const grid = getDesktopGrid({ iconSize: 56, showFolderTitle: true });
  // 2048px wide work area (2560 @ 125% DPI) with 267px wide 3x3 File Cabinet:
  // maxX = 2048 - 267 - 12 = 1769, whereas last regular grid column stops at 1690 (79px gap).
  const flushRight = clampFolderPosition(1760, 16, 267, 300, 2048, 1104, true, grid);
  assert.equal(flushRight.x, 2048 - 267 - 12);
  const flushBottom = clampFolderPosition(16, 1090, 267, 300, 2048, 1104, true, grid);
  assert.equal(flushBottom.y, 1104 - 300 - 12);
});

test('standalone icons participate in drop hit-testing and unified desktop reflow', () => {
  const st = { iconSize: 56, showFolderTitle: true, snapToGrid: true };
  const iconA = { id: 'ic1', x: 300, y: 120, item: { id: 'i1', name: 'A', targetPath: 'a', iconUrl: '', kind: 'app' } };
  const iconB = { id: 'ic2', x: 420, y: 120, item: { id: 'i2', name: 'B', targetPath: 'b', iconUrl: '', kind: 'app' } };

  assert.deepEqual(
    findDropTarget([], [], st, 330, 150, [iconA, iconB], { kind: 'icon', id: 'ic2' }),
    { kind: 'icon', id: 'ic1' }
  );
  // Excluding self avoids self-merge
  assert.equal(
    findDropTarget([], [], st, 330, 150, [iconA], { kind: 'icon', id: 'ic1' }),
    undefined
  );

  // Resizing a folder overlapping a standalone icon reflows the icon cleanly without overlap
  const f1 = { id: 'f1', title: 'Big', x: 260, y: 100, cols: 2, rows: 2, items: [] };
  const res = resolveDesktopLayout([f1], [], st, screen, {
    anchor: { kind: 'folder', id: 'f1' },
    mode: 'resize',
    icons: [iconA],
  });
  assert.equal(res.ok, true);
  assert.equal(res.icons.length, 1);
  assert.ok(res.icons[0].x !== iconA.x || res.icons[0].y !== iconA.y);
});

const flightSource = readFileSync(new URL('../src/utils/iconFlight.ts', import.meta.url), 'utf8');
const flightJs = ts.transpile(flightSource, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 });
const { flightOcclusion } = await import('data:text/javascript;base64,' + Buffer.from(flightJs).toString('base64'));
const square = (x, y, size) => ({ x, y, width: size, height: size });

test('parallel and edge-touching icon paths stay visible', () => {
  const paths = [0, 1, 2].map(i => ({
    open: square(i * 60, 0, 60), closed: square(i * 24 + 100, 150, 24),
  }));
  assert.equal(flightOcclusion(paths).size, 0);
});

test('crossing the preview hides only the travelling icon during the intersection', () => {
  const fixed = { open: square(40, 0, 20), closed: square(40, 0, 20) };
  const moving = { open: square(0, 0, 20), closed: square(80, 0, 20) };
  const fades = flightOcclusion([moving, fixed]);
  assert.equal(fades.has(fixed), false);
  assert.deepEqual(fades.get(moving), { start: .25, end: .75 });
});

test('3x3 panel to three large and four mini previews has no visible overlaps in either direction', () => {
  const slots = [[44, 44, 56], [120, 44, 56], [44, 120, 56], [120, 120, 26],
    [150, 120, 26], [120, 150, 26], [150, 150, 26]];
  const paths = slots.map((slot, i) => ({
    open: square(i % 3 * 100, Math.floor(i / 3) * 100, 58),
    closed: square(...slot),
  }));
  const fades = flightOcclusion(paths);
  assert.ok(fades.size > 0 && fades.size < paths.length);
  for (let step = 0; step <= 100; step++) {
    const t = step / 100;
    const visible = paths.filter(path => {
      const fade = fades.get(path);
      return !fade || t < fade.start || t > fade.end;
    }).map(({ open, closed }) => {
      const at = key => open[key] + (closed[key] - open[key]) * t;
      return square(at('x'), at('y'), at('width'));
    });
    if (step === 0 || step === 100) assert.equal(visible.length, 7);
    for (const [i, a] of visible.entries()) {
      for (const b of visible.slice(i + 1)) {
        assert.ok(a.x + a.width <= b.x + 1e-6 || b.x + b.width <= a.x + 1e-6 ||
          a.y + a.height <= b.y + 1e-6 || b.y + b.height <= a.y + 1e-6, 'overlap at ' + step);
      }
    }
  }
});

test('125% desktop fits twelve rows without displacing the calendar on bottom drop', () => {
  const wp = { workAreaWidth: 2048, workAreaHeight: 1104 };
  const raw = { iconSize: 56, showFolderTitle: false, snapToGrid: true };
  const st = forWorkArea(raw, wp);
  const grid = getDesktopGrid(st);
  const cards = [0, 3, 6, 8, 10].map((row, i) => ({
    id: String(i), x: 667, y: row === 10 ? 918 : 16 + row * 93,
    cols: 4, rows: row < 6 ? 3 : 2,
  }));
  const fit = resolveDesktopLayout([], cards, raw, wp);
  assert.deepEqual(fit.widgets.map(w => w.y), [16, 286, 556, 736, 916]);
  assert.equal(resolveDesktopLayout([], fit.widgets, raw, wp).moved, false);
  const m = computeWidgetMetrics(cards[4], st);
  const preview = clampFolderPosition(667, 950, m.width, m.height, 2048, 1104, true, grid);
  assert.equal(preview.y, 916);
  assert.ok(preview.y + m.height <= 1092);
  assert.equal(preview.y - fit.widgets[3].y - m.height, 9);
  const moved = resolveDesktopLayout([], fit.widgets, raw, wp, {
    mode: 'move', anchor: { kind: 'widget', id: '4' }
  });
  assert.equal(moved.moved, false);
  assert.equal(getDesktopGrid(forWorkArea({...raw,snapToGrid:false},wp)).stepY, 93);
  assert.equal(raw.gridStepY, undefined);
});

test('collision pushes to the next grid column before trying a tight off-grid slot', () => {
  const st = { iconSize: 56, showFolderTitle: false, snapToGrid: true };
  const list = ['fixed','neighbor'].map(id => ({ id, x: 16, y: 16, cols: 2, rows: 2, items: [] }));
  const result = resolveDesktopLayout(list, [], st, screen, { mode: 'move', anchor: { kind: 'folder', id: 'fixed' } });
  assert.equal(result.ok, true);
  const g = getDesktopGrid(forWorkArea(st, screen));
  assert.equal(g.stepX, 90);
  assert.equal(result.folders[1].x, g.originX + 2 * g.stepX);
  assert.equal(result.folders[1].y, 16);
});

test('125% desktop fits 22 columns and 12 rows with matching right edge drop and reload', () => {
  const wp = {workAreaWidth:2048, workAreaHeight:1104};
  const raw = {iconSize:56, showFolderTitle:false, snapToGrid:true};
  const st = forWorkArea(raw, wp);
  const g = getDesktopGrid(st);
  assert.deepEqual([g.stepX,g.stepY], [92,90]);
  const cards = [{id:'a',cols:3,rows:2,x:1504,y:916},{id:'b',cols:3,rows:2,x:1769,y:918}];
  const fit = resolveDesktopLayout([], cards, raw, wp);
  assert.deepEqual(fit.widgets.map(w => [w.x,w.y]), [[1488,916],[1764,916]]);
  const m = computeWidgetMetrics(cards[1], st);
  assert.equal(fit.widgets[1].x - fit.widgets[0].x - m.width, 11);
  assert.deepEqual(clampFolderPosition(2048,1104,m.width,m.height,2048,1104,true,g), {x:1764,y:916});
  assert.equal(resolveDesktopLayout([],fit.widgets,st,wp).moved,false);
  assert.equal(getDesktopGrid(forWorkArea({...raw,snapToGrid:false},wp)).stepX,93);
  assert.equal(raw.gridStepX,undefined);
  const custom = [{...cards[0],x:185,y:121}];
  assert.equal(resolveDesktopLayout([], custom, raw, wp).moved,false);
});

test('fitted columns do not gain an extra flush snap inside the rounding remainder', () => {
  const wp = {workAreaWidth:1920, workAreaHeight:1080};
  const settings = forWorkArea({iconSize:56,showFolderTitle:false,snapToGrid:true}, wp);
  const g = getDesktopGrid(settings);
  const size = computeWidgetMetrics({cols:3,rows:2},settings);
  const last = clampFolderPosition(1920,16,size.width,size.height,1920,1080,true,g);
  assert.equal(last.x,16+18*90);
  assert.equal(last.x+size.width,16+20*90+81);
});

test('free placement keeps the first equal-score push and falls back to a flush fit', () => {
  const st = { iconSize: 56, showFolderTitle: false, snapToGrid: false };
  const pair = ['a', 'b'].map(id => ({ id, x: 12, y: 12, cols: 1, rows: 1, items: [] }));
  const solve = (workAreaWidth, workAreaHeight) => resolveDesktopLayout(pair, [], st,
    {workAreaWidth, workAreaHeight}, {mode:'move', anchor:{kind:'folder', id:'a'}});
  const free = solve(3840, 2160);
  assert.deepEqual(free.folders.map(f => [f.x, f.y]), [[12, 12], [101, 12]]);
  const tight = solve(186, 105);
  assert.equal(tight.ok, true);
  assert.equal(tight.folders[1].x, 93);
  assert.equal(solve(185, 105).ok, false);
  assert.equal(pair[1].x, 12);
});
