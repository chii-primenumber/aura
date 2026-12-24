// Run with playwright-core and Edge, like tests/widget-interactions.cjs.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');

(async () => {
  const { createServer } = await import('vite');
  const server = await createServer({ server: { port: 5196, strictPort: true } });
  await server.listen();
  let browser;
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(5000);
    await page.addInitScript(() => {
      const schedule = window.setTimeout.bind(window), cancel = window.clearTimeout.bind(window);
      const timers = window.secondsTimers = new Set();
      window.setTimeout = (fn, delay, ...args) => {
        if (fn?.name !== 'tickSeconds') return schedule(fn, delay, ...args);
        const id = schedule(() => { timers.delete(id); fn(...args); }, delay);
        timers.add(id);
        return id;
      };
      window.clearTimeout = id => { timers.delete(id); cancel(id); };
    });
    await page.goto('http://localhost:5196/?preview=weather&light');
    const cards = page.locator('[data-widget-kind="weather-clock"]');
    await cards.nth(5).waitFor();
    const timerCount = () => page.evaluate(() => window.secondsTimers.size);
    const toggle = async card => {
      await card.click({ button: 'right', position: { x: 50, y: 41 } });
      await page.getByText('显示秒数', { exact: true }).first().click();
      await page.waitForTimeout(260);
    };
    assert.equal(await timerCount(), 0);
    for (const card of await cards.all()) {
      console.log(await card.getAttribute('data-widget-style'));
      await toggle(card);
      const sec = card.locator('[data-clock-seconds]');
      await sec.waitFor();
      assert.equal(await timerCount(), 1);
      const box = await card.boundingBox(), s = await sec.boundingBox();
      assert(s.width > 0 && s.x >= box.x && s.x+s.width <= box.x+box.width && s.y+s.height <= box.y+box.height);
    }
    const digits = () => cards.locator('[data-clock-seconds]').evaluateAll(nodes => nodes.map(n => n.dataset.clockSeconds));
    const a = await digits();
    await page.waitForTimeout(1250);
    const b = await digits();
    assert.equal(b.length, 6);
    assert(b.every((v,i) => /^\d\d$/.test(v) && v !== a[i]));
    const ribbon = page.locator('[data-widget-style="atmospheric-ribbon"]');
    await ribbon.click({position: {x: 45, y: 36}});
    const panel = page.getByLabel('详细天气');
    const header = panel.locator('[data-clock-seconds]').filter({hasNot: page.locator('span')}).first();
    await header.waitFor();
    const before = await header.textContent();
    await page.waitForTimeout(1250);
    assert.match(before, /^:\d\d$/);
    assert.notEqual(await header.textContent(), before);
    assert.equal(await timerCount(), 1);
    await panel.getByRole('button', {name: '关闭'}).click();
    await panel.waitFor({state:'detached'});
    for (const card of await cards.all()) await toggle(card);
    assert.equal(await timerCount(), 0);
    assert.deepEqual(await digits(), []);
    // Exercise all supported sizes using the real preview bridge, without changing saved layouts.
    await page.route('**/src/bridge/tauriBridge.ts*', async route => {
      const response = await route.fetch();
      const source = await response.text();
      const body = source.replace('getState: async () => memState,', `getState: async () => {
        const widgets = [];
        const {WEATHER_CLOCK_STYLES} = await import('/src/widgets/registry.ts');
        for (const style of WEATHER_CLOCK_STYLES) {
          const base = memState.widgets.find(w => w.config?.style === style.id);
          for (const size of style.supportedSizes) {
            const i = widgets.length;
            widgets.push({...base, id: 'size-' + i, x: 10 + i%4*430, y: 10 + Math.floor(i/4)*330,
              cols: size.cols, rows: size.rows, config: {...base.config, showSeconds: true}});
          }
        }
        return {...memState, folders: [], widgets};
      },`);
      await route.fulfill({ response, body });
    });
    await page.setViewportSize({width: 1800, height: 1700});
    await page.reload();
    await cards.nth(16).waitFor();
    await page.waitForTimeout(650);
    const clipped = await cards.evaluateAll(nodes => nodes.flatMap(card => {
      const box = card.getBoundingClientRect();
      const s = card.querySelector('[data-clock-seconds]')?.getBoundingClientRect();
      const temp = card.querySelector('[data-shared=temperature]')?.getBoundingClientRect();
      const overlaps = s && temp && s.right > temp.left && s.left < temp.right && s.bottom > temp.top && s.top < temp.bottom;
      return !s || !s.width || s.left < box.left || s.right > box.right || s.bottom > box.bottom || overlaps
        ? [[card.dataset.widgetStyle,box.width,box.height]] : [];
    }));
    assert.deepEqual(clipped, []);
    assert.equal(await timerCount(), 1);
    assert.deepEqual(errors, []);
    console.log('All weather faces tick together, last unsubscribe stops seconds.');
  } finally {
    await browser?.close();
    await server.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
