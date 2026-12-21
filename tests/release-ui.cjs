const {chromium}=require('playwright-core'),assert=require('node:assert/strict');
(async()=>{
 const vite=await import('vite');
 const server=await vite.createServer({server:{port:5189,strictPort:true}});
 await server.listen();
 let browser;
 try {
 browser=await chromium.launch({channel:'msedge',headless:true});
 const p=await browser.newPage({viewport:{width:1366,height:850}});
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 p.setDefaultTimeout(6000);
 const open=name=>p.goto('http://localhost:5189/?preview='+name);
 const click=name=>p.getByRole('button',{name,exact:true}).first().click();
 const sleep=(ms=550)=>p.waitForTimeout(ms);
 const shot=async(name,locator=p.getByRole('dialog').first())=>{await sleep();await locator.screenshot({path:'docs/screens/'+name+'.png'});};
 const tool=detail=>p.evaluate(detail=>window.dispatchEvent(new CustomEvent('aura-preview-action',{detail})),detail);
 await open('settings&light');
 await p.getByRole('button',{name:'外观与材质'}).waitFor();
 await shot('appearance');
 for(const tab of ['桌面与布局','数据存储','智能体','系统集成','添加与扩展','账号与同步','外观与材质'])await click(tab);
 await click('收起侧边栏');await click('展开侧边栏');await click('收起侧边栏');
 await click('桌面与布局');await shot('compact');
 await click('展开侧边栏');
 await click('使用引导');
 await click('Google');await p.getByText('Google 账号',{exact:true}).waitFor();
 await click('邮箱');await p.getByText('如何获取授权码？',{exact:true}).waitFor();
 await shot('guide',p.locator('.onboarding-dialog'));
 await click('163');await p.getByText(/打开设置 → POP3/).waitFor();
 await click('Gmail');await p.getByText(/两步验证/).waitFor();
 await open('weather&dark');await p.getByText('工作文档',{exact:true}).first().waitFor();
 await tool('open-inbox');await click('Windows');
 const sw=p.getByRole('switch',{name:/实时接收/});await sw.click();
 await p.getByText('下载完成',{exact:true}).waitFor();await shot('inbox');
 await sw.click();await p.keyboard.press('Escape');await sleep();
 await tool('open-files');await shot('files');await p.keyboard.press('Escape');await sleep();
 await tool('open-search');await p.getByPlaceholder(/搜索应用/).fill('wd');await sleep();await shot('search');
 await p.setViewportSize({width:980,height:676});await open('showcase&dark&material=google');await sleep(1200);
 await p.screenshot({path:'docs/screens/widgets.png'});
 assert.deepEqual(errors,[]);console.log('release-ui OK');
 }finally{await browser?.close();await server.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
