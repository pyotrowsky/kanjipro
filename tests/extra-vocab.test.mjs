import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {hira,esc} from '../js/japanese-text.js';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const app=read('js/app.js'),db=JSON.parse(read('data/kanji_quiz_database.json'));
function section(start,end){
  const a=app.indexOf(start),b=app.indexOf(end,a);
  assert.ok(a>=0&&b>a);return app.slice(a,b)
}
function quiz(DB,targets,order=Infinity){
  const toggle={checked:false};
  const context={DB,hira,esc,$:()=>toggle,selectedKanji:()=>targets,vocabMaxOrder:()=>order,
    furiganaKnownSet:()=>targets,buildReadingPools:()=>({on:[],kun:[]}),learningStatsFor:()=>null,
    desiredVocabCount:n=>Math.min(n,40),selectedModes:()=>['vocabulary'],shuffle:x=>x,
    document:{querySelector:()=>({value:'all'})}};
  runInNewContext(section('const extraVocabSwitch=', 'const privateAudio=')+
    section('function renderVocab(', 'function buildReadingPools(')+
    section('function poolCounts(', 'function unpracticedVocabLabel(')+
    section('function buildQueue()', '// iPadOS Safari'),context);
  return {...context,toggle}
}
test('real quiz pool, selected count, unpracticed and queue use the same filter',()=>{
  const q=quiz(db,new Set(db.kanji.map(k=>k.character)));
  const base=q.buildQueue();
  const byId=new Map(db.vocabulary.map(v=>[v.note_id,v]));
  assert.ok(base.length>0);
  assert.ok(base.every(v=>/\bDoki\d+-\d+\b/.test(byId.get(v.persistent_note_id).source_tags)));
  assert.equal(q.poolCounts().v,base.length);
  q.toggle.checked=true;
  const full=q.buildQueue(),stats=q.poolCounts();
  assert.ok(full.length>base.length);
  assert.equal(stats.v,full.length);
  assert.equal(stats.vChosen,40);
  assert.equal(stats.vUnpracticed,full.length);
  assert.equal(full.filter(v=>v.extra).length,full.length-base.length);
  assert.equal(new Set(full.map(v=>v.persistent_id)).size,full.length);
  q.toggle.checked=false;
  assert.equal(q.buildQueue().length,base.length);
  console.log('Doki',base.length,'with extras',full.length)
});
test('a classifier belongs to its family, ordinary untagged words match any tracked character',()=>{
  const word={note_id:'1',surface:'一足',source_tags:'Klasyfikator::Rodzina::足',all_kanji:['一','足'],
    tracked_kanji:['一','足'],lesson_order:2,accepted_readings:['いっそく']};
  const DB={vocabulary:[word,{...word,note_id:'2',source_tags:''},{...word,note_id:'3',source_tags:'Doki1-2'}]};
  const q=quiz(DB,new Set(['一']));
  assert.equal(q.buildQueue().length,1);
  q.toggle.checked=true;
  assert.equal(q.buildQueue().length,2);
  assert.equal(q.matchesKanji(word,'一'),false);
  assert.equal(q.matchesKanji(word,'足'),true);
  const family=quiz(DB,new Set(['足']));family.toggle.checked=true;
  assert.equal(family.buildQueue().length,3);
  const early=quiz(DB,new Set(['一']),1);early.toggle.checked=true;
  assert.equal(early.buildQueue().length,0)
});
