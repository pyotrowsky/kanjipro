import {createFirebaseSync,openJournalStore} from './firebase-sync.js';
import {romajiToHiragana,hira,esc} from './japanese-text.js';
import {medianMs,kanaReadingUnits,rssFromTimes,quantile,smoothedAccuracy,sessionRssFasterCount} from './learning-math.js';
import {rssProfileV2,slowPracticeBaseline,selectedSlowWords,rssTrendSvg,SLOW_PRACTICE_MIN_WORDS,SLOW_PRACTICE_MIN_SESSIONS,SLOW_PRACTICE_MIN_DAYS} from './rss-v2.js';
import {dictionaryLessonMatch,dictionarySearchTerms,dictionaryVocabId,includesDictionaryQuery as matchDictionaryQuery} from './dictionary-helpers.js';
import {canonicalizeVocabularyLearning} from './learning-identity.js';
import {normalizeAnswer,acceptedAnswers,answerText,rawMeaning,meaningText,requeueWrongAnswer} from './quiz-logic.js';
import {learningRowsFromObject,mistakeRowsFromObject,objectFromRows,mistakeObjectFromRows,cleanRecordObject} from './storage-records.js';
import {createQuizFocusController,bindQuizSessionStart} from './quiz-focus.js';
import {createPrivateAudioLibrary} from './anki-audio.js';
import {createAppUpdater} from './app-update.js';
import {createQuizActionGuard} from './quiz-action-guard.js';
const UI_RESPONSE = await fetch('./data/ui.pl.json?v=3.47', { cache: 'no-store' });
if (!UI_RESPONSE.ok) throw new Error(`UI strings HTTP ${UI_RESPONSE.status}`);
const UI = await UI_RESPONSE.json();
function t(path, vars={}){let value=path.split('.').reduce((o,k)=>o?.[k],UI);if(typeof value!=='string')return path;return value.replace(/\{(\w+)\}/g,(_,k)=>vars[k]??'')}
function applyUiStrings(){document.querySelectorAll('[data-i18n]').forEach(el=>el.textContent=t(el.dataset.i18n));document.querySelectorAll('[data-i18n-html]').forEach(el=>el.innerHTML=t(el.dataset.i18nHtml));document.querySelectorAll('[data-i18n-placeholder]').forEach(el=>el.placeholder=t(el.dataset.i18nPlaceholder));document.querySelectorAll('[data-i18n-aria]').forEach(el=>el.setAttribute('aria-label',t(el.dataset.i18nAria)));document.title=t('app.name');const meta=document.querySelector('meta[name="description"]');if(meta)meta.content=t('app.description')}
applyUiStrings();

// Visual theme is local-only; it must never affect cards, learning stats or Firebase.
const APP_THEME_KEY='wsjj-kanji-pro:theme';
function savedAppTheme(){
  try{return localStorage.getItem(APP_THEME_KEY)==='classic'?'classic':'shiba'}
  catch{return 'shiba'}
}
function applyAppTheme(id,persist=true){
  const mode=id==='classic'?'classic':'shiba';
  document.documentElement.dataset.theme=mode;
  document.querySelectorAll('input[name="appTheme"]').forEach(input=>{input.checked=input.value===mode});
  const meta=document.querySelector('meta[name="theme-color"]');
  if(meta)meta.setAttribute('content',mode==='shiba'?'#de6d27':'#d63031');
  if(persist)try{localStorage.setItem(APP_THEME_KEY,mode)}catch{}
}
function initAppTheme(){
  applyAppTheme(savedAppTheme(),false);
  document.querySelectorAll('input[name="appTheme"]').forEach(input=>{
    input.addEventListener('change',()=>{if(input.checked)applyAppTheme(input.value)})
  })
}
initAppTheme();

const FONT_STORAGE_KEY='wsjj-kanji-pro:jp-font';
const FONT_PROFILES={
  mincho:{stack:'"Hiragino Mincho ProN","Hiragino Mincho Pro","Yu Mincho","Noto Serif CJK JP",serif',weight:'400'},
  meiryo:{stack:'"Meiryo","Hiragino Kaku Gothic ProN","Hiragino Sans","Yu Gothic",sans-serif',weight:'400'},
  hiragino_sans:{stack:'"Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic",sans-serif',weight:'400'},
  kyokasho:{stack:'"YuKyokasho","Yu Kyokasho","Hiragino Kaku Gothic ProN","Yu Mincho",serif',weight:'400'},
  system_serif:{stack:'"Yu Mincho","Hiragino Mincho ProN","Hiragino Mincho Pro",serif',weight:'400'}
};
function savedFontProfile(){try{return localStorage.getItem(FONT_STORAGE_KEY)||'meiryo'}catch{return'meiryo'}}
function saveFontProfile(id){try{localStorage.setItem(FONT_STORAGE_KEY,id)}catch{}}
function applyFontProfile(id,persist=true){const profile=FONT_PROFILES[id]||FONT_PROFILES.mincho;const key=FONT_PROFILES[id]?id:'mincho';document.documentElement.style.setProperty('--jp-font',profile.stack);document.documentElement.style.setProperty('--jp-font-weight',profile.weight);document.querySelectorAll('input[name="jpFont"]').forEach(x=>x.checked=x.value===key);if(persist)saveFontProfile(key)}
function renderFontSettings(){const root=document.querySelector('#fontOptions');if(!root)return;root.innerHTML='';for(const [id,profile] of Object.entries(FONT_PROFILES)){const label=document.createElement('label');label.className='font-option';const input=document.createElement('input');input.type='radio';input.name='jpFont';input.value=id;input.addEventListener('change',()=>applyFontProfile(id,true));const card=document.createElement('span');card.className='font-option-card';const textWrap=document.createElement('span');const name=document.createElement('span');name.className='font-option-name';name.textContent=t('settings.fonts.'+id);const desc=document.createElement('span');desc.className='font-option-desc';desc.textContent=t('settings.font_descriptions.'+id);textWrap.append(name,desc);const sample=document.createElement('span');sample.className='font-option-sample';sample.textContent=t('settings.preview_text');sample.style.fontFamily=profile.stack;sample.style.fontWeight=profile.weight;card.append(textWrap,sample);label.append(input,card);root.appendChild(label)}}
function initFontSettings(){renderFontSettings();applyFontProfile(savedFontProfile(),false);const dialog=document.querySelector('#settingsDialog'),open=document.querySelector('#openSettings'),close=document.querySelector('#closeSettings'),closeX=document.querySelector('#closeSettingsX');const show=()=>{if(!dialog)return;if(typeof dialog.showModal==='function')dialog.showModal();else dialog.setAttribute('open','')};const hide=()=>{if(!dialog)return;if(typeof dialog.close==='function')dialog.close();else dialog.removeAttribute('open')};open?.addEventListener('click',show);close?.addEventListener('click',hide);closeX?.addEventListener('click',hide);dialog?.addEventListener('click',e=>{if(e.target===dialog)hide()})}
initFontSettings();

const ANSWER_MODE_STORAGE_KEY='wsjj-kanji-pro:answer-mode';
function defaultAnswerMode(){return (navigator.maxTouchPoints||0)>0?'one':'two'}
function savedAnswerMode(){try{const x=localStorage.getItem(ANSWER_MODE_STORAGE_KEY);return x==='one'||x==='two'?x:defaultAnswerMode()}catch{return defaultAnswerMode()}}
function answerMode(){return document.querySelector('input[name="answerMode"]:checked')?.value||savedAnswerMode()}
function saveAnswerMode(value){try{localStorage.setItem(ANSWER_MODE_STORAGE_KEY,value)}catch{}}
function initAnswerModeSettings(){const current=savedAnswerMode();document.querySelectorAll('input[name="answerMode"]').forEach(x=>{x.checked=x.value===current;x.addEventListener('change',()=>{if(x.checked)saveAnswerMode(x.value)})})}
initAnswerModeSettings();
const AUTO_AUDIO_KEY='wsjj-kanji-pro:auto-audio-after-answer';
function savedAutoAudio(){try{return localStorage.getItem(AUTO_AUDIO_KEY)==='enabled'}catch{return false}}
function initAutoAudioSettings(){
  const checkbox=document.querySelector('#autoAudioAfterAnswer');
  if(!checkbox)return;
  checkbox.checked=savedAutoAudio();
  checkbox.addEventListener('change',()=>{
    try{localStorage.setItem(AUTO_AUDIO_KEY,checkbox.checked?'enabled':'disabled')}catch{}
  })
}
initAutoAudioSettings();


const VOCAB_TIMER_VISIBLE_KEY='wsjj-kanji-pro:vocab-timer-visible';
function savedVocabTimerVisible(){try{return localStorage.getItem(VOCAB_TIMER_VISIBLE_KEY)!=='hidden'}catch{return true}}
function initVocabTimerSettings(){
  const checkbox=document.querySelector('#showVocabTimer');
  if(!checkbox)return;
  checkbox.checked=savedVocabTimerVisible();
  checkbox.addEventListener('change',()=>{
    try{localStorage.setItem(VOCAB_TIMER_VISIBLE_KEY,checkbox.checked?'visible':'hidden')}catch{}
    document.querySelector('#vocabTimer')?.classList.toggle('hidden',!checkbox.checked||current?.type!=='vocabulary')
  })
}
initVocabTimerSettings();

const STROKE_ANIMATION_MODE_KEY='wsjj-kanji-pro:stroke-animation-mode';
function savedStrokeAnimationMode(){try{const x=localStorage.getItem(STROKE_ANIMATION_MODE_KEY);return x==='contrast'?'contrast':'spectrum'}catch{return'spectrum'}}
function strokeAnimationMode(){return document.querySelector('input[name="strokeAnimationMode"]:checked')?.value||savedStrokeAnimationMode()}
function saveStrokeAnimationMode(value){try{localStorage.setItem(STROKE_ANIMATION_MODE_KEY,value==='contrast'?'contrast':'spectrum')}catch{}}
function initStrokeAnimationModeSettings(){
  const current=savedStrokeAnimationMode();
  document.querySelectorAll('input[name="strokeAnimationMode"]').forEach(x=>{
    x.checked=x.value===current;
    x.addEventListener('change',()=>{
      if(!x.checked)return;
      saveStrokeAnimationMode(x.value);
      const svg=document.querySelector('#dictionaryStrokeCanvas .dictionary-kanjivg-svg');
      if(svg)animateKanjiVg(svg)
    })
  })
}
initStrokeAnimationModeSettings();

const EXAMPLE_FURIGANA_STORAGE_KEY='wsjj-kanji-pro:example-furigana';
function savedExampleFuriganaVisible(){try{return localStorage.getItem(EXAMPLE_FURIGANA_STORAGE_KEY)!=='hidden'}catch{return true}}
let exampleFuriganaVisible=savedExampleFuriganaVisible();
function syncExampleFuriganaUi(){
  const option=document.querySelector('#showExampleFurigana');
  if(option)option.checked=exampleFuriganaVisible;
  document.querySelectorAll('.dictionary-example').forEach(example=>{
    example.classList.toggle('furigana-hidden',!exampleFuriganaVisible);
    const button=example.querySelector('[data-example-furigana-toggle]');
    if(button){
      button.textContent=t(exampleFuriganaVisible?'dictionary.example_hide_furigana':'dictionary.example_show_furigana');
      button.setAttribute('aria-pressed',String(!exampleFuriganaVisible))
    }
  })
}
function setExampleFuriganaVisible(visible){
  exampleFuriganaVisible=Boolean(visible);
  try{localStorage.setItem(EXAMPLE_FURIGANA_STORAGE_KEY,exampleFuriganaVisible?'visible':'hidden')}catch{}
  syncExampleFuriganaUi()
}
function initExampleFuriganaSettings(){
  const option=document.querySelector('#showExampleFurigana');
  if(option){
    option.checked=exampleFuriganaVisible;
    option.addEventListener('change',()=>setExampleFuriganaVisible(option.checked))
  }
  document.querySelector('#dictDetailContent')?.addEventListener('click',event=>{
    const button=event.target.closest('[data-example-furigana-toggle]');
    if(button)setExampleFuriganaVisible(!exampleFuriganaVisible)
  })
}
initExampleFuriganaSettings();

const DB = await fetch('./data/kanji_quiz_database.json?v=3.47', { cache: 'no-store' }).then(r => { if (!r.ok) throw new Error(t('errors.database_load',{status:r.status})); return r.json(); });
const $=s=>document.querySelector(s);const setup=$('#setup'),reviewBank=$('#reviewBank'),quiz=$('#quiz'),finished=$('#finished'),promptEl=$('#prompt'),promptHint=$('#promptHint'),typeEl=$('#quizType'),progressEl=$('#progress'),input=$('#answer'),submit=$('#submit'),feedback=$('#feedback'),answerNotice=$('#answerNotice'),correctEl=$('#correct'),wrongEl=$('#wrong'),leftEl=$('#left'),lessonGrid=$('#lessonGrid'),kanjiGroups=$('#kanjiGroups'),kanjiSelectionSummary=$('#kanjiSelectionSummary'),sessionPreview=$('#sessionPreview'),vocabLimit=$('#vocabLimit'),furiganaChapterControls=$('#furiganaChapterControls'),furiganaLessonSelect=$('#furiganaLessonSelect'),furiganaHelp=$('#furiganaHelp'),inputModeHelp=$('#inputModeHelp'),reviewCard=$('#reviewCard'),reviewCardCount=$('#reviewCardCount'),reviewBankCount=$('#reviewBankCount'),reviewBankList=$('#reviewBankList'),finishTitle=$('#finishTitle');
const dictionary=$('#dictionary'),dictionaryBrowse=$('#dictionaryBrowse'),dictionaryDetail=$('#dictionaryDetail'),dictList=$('#dictList'),dictSearch=$('#dictSearch'),dictLessonFilter=$('#dictLessonFilter'),dictStatusFilter=$('#dictStatusFilter'),dictRssSort=$('#dictRssSort'),dictCount=$('#dictCount'),dictMore=$('#dictMore'),dictDetailContent=$('#dictDetailContent'),navPractice=$('#navPractice'),navDictionary=$('#navDictionary'),dictTabKanji=$('#dictTabKanji'),dictTabVocab=$('#dictTabVocab');
// Keep the full database and note IDs intact for audio, history and sync.
// Classifiers belong to the family kanji, never to incidental numerals.
const extraVocabSwitch=$('#includeExtraVocab')??document.createElement('input');
const extraVocabCount=$('#extraVocabCount')??document.createElement('strong');
function vocabularyTargets(word){
  const tags=word.source_tags||'';
  if(/\bDoki\d+-\d+\b/u.test(tags))return null;
  const family=tags.match(/(?:^|\s)Klasyfikator::Rodzina::(\S+)/u)?.[1];
  const tracked=word.tracked_kanji||word.all_kanji||[];
  return family?tracked.filter(k=>family.includes(k)):tracked
}
const extraTargets=new Map();
for(const word of DB.vocabulary){
  const targets=vocabularyTargets(word);
  if(targets)extraTargets.set(word,targets)
}
function vocabularyEnabled(word){
  return extraVocabSwitch.checked||!extraTargets.has(word)
}
function vocabularyKanji(word){
  return extraTargets.get(word)??word.all_kanji??[]
}
function matchesKanji(word,character){
  return vocabularyEnabled(word)&&vocabularyKanji(word).includes(character)
}
function vocabLessonLabel(word){
  return extraTargets.has(word)?t('vocab.extra_label'):t('dictionary.lesson',{lesson:word.lesson})
}
const privateAudio=createPrivateAudioLibrary(DB.vocabulary,DB.kanji);
function privateAudioButton(id,compact=false){
  if(!privateAudio.has(id))return '';
  const label=t('settings.audio_play');
  return '<button type="button" class="ghost private-audio-play'+(compact?' compact':'')+'" data-private-audio-id="'+esc(id)+'" aria-label="'+esc(label)+'" title="'+esc(label)+'">'+
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/></svg>'+
    (compact?'':'<span>'+esc(label)+'</span>')+'</button>';
}
async function playPrivateAudio(id){
  try{await privateAudio.play(id)}catch(err){console.warn('Local audio playback failed:',err);alert(t('settings.audio_play_error'))}
}
function updatePrivateAudioControls(){
  const label=$('#ankiAudioStatus');
  if(label&&!label.dataset.importing)label.textContent=t('settings.audio_saved',{count:privateAudio.count()});
  $('#playQuizAudio')?.classList.toggle('hidden',!current||!checked||current.type!=='vocabulary'||!privateAudio.has(persistentQuestionId(current)));
  if(dictionaryCurrentEntry?.type==='vocab')openVocabDetail(DB.vocabulary[dictionaryCurrentEntry.index],dictionaryCurrentEntry.index,false);
  else if(dictionaryCurrentEntry?.type==='kanji')openKanjiDetail(DB.kanji[dictionaryCurrentEntry.index],dictionaryCurrentEntry.index,false)
}
function questionAudioId(question){
  if(!question)return null;
  if(question.type==='onyomi')return 'ON:'+question.prompt;
  if(question.type==='kunyomi')return 'KUN:'+question.prompt;
  if(question.type==='vocabulary')return persistentQuestionId(question);
  return null
}
function shouldAutoPlayAnswer(question){
  const id=questionAudioId(question);
  return savedAutoAudio()&&Boolean(id)&&privateAudio.has(id)?id:null
}
function initPrivateAudioImport(){
  const choose=$('#importAnkiAudio'),fileInput=$('#importAnkiAudioFile'),clear=$('#clearAnkiAudio'),status=$('#ankiAudioStatus');
  const busy=value=>{choose.disabled=value;clear.disabled=value};
  const statusText=value=>{status.textContent=value};
  choose?.addEventListener('click',()=>fileInput.click());
  fileInput?.addEventListener('change',async()=>{
    const file=fileInput.files?.[0];fileInput.value='';if(!file)return;
    busy(true);status.dataset.importing='1';
    try{
      const result=await privateAudio.importApkg(file,statusText);
      statusText(t('settings.audio_import_done',{imported:result.imported,matched:result.matched,notes:result.notes,skipped:result.skipped,ignoredNonAudio:result.ignoredNonAudio,total:result.total}));
      if(result.ambiguous)statusText(status.textContent+' '+t('settings.audio_ambiguous',{count:result.ambiguous}));
      delete status.dataset.importing;
      updatePrivateAudioControls()
    }catch(err){console.warn('APKG import failed:',err);statusText(t('settings.audio_import_error')+' '+(err?.message||String(err)));delete status.dataset.importing}
    finally{busy(false)}
  });
  clear?.addEventListener('click',async()=>{
    if(!confirm(t('settings.audio_delete_confirm')))return;
    busy(true);
    try{await privateAudio.clear();updatePrivateAudioControls()}
    catch(err){statusText(t('settings.audio_import_error')+' '+(err?.message||String(err)))}
    finally{busy(false)}
  });
  $('#playQuizAudio')?.addEventListener('click',()=>{if(current)void playPrivateAudio(persistentQuestionId(current))});
  $('#dictDetailContent')?.addEventListener('click',event=>{
    const button=event.target.closest('[data-private-audio-id]');
    if(button){event.preventDefault();void playPrivateAudio(button.dataset.privateAudioId)}
  });
  void privateAudio.ready().then(updatePrivateAudioControls).catch(err=>statusText(t('settings.audio_storage_error')+' '+(err?.message||'')))
}
// Absorb accidental rapid repeated activation (touch double-tap/Enter key repeat).
// This prevents checking and advancing twice on the same intended tap.
const quizActionGuard=createQuizActionGuard({minIntervalMs:420});
const startActionGuard=createQuizActionGuard({minIntervalMs:650});
let pendingAudioAdvance=false;
let sessionRssBaseline=null;
let queue=[],current=null,checked=false,stats={correct:0,wrong:0,attempts:0,initial:0},mistakeLog=new Map(),sessionKind='normal',sessionWrongIds=new Set(),sessionCreditedIds=new Set(),sessionLearningRecordedIds=new Set(),sessionVocabTiming=[],sessionRssId='';
let vocabTiming=null,vocabTimingInterval=null;
function vocabActiveMs(now=performance.now()){
  if(!vocabTiming)return null;
  const paused=vocabTiming.pausedAt===null?0:now-vocabTiming.pausedAt;
  return Math.max(0,now-vocabTiming.startedAt-vocabTiming.pausedTotalMs-paused)
}
function displayVocabTimer(ms){
  const el=$('#vocabTimer');
  if(!el)return;
  el.textContent=t('quiz.timer',{time:formatTiming(ms)});
  el.classList.toggle('hidden',!savedVocabTimerVisible()||current?.type!=='vocabulary')
}
function clearVocabTimer(){
  if(vocabTimingInterval!==null){clearInterval(vocabTimingInterval);vocabTimingInterval=null}
  vocabTiming=null;
  $('#vocabTimer')?.classList.add('hidden')
}
function startVocabTimer(){
  clearVocabTimer();
  if(current?.type!=='vocabulary')return;
  const now=performance.now();
  vocabTiming={startedAt:now,pausedAt:document.hidden?now:null,pausedTotalMs:0,firstInputMs:null,quality:document.hidden?'interrupted':document.activeElement===input?'valid':'not_ready'};
  displayVocabTimer(0);
  vocabTimingInterval=setInterval(()=>{
    if(vocabTiming&&!checked)displayVocabTimer(vocabActiveMs())
  },100)
}
function markFirstVocabInput(){
  if(vocabTiming&&vocabTiming.firstInputMs===null&&current?.type==='vocabulary')vocabTiming.firstInputMs=vocabActiveMs()
}
function finishVocabTimer(){
  if(!vocabTiming)return null;
  const elapsed=vocabActiveMs();
  const measurement={response_ms:elapsed,recognition_ms:vocabTiming.firstInputMs,quality:vocabTiming.quality};
  if(vocabTimingInterval!==null){clearInterval(vocabTimingInterval);vocabTimingInterval=null}
  vocabTiming=null;
  displayVocabTimer(elapsed);
  return measurement
}
document.addEventListener('visibilitychange',()=>{
  if(!vocabTiming)return;
  const now=performance.now();
  if(document.hidden&&vocabTiming.pausedAt===null){vocabTiming.pausedAt=now;vocabTiming.quality='interrupted'}
  else if(!document.hidden&&vocabTiming.pausedAt!==null){
    vocabTiming.pausedTotalMs+=now-vocabTiming.pausedAt;
    vocabTiming.pausedAt=null
  }
});
function inputMode(){return document.querySelector('input[name="inputMode"]:checked')?.value||'romaji'}
function syncInputMode(){const r=inputMode()==='romaji';input.inputMode=r?'latin':'text';input.placeholder=t(r?'input.placeholder_romaji':'input.placeholder_ime');input.classList.toggle('romaji-mode',r);inputModeHelp.innerHTML=t(r?'input.help_romaji_html':'input.help_ime_html');input.value='';renderRssProgress()}
function cleanDisplayText(value){const ta=document.createElement('textarea');ta.innerHTML=String(value??'');return ta.value.replace(/<br\s*\/?>/gi,' ').replace(/<[^>]*>/g,' ').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim()}
for(const k of (DB.kanji||[]))k.polish=cleanDisplayText(k.polish);
for(const v of (DB.vocabulary||[]))v.polish=cleanDisplayText(v.polish);
function shuffle(a){for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a}function typeName(tn){return t(tn==='onyomi'?'quiz.type_onyomi':tn==='kunyomi'?'quiz.type_kunyomi':'quiz.type_vocabulary')}
const lessonMap=new Map(DB.quiz_lessons.map(x=>[x.lesson,x]));
const kanjiLessonMap=new Map(DB.kanji.map(k=>[k.character,k]));
const MISTAKE_BANK_KEY='wsjj-kanji-pro:mistake-bank:v1';
const LEARNING_STATS_KEY='wsjj-kanji-pro:learning-stats:v1';
const APP_DB_NAME='wsjj-kanji-pro';
const APP_DB_VERSION=1;
let appDb=null,storageWriteQueue=Promise.resolve(),persistentStorageGranted=null;
function localObject(key){try{const raw=JSON.parse(localStorage.getItem(key)||'{}');return raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:{}}catch{return{}}}
function openAppDb(){return new Promise(resolve=>{if(!('indexedDB'in window)){resolve(null);return}let settled=false;try{const req=indexedDB.open(APP_DB_NAME,APP_DB_VERSION);req.onupgradeneeded=()=>{const db=req.result;if(!db.objectStoreNames.contains('learning_stats'))db.createObjectStore('learning_stats',{keyPath:'id'});if(!db.objectStoreNames.contains('mistakes'))db.createObjectStore('mistakes',{keyPath:'id'});if(!db.objectStoreNames.contains('meta'))db.createObjectStore('meta',{keyPath:'key'})};req.onsuccess=()=>{settled=true;resolve(req.result)};req.onerror=()=>{settled=true;console.warn('IndexedDB unavailable:',req.error);resolve(null)};req.onblocked=()=>{if(!settled){settled=true;console.warn('IndexedDB open blocked');resolve(null)}}}catch(err){console.warn('IndexedDB unavailable:',err);resolve(null)}})}
function idbGetAll(store){return new Promise((resolve,reject)=>{if(!appDb){resolve([]);return}try{const tx=appDb.transaction(store,'readonly'),req=tx.objectStore(store).getAll();req.onsuccess=()=>resolve(req.result||[]);req.onerror=()=>reject(req.error)}catch(err){reject(err)}})}
function idbPut(store,record){return new Promise((resolve,reject)=>{if(!appDb){resolve();return}try{const tx=appDb.transaction(store,'readwrite');tx.objectStore(store).put(record);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error)}catch(err){reject(err)}})}
function idbReplaceStore(store,records){return new Promise((resolve,reject)=>{if(!appDb){resolve();return}try{const tx=appDb.transaction(store,'readwrite'),os=tx.objectStore(store);os.clear();for(const record of records)os.put(record);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error)}catch(err){reject(err)}})}
function replaceProgress(learning,mistakes){
  return new Promise((resolve,reject)=>{
    const tx=appDb.transaction(['learning_stats','mistakes'],'readwrite');
    tx.oncomplete=()=>resolve();
    tx.onabort=()=>reject(tx.error||new Error('Nie zapisano historii.'));
    try{
      for(const [name,rows] of [['learning_stats',learningRowsFromObject(learning)],['mistakes',mistakeRowsFromObject(mistakes)]]){
        const store=tx.objectStore(name);
        store.clear();
        for(const row of rows)store.put(row)
      }
    }catch(error){tx.abort();reject(error)}
  })
}
function queueStorageWrite(task){storageWriteQueue=storageWriteQueue.then(task).catch(err=>console.warn('Persistent storage write failed:',err));return storageWriteQueue}
async function initializePersistentState(){
  const legacyLearning=localObject(LEARNING_STATS_KEY),legacyMistakes=localObject(MISTAKE_BANK_KEY);
  appDb=await openAppDb();
  if(!appDb){const {learning}=canonicalizeVocabularyLearning(legacyLearning,DB.vocabulary);try{localStorage.setItem(LEARNING_STATS_KEY,JSON.stringify(learning))}catch{}return{learning,mistakes:legacyMistakes}};
  try{
    const [learningRows,mistakeRows]=await Promise.all([idbGetAll('learning_stats'),idbGetAll('mistakes')]);
    const combined=objectFromRows(learningRows);
    for(const [id,local] of Object.entries(legacyLearning)){
      const stored=combined[id];
      if(!stored||Number(local?.reviews)>Number(stored.reviews)||
        (local?.reviews===stored.reviews&&Number(local?.last_seen_at)>Number(stored.last_seen_at)))combined[id]=local
    }
    const {learning}=canonicalizeVocabularyLearning(combined,DB.vocabulary);
    const mistakes={...legacyMistakes,...mistakeObjectFromRows(mistakeRows)};
    try{
      await replaceProgress(learning,mistakes);
      await idbPut('meta',{key:'schema',version:APP_DB_VERSION,migrated_at:Date.now()})
    }catch(error){console.warn('Cannot persist merged history:',error)}
    try{localStorage.setItem(LEARNING_STATS_KEY,JSON.stringify(learning));localStorage.setItem(MISTAKE_BANK_KEY,JSON.stringify(mistakes))}catch{}
    return{learning,mistakes}
  }catch(err){console.warn('IndexedDB initialization failed:',err);return{learning:canonicalizeVocabularyLearning(legacyLearning,DB.vocabulary).learning,mistakes:legacyMistakes}}
}
const initialPersistentState=await initializePersistentState();
let learningStats=initialPersistentState.learning;
let mistakeBank=new Map(Object.entries(initialPersistentState.mistakes));
function saveMistakeBank(){const obj=Object.fromEntries(mistakeBank);try{localStorage.setItem(MISTAKE_BANK_KEY,JSON.stringify(obj))}catch{}if(appDb)queueStorageWrite(()=>idbReplaceStore('mistakes',mistakeRowsFromObject(obj)))}
function saveLearningStats(id=null){try{localStorage.setItem(LEARNING_STATS_KEY,JSON.stringify(learningStats))}catch{}if(!appDb)return;if(id&&learningStats[id])queueStorageWrite(()=>idbPut('learning_stats',{id,...learningStats[id]}));else queueStorageWrite(()=>idbReplaceStore('learning_stats',learningRowsFromObject(learningStats)))}
async function requestPersistentStorage(){try{if(!navigator.storage?.persist)return false;persistentStorageGranted=navigator.storage.persisted?await navigator.storage.persisted():false;if(!persistentStorageGranted)persistentStorageGranted=await navigator.storage.persist();return persistentStorageGranted}catch{return false}}
void requestPersistentStorage();
function learningQuestionId(q){if(q?.type!=='vocabulary')return null;if(q.learning_id)return q.learning_id;const surface=q.persistent_surface||q.prompt||'',answers=[...(q.accepted_answers||[])].map(hira).filter(Boolean).sort();return `VOCAB:${surface}|${answers.join('/')}`}
function learningStatsFor(q){const id=learningQuestionId(q);return id?learningStats[id]||null:null}
function recordLearningResult(q,correct){const id=learningQuestionId(q);if(!id||sessionLearningRecordedIds.has(id))return;sessionLearningRecordedIds.add(id);const prev=learningStats[id]||{},reviews=Math.max(0,Number(prev.reviews)||0),correctCount=Math.max(0,Number(prev.correct)||0),wrongCount=Math.max(0,Number(prev.wrong)||0),streak=Math.max(0,Number(prev.correct_streak)||0),now=Date.now();learningStats[id]={...prev,reviews:reviews+1,correct:correctCount+(correct?1:0),wrong:wrongCount+(correct?0:1),correct_streak:correct?streak+1:0,last_seen_at:now,last_wrong_at:correct?(prev.last_wrong_at||null):now,last_result:correct?'correct':'wrong'};saveLearningStats(id)}
function formatTiming(ms){return Number.isFinite(ms)?(ms/1000).toFixed(2).replace('.',',')+' s':'—'}
const TIMING_HISTORY_LIMIT=80;
// A kana mora counts as one unit: きょ is one, while っ, ん and ー are their own units.
function answerReadingUnits(q,submitted){
  const answers=[...(q.accepted_answers||q.answer_display||[])];
  const chosen=answers.find(a=>compareReading(a)===submitted)||answers[0]||submitted;
  return kanaReadingUnits(chosen)
}
function recordVocabTiming(q,correct,measurement,submitted,{skipped=false}={}){
  const id=learningQuestionId(q);
  if(!id||!measurement||!Number.isFinite(measurement.response_ms))return;
  const units=correct?answerReadingUnits(q,submitted):null;
  const quality=skipped?'skipped':!correct?'incorrect':measurement.quality||'not_ready';
  const rss=correct&&quality==='valid'?rssFromTimes(measurement.response_ms,measurement.recognition_ms,units):null;
  const entry={at:Date.now(),session_id:sessionRssId,input_mode:inputMode(),correct:Boolean(correct),response_ms:Math.round(measurement.response_ms),recognition_ms:Number.isFinite(measurement.recognition_ms)?Math.round(measurement.recognition_ms):null,reading_units:units,rss_ms:rss===null?null:Math.round(rss),quality,technical_reason:measurement.quality==='valid'?null:measurement.quality};
  const previous=learningStats[id]||{};
  const history=Array.isArray(previous.timing_history)?previous.timing_history:[];
  learningStats[id]={...previous,timing_history:[...history,entry].slice(-TIMING_HISTORY_LIMIT)};
  sessionVocabTiming.push(entry);
  saveLearningStats(id)
}
// Legacy measurements remain visible; only verified new measurements qualify slow sessions.
const RSS_BASELINE_MIN_WORDS=8;
function wordRssProfile(stats,mode){return rssProfileV2(stats?.timing_history,mode)}
function personalRssBaseline(mode=inputMode()){
  const keys=new Set(DB.vocabulary.map(dictionaryVocabId));
  const values=[],profiles=[],practiceEntries=[];let reliableWords=0;
  for(const id of keys){
    const profile=wordRssProfile(learningStats[id],mode);
    profiles.push(profile);
    practiceEntries.push({profile,history:learningStats[id]?.timing_history});
    if(profile.eligible){values.push(profile.rss_ms);if(profile.reliable)reliableWords++}
  }
  values.sort((a,b)=>a-b);
  const practice=slowPracticeBaseline(practiceEntries,mode);
  return {mode,words:values.length,reliable_words:reliableWords,ready:values.length>=RSS_BASELINE_MIN_WORDS,
    slow_ready:practice.ready,slow_words:practice.count,slow_sessions:practice.sessions,slow_days:practice.days,slow_cutoff_ms:practice.cutoff_ms,
    median_ms:quantile(values,.5),fast_cutoff_ms:quantile(values,.25),slow_cutoff_ms:quantile(values,.75)}
}
function formatDashboardRss(ms){
  if(!Number.isFinite(ms)||ms<0)return '—';
  return (ms/1000).toLocaleString('pl-PL',{minimumFractionDigits:2,maximumFractionDigits:2})+' s'
}
function globalVocabularySummary(){
  // Match the *actual* dictionary IDs; ON/KUN records and duplicate vocabulary
  // entries must never inflate the global accuracy/word totals.
  const ids=new Set(DB.vocabulary.map(dictionaryVocabId));
  let practiced=0,reviews=0,correct=0;
  for(const id of ids){
    const stat=learningStats[id];if(!stat)continue;
    const count=Math.max(0,Number(stat.reviews)||0);
    if(!count)continue;
    practiced++;reviews+=count;correct+=Math.min(count,Math.max(0,Number(stat.correct)||0))
  }
  const rss=personalRssBaseline();
  return {practiced,reviews,correct,accuracy:reviews?Math.round(correct/reviews*100):null,
    rss_ms:rss.median_ms,rss_words:rss.words,mode:rss.mode}
}
function renderHomeStats(){
  const value=globalVocabularySummary();
  const number=new Intl.NumberFormat('pl-PL');
  for(const id of ['#homeWords','#historyWords']){const el=$(id);if(el)el.textContent=number.format(value.practiced)}
  for(const id of ['#homeAccuracy','#historyAccuracy']){const el=$(id);if(el)el.textContent=value.accuracy===null?'—':value.accuracy+'%'}
  for(const id of ['#homeRss','#historyRss']){const el=$(id);if(el)el.textContent=formatDashboardRss(value.rss_ms)}
  const accNote=$('#homeAccuracyNote');
  if(accNote)accNote.textContent=t('stats.accuracy_detail',{correct:number.format(value.correct),reviews:number.format(value.reviews)});
  const rssNote=$('#homeRssNote');
  if(rssNote)rssNote.textContent=t('stats.rss_detail',{mode:value.mode==='ime'?'IME':'Romaji',words:value.rss_words})
}
function renderHistoryScreen(){
  renderHomeStats();
  const host=$('#historyRecent');if(!host)return;
  const seen=new Set(),records=[];
  for(const word of DB.vocabulary){
    const id=dictionaryVocabId(word);if(seen.has(id))continue;seen.add(id);
    const stat=learningStats[id],reviews=Math.max(0,Number(stat?.reviews)||0);
    if(reviews>0)records.push({word,stat,reviews})
  }
  records.sort((a,b)=>(Number(b.stat.last_seen_at)||0)-(Number(a.stat.last_seen_at)||0));
  if(!records.length){host.innerHTML='<div class="history-empty">'+esc(t('history.empty'))+'</div>';return}
  host.innerHTML=records.slice(0,15).map(({word,stat,reviews})=>{
    const accurate=Math.round(Math.max(0,Number(stat.correct)||0)/reviews*100);
    const rss=wordRssProfile(stat,inputMode());
    const measured=rss.eligible?' · RSS '+formatTiming(rss.rss_ms):'';
    return '<div class="history-entry"><div class="history-entry-main"><b lang="ja">'+esc(word.display_surface||word.surface)+'</b>'+
      '<span>'+esc(word.polish||'')+'</span></div><div class="history-entry-meta"><b>'+reviews+'× · '+accurate+'%</b>'+
      '<small>'+esc(measured?measured.slice(3):t('history.no_rss'))+'</small></div></div>'
  }).join('')
}
function renderRssProgress(){
  const el=$('#rssProgress');
  if(el){
    const baseline=personalRssBaseline();
    const values={mode:baseline.mode==='ime'?'IME':'Romaji',median:formatTiming(baseline.median_ms),
      count:baseline.words,reliable:baseline.reliable_words,required:RSS_BASELINE_MIN_WORDS};
    const key=!baseline.words?'setup.rss_progress_none':baseline.ready?'setup.rss_progress_ready':'setup.rss_progress_collecting';
    el.textContent=t(key,values)
  }
  renderHomeStats()
}
function rssSpeedCategory(profile,baseline){
  if(!profile?.eligible||!baseline?.ready)return 'unrated';
  if(baseline.fast_cutoff_ms>=baseline.slow_cutoff_ms)return 'typical';
  if(baseline.slow_ready&&profile.rss_ms>baseline.slow_cutoff_ms)return 'slow';
  if(profile.rss_ms<baseline.fast_cutoff_ms)return 'fast';
  return 'typical'
}
function vocabPriority(q,now=Date.now()){const s=learningStatsFor(q)||{},reviews=Math.max(0,Number(s.reviews)||0),difficulty=1-smoothedAccuracy(s),lowExposure=1/Math.sqrt(reviews+1),newBonus=reviews===0?1:0,lastSeen=Number(s.last_seen_at)||0,daysSinceLastSeen=lastSeen?Math.max(0,now-lastSeen)/86400000:0,staleness=reviews===0?0:Math.min(daysSinceLastSeen/30,1),recentWrong=s.last_result==='wrong'?1:0;return Math.min(7,Math.max(1,1+2.5*difficulty+1.5*lowExposure+2.5*newBonus+staleness+recentWrong))}
function weightedSampleCore(items,count,now=Date.now()){if(count<=0)return[];if(count>=items.length)return items.slice();return items.map(item=>({item,key:-Math.log(Math.max(Math.random(),Number.MIN_VALUE))/vocabPriority(item,now)})).sort((a,b)=>a.key-b.key).slice(0,count).map(x=>x.item)}
function activeVocabMistake(q){const exact=mistakeBank.get(persistentQuestionId(q));if(exact)return exact;return q.persistent_surface?mistakeBank.get(`VOCAB:${q.persistent_surface}`)||null:null}
function weightedVocabSample(items,count){
  if(count>=items.length)return items.slice();
  const now=Date.now(),baseline=personalRssBaseline(),reserveLimit=Math.min(count,Math.max(1,Math.ceil(count*.25)));
  const active=items.filter(item=>activeVocabMistake(item));
  const mistakeReserved=weightedSampleCore(active,Math.min(reserveLimit,active.length),now);
  const taken=new Set(mistakeReserved.map(item=>learningQuestionId(item)||item.question_id));
  // Reserve up to 20% for verified slow vocabulary, excluding all active mistakes.
  const slowCandidates=baseline.slow_ready?items.filter(item=>!taken.has(learningQuestionId(item)||item.question_id)&&!activeVocabMistake(item)&&
    rssSpeedCategory(wordRssProfile(learningStatsFor(item),baseline.mode),baseline)==='slow'):[];
  const slowLimit=Math.min(count-mistakeReserved.length,Math.round(count*.20));
  const slowReserved=weightedSampleCore(slowCandidates,Math.min(slowLimit,slowCandidates.length),now);
  for(const item of slowReserved)taken.add(learningQuestionId(item)||item.question_id);
  const rest=items.filter(item=>!taken.has(learningQuestionId(item)||item.question_id));
  const fill=weightedSampleCore(rest,count-taken.size,now);
  return [...mistakeReserved,...slowReserved,...fill]
}



let dictionaryTab='kanji',dictionaryLimit=120,practiceViewBeforeDictionary='setup',dictionaryCurrentEntry=null,dictionaryHistory=[],dictionaryPracticeKanjiIndex=null;

// Preserve the original matcher API; the DOM HTML decoder remains local to this view.
function includesDictionaryQuery(values,terms){return matchDictionaryQuery(values,terms,cleanDisplayText)}
function dictionaryMistake(v){
  const id=dictionaryVocabId(v);
  return mistakeBank.has(id)||mistakeBank.has('VOCAB:'+v.surface)
}
function dictionaryStats(v){return learningStats[dictionaryVocabId(v)]||null}
function dictionaryStatus(v){
  const stats=dictionaryStats(v),review=dictionaryMistake(v);
  if(review)return{kind:'review',label:t('dictionary.badge_review'),accuracy:null};
  const reviews=Math.max(0,Number(stats?.reviews)||0),correct=Math.max(0,Number(stats?.correct)||0);
  if(!reviews)return{kind:'new',label:t('dictionary.badge_new'),accuracy:null};
  const accuracy=Math.round(correct/reviews*100);
  if(reviews>=2&&accuracy<70)return{kind:'difficult',label:t('dictionary.badge_difficult'),accuracy};
  return{kind:'learned',label:accuracy+'%',accuracy}
}
function dictionaryStatusMatch(v,filter){
  if(!filter||filter==='all')return true;
  return dictionaryStatus(v).kind===filter
}
function dictionaryFilterOptions(){
  if(!dictLessonFilter||!dictStatusFilter)return;
  const current=dictLessonFilter.value||'all',books=[...new Set(DB.quiz_lessons.map(x=>x.book))].sort((a,b)=>a-b);
  dictLessonFilter.innerHTML='';
  const add=(root,value,label)=>{const o=document.createElement('option');o.value=value;o.textContent=label;root.appendChild(o)};
  add(dictLessonFilter,'all',t('dictionary.filter_all'));
  for(const book of books){
    add(dictLessonFilter,'book:'+book,t('dictionary.filter_book',{book}));
    for(const lesson of DB.quiz_lessons.filter(x=>x.book===book))add(dictLessonFilter,'lesson:'+lesson.lesson,t('dictionary.lesson',{lesson:lesson.lesson}))
  }
  dictLessonFilter.value=[...dictLessonFilter.options].some(x=>x.value===current)?current:'all';
  const statusCurrent=dictStatusFilter.value||'all';
  dictStatusFilter.innerHTML='';
  add(dictStatusFilter,'all',t('dictionary.status_all'));
  add(dictStatusFilter,'new',t('dictionary.status_new'));
  add(dictStatusFilter,'difficult',t('dictionary.status_difficult'));
  add(dictStatusFilter,'review',t('dictionary.status_review'));
  dictStatusFilter.value=[...dictStatusFilter.options].some(x=>x.value===statusCurrent)?statusCurrent:'all'
}
function dictionaryKanjiResults(){
  const terms=dictionarySearchTerms(dictSearch?.value),filter=dictLessonFilter?.value||'all';
  return DB.kanji.filter(k=>dictionaryLessonMatch(k,filter)&&includesDictionaryQuery([
    k.character,k.polish,k.onyomi_raw,...(k.onyomi||[]),k.kunyomi_raw,...(k.kunyomi||[])
  ],terms))
}
function dictionaryVocabResults(){
  const terms=dictionarySearchTerms(dictSearch?.value),filter=dictLessonFilter?.value||'all',status=dictStatusFilter?.value||'all',order=dictRssSort?.value||'default';
  const filtered=DB.vocabulary.filter(v=>vocabularyEnabled(v)&&dictionaryLessonMatch(v,filter)&&dictionaryStatusMatch(v,status)&&includesDictionaryQuery([
    v.surface,v.display_surface,v.reading,v.romaji,v.polish,...(v.accepted_readings||[])
  ],terms));
  if(order==='default')return filtered;
  // Sorting uses the word's median of up to 5 recent correct RSS answers.
  // Unmeasured words stay last regardless of sort direction.
  const values=new Map(filtered.map(v=>[v,wordRssProfile(dictionaryStats(v),inputMode())]));
  const originalOrder=new Map(filtered.map((v,i)=>[v,i]));
  return filtered.sort((a,b)=>{
    const x=values.get(a),y=values.get(b);
    if(x.eligible!==y.eligible)return x.eligible?-1:1;
    if(x.eligible&&y.eligible&&x.rss_ms!==y.rss_ms)return order==='slow_first'?y.rss_ms-x.rss_ms:x.rss_ms-y.rss_ms;
    return originalOrder.get(a)-originalOrder.get(b)
  })
}
function dictionaryEntryButton(type,index,body){
  return '<button class="dictionary-item" type="button" data-dict-type="'+esc(type)+'" data-dict-index="'+Number(index)+'">'+body+'</button>'
}
function dictionaryKanjiListItem(k){
  const idx=DB.kanji.indexOf(k),relatedCount=DB.vocabulary.filter(v=>matchesKanji(v,k.character)).length;
  return dictionaryEntryButton('kanji',idx,'<span class="dictionary-kanji">'+esc(k.character)+'</span><span class="dictionary-item-copy"><b>'+esc(k.polish||'—')+'</b><small>'+esc(t('dictionary.lesson',{lesson:k.lesson}))+' · '+relatedCount+' '+esc(t('dictionary.tab_vocab').toLowerCase())+'</small></span>')
}
function dictionaryVocabBadge(v){
  const status=dictionaryStatus(v);
  return '<span class="dictionary-status '+esc(status.kind)+'">'+esc(status.label)+'</span>'
}
function dictionarySpeedBadge(v,baseline,showUnrated=false){
  const profile=wordRssProfile(dictionaryStats(v),baseline.mode);
  if(!profile.eligible)return showUnrated?'<span class="dictionary-speed unrated">'+esc(t('dictionary.speed_unrated'))+'</span>':'';
  const category=rssSpeedCategory(profile,baseline);
  const label=category==='unrated'?t('dictionary.rss_measured_label'):t('dictionary.speed_'+category);
  const provisional=!profile.reliable?' · '+t('dictionary.rss_preliminary_short'):'';
  return '<span class="dictionary-speed '+esc(category)+'">'+esc(label+provisional)+' · '+
    esc(formatTiming(profile.rss_ms))+'</span>'
}
function dictionaryVocabListItem(v,baseline){
  const idx=DB.vocabulary.indexOf(v),reading=(v.accepted_readings?.length?v.accepted_readings:[v.reading]).filter(Boolean).join(' / ');
  return dictionaryEntryButton('vocab',idx,'<span class="dictionary-word"><b>'+esc(v.display_surface||v.surface)+'</b><span>'+esc(reading)+'</span></span><span class="dictionary-item-copy"><b>'+esc(v.polish||'—')+'</b><small>'+esc(vocabLessonLabel(v))+'</small></span>'+dictionaryVocabBadge(v)+dictionarySpeedBadge(v,baseline))
}
function renderDictionary(){
  if(!dictList)return;
  const rows=dictionaryTab==='kanji'?dictionaryKanjiResults():dictionaryVocabResults(),shown=rows.slice(0,dictionaryLimit),personalBaseline=dictionaryTab==='vocab'?personalRssBaseline():null;
  dictList.classList.toggle('kanji-list',dictionaryTab==='kanji');
  dictList.innerHTML=shown.length?(dictionaryTab==='kanji'?shown.map(dictionaryKanjiListItem):shown.map(v=>dictionaryVocabListItem(v,personalBaseline))).join(''):'<div class="dictionary-empty">'+esc(t('dictionary.no_results'))+'</div>';
  dictCount.textContent=shown.length<rows.length?t('dictionary.result_count',{shown:shown.length,total:rows.length}):t('dictionary.result_count_all',{total:rows.length});
  dictMore.classList.toggle('hidden',shown.length>=rows.length)
}
function setDictionaryTab(tab){
  dictionaryTab=tab==='vocab'?'vocab':'kanji';dictionaryLimit=120;dictionaryHistory=[];dictionaryCurrentEntry=null;
  dictTabKanji.classList.toggle('active',dictionaryTab==='kanji');dictTabVocab.classList.toggle('active',dictionaryTab==='vocab');
  dictTabKanji.setAttribute('aria-selected',String(dictionaryTab==='kanji'));dictTabVocab.setAttribute('aria-selected',String(dictionaryTab==='vocab'));
  dictStatusFilter.classList.toggle('hidden',dictionaryTab!=='vocab');
  dictRssSort?.classList.toggle('hidden',dictionaryTab!=='vocab');
  showDictionaryBrowse(true);renderDictionary()
}
function showDictionaryBrowse(clearHistory=false){
  if(clearHistory){dictionaryHistory=[];dictionaryCurrentEntry=null}
  dictionaryDetail.classList.add('hidden');dictionaryBrowse.classList.remove('hidden');
  const backButton=$('#dictBack');if(backButton)backButton.textContent=t('dictionary.back_history')
}
function dictionarySetDetailEntry(entry,pushHistory=true){
  if(pushHistory&&dictionaryCurrentEntry)dictionaryHistory.push(dictionaryCurrentEntry);
  dictionaryCurrentEntry=entry;
  dictionaryBrowse.classList.add('hidden');dictionaryDetail.classList.remove('hidden');
  const backButton=$('#dictBack');if(backButton)backButton.textContent=t('dictionary.back_history');
  dictionary.scrollIntoView({block:'start'})
}

const KANJIVG_REVISION='70a0b7ae0c18ceb5cb358274b029cce0234a43bc';
const KANJIVG_RAW_BASE='https://raw.githubusercontent.com/KanjiVG/kanjivg/'+KANJIVG_REVISION+'/kanji/';
let strokeOrderAnimationToken=0;

function kanjiVgFilename(character){
  const cp=String(character||'').codePointAt(0);
  return Number.isFinite(cp)?cp.toString(16).padStart(5,'0')+'.svg':''
}
function kanjiVgUrl(character){
  const filename=kanjiVgFilename(character);
  return filename?KANJIVG_RAW_BASE+filename:''
}
function strokeOrderSectionHtml(k){
  return '<section class="dictionary-stroke-order" id="dictionaryStrokeOrder">'+
    '<div class="dictionary-stroke-head"><div class="dictionary-related-title">'+esc(t('dictionary.stroke_order'))+'</div>'+
      '<button id="strokeReplay" class="mini-btn hidden" type="button">'+esc(t('dictionary.stroke_replay'))+'</button></div>'+
    '<div id="dictionaryStrokeCanvas" class="dictionary-stroke-card" aria-live="polite">'+
      '<div class="dictionary-stroke-loading">'+esc(t('dictionary.stroke_loading'))+'</div>'+
    '</div>'+
    '<div class="dictionary-stroke-attribution">'+t('dictionary.stroke_attribution_html')+'</div>'+
  '</section>'
}
// Same HSV hue schedules and default saturation/value as Kanji Colorizer.
const STROKE_SATURATION=0.95,STROKE_VALUE=0.75,STROKE_GOLDEN_RATIO=0.618033988749895;
function hsvRgb(h,s,v){
  const i=Math.floor(h*6),f=h*6-i,p=v*(1-s),q=v*(1-f*s),t=v*(1-(1-f)*s);
  switch(i%6){
    case 0:return[v,t,p];case 1:return[q,v,p];case 2:return[p,v,t];
    case 3:return[p,q,v];case 4:return[t,p,v];default:return[v,p,q]
  }
}
function strokeColor(index,total,mode){
  const hue=mode==='contrast'?(index*STROKE_GOLDEN_RATIO)%1:index/Math.max(1,total);
  return '#'+hsvRgb(hue,STROKE_SATURATION,STROKE_VALUE).map(v=>Math.floor(v*255).toString(16).padStart(2,'0')).join('')
}
function setStrokeColor(path,color){
  path.setAttribute('stroke',color);
  path.style.setProperty('stroke',color,'important')
}
function addKanjiStrokeGuides(svg,strokeRoot){
  // SVG viewBox is 0 0 109 109 in KanjiVG. All decorations are behind ink.
  const ns='http://www.w3.org/2000/svg',side=109;
  const guides=document.createElementNS(ns,'g');
  guides.classList.add('dictionary-stroke-guides');
  const bg=document.createElementNS(ns,'rect');
  bg.setAttribute('width',String(side));
  bg.setAttribute('height',String(side));
  bg.setAttribute('fill','#ffffff');
  guides.appendChild(bg);
  const grid=document.createElementNS(ns,'g');
  grid.setAttribute('stroke','#e9bdbd');
  grid.setAttribute('stroke-opacity','0.46');
  grid.setAttribute('stroke-width','0.42');
  grid.setAttribute('stroke-dasharray','1.2 2.3');
  grid.setAttribute('fill','none');
  function line(x1,y1,x2,y2){
    const el=document.createElementNS(ns,'line');
    for(const [key,value] of Object.entries({x1,y1,x2,y2}))el.setAttribute(key,String(value));
    grid.appendChild(el)
  }
  for(const fraction of [.25,.5,.75]){
    const p=side*fraction;
    line(p,0,p,side);
    line(0,p,side,p)
  }
  line(0,0,side,side);
  line(0,side,side,0);
  guides.appendChild(grid);
  svg.insertBefore(guides,svg.firstChild);
  if(!strokeRoot)return;
  const ghost=strokeRoot.cloneNode(true);
  ghost.classList.add('dictionary-stroke-ghost');
  ghost.removeAttribute('id');
  ghost.removeAttribute('style');
  ghost.querySelectorAll('[id]').forEach(el=>el.removeAttribute('id'));
  ghost.setAttribute('opacity','0.40');
  ghost.querySelectorAll('path').forEach(path=>{
    path.setAttribute('stroke','#9aa0a6');
    path.style.setProperty('stroke','#9aa0a6','important');
    path.style.setProperty('fill','none','important');
    path.style.setProperty('stroke-width','2.75','important');
    path.style.setProperty('stroke-linecap','round');
    path.style.setProperty('stroke-linejoin','round')
  });
  strokeRoot.parentNode.insertBefore(ghost,strokeRoot)
}
function prepareKanjiVgSvg(svg){
  svg.removeAttribute('width');svg.removeAttribute('height');
  svg.classList.add('dictionary-kanjivg-svg');
  const strokeRoot=svg.querySelector('[id*="StrokePaths"]');
  const paths=[...(strokeRoot?.querySelectorAll('path')||[])];
  const numbers=[...svg.querySelectorAll('[id*="StrokeNumbers"] text')];
  addKanjiStrokeGuides(svg,strokeRoot);
  if(strokeRoot){
    strokeRoot.style.removeProperty('stroke');
    strokeRoot.removeAttribute('stroke');
  }
  numbers.forEach(x=>x.classList.add('dictionary-stroke-number'));
  paths.forEach((path,i)=>{
    path.classList.add('dictionary-stroke-path');
    path.dataset.strokeIndex=String(i);
    const length=Math.max(1,path.getTotalLength());
    path.style.strokeDasharray=String(length);
    path.style.strokeDashoffset=String(length);
    path.style.opacity='0.14'
  });
  return paths
}
function setStrokeNumberColors(svg,paths,mode){
  const numbers=[...svg.querySelectorAll('[id*="StrokeNumbers"] text')];
  numbers.forEach((label,index)=>{
    const number=parseInt(label.textContent,10);
    const strokeIndex=Number.isFinite(number)&&number>0?number-1:index;
    const color=strokeColor(strokeIndex,paths.length,mode);
    label.setAttribute('fill',color);
    label.style.setProperty('fill',color,'important')
  })
}
function resetStrokePaths(paths,mode){
  paths.forEach((path,i)=>{
    path.getAnimations?.().forEach(a=>a.cancel());
    const length=Math.max(1,path.getTotalLength());
    path.style.strokeDasharray=String(length);
    path.style.strokeDashoffset=String(length);
    path.style.opacity='0.14';
    setStrokeColor(path,strokeColor(i,paths.length,mode))
  })
}
function animateKanjiVg(svg){
  const token=++strokeOrderAnimationToken,paths=[...svg.querySelectorAll('.dictionary-stroke-path')],mode=strokeAnimationMode();
  resetStrokePaths(paths,mode);
  setStrokeNumberColors(svg,paths,mode);
  const run=i=>{
    if(token!==strokeOrderAnimationToken||i>=paths.length)return;
    const path=paths[i],length=Math.max(1,path.getTotalLength());
    path.style.opacity='1';
    const anim=path.animate(
      [{strokeDashoffset:String(length)},{strokeDashoffset:'0'}],
      {duration:900,easing:'ease-out',fill:'forwards'}
    );
    anim.onfinish=()=>{
      if(token!==strokeOrderAnimationToken)return;
      path.style.strokeDashoffset='0';
      path.style.opacity='1';
      run(i+1)
    }
  };
  run(0)
}
async function loadStrokeOrder(k){
  const canvas=$('#dictionaryStrokeCanvas'),replay=$('#strokeReplay');
  if(!canvas)return;
  const url=kanjiVgUrl(k.character);
  if(!url){canvas.innerHTML='<div class="dictionary-empty">'+esc(t('dictionary.stroke_unavailable'))+'</div>';return}
  try{
    const response=await fetch(url);
    if(!response.ok)throw new Error('KanjiVG HTTP '+response.status);
    const source=await response.text();
    if(!canvas.isConnected)return;
    const doc=new DOMParser().parseFromString(source,'image/svg+xml');
    const svg=doc.documentElement;
    if(svg.nodeName.toLowerCase()!=='svg'||doc.querySelector('parsererror'))throw new Error('Invalid KanjiVG SVG');
    canvas.innerHTML='';
    const adopted=document.importNode(svg,true);
    canvas.appendChild(adopted);
    const paths=prepareKanjiVgSvg(adopted);
    if(!paths.length)throw new Error('No stroke paths');
    replay?.classList.remove('hidden');
    replay?.addEventListener('click',()=>animateKanjiVg(adopted));
    requestAnimationFrame(()=>animateKanjiVg(adopted))
  }catch(err){
    console.warn('KanjiVG load failed:',err);
    if(canvas.isConnected)canvas.innerHTML='<div class="dictionary-empty">'+esc(t('dictionary.stroke_unavailable'))+'</div>'
  }
}
function openKanjiDetail(k,index=DB.kanji.indexOf(k),pushHistory=true){
  if(!k)return;
  const related=DB.vocabulary.filter(v=>matchesKanji(v,k.character)).sort((a,b)=>(a.lesson_order||0)-(b.lesson_order||0)||(a.surface||'').localeCompare(b.surface||'','ja'));
  const on=(k.onyomi_display||k.onyomi||[]).join('、')||'—',kun=(k.kunyomi_display||k.kunyomi||[]).join('、')||'—';
  const relatedHtml=related.length?related.map(dictionaryVocabListItem).join(''):'<div class="dictionary-empty">'+esc(t('dictionary.no_related_vocab'))+'</div>';
  dictDetailContent.innerHTML=
    '<div class="dictionary-kanji-detail">'+
      '<div class="dictionary-kanji-hero">'+esc(k.character)+'</div>'+
      '<div class="dictionary-detail-meaning">'+esc(k.polish||'—')+'</div>'+
      '<div class="dictionary-detail-lesson">'+esc(t('dictionary.lesson',{lesson:k.lesson}))+'</div>'+
      '<div class="dictionary-reading-grid">'+
        '<div><small>'+esc(t('dictionary.on'))+'</small><b>'+esc(on)+'</b>'+privateAudioButton('ON:'+k.character,true)+'</div>'+
        '<div><small>'+esc(t('dictionary.kun'))+'</small><b>'+esc(kun)+'</b>'+privateAudioButton('KUN:'+k.character,true)+'</div>'+
      '</div>'+
      strokeOrderSectionHtml(k)+
      (related.length?'<button class="primary dictionary-practice" type="button" data-dict-practice-kanji="'+Number(index)+'">'+esc(t('dictionary.practice_related'))+' <span>'+esc(t('dictionary.practice_related_count',{count:related.length}))+'</span></button>':'')+
      '<div class="dictionary-related-title">'+esc(t('dictionary.related_vocab'))+' <span>'+related.length+'</span></div>'+
      '<div class="dictionary-list">'+relatedHtml+'</div>'+
    '</div>';
  dictionarySetDetailEntry({type:'kanji',index:Number(index)},pushHistory);
  loadStrokeOrder(k)
}

function renderBracketFurigana(value){
  const source=String(value||'').trim();
  if(!source)return'';
  const re=/([々〆〇一-龯豈-頻]+)\[([^\]]+)\]/g;
  let html='',last=0,m;
  while((m=re.exec(source))){
    html+=esc(source.slice(last,m.index));
    html+='<ruby>'+esc(m[1])+'<rt>'+esc(m[2])+'</rt></ruby>';
    last=re.lastIndex
  }
  html+=esc(source.slice(last));
  return html
}
function dictionaryExampleHtml(v){
  const jp=String(v.example_furigana||v.example_plain||'').trim();
  const plain=String(v.example_plain||jp.replace(/([々〆〇一-龯豈-頻]+)\[([^\]]+)\]/g,'$1')).trim();
  const pl=String(v.example_pl||'').trim();
  if(!jp&&!pl)return'';
  const jpHtml=jp?renderBracketFurigana(jp):'';
  const hasFurigana=jpHtml.includes('<ruby>');
  return '<section class="dictionary-example'+(exampleFuriganaVisible?'':' furigana-hidden')+'">'+
    '<div class="dictionary-example-head">'+
      '<div class="dictionary-related-title">'+esc(t('dictionary.example'))+'</div>'+
      (hasFurigana?'<button type="button" class="dictionary-example-toggle" data-example-furigana-toggle aria-pressed="'+String(!exampleFuriganaVisible)+'">'+esc(t(exampleFuriganaVisible?'dictionary.example_hide_furigana':'dictionary.example_show_furigana'))+'</button>':'')+
    '</div>'+
    '<div class="dictionary-example-card">'+
      (jpHtml?'<div class="dictionary-example-jp" aria-label="'+esc(t('dictionary.example_jp_aria'))+'"><span class="dictionary-example-with-ruby">'+jpHtml+'</span><span class="dictionary-example-plain">'+esc(plain)+'</span></div>':'')+
      (pl?'<div class="dictionary-example-pl" aria-label="'+esc(t('dictionary.example_pl_aria'))+'">'+esc(pl)+'</div>':'')+
    '</div>'+
  '</section>'
}
function openVocabDetail(v,index=DB.vocabulary.indexOf(v),pushHistory=true){
  if(!v)return;
  const readings=(v.accepted_readings?.length?v.accepted_readings:[v.reading]).filter(Boolean).join(' / ')||'—',stats=dictionaryStats(v),status=dictionaryStatus(v),personalBaseline=personalRssBaseline(),rssProfile=wordRssProfile(stats,personalBaseline.mode),rssCategory=rssSpeedCategory(rssProfile,personalBaseline);
  let statsHtml='<div class="dictionary-learning-empty">'+esc(t('dictionary.new_word'))+'</div>';
  const reviews=Math.max(0,Number(stats?.reviews)||0),correct=Math.max(0,Number(stats?.correct)||0);
  const accuracy=reviews?Math.round(correct/reviews*100):0;
  const validTimings=(Array.isArray(stats?.timing_history)?stats.timing_history:[])
    .filter(x=>x?.correct&&(x.quality===undefined||x.quality==='valid'));
  const response=medianMs(validTimings.map(x=>Number(x.response_ms)));
  const recognition=medianMs(validTimings.map(x=>Number.isFinite(x.recognition_ms)?x.recognition_ms:null));
  if(stats){
    statsHtml='<div class="dictionary-progress-grid">'+
      '<div class="dictionary-progress-metric">'+
        '<span>'+esc(t('dictionary.accuracy_label'))+'</span>'+
        '<strong>'+accuracy+'%</strong>'+
        '<div class="dictionary-progress-bar" role="progressbar" aria-label="'+esc(t('dictionary.accuracy_label'))+'" aria-valuemin="0" aria-valuemax="100" aria-valuenow="'+accuracy+'"><span style="width:'+accuracy+'%"></span></div>'+
        '<small>'+esc(t('dictionary.correct_out_of',{correct,reviews}))+'</small></div>'+
      '<div class="dictionary-progress-metric">'+
        '<span>'+esc(t('dictionary.rss_short_label',{mode:personalBaseline.mode==='ime'?'IME':'Romaji'}))+'</span>'+
        '<strong>'+esc(formatTiming(rssProfile.rss_ms))+'</strong>'+
        '<small>'+esc(t('dictionary.your_median_short',{baseline:formatTiming(personalBaseline.median_ms)}))+'</small></div>'+
      '</div>';
    if(validTimings.length)statsHtml+='<div class="dictionary-progress-timing">'+
      '<span>'+esc(t('dictionary.response_short',{response:formatTiming(response)}))+'</span>'+
      '<span>'+esc(t('dictionary.first_input_short',{recognition:formatTiming(recognition)}))+'</span></div>';
  }
  if(rssProfile.eligible){
    statsHtml+='<details class="dictionary-rss-details">'+
      '<summary>'+esc(t('dictionary.rss_more'))+
        (!rssProfile.reliable?'<span class="dictionary-rss-preliminary">'+esc(t('dictionary.rss_preliminary_short'))+'</span>':'')+
      '</summary>'+
      '<div class="dictionary-rss-extra">'+
        '<p>'+esc(t('dictionary.rss_quality_summary',{
          verified:rssProfile.verified_count,sessions:rssProfile.verified_sessions,days:rssProfile.verified_days,
          mad:formatTiming(rssProfile.mad_ms),stability:t('dictionary.rss_stability_'+rssProfile.variability)}))+'</p>'+
        (!rssProfile.reliable?'<p>'+esc(t('dictionary.rss_preliminary_note'))+'</p>':'')+
        (rssProfile.series.length?'<div class="dictionary-rss-chart"><b>'+esc(t('dictionary.rss_chart_title'))+'</b>'+
          '<div class="dictionary-rss-svg">'+rssTrendSvg(rssProfile.series,personalBaseline.median_ms)+'</div>'+
          '<small>'+esc(t('dictionary.rss_chart_note'))+'</small></div>':'')+
      '</div></details>';
  }else{
    statsHtml+='<div class="dictionary-learning-stats">'+esc(t('dictionary.rss_no_data'))+'</div>';
  }
  if(!personalBaseline.ready&&rssProfile.eligible)statsHtml+='<div class="dictionary-learning-stats">'+
    esc(t('dictionary.rss_calibration',{count:personalBaseline.words,required:RSS_BASELINE_MIN_WORDS}))+'</div>';
  const chars=(v.all_kanji||[]).map(ch=>DB.kanji.find(k=>k.character===ch)).filter(Boolean);
  const kanjiLinks=chars.length?'<div class="dictionary-vocab-kanji">'+chars.map(k=>'<button type="button" class="dictionary-kanji-chip" data-dict-type="kanji" data-dict-index="'+DB.kanji.indexOf(k)+'">'+esc(k.character)+'</button>').join('')+'</div>':'';
  dictDetailContent.innerHTML=
    '<div class="dictionary-vocab-detail">'+
      '<div class="dictionary-vocab-hero">'+esc(v.display_surface||v.surface)+'</div>'+
      '<div class="dictionary-detail-reading">'+esc(readings)+'</div>'+
      privateAudioButton(dictionaryVocabId(v))+
      '<div class="dictionary-detail-meaning">'+esc(v.polish||'—')+'</div>'+
      '<div class="dictionary-detail-lesson">'+esc(vocabLessonLabel(v))+'</div>'+
      '<div class="dictionary-detail-status">'+dictionaryVocabBadge(v)+dictionarySpeedBadge(v,personalBaseline,true)+'</div>'+
      kanjiLinks+
      dictionaryExampleHtml(v)+
      '<div class="dictionary-learning-box">'+
        '<div class="dictionary-learning-head"><b>'+esc(t('dictionary.learning'))+'</b></div>'+
        statsHtml+
      '</div>'+
    '</div>';
  dictionarySetDetailEntry({type:'vocab',index:Number(index)},pushHistory)
}
function openDictionaryEntry(type,index,pushHistory=true){
  if(type==='kanji')openKanjiDetail(DB.kanji[Number(index)],Number(index),pushHistory);
  else if(type==='vocab')openVocabDetail(DB.vocabulary[Number(index)],Number(index),pushHistory)
}
function dictionaryBack(){
  const previous=dictionaryHistory.pop();
  if(previous){dictionaryCurrentEntry=null;openDictionaryEntry(previous.type,previous.index,false)}
  else showDictionaryBrowse(true)
}
function dictionaryVocabQuestion(v){
  const noteId=String(v.note_id||v.source_note_id||'').trim(),visible=v.display_surface||v.surface,stableId=dictionaryVocabId(v);
  const answers=[...(v.accepted_readings?.length?v.accepted_readings:[v.reading])].filter(Boolean);
  return{question_id:'DICT:'+stableId,persistent_id:stableId,persistent_surface:v.surface,persistent_note_id:noteId||null,learning_id:stableId,type:'vocabulary',prompt:visible,prompt_html:esc(visible),accepted_answers:[...answers],answer_display:[...answers],meanings:v.polish?[v.polish]:[],target_kanji:[...(v.all_kanji||[])]}
}
function dictionaryPracticeItems(k){
  return DB.vocabulary.filter(v=>matchesKanji(v,k.character)).map(dictionaryVocabQuestion).filter(q=>q.accepted_answers.length)
}
function startDictionaryKanjiPractice(index){
  const k=DB.kanji[Number(index)];if(!k)return;
  const items=dictionaryPracticeItems(k);if(!items.length){alert(t('dictionary.practice_empty'));return}
  dictionaryPracticeKanjiIndex=Number(index);
  dictionary.classList.add('hidden');navPractice.classList.add('active');navDictionary.classList.remove('active');
  beginSession(items,'dictionary')
}
function returnToDictionaryPracticeSource(){
  quiz.classList.add('hidden');finished.classList.add('hidden');setup.classList.add('hidden');reviewBank.classList.add('hidden');
  dictionary.classList.remove('hidden');navPractice.classList.remove('active');navDictionary.classList.add('active');setSidebarNav('dictionary');
  if(Number.isInteger(dictionaryPracticeKanjiIndex))openKanjiDetail(DB.kanji[dictionaryPracticeKanjiIndex],dictionaryPracticeKanjiIndex,false);
  else showDictionaryBrowse()
}
function visiblePracticeSection(){
  for(const el of [setup,reviewBank,quiz,finished])if(el&&!el.classList.contains('hidden'))return el.id;
  return 'setup'
}
function setSidebarNav(which){
  const groups={practice:'#sidePractice',history:'#sideHistory',dictionary:'#sideDictionary'};
  for(const [key,selector] of Object.entries(groups)){
    const button=$(selector);if(!button)continue;
    const active=key===which;button.classList.toggle('active',active);
    if(active)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current')
  }
}
function setMainNav(which){
  const useDictionary=which==='dictionary',useHistory=which==='history';
  navPractice.classList.toggle('active',!useDictionary);
  navDictionary.classList.toggle('active',useDictionary);
  setSidebarNav(which);
  const currentlyPractice=[setup,reviewBank,quiz,finished].some(el=>el&&!el.classList.contains('hidden'));
  if(which!=='practice'&&currentlyPractice)practiceViewBeforeDictionary=visiblePracticeSection();
  for(const el of [setup,reviewBank,quiz,finished])el?.classList.add('hidden');
  dictionary?.classList.add('hidden');$('#history')?.classList.add('hidden');
  if(useDictionary){dictionary.classList.remove('hidden');showDictionaryBrowse(true);renderDictionary()}
  else if(useHistory){$('#history')?.classList.remove('hidden');renderHistoryScreen()}
  else {
    const restore=document.getElementById(practiceViewBeforeDictionary)||setup;
    restore.classList.remove('hidden');
    if(restore===setup){updatePreview();renderRssProgress()}
  }
}
function initDictionary(){
  dictionaryFilterOptions();dictStatusFilter.classList.add('hidden');dictRssSort?.classList.add('hidden');renderDictionary();
  navPractice?.addEventListener('click',()=>setMainNav('practice'));navDictionary?.addEventListener('click',()=>setMainNav('dictionary'));
  $('#sidePractice')?.addEventListener('click',()=>setMainNav('practice'));
  $('#sideDictionary')?.addEventListener('click',()=>setMainNav('dictionary'));
  $('#sideHistory')?.addEventListener('click',()=>setMainNav('history'));
  $('#homeHistoryLink')?.addEventListener('click',()=>setMainNav('history'));
  $('#historyBackToPractice')?.addEventListener('click',()=>setMainNav('practice'));
  $('#sideSettings')?.addEventListener('click',()=>$('#openSettings')?.click());
  dictTabKanji?.addEventListener('click',()=>setDictionaryTab('kanji'));dictTabVocab?.addEventListener('click',()=>setDictionaryTab('vocab'));
  dictRssSort?.addEventListener('change',()=>{dictionaryLimit=120;renderDictionary()});
  dictSearch?.addEventListener('input',()=>{dictionaryLimit=120;renderDictionary()});
  dictLessonFilter?.addEventListener('change',()=>{dictionaryLimit=120;renderDictionary()});
  dictStatusFilter?.addEventListener('change',()=>{dictionaryLimit=120;renderDictionary()});
  dictMore?.addEventListener('click',()=>{dictionaryLimit+=120;renderDictionary()});
  $('#dictBack')?.addEventListener('click',dictionaryBack);
  dictionary?.addEventListener('click',e=>{
    const practice=e.target.closest('[data-dict-practice-kanji]');if(practice){startDictionaryKanjiPractice(practice.dataset.dictPracticeKanji);return}
    const button=e.target.closest('[data-dict-type][data-dict-index]');if(button)openDictionaryEntry(button.dataset.dictType,button.dataset.dictIndex)
  })
}
initDictionary();

function persistentQuestionId(q){return q?.persistent_id||q?.question_id||`${q?.type||'q'}:${q?.prompt||''}`}
function snapshotQuestion(q){return{id:persistentQuestionId(q),type:q.type,persistent_surface:q.persistent_surface||null,persistent_note_id:q.persistent_note_id||null,disambiguation:q.disambiguation||'',prompt:q.prompt,prompt_html:q.prompt_html||esc(q.prompt),target_kanji:[...(q.target_kanji||[])],accepted_answers:[...(q.accepted_answers||[])],answer_display:[...(q.answer_display||[])],meanings:[...(q.meanings||[])]}}
function resolveMistakeQuestion(rec){
  if(!rec||!rec.id)return null;
  if(rec.type==='onyomi'||rec.type==='kunyomi'){
    const k=DB.kanji.find(x=>x.character===rec.prompt);if(!k)return null;
    const isOn=rec.type==='onyomi',answers=isOn?k.onyomi_accepted:k.kunyomi_accepted,display=isOn?(k.onyomi_display||k.onyomi):(k.kunyomi_display||k.kunyomi);
    if(!answers?.length)return null;
    return{question_id:rec.id,persistent_id:rec.id,type:rec.type,prompt:k.character,prompt_html:esc(k.character),accepted_answers:[...answers],answer_display:[...(display||answers)],meanings:k.polish?[k.polish]:[],target_kanji:[k.character]}
  }
  if(rec.type==='vocabulary'){
    const noteId=rec.persistent_note_id||(String(rec.id).startsWith('VOCAB_NOTE:')?String(rec.id).slice(11):null);
    const surface=rec.persistent_surface||(String(rec.id).startsWith('VOCAB:')?String(rec.id).slice(6):null);
    const matches=noteId?DB.vocabulary.filter(v=>String(v.note_id||v.source_note_id||'')===String(noteId)):DB.vocabulary.filter(v=>v.surface===surface);
    if(!matches.length)return null;
    const rows=matches.filter(vocabularyEnabled);
    if(!rows.length)return {excluded:true};
    const accepted=[],display=[],meanings=[],targets=new Set(rec.target_kanji||[]);
    for(const v of rows){for(const a of (v.accepted_readings?.length?v.accepted_readings:[v.reading])){if(a&&!accepted.includes(a))accepted.push(a);if(a&&!display.includes(a))display.push(a)}if(v.polish&&!meanings.includes(v.polish))meanings.push(v.polish);if(!targets.size)for(const k of (v.all_kanji||[]))targets.add(k)}
    if(!accepted.length)return null;
    const first=rows[0],visible=first.display_surface||first.surface,known=furiganaMode()==='chapter'?(furiganaKnownSet()||targets):targets,rendered=renderVocab(first,targets,known);
    return{question_id:rec.id,persistent_id:rec.id,learning_id:dictionaryVocabId(first),persistent_surface:first.surface,persistent_note_id:noteId||null,disambiguation:rec.disambiguation||'',type:'vocabulary',prompt:visible,prompt_html:rendered.unsafe?(rec.prompt_html||esc(visible)):rendered.html,accepted_answers:accepted,answer_display:display,meanings,target_kanji:[...targets]}
  }
  return null
}
function resolvedMistakeEntries(){
  const out=[];let changed=false;
  for(const [id,rec] of mistakeBank){const q=resolveMistakeQuestion(rec);if(q?.excluded)continue;if(!q){mistakeBank.delete(id);changed=true;continue}out.push({record:rec,question:q})}
  if(changed)saveMistakeBank();
  return out.sort((a,b)=>(b.record.wrong_count||0)-(a.record.wrong_count||0)||(b.record.last_wrong_at||0)-(a.record.last_wrong_at||0))
}
function recordPersistentWrong(q){
  const id=persistentQuestionId(q),prev=mistakeBank.get(id)||{},snap=snapshotQuestion(q);
  sessionWrongIds.add(id);
  mistakeBank.set(id,{...prev,...snap,wrong_count:(prev.wrong_count||0)+1,correct_streak:0,last_wrong_at:Date.now()});
  saveMistakeBank();refreshReviewUI()
}
function recordPersistentCorrect(q){
  const id=persistentQuestionId(q),prev=mistakeBank.get(id);if(!prev)return;
  if(sessionWrongIds.has(id)||sessionCreditedIds.has(id))return;
  sessionCreditedIds.add(id);
  const next=(prev.correct_streak||0)+1;
  if(next>=2)mistakeBank.delete(id);else mistakeBank.set(id,{...prev,correct_streak:next,last_correct_at:Date.now()});
  saveMistakeBank();refreshReviewUI()
}
function renderReviewList(entries){
  if(!reviewBankList)return;reviewBankList.innerHTML='';
  for(const {record,question:q} of entries){const item=document.createElement('div');item.className='review-item';item.innerHTML=`<div class="review-item-main"><div class="review-item-head"><div class="review-item-prompt">${q.prompt_html||esc(q.prompt)}</div><span class="review-type">${esc(typeName(q.type))}</span></div><div class="review-answer">${esc(t('review.answer',{answer:answerText(q)}))}</div>${rawMeaning(q)?`<div class="review-meaning">${esc(rawMeaning(q))}</div>`:''}</div><div class="review-meta">${esc(t('review.item_meta',{wrong:record.wrong_count||0,streak:record.correct_streak||0}))}</div>`;reviewBankList.appendChild(item)}
}
function refreshReviewUI(){
  const entries=resolvedMistakeEntries(),count=entries.length,label=t('review.count',{count});
  reviewCard?.classList.toggle('hidden',count===0);if(reviewCardCount)reviewCardCount.textContent=label;if(reviewBankCount)reviewBankCount.textContent=label;
  renderReviewList(entries);return entries
}
function reviewQuestions(){return resolvedMistakeEntries().map(x=>({...x.question}))}

function learningReviewTotal(){return Object.values(learningStats).reduce((sum,s)=>sum+Math.max(0,Number(s?.reviews)||0),0)}
function renderDataBackupSummary(){const el=$('#dataBackupSummary');if(!el)return;el.textContent=t('settings.data_summary',{items:Object.keys(learningStats).length,reviews:learningReviewTotal(),mistakes:mistakeBank.size})}
function setDataBackupStatus(key){const el=$('#dataBackupStatus');if(!el)return;if(!key){el.classList.add('hidden');el.textContent='';return}el.textContent=t(key);el.classList.remove('hidden')}
function backupPayload(){return{format:'wsjj-kanji-pro-backup',schema_version:1,app_version:'3.47',exported_at:new Date().toISOString(),data:{learning_stats:learningStats,mistake_bank:Object.fromEntries(mistakeBank),settings:{theme:savedAppTheme(),font:savedFontProfile(),answer_mode:savedAnswerMode(),stroke_animation_mode:savedStrokeAnimationMode(),example_furigana_visible:exampleFuriganaVisible,show_vocab_timer:savedVocabTimerVisible(),auto_audio_after_answer:savedAutoAudio(),session_prefs:loadSessionPrefs()}}}}
function exportLearningData(){const json=JSON.stringify(backupPayload(),null,2),blob=new Blob([json],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a'),date=new Date().toISOString().slice(0,10);a.href=url;a.download=`wsjj-kanji-pro-backup-${date}.json`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);setDataBackupStatus('settings.export_done')}
async function importLearningData(file){
  if(!file)return;if(file.size>10*1024*1024){setDataBackupStatus('settings.import_invalid');return}
  try{
    const parsed=JSON.parse(await file.text());
    if(parsed?.format!=='wsjj-kanji-pro-backup'||parsed?.schema_version!==1||!parsed.data)throw new Error('format');
    const nextLearning=canonicalizeVocabularyLearning(cleanRecordObject(parsed.data.learning_stats),DB.vocabulary).learning,nextMistakes=cleanRecordObject(parsed.data.mistake_bank);
    if(firebaseSync?.hasJournal()){
      setDataBackupStatus('settings.import_blocked_firebase');
      return
    }
    if(!confirm(t('settings.import_confirm')))return;
    await storageWriteQueue;
    learningStats=nextLearning;mistakeBank=new Map(Object.entries(nextMistakes));
    try{
      localStorage.setItem(LEARNING_STATS_KEY,JSON.stringify(learningStats));
      localStorage.setItem(MISTAKE_BANK_KEY,JSON.stringify(Object.fromEntries(mistakeBank)));
      const settings=parsed.data.settings||{};
      if(settings.theme==='shiba'||settings.theme==='classic')localStorage.setItem(APP_THEME_KEY,settings.theme);
      if(typeof settings.font==='string')localStorage.setItem(FONT_STORAGE_KEY,settings.font);
      if(settings.answer_mode==='one'||settings.answer_mode==='two')localStorage.setItem(ANSWER_MODE_STORAGE_KEY,settings.answer_mode);
      if(settings.stroke_animation_mode==='spectrum'||settings.stroke_animation_mode==='contrast')localStorage.setItem(STROKE_ANIMATION_MODE_KEY,settings.stroke_animation_mode);
      if(typeof settings.example_furigana_visible==='boolean')localStorage.setItem(EXAMPLE_FURIGANA_STORAGE_KEY,settings.example_furigana_visible?'visible':'hidden');
      if(typeof settings.show_vocab_timer==='boolean')localStorage.setItem(VOCAB_TIMER_VISIBLE_KEY,settings.show_vocab_timer?'visible':'hidden');
      if(typeof settings.auto_audio_after_answer==='boolean')localStorage.setItem(AUTO_AUDIO_KEY,settings.auto_audio_after_answer?'enabled':'disabled');
      if(settings.session_prefs&&typeof settings.session_prefs==='object'&&!Array.isArray(settings.session_prefs))localStorage.setItem(SESSION_PREFS_KEY,JSON.stringify(settings.session_prefs));
    }catch{}
    if(appDb)await Promise.all([idbReplaceStore('learning_stats',learningRowsFromObject(learningStats)),idbReplaceStore('mistakes',mistakeRowsFromObject(Object.fromEntries(mistakeBank))),idbPut('meta',{key:'last_import',imported_at:Date.now()})]);
    setDataBackupStatus('settings.import_done');setTimeout(()=>window.location.reload(),350)
  }catch(err){console.warn('Backup import failed:',err);setDataBackupStatus('settings.import_invalid')}
}
function initDataBackupSettings(){
  const exportBtn=$('#exportData'),importBtn=$('#importData'),fileInput=$('#importDataFile');
  exportBtn?.addEventListener('click',()=>{renderDataBackupSummary();exportLearningData()});
  importBtn?.addEventListener('click',()=>{setDataBackupStatus(null);fileInput?.click()});
  fileInput?.addEventListener('change',async()=>{const file=fileInput.files?.[0];fileInput.value='';await importLearningData(file)});
  $('#openSettings')?.addEventListener('click',()=>{renderDataBackupSummary();setDataBackupStatus(null)});
  renderDataBackupSummary()
}

const SESSION_PREFS_KEY='wsjj-kanji-pro:session-prefs';
function loadSessionPrefs(){try{const x=JSON.parse(localStorage.getItem(SESSION_PREFS_KEY)||'{}');return x&&typeof x==='object'?x:{}}catch{return{}}}
let sessionPrefs=loadSessionPrefs();
function collectSessionPrefs(){return{
  lessons:[...document.querySelectorAll('#lessonGrid input:checked')].map(x=>x.value),
  modes:[...document.querySelectorAll('.mode input:checked')].map(x=>x.value),
  sessionFocus:sessionFocus(),
  includeExtraVocab:extraVocabSwitch.checked,
  vocabLimitMode:document.querySelector('input[name="vocabLimitMode"]:checked')?.value||'all',
  vocabLimit:Math.max(1,parseInt(vocabLimit?.value,10)||40)
}}
function saveSessionPrefs(){sessionPrefs=collectSessionPrefs();try{localStorage.setItem(SESSION_PREFS_KEY,JSON.stringify(sessionPrefs))}catch{}}
function restoreSessionControls(){
  extraVocabSwitch.checked=sessionPrefs.includeExtraVocab===true;
  const focus=sessionPrefs.sessionFocus==='slow'?'slow':'normal';const focusRadio=document.querySelector('input[name="sessionFocus"][value="'+focus+'"]');if(focusRadio)focusRadio.checked=true;if(Array.isArray(sessionPrefs.modes)){const allowed=new Set(['onyomi','kunyomi','vocabulary']);const saved=sessionPrefs.modes.filter(x=>allowed.has(x));document.querySelectorAll('.mode input').forEach(x=>x.checked=saved.includes(x.value))}const limitMode=sessionPrefs.vocabLimitMode==='limit'?'limit':sessionPrefs.vocabLimitMode==='all'?'all':null;if(limitMode){const radio=document.querySelector(`input[name="vocabLimitMode"][value="${limitMode}"]`);if(radio)radio.checked=true}if(Number.isFinite(Number(sessionPrefs.vocabLimit))&&Number(sessionPrefs.vocabLimit)>0)vocabLimit.value=String(Math.floor(Number(sessionPrefs.vocabLimit)));vocabLimit.disabled=document.querySelector('input[name="vocabLimitMode"]:checked')?.value!=='limit'}
let furiganaChapterManual=false;
function selectedLessons(){return[...document.querySelectorAll('#lessonGrid input:checked')].map(x=>lessonMap.get(x.value)).filter(Boolean).sort((a,b)=>a.lesson_order-b.lesson_order)}
function sessionFocus(){const selected=document.querySelector('input[name="sessionFocus"]:checked');return selected?.value==='slow'&&!selected.disabled?'slow':'normal'}
function selectedModes(){return[...document.querySelectorAll('.mode input:checked')].map(x=>x.value)}function selectedKanji(){return new Set([...document.querySelectorAll('#kanjiGroups input:checked')].map(x=>x.value))}function vocabMaxOrder(){const ls=selectedLessons();return ls.length?Math.max(...ls.map(x=>x.lesson_order)):0}
function furiganaMode(){return document.querySelector('input[name="furiganaMode"]:checked')?.value||'selected'}
function normalizeLessonKey(raw){let x=String(raw||'').trim().toLowerCase().replace(/doki(?:\s*doki)?/g,'').replace(/\s+/g,'').replace(/[._/]/g,'-');if(lessonMap.has(x))return x;if(/^\d+$/.test(x)){const n=Number(x),hits=DB.quiz_lessons.filter(l=>Number(l.chapter)===n);if(hits.length===1)return hits[0].lesson}return null}
function furiganaLesson(){return lessonMap.get(furiganaLessonSelect.value)||null}
function latestSelectedKanjiLesson(){
  const items=[...selectedKanji()].map(k=>kanjiLessonMap.get(k)).filter(Boolean);
  return items.length?items.sort((a,b)=>a.lesson_order-b.lesson_order).at(-1):null;
}
function setDefaultFuriganaChapter(force=false){
  if(!force&&furiganaChapterManual)return;
  const l=latestSelectedKanjiLesson() || selectedLessons().at(-1) || DB.quiz_lessons[0];
  if(!l)return;
  furiganaLessonSelect.value=l.lesson;
}
function furiganaKnownSet(){if(furiganaMode()==='selected')return selectedKanji();const l=furiganaLesson();if(!l)return null;return new Set(DB.kanji.filter(k=>(k.lesson_order||Infinity)<=l.lesson_order).map(k=>k.character))}
function furiganaLabel(){if(furiganaMode()==='selected')return t('furigana.label_selected');const l=furiganaLesson();return l?t('furigana.label_chapter',{lesson:l.lesson}):t('furigana.label_invalid')}
function syncFuriganaControls(){const chapter=furiganaMode()==='chapter';furiganaChapterControls.classList.toggle('hidden',!chapter);if(chapter){furiganaChapterManual=false;setDefaultFuriganaChapter(true)}furiganaHelp.textContent=t(chapter?'furigana.help_chapter':'furigana.help_selected');updatePreview()}
function populateFuriganaLessons(){furiganaLessonSelect.innerHTML='';for(const l of DB.quiz_lessons){const o=document.createElement('option');o.value=l.lesson;o.textContent=t('common.doki_lesson',{lesson:l.lesson});furiganaLessonSelect.appendChild(o)}setDefaultFuriganaChapter(true)}
function lessonsGroupedByBook(){const groups=new Map();for(const l of DB.quiz_lessons){if(!groups.has(l.book))groups.set(l.book,[]);groups.get(l.book).push(l)}return[...groups.entries()].sort((a,b)=>Number(a[0])-Number(b[0]))}
function syncChapterToggle(){const btn=$('#lessonToggle'),inputs=[...document.querySelectorAll('#lessonGrid input')];if(!btn)return;const all=inputs.length>0&&inputs.every(x=>x.checked);btn.textContent=t(all?'actions.clear':'actions.select_all');btn.disabled=!inputs.length}
function syncKanjiToggle(){const btn=$('#kanjiToggle'),inputs=[...document.querySelectorAll('#kanjiGroups input')];if(!btn)return;const all=inputs.length>0&&inputs.every(x=>x.checked);btn.textContent=t(all?'actions.clear':'actions.select_all');btn.disabled=!inputs.length}
function syncBookStatuses(){document.querySelectorAll('.book-folder').forEach(folder=>{const inputs=[...folder.querySelectorAll('.lesson-chip input')],chosen=inputs.filter(x=>x.checked).length,total=inputs.length,status=folder.querySelector('.book-status'),toggle=folder.querySelector('.book-toggle'),all=total>0&&chosen===total;if(status)status.textContent=t('setup.book_status',{selected:chosen,total});if(toggle)toggle.textContent=t(all?'actions.clear':'actions.whole_book');folder.classList.toggle('has-selection',chosen>0);folder.classList.toggle('all-selected',all)});syncChapterToggle()}
function setBookLessons(book,value){document.querySelectorAll(`#lessonGrid input[data-book="${book}"]`).forEach(x=>x.checked=value);renderKanjiGroups(true);syncBookStatuses();saveSessionPrefs()}
function renderLessonGrid(){lessonGrid.innerHTML='';const firstLesson=DB.quiz_lessons[0]?.lesson;const hasSavedLessons=Array.isArray(sessionPrefs.lessons);const validSaved=new Set((sessionPrefs.lessons||[]).filter(x=>lessonMap.has(x)));const useSaved=hasSavedLessons&&((sessionPrefs.lessons||[]).length===0||validSaved.size>0);for(const [book,lessons] of lessonsGroupedByBook()){const folder=document.createElement('details');folder.className='book-folder';folder.dataset.book=book;const summary=document.createElement('summary');const title=document.createElement('span');title.className='book-title';title.textContent=t('common.doki',{book});const status=document.createElement('span');status.className='book-status';const toggleBtn=document.createElement('button');toggleBtn.type='button';toggleBtn.className='mini-btn book-toggle';toggleBtn.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();const inputs=[...folder.querySelectorAll('.lesson-chip input')],all=inputs.length>0&&inputs.every(x=>x.checked);setBookLessons(book,!all)});summary.append(title,status,toggleBtn);const body=document.createElement('div');body.className='book-folder-body';const grid=document.createElement('div');grid.className='lesson-grid';for(const l of lessons){const lab=document.createElement('label');lab.className='lesson-chip';const inp=document.createElement('input');inp.type='checkbox';inp.value=l.lesson;inp.dataset.book=String(book);inp.checked=useSaved?validSaved.has(l.lesson):l.lesson===firstLesson;const span=document.createElement('span');span.textContent=t('common.lesson',{chapter:l.chapter});inp.addEventListener('change',()=>{renderKanjiGroups(true);syncBookStatuses();saveSessionPrefs()});lab.append(inp,span);grid.appendChild(lab)}body.append(grid);folder.append(summary,body);lessonGrid.appendChild(folder)}syncBookStatuses()}
function renderKanjiGroups(preserve=true){const old=preserve?selectedKanji():new Set();const oldVisible=new Set([...document.querySelectorAll('#kanjiGroups input')].map(x=>x.value));kanjiGroups.innerHTML='';for(const l of selectedLessons()){const block=document.createElement('div');const title=document.createElement('div');title.className='kanji-group-title';title.textContent=t('setup.kanji_group',{book:l.book,chapter:l.chapter});const grid=document.createElement('div');grid.className='kanji-grid';for(const k of l.target_kanji){const lab=document.createElement('label');lab.className='kanji-chip';const inp=document.createElement('input');inp.type='checkbox';inp.value=k;inp.checked=oldVisible.has(k)?old.has(k):true;const span=document.createElement('span');span.textContent=k;inp.addEventListener('change',()=>{syncKanjiToggle();setDefaultFuriganaChapter();updatePreview()});lab.append(inp,span);grid.appendChild(lab)}block.append(title,grid);kanjiGroups.appendChild(block)}syncKanjiToggle();setDefaultFuriganaChapter();updatePreview()}
function setLessons(v){document.querySelectorAll('#lessonGrid input').forEach(x=>x.checked=v);renderKanjiGroups(false);syncBookStatuses();saveSessionPrefs()}function setAllKanji(v){document.querySelectorAll('#kanjiGroups input').forEach(x=>x.checked=v);syncKanjiToggle();setDefaultFuriganaChapter();updatePreview()}function toggleLessons(){const inputs=[...document.querySelectorAll('#lessonGrid input')],all=inputs.length>0&&inputs.every(x=>x.checked);setLessons(!all)}function toggleKanji(){const inputs=[...document.querySelectorAll('#kanjiGroups input')],all=inputs.length>0&&inputs.every(x=>x.checked);setAllKanji(!all)}
function renderVocab(v,targets,known){let html=esc(v.pattern_prefix||''),unsafe=false;for(const seg of (v.furigana_segments||[])){if(!seg.reading){html+=esc(seg.text);continue}const chars=seg.kanji||[];const show=chars.some(k=>!known.has(k));if(show&&chars.some(k=>targets.has(k)))unsafe=true;html+=show?`<ruby>${esc(seg.text)}<rt>${esc(seg.reading)}</rt></ruby>`:esc(seg.text)}html+=esc(v.pattern_suffix||'');return{html,unsafe}}
function buildVocabPool(){const targets=selectedKanji(),order=vocabMaxOrder(),known=furiganaKnownSet();if(!targets.size||!order||!known)return[];const grouped=new Map();for(const v of DB.vocabulary){
  if(!vocabularyEnabled(v)||(v.lesson_order||0)>order)continue;
  const matched=vocabularyKanji(v);
  if(!matched.some(k=>targets.has(k)))continue;
  const r=renderVocab(v,targets,known);if(r.unsafe)continue;const visibleSurface=v.display_surface||v.surface,noteId=String(v.note_id||v.source_note_id||'').trim(),key=(noteId||v.surface)+'\u0000'+visibleSurface+'\u0000'+r.html;let q=grouped.get(key);if(!q){const stableId=noteId?`VOCAB_NOTE:${noteId}`:`VOCAB:${v.surface}|${[...(v.accepted_readings?.length?v.accepted_readings:[v.reading])].map(hira).filter(Boolean).sort().join('/')}`;q={extra:extraTargets.has(v),question_id:`VOCAB:${key}`,persistent_id:stableId,persistent_surface:v.surface,persistent_note_id:noteId||null,learning_id:stableId,type:'vocabulary',prompt:visibleSurface,prompt_html:r.html,accepted_answers:[],answer_display:[],meanings:[],target_kanji:[]};grouped.set(key,q)}for(const a of (v.accepted_readings?.length?v.accepted_readings:[v.reading]))if(a&&!q.accepted_answers.includes(a))q.accepted_answers.push(a);for(const a of (v.accepted_readings?.length?v.accepted_readings:[v.reading]))if(a&&!q.answer_display.includes(a))q.answer_display.push(a);if(v.polish&&!q.meanings.includes(v.polish))q.meanings.push(v.polish);for(const k of matched)if(targets.has(k)&&!q.target_kanji.includes(k))q.target_kanji.push(k)}const out=[...grouped.values()],byPrompt=new Map();for(const q of out){const sig=[...q.accepted_answers].map(hira).filter(Boolean).sort().join('/');if(!byPrompt.has(q.prompt))byPrompt.set(q.prompt,new Set());byPrompt.get(q.prompt).add(sig)}for(const q of out){if((byPrompt.get(q.prompt)?.size||0)>1)q.disambiguation=q.meanings.join(' · ')}return out}
function buildReadingPools(){const targets=selectedKanji();const on=[],kun=[];for(const k of DB.kanji){if(!targets.has(k.character))continue;if(k.onyomi_accepted?.length)on.push({question_id:`ON:${k.character}`,persistent_id:`ON:${k.character}`,type:'onyomi',prompt:k.character,prompt_html:esc(k.character),accepted_answers:k.onyomi_accepted,answer_display:k.onyomi_display||k.onyomi,meanings:k.polish?[k.polish]:[],target_kanji:[k.character]});if(k.kunyomi_accepted?.length)kun.push({question_id:`KUN:${k.character}`,persistent_id:`KUN:${k.character}`,type:'kunyomi',prompt:k.character,prompt_html:esc(k.character),accepted_answers:k.kunyomi_accepted,answer_display:k.kunyomi_display||k.kunyomi,meanings:k.polish?[k.polish]:[],target_kanji:[k.character]})}return{on,kun}}
function desiredVocabCount(poolLen){const mode=document.querySelector('input[name="vocabLimitMode"]:checked')?.value||'all';if(mode==='all')return poolLen;const n=Math.max(1,parseInt(vocabLimit.value,10)||1);return Math.min(n,poolLen)}
function slowVocabSelection(items=buildVocabPool(),baseline=personalRssBaseline()){
  if(!baseline.slow_ready||!Number.isFinite(baseline.slow_cutoff_ms))return {items:[],source:'locked',measured:0};
  return selectedSlowWords(items.map(item=>({item,profile:wordRssProfile(learningStatsFor(item),baseline.mode)})),baseline.slow_cutoff_ms)
}
function slowVocabPool(items=buildVocabPool()){return slowVocabSelection(items).items}
function poolCounts(v=buildVocabPool()){const r=buildReadingPools();return{on:r.on.length,kun:r.kun.length,v:v.length,vChosen:desiredVocabCount(v.length),vUnpracticed:v.filter(q=>Math.max(0,Number(learningStatsFor(q)?.reviews)||0)===0).length}}
function unpracticedVocabLabel(count){const few=count===1||(count%10>=2&&count%10<=4&&(count%100<12||count%100>14));return t(few?'vocab.preview_unpracticed_few':'vocab.preview_unpracticed_many',{count})}
function updateSlowFocusAvailability(){
  const baseline=personalRssBaseline();
  const slowRadio=document.querySelector('input[name="sessionFocus"][value="slow"]');
  if(slowRadio){
    slowRadio.disabled=!baseline.slow_ready;
    slowRadio.parentElement?.classList.toggle('session-focus-locked',!baseline.slow_ready);
    if(!baseline.slow_ready&&slowRadio.checked){
      slowRadio.checked=false;
      const normal=document.querySelector('input[name="sessionFocus"][value="normal"]');
      if(normal)normal.checked=true;
    }
  }
  const progress=$('#slowUnlockProgress');
  if(progress){
    progress.textContent=baseline.slow_ready?t('setup.slow_unlocked',{words:baseline.slow_words}):
      t('setup.slow_locked_progress',{words:Math.min(baseline.slow_words,SLOW_PRACTICE_MIN_WORDS),
        minWords:SLOW_PRACTICE_MIN_WORDS,sessions:Math.min(baseline.slow_sessions,SLOW_PRACTICE_MIN_SESSIONS),
        minSessions:SLOW_PRACTICE_MIN_SESSIONS,days:Math.min(baseline.slow_days,SLOW_PRACTICE_MIN_DAYS),
        minDays:SLOW_PRACTICE_MIN_DAYS});
  }
  return baseline;
}
function updatePreview(){
  const baseline=updateSlowFocusAvailability();
  const pool=buildVocabPool();
  const slowSelection=sessionFocus()==='slow'?slowVocabSelection(pool,baseline):null;
  const extras=(slowSelection?.items??pool).filter(q=>q.extra).length;
  const showExtras=extraVocabSwitch.checked&&(slowSelection||selectedModes().includes('vocabulary'));
  extraVocabCount.textContent=showExtras?'+'+extras:'';
  const focusNote=$('#sessionFocusNote');if(focusNote)focusNote.textContent=t(sessionFocus()==='slow'?'setup.session_focus_note_slow':'setup.session_focus_note_normal');const ls=selectedLessons(),ks=selectedKanji(),m=selectedModes();if(kanjiSelectionSummary)kanjiSelectionSummary.textContent=t('setup.kanji_selected',{count:ks.size});if(sessionFocus()==='slow'){const slow=slowSelection;sessionPreview.textContent=!baseline.slow_ready?t('setup.slow_needs_baseline',{count:baseline.slow_words,required:SLOW_PRACTICE_MIN_WORDS,sessions:baseline.slow_sessions,days:baseline.slow_days}):!slow.items.length?t('setup.slow_no_selected',{measured:slow.measured,required:4}):t(slow.source==='local'?'setup.slow_preview_local':'setup.slow_preview',{count:Math.min(slow.items.length,desiredVocabCount(slow.items.length)),total:slow.items.length});return}if(kanjiSelectionSummary)kanjiSelectionSummary.textContent=t('setup.kanji_selected',{count:ks.size});const c=poolCounts(pool);const pieces=[];if(m.includes('onyomi'))pieces.push(t('vocab.preview_on',{count:c.on}));if(m.includes('kunyomi'))pieces.push(t('vocab.preview_kun',{count:c.kun}));if(m.includes('vocabulary')){const label=c.vChosen===c.v?t('vocab.preview_vocab_all',{count:c.v}):t('vocab.preview_vocab_limited',{chosen:c.vChosen,total:c.v});pieces.push(label+' '+unpracticedVocabLabel(c.vUnpracticed))}sessionPreview.textContent=ls.length?t('vocab.preview',{lessons:ls.length,kanji:ks.size,session:pieces.join(' · ')||t('vocab.preview_no_mode')}):t('vocab.preview_no_lessons')}
function beginSession(items,kind='normal'){clearVocabTimer();sessionKind=kind;queue=shuffle(items.map(x=>({...x})));sessionVocabTiming=[];sessionRssBaseline=personalRssBaseline();sessionRssId=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);stats={correct:0,wrong:0,attempts:0,initial:queue.length};mistakeLog=new Map();sessionWrongIds=new Set();sessionCreditedIds=new Set();sessionLearningRecordedIds=new Set();if(!finished.classList.contains('hidden'))quizFocus.prepareRestart?.($('#again'));releaseHiddenAnswerFocus();setup.classList.add('hidden');reviewBank.classList.add('hidden');finished.classList.add('hidden');dictionary?.classList.add('hidden');quiz.classList.remove('hidden');$('#quit').textContent=t(kind==='review'?'review.quiz_back':kind==='dictionary'?'dictionary.back':'quiz.back');showQuestion();restoreQuizFocusAfterStart()}
function showSetupScreen(){clearVocabTimer();hideAnswerNotice();quiz.classList.add('hidden');finished.classList.add('hidden');reviewBank.classList.add('hidden');$('#history')?.classList.add('hidden');setup.classList.remove('hidden');setSidebarNav('practice');refreshReviewUI();updatePreview();renderRssProgress()}
function showReviewBank(){hideAnswerNotice();const entries=refreshReviewUI();if(!entries.length){showSetupScreen();return}setup.classList.add('hidden');quiz.classList.add('hidden');finished.classList.add('hidden');reviewBank.classList.remove('hidden')}
function startReview(){hideAnswerNotice();const items=reviewQuestions();if(!items.length){showSetupScreen();return}beginSession(items,'review')}
function restartSession(){if(sessionKind==='slow'){start();return}if(sessionKind==='review'){if(reviewQuestions().length)startReview();else showSetupScreen()}else if(sessionKind==='dictionary'&&Number.isInteger(dictionaryPracticeKanjiIndex)){startDictionaryKanjiPractice(dictionaryPracticeKanjiIndex)}else start()}
function finishBack(){if(sessionKind==='review'&&reviewQuestions().length)showReviewBank();else if(sessionKind==='dictionary')returnToDictionaryPracticeSource();else showSetupScreen()}
function buildQueue(){const modes=selectedModes(),r=buildReadingPools();let v=buildVocabPool().slice(),q=[];if(document.querySelector('input[name="vocabLimitMode"]:checked')?.value==='limit')v=weightedVocabSample(v,desiredVocabCount(v.length));if(modes.includes('onyomi'))q.push(...r.on);if(modes.includes('kunyomi'))q.push(...r.kun);if(modes.includes('vocabulary'))q.push(...v);return shuffle(q.map(x=>({...x})))}
// iPadOS Safari can scroll the whole page away from a focused text field,
// particularly when a hardware keyboard is attached and the value changes.
// Restore the *field's* visibility only after an unexpected browser scroll;
// do not pin the screen continuously or interfere with manual scrolling.
// Centralized focus controller; quiz lifecycle and behavior stay unchanged.
const quizFocus=createQuizFocusController({input,quiz,getCurrent:()=>current,isChecked:()=>checked});
const {focusAnswerField,releaseHiddenAnswerFocus,keepAnswerVisible,restoreQuizFocusAfterStart}=quizFocus;
function showQuestion(){pendingAudioAdvance=false;const skipButton=$('#skipQuestion');if(skipButton){skipButton.classList.remove('hidden');skipButton.disabled=false}submit.disabled=false;input.readOnly=false;clearVocabTimer();if(!queue.length){showFinish();return}current=queue.shift();checked=false;input.value='';input.disabled=false;submit.textContent=t('quiz.check');typeEl.textContent=typeName(current.type);progressEl.textContent=t('quiz.progress',{count:queue.length+1});promptEl.classList.toggle('vocab',current.type==='vocabulary');promptEl.innerHTML=current.prompt_html||esc(current.prompt);const hint=current.type==='vocabulary'?String(current.disambiguation||'').trim():'';promptHint.textContent=hint;promptHint.classList.toggle('hidden',!hint);feedback.className='feedback empty';feedback.innerHTML='';updateStats();focusAnswerField();startVocabTimer();$('#playQuizAudio')?.classList.add('hidden');const audioId=questionAudioId(current);if(audioId&&privateAudio.has(audioId))void privateAudio.prepare(audioId).catch(err=>console.warn('Audio preload failed:',err))}function compareReading(s){return normalizeAnswer(s,inputMode())}function accepted(q){return acceptedAnswers(q,inputMode())}
function recordMistake(q,userAnswer){const key=q.question_id||`${q.type}:${q.prompt}`;let item=mistakeLog.get(key);if(!item){item={type:typeName(q.type),prompt_html:q.prompt_html||esc(q.prompt),correct:answerText(q),meaning:rawMeaning(q),answers:[]};mistakeLog.set(key,item)}const a=String(userAnswer||'').trim();if(a&&!item.answers.includes(a))item.answers.push(a)}
function hideAnswerNotice(){if(!answerNotice)return;answerNotice.classList.add('hidden');answerNotice.classList.remove('good','bad');answerNotice.textContent=''}
function showWrongNotice(wrong,correct){if(!answerNotice)return;answerNotice.classList.remove('good');answerNotice.classList.add('bad');answerNotice.textContent=t('quiz.wrong_compact',{wrong,correct});answerNotice.classList.remove('hidden')}
function showCorrectNotice(meaning){if(!answerNotice||!meaning)return;answerNotice.classList.remove('bad');answerNotice.classList.add('good');answerNotice.textContent=t('quiz.correct_compact',{meaning});answerNotice.classList.remove('hidden')}
function renderMistakeSummary(){const details=$('#mistakesDetails'),list=$('#mistakesList'),count=$('#mistakesCount');if(!details||!list||!count)return;list.innerHTML='';details.open=false;if(!mistakeLog.size){details.classList.add('hidden');count.textContent='0';return}details.classList.remove('hidden');count.textContent=String(mistakeLog.size);for(const item of mistakeLog.values()){const el=document.createElement('div');el.className='mistake-item';const yours=item.answers.map(esc).join(' · ');el.innerHTML=`<div class="mistake-head"><div class="mistake-prompt">${item.prompt_html}</div><div class="mistake-type">${esc(item.type)}</div></div><div class="mistake-answer">${esc(t('finish.mistake_correct',{answer:item.correct}))}</div>${yours?`<div class="mistake-yours">${esc(t('finish.mistake_yours',{answer:yours}))}</div>`:''}${item.meaning?`<div class="mistake-meaning">${esc(item.meaning)}</div>`:''}`;list.appendChild(el)}}
function check(advance=false,skip=false){if(pendingAudioAdvance)return;if(checked){showQuestion();return}
  const learningId=learningQuestionId(current),persistId=persistentQuestionId(current);
  const wasLearned=learningId?sessionLearningRecordedIds.has(learningId):false;
  const wasCredited=sessionCreditedIds.has(persistId);
  const typedRaw=input.value;if(inputMode()==='romaji')input.value=romajiToHiragana(input.value,true);const val=compareReading(input.value);if(!val&&!skip)return;checked=true;hideAnswerNotice();$('#skipQuestion')?.classList.add('hidden');stats.attempts++;const ok=!skip&&accepted(current).includes(val),correct=answerText(current),meaning=rawMeaning(current),elapsed=finishVocabTimer();recordLearningResult(current,ok);recordVocabTiming(current,ok,elapsed,val,{skipped:skip});if(ok){stats.correct++;recordPersistentCorrect(current);if(!advance){feedback.className='feedback good';feedback.innerHTML=`<div><strong>✓ ${esc(correct)}</strong>${meaningText(current)?`<div class="meta">${meaningText(current)}</div>`:''}</div>`}}else{stats.wrong++;recordMistake(current,input.value);recordPersistentWrong(current);if(!advance||!ok){feedback.className='feedback bad';feedback.innerHTML=`<div><strong>✕ ${esc(correct)}</strong>${meaningText(current)?`<div class="meta">${meaningText(current)}</div>`:''}${skip?'':'<div class="meta">'+esc(t('quiz.your_answer',{answer:input.value}))+'</div>'}</div>`}requeueWrongAnswer(queue,current,sessionKind)}
  // Every answer is recorded once as a stable event for cross-device replay.
  if(firebaseSync?.hasJournal()){
    try{
      const cloudAnswer={
        at:Date.now(),question_id:persistId,learning_id:learningId,session_id:sessionRssId,
        correct:ok,learned:Boolean(learningId&&!wasLearned&&sessionLearningRecordedIds.has(learningId)),
        mistake_action:ok?(!wasCredited&&sessionCreditedIds.has(persistId)?'credit':'none'):'wrong',
        mistake_snapshot:ok?null:snapshotQuestion(current),
        timing:current.type==='vocabulary'?sessionVocabTiming[sessionVocabTiming.length-1]||null:null
      };
      firebaseSync.appendAnswer(cloudAnswer)
    }catch(err){console.warn('Cloud journal write failed:',err)}
  }
  updateStats();
  if(!advance&&current.type==='vocabulary'&&privateAudio.has(persistentQuestionId(current)))$('#playQuizAudio')?.classList.remove('hidden');
  const autoId=shouldAutoPlayAnswer(current);
  if(advance&&ok){
    const continueSession=()=>{
      showQuestion();
      if(ok)showCorrectNotice(meaning);else showWrongNotice(typedRaw,correct)
    };
    if(autoId){
      const answeredQuestion=current;
      pendingAudioAdvance=true;
      if((navigator.maxTouchPoints||0)===0)input.disabled=true;
      submit.disabled=true;
      // Keep the touch keyboard attached during playback; repeated taps are blocked.
      void privateAudio.play(autoId,{waitForEnd:true}).catch(err=>console.warn('Auto audio playback failed:',err))
        .finally(()=>{
          if(current===answeredQuestion&&!quiz.classList.contains('hidden'))continueSession();
          else{pendingAudioAdvance=false;submit.disabled=false}
        });
      return
    }
    continueSession();
    return
  }
  if((navigator.maxTouchPoints||0)===0)input.disabled=true;
  submit.textContent=t('quiz.next');
  if((navigator.maxTouchPoints||0)===0){try{submit.focus({preventScroll:true})}catch{submit.focus()}}
  if(autoId)void privateAudio.play(autoId).catch(err=>console.warn('Auto audio playback failed:',err))
}
function updateStats(){correctEl.textContent=stats.correct;wrongEl.textContent=stats.wrong;leftEl.textContent=queue.length+(current&&!checked?1:0)}
function start(){hideAnswerNotice();saveSessionPrefs();if(sessionFocus()==='slow'){if(!selectedLessons().length||!selectedKanji().size){alert(t('errors.choose_lesson'));return}const baseline=personalRssBaseline();if(!baseline.slow_ready){alert(t('setup.slow_needs_baseline',{count:baseline.slow_words,required:SLOW_PRACTICE_MIN_WORDS,sessions:baseline.slow_sessions,days:baseline.slow_days}));return}const slow=slowVocabPool();if(!slow.length){alert(t('setup.slow_no_selected',{measured:slowVocabSelection().measured,required:4}));return}const limited=weightedVocabSample(slow,desiredVocabCount(slow.length));beginSession(limited,'slow');return}if(!selectedLessons().length){alert(t('errors.choose_lesson'));return}if(!selectedKanji().size){alert(t('errors.choose_kanji'));return}if(!selectedModes().length){alert(t('errors.choose_mode'));return}if(furiganaMode()==='chapter'&&!furiganaLesson()){alert(t('errors.invalid_furigana'));return}const items=buildQueue();if(!items.length){alert(t('errors.empty_pool'));return}beginSession(items,'normal')}
function showFinish(){clearVocabTimer();hideAnswerNotice();releaseHiddenAnswerFocus();quiz.classList.add('hidden');finished.classList.remove('hidden');refreshReviewUI();const total=stats.correct+stats.wrong,acc=total?Math.round(stats.correct/total*100):100,remaining=resolvedMistakeEntries().length;finishTitle.textContent=t(sessionKind==='review'?'review.finish_title':'finish.title');$('#finalScore').textContent=`${acc}%`;$('#finalCorrect').textContent=stats.correct;$('#finalWrong').textContent=stats.wrong;$('#finalAttempts').textContent=stats.attempts;$('#again').textContent=t(sessionKind==='review'?(remaining?'review.practice_remaining':'review.done'):'finish.again');$('#settings').textContent=t(sessionKind==='review'?(remaining?'review.finish_back':'finish.settings'):sessionKind==='dictionary'?'dictionary.return_to_dictionary':'finish.settings');renderMistakeSummary();renderVocabTimingSummary();renderRssProgress();
  const words=$('#finishVocabCount'),accurate=$('#finishSessionAccuracy'),rss=$('#finishSessionRss');
  if(words)words.textContent=String(sessionLearningRecordedIds.size);
  if(accurate)accurate.textContent=stats.correct+' ('+acc+'%)';
  if(rss)rss.textContent=formatDashboardRss(medianMs(sessionVocabTiming.filter(x=>x.correct).map(x=>x.rss_ms)));
  if(firebaseSync?.isConnected())void firebaseSync.sync()}
function renderVocabTimingSummary(){
  const panel=$('#vocabTimingSummary');
  if(!panel)return;
  panel.classList.toggle('hidden',!sessionVocabTiming.length);
  if(!sessionVocabTiming.length)return;
  const correct=sessionVocabTiming.filter(x=>x.correct&&Number.isFinite(x.rss_ms)&&(x.quality===undefined||x.quality==='valid')),responses=correct.map(x=>x.response_ms),recognitions=correct.map(x=>x.recognition_ms);
  const rssScores=correct.filter(x=>Number.isFinite(x.rss_ms)).map(x=>x.rss_ms);
  // Compare against the baseline captured BEFORE the session, not one updated by
  // these same answers. The denominator counts only eligible correct RSS samples.
  const baseline=sessionRssBaseline||personalRssBaseline();
  const {faster:fast,eligible:eligibleCount}=sessionRssFasterCount(sessionVocabTiming,baseline);
  $('#vocabMedianAnswer').textContent=formatTiming(medianMs(responses));
  $('#vocabMedianRecognition').textContent=formatTiming(medianMs(recognitions));
  $('#vocabMedianRss').textContent=formatTiming(medianMs(rssScores));
  $('#vocabFastCount').textContent=baseline.ready&&eligibleCount?fast+'/'+eligibleCount:'—'
}
function back(){clearVocabTimer();if(firebaseSync?.isConnected())void firebaseSync.sync();if(sessionKind==='review')showReviewBank();else if(sessionKind==='dictionary')returnToDictionaryPracticeSource();else showSetupScreen()}
// Firebase is the sole optional cloud synchronization provider.
let firebaseSync=null;
let journalStore;
try{journalStore=await openJournalStore(appDb)}
catch(err){
  console.warn('Cannot open journal store',err);
  journalStore={read(){throw new Error('Nie można otworzyć kolejki synchronizacji. Otwórz ponownie aplikację.')}}
}
function initFirebaseSync(){
  const status=$('#firebaseSyncStatus'),connect=$('#firebaseSyncConnect'),
    syncNow=$('#firebaseSyncNow'),disconnect=$('#firebaseSyncDisconnect');
  const display=(code,detail='')=>{
    if(status)status.textContent=t('settings.firebase_sync_'+code)+(detail?' · '+detail:'');
    if(connect)connect.disabled=code==='unconfigured'||code==='initializing'||code==='syncing';
    if(syncNow)syncNow.disabled=!['connected','synced','pending','error'].includes(code)||!firebaseSync?.isConnected();
    if(disconnect)disconnect.disabled=code==='unconfigured'||code==='initializing'||code==='disconnected';
  };
  firebaseSync=createFirebaseSync({
    store:journalStore,
    snapshot:()=>({learning:learningStats,mistakes:Object.fromEntries(mistakeBank)}),
    applySnapshot:async (merged,isCurrent)=>{
      await storageWriteQueue;
      if(!quiz.classList.contains('hidden')||!isCurrent())return false;
      const next=canonicalizeVocabularyLearning(merged.learning,DB.vocabulary).learning;
      // Refuse to roll back results even after a crash between a local answer
      // and the journal transaction, or when an older client lost an event.
      for(const [id,local] of Object.entries(learningStats)){
        if(['reviews','correct','wrong'].some(key=>(next[id]?.[key]||0)<(local[key]||0))){
          throw new Error('Historia lokalna zawiera dodatkowe wyniki. Zachowano je. Wyeksportuj kopię historii.')
        }
      }
      if(appDb){
        await replaceProgress(next,merged.mistakes);
        if(!quiz.classList.contains('hidden')||!isCurrent())return false
      }
      try{
        localStorage.setItem(LEARNING_STATS_KEY,JSON.stringify(next));
        localStorage.setItem(MISTAKE_BANK_KEY,JSON.stringify(merged.mistakes))
      }catch(err){
        if(!appDb)throw err;
        console.warn('Firebase local storage issue:',err)
      }
      learningStats=next;
      mistakeBank=new Map(Object.entries(merged.mistakes));
      return true
    },
    afterApply:()=>{refreshReviewUI();updatePreview();renderDictionary();renderDataBackupSummary();renderRssProgress();if(!$('#history')?.classList.contains('hidden'))renderHistoryScreen()},
    onStatus:display
  });
  connect?.addEventListener('click',()=>firebaseSync.connect());
  syncNow?.addEventListener('click',()=>{void firebaseSync.sync()});
  disconnect?.addEventListener('click',()=>{void firebaseSync.disconnect()});
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden&&quiz.classList.contains('hidden'))firebaseSync.syncOnReturn()
  });
  window.addEventListener('online',()=>{
    if(!firebaseSync.isInitialized())void firebaseSync.init();
    else if(quiz.classList.contains('hidden')&&firebaseSync.isConnected())void firebaseSync.sync()
  });
  void firebaseSync.init()
}
initFirebaseSync();
initDataBackupSettings();
initPrivateAudioImport();
createAppUpdater({version:UI.app.badge,notice:$('#appUpdateBanner'),noticeLabel:$('#appUpdateLabel'),updateButton:$('#applyAppUpdate'),manualButton:$('#checkAppUpdate'),status:$('#appUpdateStatus'),
  beforeReload:async()=>{
    // Drain pending IndexedDB writes before the old document is torn down.
    // Never clear or replace learning data as part of an application update.
    await storageWriteQueue;
    await firebaseSync?.flush();
  }
});
extraVocabSwitch.addEventListener('change',()=>{
  saveSessionPrefs();updatePreview();refreshReviewUI();renderDictionary()
});
renderLessonGrid();renderKanjiGroups(false);restoreSessionControls();populateFuriganaLessons();refreshReviewUI();updatePreview();document.querySelectorAll('.mode input').forEach(x=>x.addEventListener('change',()=>{saveSessionPrefs();updatePreview()}));document.querySelectorAll('input[name="sessionFocus"]').forEach(x=>x.addEventListener('change',()=>{saveSessionPrefs();updatePreview()}));document.querySelectorAll('input[name="vocabLimitMode"]').forEach(x=>x.addEventListener('change',()=>{vocabLimit.disabled=document.querySelector('input[name="vocabLimitMode"]:checked').value!=='limit';saveSessionPrefs();updatePreview()}));document.querySelectorAll('input[name="furiganaMode"]').forEach(x=>x.addEventListener('change',syncFuriganaControls));furiganaLessonSelect.addEventListener('change',()=>{furiganaChapterManual=true;updatePreview()});vocabLimit.addEventListener('input',()=>{saveSessionPrefs();updatePreview()});document.querySelectorAll('input[name="inputMode"]').forEach(x=>x.addEventListener('change',syncInputMode));let answerComposing=false;
input.addEventListener('compositionstart',()=>{answerComposing=true;markFirstVocabInput()});
input.addEventListener('beforeinput',e=>{if(e.inputType?.startsWith('insert'))markFirstVocabInput()});
input.addEventListener('compositionend',()=>{answerComposing=false});
// iPadOS hardware-keyboard recovery without losing the initial keystroke.
document.addEventListener('keydown',quizFocus.handleStaleFocusKeydown,true);
input.addEventListener('focus',keepAnswerVisible);
// A genuine, sustained focus loss invalidates RSS; blur caused by the Check tap
// cannot invalidate a completed answer because checked is already true.
input.addEventListener('blur',()=>{
  const timing=vocabTiming;
  if(!timing)return;
  setTimeout(()=>{
    if(vocabTiming!==timing||checked||quiz.classList.contains('hidden')||document.hidden)return;
    if(document.activeElement!==input&&timing.quality==='valid')timing.quality='focus_lost'
  },160)
});
input.addEventListener('input',()=>{if(input.value)markFirstVocabInput();if(input.value)hideAnswerNotice();if(inputMode()==='romaji'&&!answerComposing){const p=input.selectionStart??input.value.length;const before=input.value;const after=romajiToHiragana(before,false);if(after!==before){
    // Assigning .value already places the caret at the end in the normal
    // typing flow; explicit setSelectionRange triggers iPadOS auto-scrolling.
    input.value=after
  }}
  keepAnswerVisible()
});$('#lessonToggle').addEventListener('click',toggleLessons);$('#kanjiToggle').addEventListener('click',toggleKanji);// iPadOS: begin inside touchend to keep native software-keyboard activation.
// Mouse, hardware keyboard and assistive click retain the same guarded route.
bindQuizSessionStart($('#start'),start,startActionGuard);
$('#reviewOpen').addEventListener('click',showReviewBank);
bindQuizSessionStart($('#reviewStart'),startReview,startActionGuard);
bindQuizSessionStart($('#reviewBankStart'),startReview,startActionGuard);
$('#reviewBankBack').addEventListener('click',showSetupScreen);// Mobile buttons must not steal focus from the text field and dismiss the keyboard.
submit.addEventListener('pointerdown',event=>{
  if(event.pointerType==='touch'&&document.activeElement===input)event.preventDefault()
});
submit.addEventListener('click',()=>{if(quizActionGuard.accept())check(answerMode()==='one')});
$('#skipQuestion')?.addEventListener('pointerdown',event=>{if(event.pointerType==='touch'&&document.activeElement===input)event.preventDefault()});$('#skipQuestion')?.addEventListener('click',()=>{if(!checked&&!pendingAudioAdvance&&quizActionGuard.accept())check(false,true)});input.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing&&!answerComposing){e.preventDefault();e.stopPropagation();if(e.repeat||!quizActionGuard.accept())return;const oneStep=answerMode()==='one';check(oneStep);if(oneStep&&!pendingAudioAdvance)requestAnimationFrame(()=>{if(!quiz.classList.contains('hidden'))focusAnswerField()})}});$('#quit').addEventListener('click',back);bindQuizSessionStart($('#again'),restartSession,startActionGuard);$('#settings').addEventListener('click',finishBack);syncFuriganaControls();syncInputMode();
window.__kanjiAppReady = true;

// PWA: offline support + iOS Home Screen experience.
if ('serviceWorker' in navigator) {
  // A newly activated Service Worker must NEVER force a second navigation.
  // On iOS this can interrupt module loading or pending IndexedDB writes.
  // The explicit update button controls the next reload after integrity checks.
  const registerWorker=()=>{
    navigator.serviceWorker.register('./sw.js?v=3.47', { updateViaCache: 'none' }).then(reg => reg.update()).catch(err => {
      console.warn('Service worker registration failed:', err);
    });
  };
  if(document.readyState==='complete')registerWorker();
  else window.addEventListener('load',registerWorker,{once:true});
}

const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
if (isStandalone) {
  document.documentElement.classList.add('standalone');
  const installedNote = document.getElementById('installedNote');
  if (installedNote) installedNote.classList.remove('hidden');
}
