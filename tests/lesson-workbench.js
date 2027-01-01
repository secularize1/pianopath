const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const url=pathToFileURL(path.resolve(__dirname,'../index.html')).href;
const choose=(p,step)=>p.evaluate(step=>{const sel=document.querySelector('#lessonStepSelect');sel.value=String(step);sel.dispatchEvent(new Event('change',{bubbles:true}))},step);
const midi=n=>n==='rest'?null:(Number(n.slice(-1))+1)*12+({C:0,D:2,E:4,F:5,G:7,A:9,B:11}[n[0]])+(n.includes('#')?1:n.includes('b')?-1:0);
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
 try{
  for(const width of [1280,390,320]){
   const page=await browser.newPage({viewport:{width,height:840},hasTouch:width<500,reducedMotion:'reduce'});
   const errors=[];const requests=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(/^https?:/.test(r.url()))requests.push(r.url())});
   await page.route(/^https?:/,r=>r.abort());await page.goto(url);
   assert.equal(await page.evaluate(()=>typeof window.confetti),'function');
   assert.equal(await page.locator('.challenge-level.current').count(),0);
   await page.locator('#startToday').click();
   const intro=page.locator('#prologueNext');
   assert.ok(await intro.isDisabled());
   await page.locator('[data-intro-midi="62"]').click();assert.ok(await intro.isDisabled());
   await page.locator('[data-intro-midi="60"]').click();assert.ok(await intro.isEnabled());await intro.click();
   await page.locator('#closePrologue').click();await page.reload();
   await page.locator('#openPrologue').click();assert.equal(await page.locator('#prologueCounter').innerText(),'2 / 6');
   await page.locator('[data-intro-midi="72"]').click();await intro.click();
   for(const n of [1,0,2,1]){await page.locator('[data-intro-answer="'+n+'"]').click();assert.ok(await intro.isEnabled());await intro.click();}
   assert.equal(await page.locator('#challengeProgress').textContent(),'0 / 48');
   assert.ok(await page.evaluate(()=>PIANO_APP.state.prologue.completed));
   assert.ok(!(await page.locator('#lessonStepSelect').isVisible()));assert.ok(!(await page.locator('#finishSession').isVisible()));
   await page.locator('#lessonKeyboard').waitFor();
   assert.ok(await page.evaluate(()=>document.querySelector('#lessonKeyboard').getBoundingClientRect().bottom<=document.querySelector('.lesson-action-bar').getBoundingClientRect().top+1),'playable keys must be above footer on entry');
   const next=page.locator('#completeStep'), feedback=page.locator('#linearFeedback');
   assert.ok(await next.isDisabled());
   await page.locator('#lessonKeyboard [data-midi="62"]').click();
   assert.match(await feedback.innerText(),/再看看/);assert.ok(await next.isDisabled());
   await page.locator('#lessonKeyboard [data-midi="60"]').click();
   assert.match(await feedback.innerText(),/找对/);assert.ok(await next.isEnabled());
   await next.click();assert.match(await page.locator('#linearSceneTitle').innerText(),/找到 C/);
   assert.ok(await next.isDisabled());assert.ok(!(await page.locator('#lessonKeyboard').isVisible()));
   await page.locator('#lessonConceptOptions button').nth(1).click();assert.ok(await next.isDisabled());await page.locator('#lessonConceptOptions button').nth(0).click();assert.ok(await next.isEnabled());
   await next.click();assert.equal(await page.locator('#linearStepCounter').innerText(),'3 / 7');
   for(const key of ['a','s','d','s'])await page.keyboard.press(key);
   assert.ok(await next.isEnabled());await next.click();
   assert.equal(await page.locator('#linearStepCounter').innerText(),'4 / 7');await next.click();
   for(const key of ['a','s','d','a'])await page.keyboard.press(key);
   assert.ok(await next.isEnabled());await next.click();
   await page.locator('#lessonHearPair').click();await page.waitForFunction(()=>!document.querySelector('#lessonEarLower').disabled);
   await page.locator('#lessonEarLower').click();await next.click();assert.equal(await page.locator('#linearStepCounter').innerText(),'7 / 7');
   await next.click();await page.locator('#reviewChecks input').first().check();await page.locator('#saveCompletion').click();
   assert.equal(await page.locator('#challengeProgress').innerText(),'0 / 48');
   await page.evaluate(()=>PIANO_APP.openSession('w1d3'));
   await choose(page,2);
   assert.ok(await page.locator('#lessonBeatTask').isVisible());
   for(let n=0;n<8;n++)await page.locator('#lessonTapBeat').click();
   assert.equal(await page.locator('#lessonBeatCount').innerText(),'8/8 拍');assert.ok(await next.isEnabled());
   await page.locator('#closeLesson').click();
   const sample=await page.evaluate(()=>PIANO_DATA.weeks.flatMap(w=>w.sessions).find(s=>s.practicePlan.sightScore?.measures.flat().some(n=>n.note==='rest')));
   await page.evaluate(id=>PIANO_APP.openSession(id),sample.id);
   await choose(page,4);
   assert.ok(await page.locator('#lessonSightScore').isVisible());assert.equal(await page.locator('.hint-key').count(),0);
   for(const n of sample.practicePlan.sightScore.measures.flat()){
    const num=midi(n.note);
    if(num===null){assert.ok(await page.locator('#lessonRest').isVisible());await page.locator('#lessonRest').click();}
    else {await page.locator('#lessonKeyboard [data-midi="'+num+'"]').click();}
   }
   assert.ok(await next.isEnabled());assert.match(await feedback.innerText(),/音高顺序正确/);
   await choose(page,5);
   assert.ok(await page.locator('#lessonEarHigher').isDisabled());await page.locator('#lessonHearPair').click();
   await page.waitForFunction(()=>!document.querySelector('#lessonEarHigher').disabled);
   const dir=(5+sample.day)%2?'Higher':'Lower';await page.locator('#lessonEar'+dir).click();
   assert.ok(await next.isEnabled());assert.match(await feedback.innerText(),/判断正确/);
   await page.locator('#closeLesson').click();
   // A permitted real-piano workflow does not assert completion until the
   // physical self-evaluation is explicitly saved. No browser or timer score can unlock it.
   assert.equal(await page.locator('#challengeProgress').innerText(),'0 / 48');
   if(width===1280){
    await page.evaluate(()=>{window.confettiCalls=[];window.confetti=opts=>window.confettiCalls.push(opts)});
    for(let visit=0;visit<2;visit++){
      await page.evaluate(()=>PIANO_APP.openSession('w1d1'));
      await page.evaluate(()=>document.querySelector('#lessonRealMode').click());
      await page.evaluate(()=>document.querySelector('#finishSession').click());
      for(const check of await page.locator('#reviewChecks input').all())await check.check();
      await page.locator('#saveCompletion').click();
    }
    assert.equal(await page.locator('#challengeProgress').innerText(),'1 / 48');
    const calls=await page.evaluate(()=>window.confettiCalls);
    assert.equal(calls.length,1,'no repeated confetti on old completion');
    assert.equal(calls[0].disableForReducedMotion,true);
   }
   assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
   console.log('Lesson workbench PASS '+width+'px: six-scene prologue, resume, actual seven-step path, wrong/correct, keys, concept, beat, staff/rest, ear, self-report gate, offline library.');
   await page.close();
  }
  const returning=await browser.newPage();
  await returning.addInitScript(()=>localStorage.setItem('pianopath-state-v1',JSON.stringify({completed:{w1d1:{practical:{passed:true}}},history:[]})));
  await returning.goto(url);
  assert.equal(await returning.locator('#challengeProgress').innerText(),'1 / 48');
  assert.equal(await returning.locator('.challenge-level.current').getAttribute('data-session'),'w1d2');
  assert.equal(await returning.locator('#prologueEntryAction').innerText(),'补学 →');
  await returning.close();
  console.log('Returning learner PASS: legacy completion retained, prologue optional, next lesson unchanged.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
