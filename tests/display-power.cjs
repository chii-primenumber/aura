// Run after npm run build with playwright-core and Edge available.
const { chromium } = require('playwright-core');
const { buildSync } = require('esbuild');
const fs = require('node:fs');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ reducedMotion: 'no-preference' });
    const pane = '<div data-display><div class="weather-sun-halo">☀</div></div>';
    await page.setContent(pane + pane);
    const assets = 'dist/assets/';
    for (const file of fs.readdirSync(assets).filter(file => file.endsWith('.css'))) {
      await page.addStyleTag({ path: assets + file });
    }
    await page.addScriptTag({ content: buildSync({
      entryPoints: ['src/utils/displayPower.ts'], globalName: 'powerModule',
      format: 'iife', bundle: true, write: false,
    }).outputFiles[0].text });
    const result = await page.evaluate(async () => {
      const [a,b] = document.querySelectorAll('[data-display]');
      const power = new powerModule.DisplayPower();
      const frames = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await frames();
      const first = a.firstChild.getAnimations()[0], second = b.firstChild.getAnimations()[0];
      let checks = 0;
      for (let i = 0; i < 12; i++) {
        power.apply(a, true);
        await frames();
        const t = first.currentTime, u = second.currentTime;
        await frames();
        if (first.currentTime !== t || second.currentTime <= u) throw Error('incorrect pause');
        power.apply(a, false);
        await frames();
        if (first.currentTime <= t || first !== a.firstChild.getAnimations()[0] ||
            a.hasAttribute('data-snap-meters') || !a.firstChild.getClientRects().length)
          throw Error('incorrect resume');
        checks++;
      }
      a.setAttribute('data-widget-id', 'weather');
      a.removeAttribute('data-display');
      const screen = new powerModule.DisplayPower();
      const stop = screen.registerCard('weather', hidden => power.apply(a, hidden));
      const covered = new Set(['card:weather']);
      screen.updateCards(covered, false);
      await frames();
      const frozen = first.currentTime;
      await frames();
      if (first.currentTime !== frozen || second.playState !== 'running') throw Error('card isolation');
      screen.updateCards(covered, true);
      await frames();
      if (first.currentTime <= frozen) throw Error('drag resume');
      screen.updateCards(covered, false);
      await frames();
      if (first.playState !== 'paused') throw Error('pause after drag');
      screen.updateCards(new Set(), false);
      await frames();
      if (first.playState !== 'running') throw Error('resume after uncover');
      stop();
      return checks;
    });
    assert.equal(result, 12);
    console.log('Independent pause/resume cycles:', result);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
