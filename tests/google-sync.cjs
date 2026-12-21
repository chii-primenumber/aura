// Isolated preview, no network requests to Google, no desktop input.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
(async()=>{
  const {createServer}=await import('vite');
  const server=await createServer({server:{port:5189,strictPort:true}});
  await server.listen();
  let browser;
  try {
    browser=await chromium.launch({channel:'msedge',headless:true});
    const page=await browser.newPage({viewport:{width:1280,height:900}});
    page.setDefaultTimeout(4500);
    const errors=[],requests=[];
    page.on('pageerror',e=>errors.push(String(e)));
    page.on('request',r=>requests.push(r.url()));
    await page.goto('http://localhost:5189/?preview=settings&dark');
    const btn=name=>page.getByRole('button',{name});
    const sw=name=>page.getByRole('switch',{name});
    await btn('账号与同步').waitFor();
    assert.ok(!requests.some(url=>url.includes('GoogleSyncSection')));
    await btn('账号与同步').click();
    await btn('导入 OAuth').click();
    await btn('使用 Google 登录').click();
    assert.equal(await sw('Google 日历').getAttribute('aria-checked'),'false');
    await sw('Google 日历').click();
    assert.equal(await sw('同时上传').getAttribute('aria-checked'),'false');
    await btn('开启同步').click();
    await sw('Google Tasks').click();
    await btn('开启同步').click();
    await btn('立即同步').click();
    await page.getByText(/上次同步/).waitFor();
    await page.waitForTimeout(350);
    const section=page.getByRole('dialog');
    await section.screenshot({path:process.env.TEMP+'/aura-google.png'});
    await sw('暂停同步').click();
    await page.getByText('同步已暂停').waitFor();
    assert.equal(await btn('立即同步').count(),0);
    await sw('暂停同步').click();
    await sw('Google Tasks').click();
    assert.equal(await sw('Google Tasks').getAttribute('aria-checked'),'false');
    await btn('断开连接').click();
    await btn('确认断开').click();
    await btn('使用 Google 登录').waitFor();
    assert.ok(!requests.some(url=>/https:\/\/[^/]*google/.test(url)));
    assert.deepEqual(errors,[]);
    console.log('Google settings preview passed');
  } finally { await browser?.close(); await server.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
