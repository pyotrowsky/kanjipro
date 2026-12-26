import test from 'node:test';
import assert from 'node:assert/strict';
import {createQuizFocusController,bindQuizSessionStart} from '../js/quiz-focus.js';

function setup(){
  const frames=[],timers=[],calls=[];
  let question={},hidden=true;
  const doc=Object.assign(new EventTarget(),{body:{},querySelector:()=>null,hasFocus:()=>true});
  const quiz={classList:{contains:()=>hidden}};
  const input=Object.assign(new EventTarget(),{
    tagName:'INPUT',value:'',closest:()=>quiz,
    getBoundingClientRect(){calls.push('layout');return {top:50,bottom:95}},
    focus(){calls.push('focus');doc.activeElement=this},
    blur(){doc.activeElement=doc.body;this.dispatchEvent(new Event('blur'))},
    setRangeText(key,start,end){this.value=this.value.slice(0,start)+key+this.value.slice(end)}
  });
  const button=Object.assign(new EventTarget(),{id:'again',blur(){calls.push('release');doc.activeElement=doc.body}});
  doc.activeElement=button;
  const focus=createQuizFocusController({doc,input,quiz,nav:{platform:'MacIntel',maxTouchPoints:5},
    win:{innerHeight:900},getCurrent:()=>question,isChecked:()=>false,
    frame:fn=>frames.push(fn),later:fn=>timers.push(fn)});
  bindQuizSessionStart(button,()=>{
    focus.prepareRestart(button);hidden=false;
    focus.focusAnswerField();focus.restoreQuizFocusAfterStart()
  },{accept:()=>true});
  button.dispatchEvent(new Event('click'));
  function settle(){while(frames.length||timers.length)(frames.shift()||timers.shift())()}
  return {input,button,doc,focus,calls,settle,next:()=>{question={}}}
}

test('Again releases the previous control and focuses the visible answer synchronously',()=>{
  const {input,doc,calls}=setup();
  assert.equal(doc.activeElement,input);
  assert.deepEqual(calls,['release','layout','focus'])
});
test('late iPad blur after startup callbacks is recovered only once',()=>{
  const {input,doc,settle}=setup();
  settle();input.blur();settle();assert.equal(doc.activeElement,input);
  input.blur();settle();assert.equal(doc.activeElement,doc.body)
});
test('intentional navigation, editing and a question change cancel startup recovery',()=>{
  for(const action of ['pointerdown','Tab','compositionstart','input','next']){
    const {input,doc,settle,next}=setup();
    if(action==='pointerdown')doc.dispatchEvent(new Event(action));
    else if(action==='Tab')doc.dispatchEvent(Object.assign(new Event('keydown'),{key:'Tab'}));
    else if(action==='next')next();
    else input.dispatchEvent(new Event(action));
    input.blur();settle();assert.equal(doc.activeElement,doc.body,action)
  }
});
test('a stale activeElement cannot swallow the first physical key or duplicate normal input',()=>{
  const {input,doc,focus,button}=setup();
  let prevented=0,insertions=0;
  input.addEventListener('input',()=>insertions++);
  const send=target=>focus.handleStaleFocusKeydown({target,key:'k',preventDefault(){prevented++}});
  send(button);send(input);
  assert.equal(doc.activeElement,input);assert.equal(input.value,'k');
  assert.equal(prevented,1);assert.equal(insertions,1)
});
