import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transpile,ModuleKind,ScriptTarget} from 'typescript';

function mockStore() {
  let resolve;
  const reads=[],writes=[];
  const disk=new Promise(done=>{resolve=done;});
  const bridge={isTauri:()=>true,listen:()=>{},invoke:(name,args)=>{
    if(name==='planner_load'){reads.push(name);return disk;}
    writes.push(args.data);return Promise.resolve();
  }};
  const planner={
    createDefaultPlannerData:()=>({tasks:[],events:[]}),
    normalizePlannerData:v=>v,
    migrateLegacyTasks:(v,items)=>({...v,tasks:[...v.tasks,...items],migratedLegacy:true})
  };
  const exports={};
  const code=transpile(readFileSync(new URL('../src/widgets/plannerStore.ts',import.meta.url),'utf8'),
    {module:ModuleKind.CommonJS,target:ScriptTarget.ES2022});
  Function('require','exports',code)(id=>id.endsWith('planner')?planner:bridge,exports);
  return {store:exports, resolve, reads, writes};
}

test('concurrent display startup cannot replace existing planner data with old widget copies',async()=>{
  const {store,resolve,reads,writes}=mockStore();
  const load=store.loadPlannerData();
  const migration=store.migrateLegacyTodoWidgets([{kind:'todo',config:{tasks:[{text:'old'}]}}]);
  const saved={migratedLegacy:true,tasks:[{title:'mobile',createdAt:42}],events:[{}],cloudRevision:2};
  resolve(saved);
  await Promise.all([load,migration]);
  assert.equal(reads.length,1);
  assert.equal(writes.length,0);
  assert.deepEqual(store.getPlannerSnapshot(),saved);
});
test('first migration preserves loaded tasks and runs once',async()=>{
  const {store,resolve,writes}=mockStore();
  const run=()=>store.migrateLegacyTodoWidgets([{kind:'todo',config:{tasks:[{text:'legacy'}]}}]);
  const jobs=[run(),run()];
  resolve({tasks:[{title:'current'}],events:[{}]});
  await Promise.all(jobs);
  assert.equal(writes.length,1);
  assert.equal(writes[0].tasks.length,2);
  assert.equal(writes[0].events.length,1);
});
