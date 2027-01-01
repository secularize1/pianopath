#!/usr/bin/env node
// User-facing smoke for the challenge edition. Physical playing is explicitly
// self-reported; this fixture only exercises the app, not real piano technique.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const os=require('node:os');
const fs=require('node:fs');
const URL=pathToFileURL(path.resolve(__dirname,'../index.html')).href;
const wait=(p,selector)=>p.locator(selector).waitFor({state:'visible'});
const choose=(p,step)=>p.evaluate(step=>{const sel=document.querySelector('#lessonStepSelect');sel.value=String(step);sel.dispatchEvent(new Event('change',{bubbles:true}))},step);
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
 try{
  for(const width of [1280,390,320]){
   const page=await browser.newPage({viewport:{width,height:840},hasTouch:width<500,colorScheme:'light',reducedMotion:'reduce'});
   const errors=[],external=[];
   page.on('pageerror',e=>errors.push(e.message));
   page.on('request',r=>{if(/^https?:/.test(r.url()))external.push(r.url())});
   await page.route(/^https?:\/\//,r=>r.abort());
   await page.goto(URL);await page.evaluate(()=>{PIANO_APP.state.prologue={index:6,completed:true};PIANO_APP.persist();PIANO_APP.renderAll()});await wait(page,'#challengeMap .challenge-level.current');
   assert.equal(await page.locator('#challengeMap .challenge-level').count(),48);
   assert.equal(await page.locator('#challengeMap .challenge-level.current').count(),1);
   assert.equal(await page.locator('#challengeMap .challenge-level.locked').count(),47);
   assert.equal(await page.locator('#challengeProgress').innerText(),'0 / 48');
   assert.equal(await page.locator('#homePianoShortcut').isVisible(),true);
   assert.equal(await page.locator('#freePianoNav').isVisible(),true);
   assert.equal(await page.locator('#tutor,#aiChat,#lake').count(),0);
   for(const selector of ['.main-nav','.mobile-nav','#optionalScores','.home-game-lab','#searchButton','#profileButton'])assert.equal(await page.locator(selector).isVisible(),false,selector);
   const correctPlan=await page.evaluate(()=>{
    const app=window.PIANO_APP, old=app.state.profile.daysPerWeek;
    const sequences=[];
    for(const d of [1,2,3,4,5,6,7]){
     app.state.profile.daysPerWeek=d;
     sequences.push(window.PIANO_DATA.weeks.flatMap(w=>app.sessionsForWeek(w).map(s=>s.id)));
    }
    app.state.profile.daysPerWeek=old;
    return sequences.every(seq=>seq.length===48&&new Set(seq).size===48&&seq.join()===sequences[0].join())
   });
   assert.ok(correctPlan,'schedule skipped or duplicated prerequisite levels');
   // Entry piano audible and free play independent from progression.
   await page.locator('#studioKeys [data-pitch="C4"]').click();
   assert.equal(await page.locator('#studioPitch').innerText(),'C4');
   await page.locator('#freePianoNav').click();
   await wait(page,'#rhythmPianoModal');
   if(await page.locator('#keyboardGuideModal').isVisible()){
     await page.keyboard.press('Escape');
   }
   if(await page.locator('#rhythmPianoModal').isVisible())await page.keyboard.press('Escape');
   assert.equal(await page.locator('#challengeProgress').innerText(),'0 / 48');
   // Start authored level directly from the path and confirm actual teaching copy.
   const course=await page.evaluate(()=>PIANO_APP.currentSessionData());
   await page.locator('#challengeMap .challenge-level.current').click();
   await wait(page,'#lessonModal');
   assert.equal(course.authenticPractice,true);
   assert.equal(await page.locator('#lessonTitle').innerText(),course.title);
   assert.equal(await page.locator('#stepDetail').textContent(),course.steps[0].detail);
   assert.equal(await page.locator('#lessonPassStandard strong').textContent(),course.passStandard);
   assert.equal(await page.locator('#openPlayAlong').isVisible(),false);
   assert.equal(await page.locator('#lessonTutor').isVisible(),false);
   assert.ok(await page.locator('#completeStep').isDisabled());
   await page.locator('#lessonKeyboard [data-midi="62"]').click();
   assert.ok(await page.locator('#completeStep').isDisabled());
   await page.locator('#lessonKeyboard [data-midi="60"]').click();
   assert.ok(await page.locator('#completeStep').isEnabled());
   await page.locator('#completeStep').click();
   await page.locator('#closeLesson').click();
   await page.reload();
   await page.locator('#startToday').click();
   assert.equal(await page.locator('.lesson-step.active .lesson-step-num').innerText(),'02');
   // Expire a suggested timer; still the same step and lesson, not completed.
   await page.locator('#closeLesson').click();
   await page.evaluate(()=>{PIANO_APP.state.activeSession.remaining=1;PIANO_APP.persist()});
   await page.locator('#startToday').click();await page.waitForTimeout(1500);
   assert.equal(await page.locator('.lesson-step.active .lesson-step-num').innerText(),'02');
   assert.match(await page.locator('#lessonTimerHint').textContent(),/建议时长已到/);
   // Optional theory check even with a full score cannot unlock a level.
   await choose(page,2);
   await page.evaluate(()=>document.querySelector('#openCheckpoint').click());
   for(const choice of [1,1,1]){
    await page.locator(`.checkpoint-option[data-checkpoint-option="${choice}"]`).click();await page.locator('#checkpointNext').click()
   }
   assert.equal(await page.locator('#checkpointScore').innerText(),'3 / 3');
   await page.locator('#checkpointFinish').click();
   await page.evaluate(()=>document.querySelector('#finishSession').click());await wait(page,'#practicalReview');
   assert.equal(await page.locator('#reviewChecks input').count(),3);
   assert.equal(await page.locator('#reviewChecks input:checked').count(),0);
   await page.locator('#reviewChecks input').first().check();
   await page.locator('#saveCompletion').click();
   await wait(page,'#challengeMap .challenge-level.current');
   assert.equal(await page.evaluate(()=>PIANO_APP.currentSessionData().id),course.id);
   assert.equal(await page.evaluate(()=>Boolean(PIANO_APP.state.completed[PIANO_APP.currentSessionData().id])),false);
   const fail=await page.evaluate(()=>PIANO_APP.state.history[0]);assert.equal(fail.practical.passed,false);assert.equal(fail.sightDone,0);
   assert.equal(await page.locator('#challengeProgress').innerText(),'0 / 48');
   await page.locator('#startToday').click();
   await page.evaluate(()=>document.querySelector('#lessonRealMode').click());
   for(const checkStep of ['4','5']){
    await choose(page,checkStep);if(checkStep==='5'){await page.locator('#lessonHearPair').click();await page.waitForFunction(()=>!document.querySelector('#lessonEarLower').disabled);await page.locator('#lessonEarLower').click();}await page.locator('#completeStep').click();
   }
   await page.evaluate(()=>document.querySelector('#finishSession').click());
   for(const check of await page.locator('#reviewChecks input').all())await check.check();
   assert.equal(await page.locator('#completeMastery').innerText(),'3/3');
   await page.locator('#saveCompletion').click();
   assert.equal(await page.locator('#challengeProgress').innerText(),'1 / 48');
   const state=await page.evaluate(id=>PIANO_APP.state.completed[id],course.id);
   assert.equal(state.practical.passed,true);assert.equal(state.practical.selfReported,true);assert.equal(state.sightDone,1);
   assert.equal(await page.locator('#challengeMap .challenge-level.complete').count(),1);
   assert.equal(await page.locator('#lessonModal').isVisible(),false,'next level should not automatically start');
   await page.reload();assert.equal(await page.locator('#challengeProgress').innerText(),'1 / 48');
   // Score preview on a later authenticated fixture lesson, without generating
   // or copying music from an external source.
   const hasScore=await page.evaluate(()=>{const app=PIANO_APP;const lesson=PIANO_DATA.weeks.flatMap(w=>app.sessionsForWeek(w)).find(s=>s.practicePlan?.sightScore);return lesson?.id});
   assert.ok(hasScore,'missing authored sight score');
   await page.evaluate(id=>PIANO_APP.openSession(id),hasScore);
   await choose(page,4);await wait(page,'#lessonSightScore');
   assert.ok(await page.locator('#lessonSightSvg ellipse').count()>0);
   assert.equal(await page.locator('#lessonSightNames').isVisible(),false);
   await page.evaluate(()=>document.querySelector('#lessonSightReveal').click());assert.equal(await page.locator('#lessonSightNames').isVisible(),true);
   await page.evaluate(()=>document.querySelector('#lessonSightReveal').click());assert.equal(await page.locator('#lessonSightNames').isVisible(),false);
   if(process.env.PIANO_SCREEN)await page.screenshot({path:path.join(os.tmpdir(),`piano-score-${width}.png`)});
   await page.locator('#closeLesson').click();
   // All stages expose a tangible end-of-stage piece; start exactly the capstone fixture.
   const caps=await page.evaluate(()=>PIANO_DATA.weeks.flatMap(w=>w.sessions).filter(s=>s.practicePlan?.capstone).map(s=>s.id));
   assert.equal(caps.length,4);
   for(const id of (width===1280?caps:[caps[0]])){
    await page.evaluate(id=>PIANO_APP.openSession(id),id);await choose(page,3);await wait(page,'#lessonCapstone');
    assert.ok((await page.locator('#lessonCapstoneTitle').innerText()).length>0);
    await choose(page,3);await wait(page,'.historic-score');
    await page.waitForFunction(()=>{const i=document.querySelector('.historic-score');return i?.complete&&i.naturalWidth>1000});
    assert.ok((await page.locator('#lessonCapstoneLink').getAttribute('href')).startsWith('https:'));
    await page.locator('#capstoneZoom').click();assert.equal(await page.locator('#capstoneZoom').getAttribute('aria-pressed'),'true');
    await page.locator('#capstoneZoom').click();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    await page.locator('#closeLesson').click();
   }
   // A previous-version completion cannot claim mastery of a different song.
   if(width===1280){
     await page.evaluate(()=>{PIANO_APP.state.completed.w3d4={practical:{passed:true},completedAt:new Date().toISOString()};PIANO_APP.renderAll()});
     assert.match(await page.locator('[data-session="w3d4"].challenge-level').textContent(),/新曲待练/);
     assert.match(await page.locator('.challenge-phase').first().textContent(),/阶段曲目/);
     await page.evaluate(()=>PIANO_APP.openSession('w3d4'));
     await page.evaluate(()=>document.querySelector('#finishSession').click());
     for(const check of await page.locator('#reviewChecks input').all())await check.check();
     await page.locator('#saveCompletion').click();
     assert.equal(await page.evaluate(()=>PIANO_APP.state.completed.w3d4.practical.pieceId),'reinagle-op1-no4');
     assert.match(await page.locator('.challenge-phase').first().textContent(),/已经完成/);
     await page.evaluate(()=>PIANO_APP.openSession('w3d1'));
     await choose(page,3);await wait(page,'.historic-score');
     assert.match(await page.locator('#lessonCapstoneLabel').innerText(),/分段练习/);
     await page.locator('#closeLesson').click();
   }
   // Theme and settings/backup remain accessible, not main navigation features.
   await page.locator('.more-tools summary').click();await page.locator('#openSettings').click();await wait(page,'#settingsModal');
   await page.locator('#openPracticeRecords').click();await wait(page,'#statsPage');assert.equal(await page.locator('#skillReportNote').isVisible(),true);
   await page.locator('#challengeNav').click();await wait(page,'#todayPage');
   if(process.env.PIANO_SCREEN)await page.screenshot({path:path.join(os.tmpdir(),`piano-challenge-${width}.png`)});
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
   assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
   console.log(`Challenge smoke PASS ${width}px: prerequisites, navigation, instrument, suggested clock, self-report-only gate, persisted progress, notation, stage piece, no external requests.`);
   await page.close();
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
