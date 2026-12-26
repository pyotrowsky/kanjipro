// Single controller for quiz focus, iPadOS scrolling and hardware-key recovery.
// Keep native focus synchronous with the session-start gesture.
export function createQuizFocusController({
  input,quiz,getCurrent,isChecked,
  doc=document,win=window,nav=navigator,
  frame=callback=>requestAnimationFrame(callback),
  later=(callback,ms)=>setTimeout(callback,ms),
  makeInputEvent=()=>new Event('input',{bubbles:true})
}){
  const isIpadWebkit=/iPad|iPhone|iPod/.test(nav.userAgent)||
    (nav.platform==='MacIntel'&&nav.maxTouchPoints>1);
  let answerVisibilityFramePending=false;
  function keepAnswerVisible(){
    if(!isIpadWebkit||answerVisibilityFramePending)return;
    answerVisibilityFramePending=true;
    frame(()=>frame(()=>{
      answerVisibilityFramePending=false;
      if(doc.activeElement!==input||quiz.classList.contains('hidden'))return;
      const viewport=win.visualViewport;
      const visibleTop=viewport?.offsetTop??0;
      const visibleBottom=visibleTop+(viewport?.height??win.innerHeight);
      const rect=input.getBoundingClientRect();
      const padding=24;
      if(rect.top>=visibleTop+padding&&rect.bottom<=visibleBottom-padding)return;
      const usable=Math.max(0,visibleBottom-visibleTop-2*padding-rect.height);
      const targetTop=visibleTop+padding+usable*.62;
      win.scrollBy({top:rect.top-targetTop,behavior:'auto'});
    }))
  }
  function releaseHiddenAnswerFocus(){
    // Safari may keep the input as activeElement while its quiz is hidden.
    // Reopening the same input then looks focused but cannot receive typing.
    if(doc.activeElement===input){try{input.blur()}catch{}}
  }
  let restarting=false;
  function focusAnswerField(){
    if(restarting){
      restarting=false;
      // Resolve the visible input layout before requesting the editing session,
      // inside the same touchend/click callback.
      input.getBoundingClientRect()
    }
    if(doc.activeElement!==input){
      try{input.focus({preventScroll:true})}catch{input.focus()}
    }
    keepAnswerVisible()
  }
  let startWatch=null;
  function stopStartWatch(){startWatch=null}
  function canRestore(watch){
    return watch&&watch===startWatch&&getCurrent()===watch.question&&!isChecked()&&
      !input.disabled&&!input.readOnly&&!doc.hidden&&!quiz.classList.contains('hidden')&&
      !doc.querySelector?.('#settingsDialog')?.open
  }
  function restoreQuizFocusAfterStart(){
    const watch=startWatch={question:getCurrent(),recovered:false};
    const refocus=()=>{
      if(!canRestore(watch)||doc.activeElement===input)return;
      focusAnswerField()
    };
    frame(()=>frame(refocus));
    later(refocus,80);
    later(refocus,220);
    later(refocus,500)
  }
  // The iPad can finish dismissing the previous editing session after the
  // startup frames. Recover once, only while the first answer is untouched.
  function recoverStartBlur(){
    const watch=startWatch;
    if(!isIpadWebkit||!canRestore(watch)||watch.recovered||input.value)return;
    frame(()=>{
      if(!canRestore(watch)||watch.recovered||input.value||doc.hasFocus?.()===false)return;
      const active=doc.activeElement;
      if(active&&active!==doc.body&&active!==doc.documentElement&&
         !active.closest?.('#finished.hidden, #setup.hidden, #reviewBank.hidden'))return;
      watch.recovered=true;
      focusAnswerField()
    })
  }
  if(isIpadWebkit){
    input.addEventListener?.('blur',recoverStartBlur);
    for(const type of ['beforeinput','input','compositionstart'])input.addEventListener?.(type,stopStartWatch);
    doc.addEventListener?.('pointerdown',stopStartWatch,true);
    doc.addEventListener?.('keydown',event=>{if(event.key==='Tab')stopStartWatch()},true);
    doc.addEventListener?.('visibilitychange',()=>{if(doc.hidden)stopStartWatch()});
  }
  function prepareRestart(button){
    stopStartWatch();
    if(!isIpadWebkit)return;
    if(button&&doc.activeElement===button)button.blur();
    restarting=true
  }
  function handleStaleFocusKeydown(event){
    // Safari can report a focused field while routing the key to the page
    // or to the now-hidden restart button. Only intercept those stale targets.
    const staleTarget=doc.activeElement===input&&event.target&&event.target!==input&&
      (event.target===doc.body||event.target===doc.documentElement||event.target.id==='again');
    if(!isIpadWebkit||quiz.classList.contains('hidden')||isChecked()||input.disabled||
       (doc.activeElement===input&&!staleTarget)||event.defaultPrevented||
       event.metaKey||event.ctrlKey||event.altKey||event.isComposing)return;
    const active=doc.activeElement;
    if(doc.querySelector('#settingsDialog')?.open||active?.isContentEditable)return;
    if(!staleTarget&&/^(INPUT|TEXTAREA|SELECT)$/.test(active?.tagName||'')&&active?.closest?.('#quiz'))return;
    if(event.key.length!==1||event.key===' '&&event.target?.closest?.('button'))return;
    event.preventDefault();
    if(staleTarget)releaseHiddenAnswerFocus();
    focusAnswerField();
    const start=input.selectionStart??input.value.length;
    const end=input.selectionEnd??start;
    input.setRangeText(event.key,start,end,'end');
    input.dispatchEvent(makeInputEvent())
  }
  return {focusAnswerField,releaseHiddenAnswerFocus,keepAnswerVisible,restoreQuizFocusAfterStart,handleStaleFocusKeydown,prepareRestart}
}

/**
 * iPadOS permits opening the software keyboard reliably only inside a direct
 * user gesture. A synthetic click following pointerdown/touchend can arrive
 * too late, so begin the session in touchend (while still user-activated).
 * Keep click/keyboard activation for mouse, pencil and accessibility.
 */
export function bindQuizSessionStart(button,run,guard){
  if(!button)return;
  let touchStart=null;
  button.addEventListener('touchstart',event=>{
    const touch=event.touches?.length===1?event.touches[0]:null;
    touchStart=touch?{x:touch.clientX,y:touch.clientY}:null;
  },{passive:true});
  button.addEventListener('touchcancel',()=>{touchStart=null});
  button.addEventListener('touchend',event=>{
    const touch=event.changedTouches?.length===1?event.changedTouches[0]:null;
    const start=touchStart;
    touchStart=null;
    if(!start||!touch||Math.hypot(touch.clientX-start.x,touch.clientY-start.y)>12)return;
    // Do not wait for a synthetic click: it may lose WebKit keyboard activation.
    if(event.cancelable)event.preventDefault();
    if(guard.accept())run();
  },{passive:false});
  button.addEventListener('click',()=>{if(guard.accept())run()});
}
