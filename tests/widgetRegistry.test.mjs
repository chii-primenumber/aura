import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../src/widgets/registry.ts', import.meta.url), 'utf8');
const js = ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 });
const {
  WEATHER_CLOCK_STYLES,
  FILE_CABINET_STYLES,
  getWidgetDefinition,
  resolveWeatherClockStyleId,
  getWeatherClockStyle,
  getWidgetStyleId,
  resolveStyleGridSize,
} = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

const tilesSource = readFileSync(new URL('../src/widgets/controlTiles.ts', import.meta.url), 'utf8');
const tileJs = ts.transpile(tilesSource, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 });
const { CARD_OPTIONS, controlCards, cardRows, newCard, moveControlTile } =
  await import('data:text/javascript;base64,' + Buffer.from(tileJs).toString('base64'));

test('control center opens the visible legacy panel and respects custom cards after save', () => {
  const initial = controlCards('panel', 4, 2);
  assert.deepEqual(initial.map(c => c.id), ['wifi','bluetooth','brightness','volume','mic','theme','clipboard','taskmgr']);
  assert.deepEqual(cardRows(initial, 4, 2).map(row => row.length), [2,1,1,4]);
  const changed = moveControlTile([...initial.slice(1), {...newCard('dnd'), size: 2}], 7, -1);
  const saved = JSON.parse(JSON.stringify({controlLayout: changed}));
  assert.deepEqual(controlCards('panel', 3, 2, saved), changed);
  assert.deepEqual(controlCards('panel', 4, 2, {controlLayout: [newCard('dnd'), newCard('dnd'), null, {id:'bad'}]}), [newCard('dnd')]);
});

test('control center keeps all cards once and in order through compact and mixed sizes', () => {
  for (const [cols, rows] of [[2,1],[2,2],[3,2],[4,2],[4,3],[4,4]]) {
    for (let n = 1; n <= CARD_OPTIONS.length; n++) {
      const cards = CARD_OPTIONS.slice(0,n).map(({id},i) => ({id, size:[1,2,4][i%3]}));
      const grid = cardRows(cards, cols, rows);
      assert.deepEqual(grid.flat(), cards);
      assert.ok(grid.length <= rows*2 && grid.every(row => row.length));
    }
  }
});

test('weather-clock provides at least 5 visually distinct styles with valid default sizes', () => {
  assert.ok(WEATHER_CLOCK_STYLES.length >= 5, 'expected at least 5 weather clock styles');
  const ids = new Set(WEATHER_CLOCK_STYLES.map((s) => s.id));
  const shapes = new Set(WEATHER_CLOCK_STYLES.map((s) => s.shapeLabel));
  assert.equal(ids.size, WEATHER_CLOCK_STYLES.length);
  assert.ok(shapes.size >= 5, 'styles should cover distinct shapes/layouts');

  for (const style of WEATHER_CLOCK_STYLES) {
    assert.ok(style.name.length > 0);
    assert.ok(
      style.supportedSizes.some(
        (sz) => sz.cols === style.defaultCols && sz.rows === style.defaultRows
      ),
      `default size of ${style.id} must be listed in supportedSizes`
    );
  }
});

test('resolveWeatherClockStyleId safely defaults legacy/unknown configs to bento-hero', () => {
  assert.equal(resolveWeatherClockStyleId(undefined), 'bento-hero');
  assert.equal(resolveWeatherClockStyleId('non-existent'), 'bento-hero');
  assert.equal(resolveWeatherClockStyleId('pixel-scallop'), 'pixel-scallop');
  assert.equal(getWeatherClockStyle('sunburst-dial').name, '晨昏日晷');
});

test('resolveStyleGridSize preserves compatible dimensions or falls back to style default', () => {
  assert.deepEqual(resolveStyleGridSize('weather-clock', 'pixel-scallop', 2, 2, false), {
    cols: 2,
    rows: 2,
  });
  assert.deepEqual(resolveStyleGridSize('weather-clock', 'pixel-scallop', 4, 1, false), {
    cols: 2,
    rows: 2,
  });
  assert.deepEqual(resolveStyleGridSize('weather-clock', 'kinetic-pill', 2, 2, true), {
    cols: 4,
    rows: 1,
  });
});

test('widget registry supports both weather-clock and file-cabinet cleanly', () => {
  const weatherDef = getWidgetDefinition('weather-clock');
  const cabinetDef = getWidgetDefinition('file-cabinet');
  assert.equal(weatherDef.supportsDetailPanel, true);
  assert.equal(cabinetDef.supportsDetailPanel, false);
  assert.equal(cabinetDef.styles.length, FILE_CABINET_STYLES.length);

  assert.equal(
    getWidgetStyleId({
      id: 'w1',
      kind: 'weather-clock',
      x: 0,
      y: 0,
      cols: 2,
      rows: 2,
      config: { style: 'stacked-editorial' },
    }),
    'stacked-editorial'
  );
  assert.equal(
    getWidgetStyleId({
      id: 'c1',
      kind: 'file-cabinet',
      x: 0,
      y: 0,
      cols: 3,
      rows: 3,
      config: { title: '资料', layout: 'card', items: [] },
    }),
    'card'
  );
});

for (const kind of ['calendar','music','resources','controls','notifications','mail','memo','todo']) {
  test(kind + ' styles round-trip with supported sizes and independent content', () => {
    const def = getWidgetDefinition(kind);
    assert.ok(def.styles.length >= 2);
    for (const style of def.styles) {
      const config = def.createDefaultConfig(style.id);
      assert.equal(getWidgetStyleId({kind,config}),style.id);
      assert.ok(style.supportedSizes.length >= 2);
      assert.ok(style.supportedSizes.some(s => s.cols===style.defaultCols && s.rows===style.defaultRows));
      for (const {cols,rows} of style.supportedSizes) {
        assert.deepEqual(resolveStyleGridSize(kind,style.id,cols,rows), {cols,rows});
      }
      if (kind === 'todo') assert.notEqual(config.tasks, def.createDefaultConfig(style.id).tasks);
    }
    assert.equal(getWidgetStyleId({kind,config:{style:'missing'}}),def.defaultStyleId);
  });
}

test('resources exposes meters, icons, rings, graph, and bento with 1-row sizes', () => {
  const def = getWidgetDefinition('resources');
  assert.deepEqual(def.styles.map((s) => s.id), ['meters', 'icons', 'rings', 'graph', 'bento']);
  for (const id of ['meters', 'icons', 'rings']) {
    const st = def.styles.find((s) => s.id === id);
    assert.ok(st.supportedSizes.some((sz) => sz.rows === 1), `${id} should include 1-row sizes`);
  }
});

test('controls exposes panel, pills, and dock styles', () => {
  const def = getWidgetDefinition('controls');
  assert.deepEqual(def.styles.map((s) => s.id), ['panel', 'pills', 'dock']);
  assert.equal(def.supportsDetailPanel, true);
  const panel = def.styles.find((s) => s.id === 'panel');
  assert.ok(panel.supportedSizes.some((sz) => sz.cols === 4 && sz.rows === 4));
});

test('calendar enables detail panel while music keeps record, bar, and pill styles', () => {
  const cal = getWidgetDefinition('calendar');
  const mus = getWidgetDefinition('music');
  assert.equal(cal.supportsDetailPanel, true);
  assert.equal(mus.supportsDetailPanel, false);
  assert.deepEqual(mus.styles.map((s) => s.id), ['record', 'bar', 'pill']);
});

test('controlTiles helpers resolve, dedupe, filter, and reorder cleanly', async () => {
  const ctSrc = readFileSync(new URL('../src/widgets/controlTiles.ts', import.meta.url), 'utf8');
  const ctJs = ts.transpile(ctSrc, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 });
  const { DEFAULT_CONTROL_TILES, resolveControlTiles, moveControlTile } = await import(
    'data:text/javascript;base64,' + Buffer.from(ctJs).toString('base64')
  );
  assert.deepEqual(resolveControlTiles(undefined), DEFAULT_CONTROL_TILES);
  assert.deepEqual(resolveControlTiles(['bogus']), DEFAULT_CONTROL_TILES);
  assert.deepEqual(resolveControlTiles(['mic', 'wifi', 'mic', 'invalid', 'theme']), [
    'mic',
    'wifi',
    'theme',
  ]);
  assert.deepEqual(moveControlTile(['wifi', 'mic', 'theme'], 1, -1), ['mic', 'wifi', 'theme']);
  assert.deepEqual(moveControlTile(['wifi', 'mic', 'theme'], 0, -1), ['wifi', 'mic', 'theme']);
  assert.deepEqual(moveControlTile(['wifi', 'mic', 'theme'], 2, 1), ['wifi', 'mic', 'theme']);
});

test('mailPresets detect providers and format sizes cleanly', async () => {
  const mpSrc = readFileSync(new URL('../src/widgets/mailPresets.ts', import.meta.url), 'utf8');
  const mpJs = ts.transpile(mpSrc, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 });
  const { detectMailPreset, formatAttachmentSize } = await import(
    'data:text/javascript;base64,' + Buffer.from(mpJs).toString('base64')
  );
  assert.equal(detectMailPreset('user@qq.com')?.id, 'qq');
  assert.equal(detectMailPreset('user@foxmail.com')?.id, 'qq');
  assert.equal(detectMailPreset('user@163.com')?.id, '163');
  assert.equal(detectMailPreset('user@126.com')?.id, '126');
  assert.equal(detectMailPreset('user@gmail.com')?.id, 'gmail');
  assert.equal(detectMailPreset('user@outlook.com')?.smtpSecurity, 'starttls');
  assert.equal(detectMailPreset('user@icloud.com')?.id, 'icloud');
  assert.equal(detectMailPreset('user@aliyun.com')?.id, 'aliyun');
  assert.equal(detectMailPreset('user@company.org'), null);
  assert.equal(formatAttachmentSize(512), '512 B');
  assert.equal(formatAttachmentSize(2048), '2 KB');
  assert.equal(formatAttachmentSize(1_572_864), '1.5 MB');
});

test('Windows toast filtering follows mounted mail entries without hiding unrelated alerts', async () => {
  const source = readFileSync(new URL('../src/widgets/notificationFilter.ts', import.meta.url), 'utf8');
  const js = ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 });
  const { excludeWidgetMail } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
  const mail = {subject:'周报', fromName:'小王', fromEmail:'w@example.org', dateTs:100};
  const row = {app:'Outlook', title:'周报', detail:'内容', time:100000};
  const rows = [row, {...row,app:'Chrome',title:'小王',detail:'周报\n正文'},
    {...row,app:'会议'}, {...row,time:5000000}, {...row,title:'其他邮件'}];
  assert.equal(excludeWidgetMail(rows, []), rows);
  assert.deepEqual(excludeWidgetMail(rows, [mail]), rows.slice(2));
});
