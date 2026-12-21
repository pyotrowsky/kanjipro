// Kanji.pro 3.15: Firebase Auth with persistent login + Firestore sync journals.
// Each session is an independent immutable-ish document; device seeds are sharded.
// No OAuth tokens or user data are placed in public app configuration.
import {mergeDeviceJournals} from './history-merge.js';

const FIREBASE_SDK_VERSION='12.19.0';
const JOURNAL_FORMAT='wsjj-kanji-pro-device-journal';
const JOURNAL_KEY_PREFIX='wsjj-kanji-pro:firebase-journal:v1:';
const OWNER_KEY='wsjj-kanji-pro:firebase-owner:v1';
const DEVICE_KEY='wsjj-kanji-pro:firebase-device:v1';
const SHARD_LIMIT=85000;
function clone(value){return JSON.parse(JSON.stringify(value))}
function deviceId(){
  let value=localStorage.getItem(DEVICE_KEY);
  if(!value){
    value=typeof crypto?.randomUUID==='function'?crypto.randomUUID().replaceAll('-',''):
      Date.now().toString(36)+Math.random().toString(36).slice(2);
    localStorage.setItem(DEVICE_KEY,value)
  }
  return value
}
function isPlain(x){return x!==null&&typeof x==='object'&&!Array.isArray(x)}
function validJournal(j){
  return j?.format===JOURNAL_FORMAT&&j?.version===1&&typeof j.device_id==='string'&&
    Array.isArray(j.events)&&isPlain(j.seed)&&isPlain(j.seed.learning)&&isPlain(j.seed.mistakes)
}
function sizeOf(obj){return new TextEncoder().encode(JSON.stringify(obj)).length}
function packSeed(seed){
  const entries=[];
  for(const section of ['learning','mistakes']){
    for(const [key,value] of Object.entries(seed[section]||{}))entries.push({section,key,value})
  }
  const parts=[],empty=()=>({learning:{},mistakes:{}});
  let current=empty(),size=0;
  for(const item of entries){
    const weight=sizeOf(item)+50;
    if(weight>SHARD_LIMIT)throw new Error('Pojedynczy rekord historii jest zbyt duży, aby go zsynchronizować.');
    if(size+weight>SHARD_LIMIT&&size){parts.push(current);current=empty();size=0}
    current[item.section][item.key]=item.value;
    size+=weight
  }
  parts.push(current);
  return parts
}
function packEvents(events){
  const chunks=[],groups=new Map();
  for(const e of events){
    if(!isPlain(e)||typeof e.id!=='string')continue;
    const key=String(e.session_id||'legacy');
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(e)
  }
  for(const [session,items] of groups){
    let bucket=[],size=0,index=0;
    const add=()=>{if(bucket.length){chunks.push({session,index,events:bucket});index++;bucket=[];size=0}};
    for(const item of items){
      const weight=sizeOf(item)+50;
      if(weight>SHARD_LIMIT)throw new Error('Pojedyncze zdarzenie sesji jest zbyt duże.');
      if(size+weight>SHARD_LIMIT&&size)add();
      bucket.push(item);size+=weight
    }
    add()
  }
  return chunks
}
export function buildFirebaseDocs(journal){
  if(!validJournal(journal))throw new Error('Niepoprawny format historii Firebase.');
  const common={format:JOURNAL_FORMAT,version:1,device_id:journal.device_id};
  const seeds=journal.checkpoint?[]:packSeed(journal.seed).map((seed,index)=>({
    id:'seed-'+journal.device_id+'-'+index,
    data:{...common,seed,events:[]}
  }));
  const sessions=packEvents(journal.events).map(chunk=>({
    id:'session-'+journal.device_id+'-'+chunk.session.replace(/[^a-zA-Z0-9_-]/g,'_')+'-'+chunk.index+(journal.batch?'-'+journal.batch:''),
    data:{...common,seed:{learning:{},mistakes:{}},events:chunk.events}
  }));
  for(const item of [...seeds,...sessions]){
    if(sizeOf(item.data)>160000)throw new Error('Plik synchronizacji przekroczył dopuszczalny rozmiar fragmentu.')
  }
  return [...seeds,...sessions]
}
export function mergeFirebaseSnapshots(docs){
  return mergeDeviceJournals(docs.filter(d=>validJournal(d)))
}

// IndexedDB stores only the unconfirmed batch. A revision check prevents an
// older tab from replacing a newer queue. Legacy v1 JSON remains readable.
export async function openJournalStore(db){
  const key='firebase-outbox-v1';
  const unavailable='Nie można odczytać kolejki synchronizacji. Otwórz ponownie aplikację.';
  const stored=db?await new Promise((resolve,reject)=>{
    const req=db.transaction('meta').objectStore('meta').get(key);
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error)
  }):null;
  let revision=stored?.revision||0;
  let previous;
  return {
    owner:stored?.uid,
    read(uid){
      if(stored){
        if(stored.uid!==uid)throw new Error(unavailable);
        return stored.value
      }
      previous=localStorage.getItem(JOURNAL_KEY_PREFIX+uid);
      if(previous===null)return null;
      const parsed=JSON.parse(previous);
      if(!validJournal(parsed))throw new Error(unavailable);
      return parsed
    },
    async write(uid,value){
      const name=JOURNAL_KEY_PREFIX+uid;
      const conflict='Historia zmieniła się w innej karcie. Zapisz kopię i otwórz ponownie aplikację.';
      if(!db){
        if(localStorage.getItem(name)!==previous)throw new Error(conflict);
        const raw=JSON.stringify(value);
        localStorage.setItem(name,raw);previous=raw;return
      }
      await new Promise((resolve,reject)=>{
        const tx=db.transaction('meta','readwrite'),store=tx.objectStore('meta');
        const req=store.get(key);
        req.onsuccess=()=>{
          if((req.result?.revision||0)!==revision){reject(new Error(conflict));tx.abort();return}
          store.put({key,uid,revision:revision+1,value})
        };
        tx.oncomplete=()=>{revision++;resolve()};
        tx.onabort=()=>reject(tx.error||new Error(unavailable))
      });
      // Replace the legacy copy only after the IndexedDB commit succeeds.
      if(previous!=null&&previous===localStorage.getItem(name)){
        localStorage.setItem(name,'{"storage":"indexedDB"}');previous=null
      }else if(!stored&&previous===null&&localStorage.getItem(name)===null){
        localStorage.setItem(name,'{"storage":"indexedDB"}')
      }
    }
  }
}

export function createFirebaseSync({snapshot,applySnapshot,afterApply,onStatus,store,loadSdk}){
  let auth=null,db=null,sdk=null,user=null,running=null,enabled=false,lastSync=0;
  let journal=null,ownerUid=store.owner||localStorage.getItem(OWNER_KEY)||'';
  let requested=false,initialized=false,revision=0,writes=Promise.resolve(),writeError=null;
  const status=(state,detail='')=>onStatus?.(state,detail);
  function persist(){
    const value=clone(journal);
    writes=writes.then(async()=>{
      try{await store.write(ownerUid,value);writeError=null}
      catch(err){writeError=err;status('error','Nie zapisano kolejki. Nie zamykaj aplikacji. '+err.message)}
    });
    return writes
  }
  async function flush(){
    await writes;
    if(writeError)await persist();
    if(writeError)throw writeError
  }
  function ensureJournal(uid){
    if(ownerUid&&ownerUid!==uid)throw new Error('Zaloguj się na poprzednie konto Google.');
    if(journal)return journal;
    const old=store.read(uid);
    if(old&&!validJournal(old))throw new Error('Nieprawidłowy dziennik. Zapisz kopię historii.');
    if(ownerUid&&!old)throw new Error('Brakuje lokalnego dziennika. Zapisz kopię historii przed ponownym połączeniem.');
    const initial=old||{format:JOURNAL_FORMAT,version:1,device_id:deviceId(),seed:clone(snapshot()),events:[]};
    if(!ownerUid){localStorage.setItem(OWNER_KEY,uid);ownerUid=uid}
    journal=initial;
    if(!old||old.uploaded)persist();
    return journal
  }
  function appendAnswer(payload){
    if(!ownerUid)return;
    let j;
    try{j=ensureJournal(ownerUid)}catch(err){status('error',err.message);throw err}
    const id=j.device_id+':'+(crypto.randomUUID?.()||Date.now().toString(36)+Math.random().toString(36).slice(2));
    j.events.push({...clone(payload),id});
    revision++;
    status('pending',String(j.events.length));
    // Keep failed writes in memory for retry. Never pop an unsaved answer.
    persist()
  }
  async function runSync(uid){
    status('syncing');
    try{
      if(navigator.onLine===false)throw new Error('Brak internetu. Ponowię po połączeniu.');
      const j=ensureJournal(uid);
      await flush();
      const start=revision,ref=sdk.firestore.collection(db,'users',uid,'journals');
      const fragments=buildFirebaseDocs(j);
      const checkAccount=()=>{
        if(auth.currentUser?.uid!==uid||user?.uid!==uid)throw new Error('Zmiana konta w czasie synchronizacji.')
      };
      for(const fragment of fragments){
        checkAccount();
        const fingerprint=fragment.id.startsWith('seed-')?'seed-v1':
          String(fragment.data.events.length)+':'+String(fragment.data.events.at(-1)?.id||'');
        if(j.uploaded?.[fragment.id]===fingerprint)continue;
        await sdk.firestore.setDoc(sdk.firestore.doc(ref,fragment.id),fragment.data)
      }
      const remote=await sdk.firestore.getDocsFromServer(ref);
      checkAccount();
      if(start!==revision){status('pending');return false}
      const docs=new Map(remote.docs.map(x=>[x.id,x.data()]).filter(([,data])=>validJournal(data)));
      // Upload success alone is insufficient. Verify seed shards and event IDs
      // against the server before retiring this batch. Never delete remote data.
      if((j.checkpoint&&!docs.has(j.checkpoint))||fragments.some(f=>!docs.has(f.id)))
        throw new Error('Serwer nie potwierdził całej historii. Ponów synchronizację.');
      const confirmed=new Set([...docs.values()].flatMap(d=>d.events.map(e=>e.id)));
      if(j.events.some(e=>!confirmed.has(e.id)))throw new Error('Nie potwierdzono wszystkich odpowiedzi.');
      const merged=mergeFirebaseSnapshots([...docs.values()]);
      const applied=await applySnapshot(merged,()=>start===revision&&auth.currentUser?.uid===uid);
      if(applied===false||start!==revision){status('pending');return false}
      checkAccount();
      if(fragments.length){
        // A fresh suffix protects an already uploaded partial session if the
        // next batch includes additional answers from that same session.
        journal={format:JOURNAL_FORMAT,version:1,device_id:j.device_id,
          seed:{learning:{},mistakes:{}},events:[],checkpoint:fragments.at(-1).id,
          batch:crypto.randomUUID?.()||Date.now().toString(36)+Math.random().toString(36).slice(2)};
        await persist();await flush()
      }
      if(start!==revision){status('pending');return false}
      checkAccount();afterApply?.();
      lastSync=Date.now();status('synced',new Date().toLocaleString('pl-PL'));return true
    }catch(err){status('error',String(err?.message||err));return false}
  }
  function sync(){
    if(!user||!db||!sdk){status('disconnected');return Promise.resolve(false)}
    if(ownerUid&&ownerUid!==user.uid){status('account_conflict');return Promise.resolve(false)}
    if(running){requested=true;return running}
    const uid=user.uid;
    running=(async()=>{
      let result;
      do{
        requested=false;
        result=await runSync(uid)
      }while(requested&&user?.uid===uid&&!result&&navigator.onLine!==false);
      return result
    })().finally(()=>{running=null});
    return running
  }
  function connect(){
    if(!enabled||!auth||!sdk){status('unconfigured');return}
    if(auth.currentUser){void sync();return}
    // Popup is triggered directly by the user's click (important for mobile Safari).
    void sdk.auth.signInWithPopup(auth,new sdk.auth.GoogleAuthProvider()).catch(err=>{
      status('error',String(err?.message||err))
    })
  }
  async function disconnect(){
    if(!auth||!sdk)return;
    try{await sdk.auth.signOut(auth);user=null;status('disconnected')}catch(err){status('error',String(err?.message||err))}
  }
  function handleUser(next){
    user=next;
    if(!next){status('disconnected');return}
    if(ownerUid&&ownerUid!==next.uid){status('account_conflict');return}
    try{
      ensureJournal(next.uid);
      status('connected',next.email||next.displayName||'');
      void sync()
    }catch(err){status('error',String(err?.message||err))}
  }
  async function init(){
    status('initializing');
    try{
      const response=await fetch('./data/firebase-config.json?v=3.15',{cache:'no-store'});
      if(!response.ok)throw new Error('Nie znaleziono konfiguracji Firebase.');
      const cfg=await response.json();
      const valid=['apiKey','authDomain','projectId','appId'].every(k=>typeof cfg[k]==='string'&&cfg[k].trim());
      if(!valid){status('unconfigured');return}
      const base='https://www.gstatic.com/firebasejs/'+FIREBASE_SDK_VERSION+'/';
      const [appApi,authApi,firestoreApi]=loadSdk?await loadSdk():await Promise.all([
        import(base+'firebase-app.js'),import(base+'firebase-auth.js'),import(base+'firebase-firestore.js')
      ]);
      sdk={auth:authApi,firestore:firestoreApi};
      const app=appApi.getApps().length?appApi.getApp():appApi.initializeApp(cfg);
      auth=authApi.getAuth(app);
      db=firestoreApi.getFirestore(app);
      await authApi.setPersistence(auth,authApi.browserLocalPersistence);
      enabled=true;initialized=true;
      authApi.onAuthStateChanged(auth,handleUser,err=>status('error',String(err.message||err)));
    }catch(err){console.warn('Firebase initialization:',err);status('error',String(err?.message||err))}
  }
  function syncOnReturn(){
    if(user&&enabled&&(journal?.events.length||Date.now()-lastSync>30000))void sync()
  }
  return {init,flush,connect,disconnect,sync,syncOnReturn,appendAnswer,
    isConfigured:()=>enabled,isConnected:()=>Boolean(user&&enabled&&ownerUid===user.uid),
    hasJournal:()=>Boolean(ownerUid),isInitialized:()=>initialized}
}
