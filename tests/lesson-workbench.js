const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const url=pathToFileURL(path.resolve(__dirname,'../index.html')).href;
const midi=n=>n==='rest'?null:(Number(n.slice(-1))+1)*12+({C:0,D:2,E:4,F:5,G:7,A:9,B:11}[n[0]])+(n.includes('#')?1:n.includes('b')?-1:0);
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
 try{
  for(const width of [1280,390,320]){
   const page=await browser.newPage({viewport:{width,height:840},hasTouch:width<500,reducedMotion:'reduce'});
   const errors=[];const requests=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(/^https?:/.test(r.url()))requests.push(r.url())});
   await page.route(/^https?:/,r=>r.abort());await page.goto(url);
   assert.equal(await page.evaluate(()=>typeof window.confetti),'function');
   await page.locator('.challenge-level.current').click();
   await page.locator('#lessonKeyboard').waitFor();
   assert.ok(await page.evaluate(()=>document.querySelector('#lessonKeyboard').getBoundingClientRect().bottom<=document.querySelector('.lesson-action-bar').getBoundingClientRect().top+1),'playable keys must be above footer on entry');
   const next=page.locator('#completeStep'), feedback=page.locator('#lessonTaskFeedback');
   assert.ok(await next.isDisabled());
   await page.locator('#lessonKeyboard [data-midi="62"]').click();
   assert.match(await feedback.innerText(),/再看看/);assert.ok(await next.isDisabled());
   await page.locator('#lessonKeyboard [data-midi="60"]').click();
   assert.match(await feedback.innerText(),/找对/);assert.ok(await next.isEnabled());
   await next.click();assert.match(await page.locator('#lessonTaskTitle').innerText(),/认键/);
   await page.keyboard.press('a');await page.keyboard.press('s');await page.keyboard.press('d');
   assert.ok(await next.isEnabled());await page.locator('#lessonRetryTask').click();assert.ok(await next.isDisabled());
   await page.locator('#lessonHint').click();assert.equal(await page.locator('.hint-key').count(),1);
   await page.locator('#lessonRealMode').click();assert.ok(await next.isEnabled());
   await page.locator('#lessonWebMode').click();assert.ok(await next.isDisabled());
   await page.locator('#closeLesson').click();
   await page.evaluate(()=>PIANO_APP.openSession('w1d3'));
   await page.locator('#lessonStepSelect').selectOption('2');
   assert.ok(await page.locator('#lessonBeatTask').isVisible());
   for(let n=0;n<8;n++)await page.locator('#lessonTapBeat').click();
   assert.equal(await page.locator('#lessonBeatCount').innerText(),'8/8 拍');assert.ok(await next.isEnabled());
   await page.locator('#closeLesson').click();
   const sample=await page.evaluate(()=>PIANO_DATA.weeks.flatMap(w=>w.sessions).find(s=>s.practicePlan.sightScore?.measures.flat().some(n=>n.note==='rest')));
   await page.evaluate(id=>PIANO_APP.openSession(id),sample.id);
   await page.locator('#lessonStepSelect').selectOption('4');
   assert.ok(await page.locator('#lessonSightScore').isVisible());assert.equal(await page.locator('.hint-key').count(),0);
   for(const n of sample.practicePlan.sightScore.measures.flat()){
    const num=midi(n.note);
    if(num===null){assert.ok(await page.locator('#lessonRest').isVisible());await page.locator('#lessonRest').click();}
    else {await page.locator('#lessonKeyboard [data-midi="'+num+'"]').click();}
   }
   assert.ok(await next.isEnabled());assert.match(await feedback.innerText(),/音高顺序正确/);
   await page.locator('#lessonStepSelect').selectOption('5');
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
      await page.locator('#lessonRealMode').click();
      await page.locator('#finishSession').click();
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
   console.log('Lesson workbench PASS '+width+'px: entry keyboard visible, wrong/correct, computer keys, hint, retry, real piano, beat count, staff/rest, ear, no automatic progression, offline library.');
   await page.close();
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
