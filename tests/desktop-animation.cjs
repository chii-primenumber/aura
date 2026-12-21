// Optional browser regression test. Run with playwright-core available to Node
// and Edge installed. The fixture uses synthetic cards and no desktop data.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright-core');
const { buildSync } = require('esbuild');

async function run() {
  const root = path.resolve(__dirname, '..');
  const bundle = buildSync({
    stdin: {
      resolveDir: root, loader: 'jsx',
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { LayoutGroup } from 'motion/react';
        import { FolderCard } from './src/components/FolderCard';
        import { FileCabinetWidget } from './src/components/FileCabinetWidget';
        const settings = { expandMode:'bubble', material:'liquid', glassTheme:'light',
          glassOpacity:.14, blurAmount:22, refraction:0, iconSize:56, cardRadius:32 };
        const props = {settings, wallpaper:{workAreaWidth:1200,workAreaHeight:800},isDragOver:false};
        const items = Array.from({length:9},(_,i)=>({id:'a'+i,name:'App '+i,kind:'app',targetPath:'C:/'+i}));
        const cards = [0,1,2].map(i=>({id:'f'+i,x:90+225*i,y:100,cols:2,rows:2,items}));
        const widget = {id:'cab',x:800,y:100,cols:3,rows:3,kind:'file-cabinet',
          config:{layout:'list',items,title:'Files'}};
        function Test() {
          const [open,toggle] = React.useState(false);
          window.toggle = () => toggle(v=>!v);
          return <LayoutGroup>
            {cards.map((folder,i)=><FolderCard key={folder.id} folder={folder} {...props}
              keepMounted isExpanded={open && i===0} />)}
            <FileCabinetWidget widget={widget} {...props}/>
          </LayoutGroup>
        }
        createRoot(document.getElementById('root')).render(<Test/>);
      `,
    }, minify:true, bundle:true, write:false,
  }).outputFiles[0].text;
  const browser = await chromium.launch({channel:'msedge', headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1200,height:800}});
    await page.setContent('<div id="root"></div>');
    const assets = path.join(root, 'dist/assets');
    await page.addStyleTag({path:path.join(assets, fs.readdirSync(assets).find(s=>s.endsWith('.css')))});
    await page.addScriptTag({content:bundle});
    await page.waitForSelector('[data-cabinet-slot]');
    await page.waitForTimeout(600);
    const result = await page.evaluate(async () => {
      const cards = [...document.querySelectorAll('[data-folder-id="f1"], [data-folder-id="f2"], [data-widget-id]')];
      const shell = document.querySelector('[data-folder-id="f0"] [data-folder-shell]');
      const changes = [];
      const observer = new MutationObserver(records => {
        for (const record of records) {
          if (/transform:\s*none;/.test(record.oldValue ?? '')) changes.push(record.target.dataset.folderId || record.target.dataset.widgetId);
        }
      });
      for (const card of cards) observer.observe(card,{attributes:true,attributeFilter:['style'],attributeOldValue:true});
      let toggles = 0;
      for (let i=0;i<12;i++) {
        window.toggle();
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        if ((getComputedStyle(shell).visibility==='hidden') === (i%2===0)) toggles++;
      }
      observer.disconnect();
      return {toggles, mounted:cards.filter(c=>c.isConnected).length, resets:changes.length};
    });
    console.log(result);
    assert.deepEqual(result,{toggles:12,mounted:3,resets:0});
  } finally { await browser.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});

