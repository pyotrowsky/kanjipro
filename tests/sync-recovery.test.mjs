import test from 'node:test';
import assert from 'node:assert/strict';
import {createFirebaseSync,openJournalStore} from '../js/firebase-sync.js';

const payload={at:100,session_id:'s',question_id:'q',learning_id:'q',correct:true,learned:true};
async function fixture(t){
  const storage=new Map(),server=new Map(),states=[],results=[];
  const flags={offline:false,fail:false,hide:false,skip:false};
  const globals={localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)},
    navigator:{get onLine(){return !flags.offline}},
    fetch:async()=>({ok:true,json:async()=>({apiKey:'x',authDomain:'x',projectId:'x',appId:'x'})})};
  for(const [key,value] of Object.entries(globals)){
    const old=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>old?Object.defineProperty(globalThis,key,old):delete globalThis[key])
  }
  const auth={currentUser:{uid:'test'}};
  const sdk=[{getApps:()=>[{}],getApp:()=>({})},
    {getAuth:()=>auth,setPersistence:async()=>{},onAuthStateChanged:(_,fn)=>fn(auth.currentUser)},
    {getFirestore:()=>({}),collection:()=>null,doc:(_,id)=>id,
      setDoc:async(id,data)=>server.set(id,structuredClone(data)),
      getDocsFromServer:async()=>{
        flags.onRead?.();
        return {docs:flags.hide?[]:[...server].map(([id,value])=>({id,data:()=>structuredClone(value)}))}
      }}];
  let saved=null;
  const store={read:()=>structuredClone(saved),write:async(_,v)=>{
    if(flags.fail)throw new Error('quota');
    saved=structuredClone(v)
  }};
  async function start(){
    const sync=createFirebaseSync({store,loadSdk:async()=>sdk,snapshot:()=>({learning:{},mistakes:{}}),
      onStatus:state=>states.push(state),applySnapshot:async data=>{
        if(flags.skip)return false;
        results.push(data)
      }});
    await sync.init();await sync.sync();return sync
  }
  const sync=await start();
  return {sync,flags,results,states,start,server,saved:()=>saved,storage}
}
test('offline failure releases the lock and the next sync can finish',async t=>{
  const {sync,flags,states}=await fixture(t);
  flags.offline=true;assert.equal(await sync.sync(),false);
  flags.offline=false;assert.equal(await sync.sync(),true);
  assert.equal(states.at(-1),'synced')
});
test('failed journal write cannot replace progress; retry uploads once',async t=>{
  const {sync,flags,results,saved}=await fixture(t);
  flags.fail=true;sync.appendAnswer(payload);
  const count=results.length;
  assert.equal(await sync.sync(),false);assert.equal(results.length,count);
  flags.fail=false;assert.equal(await sync.sync(),true);
  assert.equal(saved().events.length,0);
  assert.equal(results.at(-1).learning.q.reviews,1);
  await sync.sync();assert.equal(results.at(-1).learning.q.reviews,1)
});
test('server acknowledgement is required before compacting, even after restart',async t=>{
  const {sync,flags,start,results,saved}=await fixture(t);
  sync.appendAnswer(payload);flags.hide=true;
  assert.equal(await sync.sync(),false);assert.equal(saved().events.length,1);
  flags.hide=false;const reopened=await start();
  assert.equal(results.at(-1).learning.q.reviews,1);
  assert.equal(saved().events.length,0);
  reopened.appendAnswer({...payload,learning_id:'b',question_id:'b'});
  await reopened.sync();
  assert.equal(results.at(-1).learning.q.reviews,1);
  assert.equal(results.at(-1).learning.b.reviews,1)
});
test('an active quiz or concurrent answer defers success',async t=>{
  const {sync,flags,states,saved,results}=await fixture(t);
  flags.skip=true;sync.appendAnswer(payload);
  assert.equal(await sync.sync(),false);assert.equal(states.at(-1),'pending');
  assert.equal(saved().events.length,1);flags.skip=false;
  flags.onRead=()=>sync.appendAnswer({...payload,learning_id:'b',question_id:'b'});
  assert.equal(await sync.sync(),false);assert.equal(states.at(-1),'pending');
  flags.onRead=null;assert.equal(await sync.sync(),true);assert.equal(results.at(-1).events,2)
});
test('a missing remote checkpoint never wipes local results',async t=>{
  const {sync,server,results}=await fixture(t);
  server.clear();const count=results.length;
  assert.equal(await sync.sync(),false);assert.equal(results.length,count)
});
test('fallback preserves pending v1 records and detects stale tabs',async t=>{
  const {saved,storage}=await fixture(t);
  const name='wsjj-kanji-pro:firebase-journal:v1:test';
  const original={...saved(),events:[{...payload,id:'old'}]};
  storage.set(name,JSON.stringify(original));
  const store=await openJournalStore(null);
  assert.deepEqual(store.read('test'),original);
  storage.set(name,'changed');
  await assert.rejects(store.write('test',original),/innej karcie/);
  assert.equal(storage.get(name),'changed')
});
test('v1 migration commits to IndexedDB before replacing the old copy',async t=>{
  const {saved,storage}=await fixture(t);
  const name='wsjj-kanji-pro:firebase-journal:v1:test';
  const original={...saved(),events:[{...payload,id:'pre-migration'}]};
  storage.set(name,JSON.stringify(original));
  let row,fail=true;
  const db={transaction(){
    const tx={abort:()=>tx.onabort?.(),objectStore:()=>({
      get(){
        const req={result:structuredClone(row)};
        queueMicrotask(()=>req.onsuccess());return req
      },
      put(value){
        if(fail){tx.abort();return}
        row=structuredClone(value);tx.oncomplete()
      }
    })};
    return tx
  }};
  const store=await openJournalStore(db);
  assert.deepEqual(store.read('test'),original);
  await assert.rejects(store.write('test',original));
  assert.deepEqual(JSON.parse(storage.get(name)),original);
  fail=false;
  await store.write('test',original);
  assert.equal(JSON.parse(storage.get(name)).storage,'indexedDB');
  const reopened=await openJournalStore(db);
  assert.deepEqual(reopened.read('test'),original);
  assert.throws(()=>reopened.read('other'));
  await reopened.write('test',saved());
  await assert.rejects(store.write('test',original),/innej karcie/)
});
test('a late sync request retries after a concurrent answer',async t=>{
  const {sync,flags,results}=await fixture(t);
  flags.onRead=()=>{
    flags.onRead=null;
    sync.appendAnswer(payload);
    void sync.sync()
  };
  assert.equal(await sync.sync(),true);
  assert.equal(results.at(-1).learning.q.reviews,1)
});
test('update probes never populate the offline cache',async()=>{
  const {runInNewContext}=await import('node:vm');
  const {readFileSync}=await import('node:fs');
  const urls=new Set(),handlers={};
  runInNewContext(readFileSync(new URL('../sw.js',import.meta.url),'utf8'),{
    URL,self:{location:new URL('https://example.org/sw.js'),addEventListener:(k,fn)=>handlers[k]=fn},
    caches:{open:async()=>({put:key=>urls.add(key)})},fetch:async()=>new Response('ok')
  });
  const request=path=>new Promise(resolve=>handlers.fetch({
    request:new Request('https://example.org/'+path),respondWith:resolve
  }));
  for(let i=0;i<5;i++){
    await request('data/ui.pl.json?update_check='+i);
    await request('data/ui.pl.json?refresh_check='+i);
    await request('data/kanji_quiz_database.json?preflight='+i)
  }
  assert.equal(urls.size,0);
  await request('data/ui.pl.json?v=3.45');await request('data/ui.pl.json?v=3.46');
  assert.equal(urls.size,1)
});
