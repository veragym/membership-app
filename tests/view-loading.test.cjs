const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const root = path.resolve(__dirname, '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
function deferred() { let resolve, reject; const promise = new Promise((a,b)=>{resolve=a;reject=b;}); return {promise,resolve,reject}; }
function helper() {
  const code = fs.existsSync(path.join(root,'js/view-data.js')) ? fs.readFileSync(path.join(root,'js/view-data.js'),'utf8') : '';
  const context = vm.createContext({Date,Promise,Map,setTimeout,clearTimeout});
  vm.runInContext(code+';globalThis.api=typeof ViewData === "undefined" ? null : ViewData;',context);
  assert.ok(context.api, 'ViewData coordinator exists'); return context.api;
}
test('navigation shares in-flight work and reuses only successful refreshes', async()=>{
  const api=helper(), wait=deferred();let calls=0;
  const refresh=api.createRefresh(async()=>{calls++;await wait.promise;return 7;});
  const a=refresh(false),b=refresh(false);await sleep(0);assert.equal(calls,1);
  wait.resolve();assert.equal(await a,7);assert.equal(await b,7);
  await refresh(false);assert.equal(calls,1);
});
test('a save during loading queues one fresh read and coalesces forced refreshes',async()=>{
  const api=helper(),wait=deferred();let calls=0,value=0;
  const refresh=api.createRefresh(async()=>{calls++;const captured=value;if(calls===1)await wait.promise;return captured;});
  const old=refresh(false);await sleep(0);value=9;const saved=refresh(true),again=refresh(true);
  wait.resolve();assert.equal(await old,0);assert.equal(await saved,9);assert.equal(await again,9);assert.equal(calls,2);
});
test('errors and false results are retryable and user/branch keys have separate caches',async()=>{
  const api=helper();let calls=0;
  const refresh=api.createRefresh(async key=>{calls++;if(calls===1)throw Error('offline');if(calls===2)return false;return key;});
  await assert.rejects(refresh(false,'a'));assert.equal(await refresh(false,'a'),false);
  assert.equal(await refresh(false,'a'),'a');assert.equal(await refresh(false,'b'),'b');assert.equal(calls,4);
});
test('complete reads include records beyond the server row limit',async()=>{
  const api=helper(),data=Array.from({length:1201},(_,id)=>({id}));let requests=0;
  const rows=await api.rows(()=>({range(a,b){requests++;return Promise.resolve({data:data.slice(a,b+1),error:null});}}));
  assert.equal(rows.length,1201);assert.equal(rows[1200].id,1200);assert.equal(requests,3);
});
test('read concurrency stays at four and a failed request releases its slot',async()=>{
  const api=helper();let active=0,peak=0;
  const jobs=Array.from({length:13},(_,i)=>api.read(async()=>{peak=Math.max(peak,++active);await sleep(3);active--;if(i===0)throw Error('failed');return i;}));
  const result=await Promise.allSettled(jobs);assert.equal(peak,4);assert.equal(result.filter(r=>r.status==='fulfilled').length,12);
});
test('failed post-save refresh invalidates prior success and switching scope back repaints',async()=>{
  const api=helper();let calls=0,fail=false;
  const refresh=api.createRefresh(async key=>{calls++;if(fail)throw Error('offline');return key;});
  await refresh(false,'a');fail=true;await assert.rejects(refresh(true,'a'));fail=false;
  await refresh(false,'a');assert.equal(calls,3);
  await refresh(false,'b');await refresh(false,'a');assert.equal(calls,5);
});
test('SPT retains all filterable members but renders a bounded first page and ignores hidden focus',async t=>{
  const dom=new JSDOM('<div id="tab-spt" class="tab-pane active"></div>',{url:'https://audit.example.test/',runScripts:'outside-only',pretendToBeVisual:true});t.after(()=>dom.window.close());
  const w=dom.window;let calls=0;
  w.CSS={escape:x=>x};w.Toast={error(){},success(){}};w.ColumnFilter={apply:(_,rows)=>rows,activeCount:()=>0,attach(){}};
  const members=Array.from({length:201},(_,i)=>({member_id:'m'+i,member_name:'Test '+i,registered_at:'2026-12-01'}));
  w.supabase={from(table){const q=new Proxy({}, {get(_,key){if(key==='then')return(resolve,reject)=>{calls++;return Promise.resolve({data:table==='spt_member_summary'?members:[],error:null}).then(resolve,reject);};return()=>q;}});return q;}};
  for(const f of ['js/utils.js','js/view-data.js','js/tabs/spt.js'])vm.runInContext(fs.readFileSync(path.join(root,f),'utf8'),dom.getInternalVMContext());
  await w.eval('SptTab.init()');assert.equal(w.document.querySelectorAll('.spt-card').length,100);
  w.document.querySelector('#spt-more').click();assert.equal(w.document.querySelectorAll('.spt-card').length,200);
  w.document.querySelector('#spt-more').click();assert.equal(w.document.querySelectorAll('.spt-card').length,201);
  const before=calls;w.document.querySelector('#tab-spt').classList.remove('active');w.dispatchEvent(new w.Event('focus'));await sleep(460);
  assert.equal(calls,before,'hidden SPT must not query');
  await w.eval('SptTab.reload()');assert.equal(calls,before,'revisit within TTL must not query');
});
test('SPT editing waits for trainer metadata and preserves the assigned trainer',async t=>{
  const dom=new JSDOM('<div id="tab-spt" class="tab-pane active"></div>',{url:'https://audit.example.test/',runScripts:'outside-only',pretendToBeVisual:true});t.after(()=>dom.window.close());
  const w=dom.window,wait=deferred();w.CSS={escape:x=>x};w.Toast={error(){},success(){}};w.ColumnFilter={apply:(_,rows)=>rows,activeCount:()=>0,attach(){}};
  w.supabase={from(table){const q=new Proxy({}, {get(_,key){if(key==='then')return(resolve,reject)=>{
    if(table==='trainers')return wait.promise.then(resolve,reject);
    const data=table==='spt_member_summary'?[{member_id:'m',member_name:'Test',trainer_id:'t',trainer_name:'Coach'}]:table==='spt_members'?{}:[];
    return Promise.resolve({data,error:null}).then(resolve,reject);
  };return()=>q;}});return q;}};
  for(const f of ['js/utils.js','js/view-data.js','js/components/modal.js','js/tabs/spt.js']){
    let code=fs.readFileSync(path.join(root,f),'utf8');if(f.endsWith('spt.js'))code=code.replace('return { init, reload };','return { init, reload, openEditModal };');vm.runInContext(code,dom.getInternalVMContext());
  }
  const init=w.eval('SptTab.init()');await sleep(20);assert.ok(w.document.querySelector('.spt-card'));
  const editing=w.eval("SptTab.openEditModal('m')");await sleep(10);
  assert.equal(w.document.querySelector('#spt-edit-form'),null,'editing must wait rather than expose an empty trainer selector');
  wait.resolve({data:[{id:'t',name:'Coach'}],error:null});await init;await editing;
  assert.equal(w.document.querySelector('#spt-edit-form select[name="trainer_id"]').value,'t');
});
