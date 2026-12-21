// Run after npm run build with Edge and playwright-core available.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const path=require('node:path');
(async()=>{
  const {preview}=await import('vite');
  const server=await preview({preview:{port:5189,strictPort:true}});
  let browser;
  try {
    browser=await chromium.launch({channel:'msedge',headless:true});
    const p=await browser.newPage({viewport:{width:1440,height:920}});
    p.setDefaultTimeout(3000);
    const errors=[];
    p.on('pageerror', e=>errors.push(e.message));
    await p.route('**/favicon.ico',r=>r.fulfill({status:204}));
    const reduced=!!process.env.REDUCE;
    if(reduced)await p.emulateMedia({reducedMotion:'reduce'});
    await p.addInitScript(()=>{
      let bridge;
      Object.defineProperty(window,'aura',{get:()=>bridge,set(v){
        bridge=v;
        if(location.search.includes('edge=1')){
          const get=v.getState;
          v.getState=async()=>{
            const state=await get();
            const card=state.folders[0] ?? state.widgets[0];
            if(card){card.x=innerWidth-12;card.y=innerHeight-12;}
            const ribbon=state.widgets.find(w=>w.id==='w-ribbon');
            if(ribbon){ribbon.x=innerWidth-12;ribbon.y=innerHeight-12;}
            return state;
          };
        }
        const read=v.getWallpaper;
        v.getWallpaper=async()=>({...await read(),url:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="920"><defs><linearGradient id="g"><stop stop-color="#294267"/><stop offset="1" stop-color="#604d78"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>')});
      }});
      const animate=Element.prototype.animate;
      window.runs=[];
      Element.prototype.animate=function(frames,timing){
        const a=animate.call(this,frames,timing);
        if(this.hasAttribute('data-bubble-shell') && frames[0].clipPath)
          runs.push({duration:timing.duration,from:frames[0].clipPath,to:frames.at(-1).clipPath,leaves:[]});
        if(runs.length && (this.dataset.flight || this.dataset.flipGlyphId))
          runs.at(-1).leaves.push(this.dataset.flight || 'icon');
        return a;
      };
    });
    const cases={
      todo:'.u-todo [aria-label="编辑待办"]',
      calendar:'.u-day-cell[aria-current="date"]',
      music:'.u-song strong',
      mail:'.u-mail-row',
      weather:'[data-widget-id="w-ribbon"]',
      folder:'[data-folder-shell]'
    };
    for(const [kind,selector] of Object.entries(cases)){
      const fixture=['weather','folder'].includes(kind)?'weather':'utilities&kind='+kind;
      await p.goto('http://localhost:5189/?preview='+fixture+'&mode=bubble&edge='+(process.env.EDGE||'0')+'&material='+(process.env.MAT||'liquid'));
      await p.waitForTimeout(380);
      const trigger=p.locator(selector).first(),shell=p.locator('[data-bubble-shell]');
      const open=()=>trigger.click(['folder','weather'].includes(kind)?{position:{x:16,y:16}}:{});
      await open();
      await shell.waitFor({state:'attached'});
      if(process.env.SHOTS && !reduced){
        await p.evaluate(()=>document.getAnimations().forEach(a=>{
          if(a.effect.getTiming().duration===355){a.pause();a.currentTime=134;}
        }));
        await p.screenshot({path:path.join(process.env.SHOTS,'aura-morph-'+kind+'.png'),clip:{x:0,y:0,width:900,height:650}});
        await p.evaluate(()=>document.getAnimations().forEach(a=>{if(a.playState==='paused'&&a.effect.getTiming().duration===355)a.play()}));
      }
      await p.waitForTimeout(500);
      assert.equal(await p.locator('[data-flight]').count(),0);
      assert.equal(await shell.locator('[inert] .u-surface').count(),0);
      await p.keyboard.press('Escape');
      await shell.waitFor({state:'detached'});
      await p.waitForTimeout(180);
      const runs=await p.evaluate(()=>window.runs);
      console.log(kind,runs.map(r=>[r.duration,r.leaves.length,r.leaves[0]]));
      assert.equal(runs.length,2,kind);
      assert.deepEqual(runs.map(r=>r.duration),reduced?[1,1]:[355,295]);
      if(!reduced)assert(runs.every(r=>r.leaves.length>0),'missing shared elements: '+kind);
      if(kind!=='folder')assert(runs.every(r=>r.leaves.length<=9));
      assert.equal(await p.locator('[data-flight]').count(),0);
      assert.equal(runs[0].from,runs[1].to,kind);
      assert.equal(runs[0].to,runs[1].from,kind);
      await open();
      await shell.waitFor({state:'attached'});
      await p.waitForTimeout(55);
      const active = await shell.evaluate(el=>el.getAnimations().some(a=>a.playState==='running'));
      await p.keyboard.press('Escape');
      await shell.waitFor({state:'detached'});
      assert.equal(await p.locator('[data-flight]').count(),0);
      if(active)assert.equal(await p.evaluate(()=>runs.length),3,kind+' should reverse without replay');
      assert(await trigger.isVisible());
    }
    assert.deepEqual(errors,[]);
  } finally { await browser?.close();await server.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
