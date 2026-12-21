import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

function moduleURL(name, deps = {}) {
  const source = readFileSync(new URL('../src/' + name + '.ts', import.meta.url), 'utf8');
  let js = ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 });
  for (const [ref, url] of Object.entries(deps)) js = js.replaceAll("'" + ref + "'", "'" + url + "'");
  return 'data:text/javascript;base64,' + Buffer.from(js).toString('base64');
}
const deps = { './layout': moduleURL('utils/layout'), '../widgets/registry': moduleURL('widgets/registry') };
const { unpack, pack, transfer, displayAt, toPhysical, toLocal } = await import(moduleURL('utils/displays', deps));
const { measureCard, resizeFromEdge } = await import(moduleURL('utils/resize', deps));
const settings = { iconSize: 56, showFolderTitle: false, snapToGrid: true };
const left = { id: 'left', left: 0, top: 250, scale: 1.5, wallpaper: { workAreaWidth: 1280, workAreaHeight: 650 } };
const right = { id: 'right', primary: true, left: 1920, top: 0, scale: 1.25, wallpaper: { workAreaWidth: 2048, workAreaHeight: 1104 } };
const card = { id: 'f', x: 400, y: 300, cols: 2, rows: 2, items: [{ id: 'item', name: 'A' }] };
const state = { settings, folders: [card], widgets: [{ ...card, id: 'w', kind: 'file-cabinet',
  config: { items: [{ id: 'cabitem' }] }}], icons: [{ id: 'i', item: { id: 'foo' }, x: 100, y: 200 }] };

test('different DPI, offset work areas, seam and empty space', () => {
  assert.equal(displayAt([left, right], 1919, 260), left);
  assert.equal(displayAt([left, right], 1920, 260), right);
  assert.equal(displayAt([left, right], 10, 30), undefined);
  assert.deepEqual(toLocal(left, 150, 400), { x: 100, y: 100 });
  assert.deepEqual(toPhysical(right, { x: 100, y: 100, width: 80, height: 80 }),
    { x: 2045, y: 125, width: 100, height: 100 });
});

test('legacy migration, independent copies and disconnected screen round trip', () => {
  const data = unpack(state, [left, right]);
  assert.equal(data.layouts.right.folders.length, 1);
  const copy = transfer(data, 'right', left, 'f', { x: 120, y: 150 }, true);
  const clone = copy.layouts.left.folders[0];
  assert.notEqual(clone.id, card.id);
  assert.notEqual(clone.items[0].id, card.items[0].id);
  clone.items[0].name = 'B';
  assert.equal(card.items[0].name, 'A');
  assert.deepEqual(pack(unpack(pack(copy), [right])), pack(copy));
  const selected = unpack({ ...state, settings: { ...settings, monitor: 'left' } }, [right, left]);
  assert.equal(selected.layouts.left.folders[0].id, 'f');
});

test('moving keeps identities and failed placement leaves the source intact', () => {
  const data = unpack(state, [left, right]);
  assert.equal(transfer(data, 'right', { ...left, wallpaper: {workAreaWidth: 100, workAreaHeight: 90} }, 'f', undefined, false), null);
  assert.equal(data.layouts.right.folders.length, 1);
  const moved = transfer(data, 'right', left, 'f', undefined, false);
  assert.equal(moved.layouts.right.folders.length, 0);
  assert.equal(moved.layouts.left.folders[0].id, 'f');
  const copied = transfer(moved, 'right', left, 'w', undefined, true);
  assert.notEqual(copied.layouts.left.widgets[0].config.items[0].id, 'cabitem');
  const icons = transfer(copied, 'right', left, 'i', undefined, true);
  assert.notEqual(icons.layouts.left.icons[0].item.id, 'foo');
});

for (const type of ['folder','file-cabinet','weather-clock']) {
  test(type + ' all four edges and corners keep the opposite anchor', () => {
    const c = type === 'folder' ? card : { ...card, kind: type };
    const m = measureCard(c, c, settings);
    for (const edge of ['n','s','e','w','nw','ne','sw','se']) {
      const b = resizeFromEdge(c, c, edge, edge.includes('w') ? -100 : 100, edge.includes('n') ? -100 : 100,
        settings, 1600, 1000);
      const n = measureCard(c, b, settings);
      assert.equal(b.cols, /[we]/.test(edge) ? 3 : 2);
      assert.equal(b.rows, /[ns]/.test(edge) ? 3 : 2);
      assert.equal(b.x, c.x + (edge.includes('w') ? m.width - n.width : 0));
      assert.equal(b.y, c.y + (edge.includes('n') ? m.height - n.height : 0));
    }
  });
}
test('resize respects work area, minimum size and the special 1x1 folder footprint', () => {
  const b = resizeFromEdge(card, card, 'nw', 900, 900, settings, 1200, 700);
  assert.deepEqual(b, { x: 489, y: 389, cols: 1, rows: 1 });
  const c = { ...card, x: 16, y: 16 };
  const r = resizeFromEdge(c, c, 'nw', -400, -400, settings, 1200, 700);
  assert.equal(r.x, 16);
  assert.equal(r.y, 16);
});
