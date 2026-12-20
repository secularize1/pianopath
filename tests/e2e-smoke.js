#!/usr/bin/env node
/**
 * PianoPath end-to-end smoke test.
 * Run: NODE_PATH=<node_modules> node tests/e2e-smoke.js
 * Or:  npm i -D playwright && npx playwright install chromium && node tests/e2e-smoke.js
 */
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const EXPECTED_RHYTHM_KEYS = Object.freeze({
  white: ['z', 'x', 'c', 'v', 'b', 'n', 'm', ',', '.', '/', 'N1', 'N2', 'N3', 'N4', 'N5', 'N6'],
  black: ['a', 's', 'f', 'g', 'h', 'k', 'l', ';', "'", 'Enter']
});

const INDEX = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const executablePath = process.env.CHROME_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

(async () => {
  const browser = await chromium.launch({ executablePath, headless: true });
  const results = [];
  for (const [name, width, height] of [['desktop', 1440, 1000], ['mobile', 390, 844]]) {
    const context = await browser.newContext({ viewport: { width, height }, locale: 'zh-CN', colorScheme: 'light', ...(name === 'mobile' ? { hasTouch: true, isMobile: true } : {}) });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto(INDEX, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(900);

    assert.equal(errors.length, 0, `${name}: startup errors: ${errors.join('; ')}`);
    assert.equal(await page.evaluate(() => typeof window.PIANO_APP.openPlayAlong), 'function', `${name}: play-along API not exposed`);
    assert.equal(await page.locator('#onboardingModal').isVisible(), false);
    await page.locator('#studioPlan').click();
    assert.equal(await page.locator('#onboardingModal').isVisible(), true, `${name}: onboarding missing`);
    assert.equal(await page.locator('#onboardingModal').getAttribute('aria-hidden'), 'false', `${name}: open modal should be exposed to assistive tech`);
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'onboardingTitle', `${name}: onboarding should announce the goal first`);
    const onboardingFocus = await page.evaluate(() => ({
      modal: window.PIANO_APP.getModalFocusState().currentModal,
      inside: Boolean(document.activeElement.closest('#onboardingModal'))
    }));
    assert.equal(onboardingFocus.modal, 'onboardingModal', `${name}: modal focus was not activated`);
    assert.equal(onboardingFocus.inside, true, `${name}: opening modal did not move focus inside`);
    assert.equal(await page.evaluate(() => document.querySelector('#appShell').inert), true, `${name}: background stayed interactive under modal`);
    for (let i = 0; i < 6; i += 1) await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('#onboardingModal'))), true, `${name}: Tab escaped the modal`);
    await page.keyboard.press('Shift+Tab');
    assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('#onboardingModal'))), true, `${name}: Shift+Tab escaped the modal`);
    assert.equal(await page.locator('#onboardingForm .choice-chip').count(), 9, `${name}: onboarding choices incorrect`);
    assert.equal(await page.locator('[data-group="level"] [data-value="zero"]').getAttribute('aria-pressed'), 'true', `${name}: selected onboarding choice is not exposed`);
    await page.locator('[data-group="level"] [data-value="basic"]').click();
    assert.equal(await page.locator('[data-group="level"] [data-value="basic"]').getAttribute('aria-pressed'), 'true', `${name}: onboarding selection state did not update`);
    assert.equal(await page.locator('[data-group="level"] [data-value="zero"]').getAttribute('aria-pressed'), 'false', `${name}: previous onboarding choice stayed selected`);
    await page.locator('#onboardingSubmit').click();
    await page.waitForTimeout(800);
    assert.equal(await page.locator('#lessonModal').isVisible(), true, `${name}: first lesson did not open`);
    await page.locator('#metronomeToggle').click();
    assert.equal(await page.locator('#metronomeLabel').innerText(), '60', `${name}: lesson metronome did not start`);
    await page.locator('#metronomeToggle').click();
    assert.equal(await page.locator('#metronomeLabel').innerText(), '72', `${name}: lesson tempo did not advance`);
    await page.locator('#timerToggle').click();
    assert.equal(await page.locator('#metronomeToggle').getAttribute('aria-pressed'), 'false', `${name}: lesson metronome stayed on while paused`);
    await page.locator('#timerToggle').click();
    assert.equal(await page.locator('#lessonSteps .lesson-step').count(), 7, `${name}: lesson should have 7 steps`);
    assert.match(await page.locator('#stepDetail').innerText(), /身体对位/, `${name}: first lesson did not use its own setup goal`);
    assert.match(await page.locator('#lessonPassStandard').innerText(), /C–D–E–F–G/, `${name}: first lesson pass standard missing`);
    const curriculumVariety = await page.evaluate(() => ['w1d1', 'w6d1', 'w12d1'].map((id) => {
      const lesson = window.PIANO_APP.findSession(id);
      return {
        id,
        setup: lesson?.steps.find((step) => step.key === 'setup')?.detail || '',
        focus: lesson?.steps.find((step) => step.key === 'focus')?.detail || '',
        learn: lesson?.steps.find((step) => step.key === 'learn')?.detail || ''
      };
    }));
    assert.equal(new Set(curriculumVariety.map((lesson) => lesson.setup)).size, 3, `${name}: setup copy did not change across curriculum weeks`);
    assert.equal(new Set(curriculumVariety.map((lesson) => lesson.focus)).size, 3, `${name}: orientation copy did not change across curriculum weeks`);
    assert.equal(new Set(curriculumVariety.map((lesson) => lesson.learn)).size, 3, `${name}: core drill copy did not change across curriculum weeks`);
    assert.match(curriculumVariety[1].focus, /换踏板/, `${name}: week 6 did not use pedal-specific orientation`);
    assert.match(curriculumVariety[2].learn, /走台/, `${name}: week 12 did not use performance-specific drill`);
    await page.locator('#completeStep').click();
    await page.waitForTimeout(80);
    assert.match(await page.locator('#stepDetail').innerText(), /黑键两两|中央 C/, `${name}: second lesson step did not use its own orientation drill`);
    await page.locator('#closeLesson').click();
    await page.waitForTimeout(180);
    assert.match(await page.locator('#homeLessonIndex').innerText(), /继续 · 上次停在第 2 段/, `${name}: main lesson interruption was not exposed`);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(500);
    await page.evaluate(() => window.PIANO_APP.updateNav('today'));
    await page.locator('#startToday').click();
    await page.waitForTimeout(220);
    assert.equal(await page.locator('.lesson-step.active .lesson-step-num').innerText(), '02', `${name}: main lesson did not resume after reload`);
    await page.locator('#openPlayAlong').click();
    await page.waitForTimeout(250);
    assert.equal(await page.locator('#playAlongModal').isVisible(), true, `${name}: play-along modal missing`);
    assert.equal(await page.locator('#playAlongReady').isVisible(), true, `${name}: play-along ready state missing`);
    const demoAttacks = () => page.evaluate(() => {
      const audio = window.PIANO_APP.getAudioSnapshot();
      return audio.sampledPlaybackCount + audio.synthPlaybackCount;
    });
    const beforeDemo = await demoAttacks();
    await page.locator('#playAlongListen').click();
    assert.ok(await demoAttacks() > beforeDemo);
    await page.locator('#closePlayAlong').click();
    const afterClose = await demoAttacks();
    await page.waitForTimeout(520);
    assert.equal(await demoAttacks(), afterClose, 'closed demo continued playing');
    await page.locator('#openPlayAlong').click();
    await page.locator('#playAlongListen').click();
    await page.locator('#playAlongStart').click();
    const afterStart = await demoAttacks();
    await page.waitForTimeout(520);
    assert.equal(await demoAttacks(), afterStart, 'demo continued into practice');
    assert.equal(await page.locator('#playAlongPractice').isVisible(), true, `${name}: play-along practice state missing`);
    assert.match(await page.locator('#playAlongInputNote').innerText(), /白键 Z X C V B N M/, `${name}: play-along mapping hint drifted`);
    assert.match(await page.locator('#playAlongPatternTitle').innerText(), /C 五指位 · 右手/, `${name}: play-along did not load the current lesson`);
    const sequenceLength = await page.locator('#playAlongSequence .playalong-note').count();
    assert.ok(sequenceLength >= 5, `${name}: lesson play-along sequence is too short`);
    await page.keyboard.down(',');
    await page.keyboard.down(','); // key repeat must not answer the next note
    await page.keyboard.up(',');
    const practiceState = () => page.evaluate(() => window.PIANO_APP.getPlayAlongSnapshot());
    assert.equal((await practiceState()).index, 1);
    assert.equal((await practiceState()).mistakes, 0);
    assert.equal(await page.evaluate(() => window.PIANO_APP.getPerformanceSnapshot().lastPianoMidi), 60);
    const dKey = await page.locator('.playalong-key[data-playalong-midi="62"]').boundingBox();
    await page.mouse.move(dKey.x + dKey.width / 2, dKey.y + dKey.height * .84);
    await page.mouse.down();
    assert.equal((await practiceState()).index, 2, 'press should sound before release');
    assert.equal(await page.evaluate(() => window.PIANO_APP.getPerformanceSnapshot().lastPianoMidi), 62);
    await page.mouse.up();
    assert.equal((await practiceState()).mistakes, 0, 'click should not answer twice');
    const wrongMidi = String((Number(await page.locator('#playAlongTarget').getAttribute('data-midi')) + 1));
    await page.locator(`.playalong-key[data-playalong-midi="${wrongMidi}"]`).click();
    await page.waitForTimeout(90);
    assert.match(await page.locator('#playAlongFeedback').innerText(), /目标音是/, `${name}: wrong note got no recovery cue`);
    assert.equal(await page.evaluate(() => window.PIANO_APP.getPlayAlongSnapshot().lessonId), 'w1d1', `${name}: play-along lost the lesson identity`);
    const remainingNotes = await page.evaluate((total) => Math.max(0, total - window.PIANO_APP.getPlayAlongSnapshot().index), sequenceLength);
    for (let i = 0; i < remainingNotes; i += 1) {
      const targetMidi = await page.locator('#playAlongTarget').getAttribute('data-midi');
      await page.locator(`.playalong-key[data-playalong-midi="${targetMidi}"]`).click();
      await page.waitForTimeout(60);
    }
    assert.equal(await page.locator('#playAlongResult').isVisible(), true, `${name}: play-along result missing`);
    assert.match(await page.locator('#playAlongResultMessage').innerText(), /课程|稳定|过关/, `${name}: play-along result is not tied to the curriculum`);
    const playAlongState = await page.evaluate(() => JSON.parse(localStorage.getItem('pianopath-state-v1')).playAlong);
    assert.ok(playAlongState && Object.keys(playAlongState).length > 0, `${name}: play-along progress not saved`);
    await page.locator('#closePlayAlong').click();
    await page.waitForTimeout(180);
    assert.equal(await page.locator('#lessonModal').isVisible(), true, `${name}: play-along did not return to lesson`);
    assert.equal(await page.evaluate(() => window.PIANO_APP.getModalFocusState().currentModal), 'lessonModal', `${name}: focus did not return to parent lesson modal`);
    assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('#lessonModal'))), true, `${name}: focus did not return inside parent lesson`);
    await page.locator('#openCheckpoint').click();
    await page.waitForTimeout(250);
    assert.equal(await page.locator('#checkpointPanel').isVisible(), true, `${name}: mastery checkpoint missing`);
    assert.equal(await page.locator('#checkpointContext').innerText(), '定向 · 键盘与节拍', `${name}: checkpoint did not follow the resumed practice step`);
    assert.match(await page.locator('#checkpointQuestion').innerText(), /进入今天的练习前/, `${name}: orientation step used a generic checkpoint question`);
    for (let i = 0; i < 3; i += 1) {
      const options = await page.locator('.checkpoint-option').all();
      await options[0].click();
      await page.waitForTimeout(100);
      if (i === 1) {
        assert.match(await page.locator('#checkpointFeedback').innerText(), /先记住这一点/, `${name}: wrong answer did not surface a correction cue`);
      }
      await page.locator('#checkpointNext').click();
      await page.waitForTimeout(150);
    }
    assert.equal(await page.locator('#checkpointDone').isVisible(), true, `${name}: mastery result missing`);
    assert.equal(await page.locator('#checkpointMistakes').isVisible(), true, `${name}: failed mastery did not list mistakes`);
    assert.equal(await page.locator('#checkpointMistakeList li').count(), 2, `${name}: wrong mastery question count incorrect`);
    assert.equal(await page.locator('#checkpointRetryWrong').isVisible(), true, `${name}: failed mastery has no retry action`);
    const failedCheckpoint = await page.evaluate(() => window.PIANO_APP.getCheckpointSnapshot());
    assert.deepEqual(failedCheckpoint.mastery.lastMistakes.map((item) => item.focus), ['缩到 2–4 小节，分手慢练', '右手 C–D–E–F–G 逐指落键，每音 4 拍；第 4、5 指不塌掌'], `${name}: wrong-answer focus was not persisted`);
    assert.deepEqual(failedCheckpoint.mastery.lastMissedSkills, ['technique', 'practice'], `${name}: wrong-answer skills were not persisted`);
    await page.locator('#checkpointRetryWrong').click();
    await page.waitForTimeout(180);
    const retryCheckpoint = await page.evaluate(() => window.PIANO_APP.getCheckpointSnapshot());
    assert.equal(retryCheckpoint.retryMode, true, `${name}: mistake retry mode did not start`);
    assert.equal(retryCheckpoint.questionCount, 2, `${name}: mistake retry should include only wrong questions`);
    assert.equal(await page.locator('#checkpointMistakes').isVisible(), false, `${name}: mistake list stayed visible during retry`);
    assert.equal(await page.locator('.checkpoint-option').count(), 3, `${name}: retry question options missing`);
    await page.locator('#closeCheckpoint').click();
    await page.waitForTimeout(150);
    await page.evaluate(() => window.PIANO_APP.renderAll());
    const failedMastery = await page.evaluate(() => JSON.parse(localStorage.getItem('pianopath-state-v1')).mastery);
    assert.ok(failedMastery && Object.values(failedMastery).some((item) => item.best < 67), `${name}: failed mastery not persisted`);
    await page.locator('#finishSession').click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#completeModal').isVisible(), true, `${name}: failed completion modal missing`);
    assert.match(await page.locator('#completeSummary').innerText(), /67%/, `${name}: mastery pass threshold not explained`);
    assert.equal(await page.locator('#completeXp').innerText(), '+0', `${name}: failed mastery awarded lesson XP`);
    assert.equal(await page.locator('#completeStreak').innerText(), '1', `${name}: completion did not preview the saved streak`);
    await page.locator('#saveCompletion').click();
    await page.waitForTimeout(900);
    assert.equal(errors.length, 0, `${name}: failed-review runtime errors: ${errors.join('; ')}`);
    assert.equal(await page.locator('#lessonModal').isVisible(), true, `${name}: failed lesson did not reopen for practice`);
    assert.equal(await page.locator('#lessonTitle').innerText(), '找到中央 C', `${name}: failed mastery unlocked next lesson`);
    const completedAfterFail = await page.evaluate(() => JSON.parse(localStorage.getItem('pianopath-state-v1')).completed || {});
    assert.equal(Object.keys(completedAfterFail).length, 0, `${name}: failed mastery was marked complete`);
    assert.equal(await page.locator('#dailyQuestList .daily-quest').first().getAttribute('class'), 'daily-quest done', `${name}: failed mastery attempt did not count as lesson practice`);
    assert.equal(await page.locator('.home-route #routeMain').getAttribute('class'), 'done', `${name}: failed mastery attempt did not complete the main route step`);
    assert.equal(await page.locator('.home-route #routeCheck').getAttribute('class'), 'active', `${name}: failed mastery did not make the check the current step`);
    const queuedReview = await page.evaluate(() => JSON.parse(localStorage.getItem('pianopath-state-v1')).reviews?.['w1d1']);
    assert.ok(queuedReview?.dueAt, `${name}: failed mastery was not scheduled for review`);
    assert.match(queuedReview?.focus || '', /缩到 2–4 小节/, `${name}: review queue lost the mistake focus`);
    const mistakeCoach = await page.evaluate(() => window.PIANO_APP.getMistakeCoach());
    assert.equal(mistakeCoach.sessionId, 'w1d1', `${name}: home mistake coach points at the wrong lesson`);
    assert.match(mistakeCoach.focus, /缩到 2–4 小节/, `${name}: home mistake coach has no actionable focus`);
    await page.locator('#closeLesson').click();
    await page.waitForTimeout(220);
    assert.equal(await page.locator('#homeMistakeCoach').isVisible(), true, `${name}: home mistake coach missing after failed mastery`);
    assert.match(await page.locator('#homeMistakeFocus').innerText(), /缩到 2–4 小节/, `${name}: home mistake coach focus missing`);
    await page.locator('#openMistakeCoach').click();
    await page.waitForTimeout(760);
    assert.equal(await page.locator('#lessonModal').isVisible(), true, `${name}: mistake coach did not open the lesson`);
    assert.equal(await page.locator('#checkpointPanel').isVisible(), true, `${name}: mistake coach did not open the mastery panel`);
    await page.locator('#closeCheckpoint').click();
    await page.locator('#completeStep').click();
    await page.waitForTimeout(100);
    await page.locator('#openCheckpoint').click();
    await page.waitForTimeout(180);
    assert.equal(await page.locator('#checkpointContext').innerText(), '技术 · 技术闭环', `${name}: checkpoint did not follow the active technical step`);
    assert.match(await page.locator('#checkpointQuestion').innerText(), /技术练习/, `${name}: technical step used a generic checkpoint question`);
    await page.locator('#closeCheckpoint').click();
    await page.locator('#closeLesson').click();
    await page.waitForTimeout(220);
    await page.locator('#startToday').click();
    await page.waitForTimeout(260);

    // The retry resumes on the technical step, so all three technical answers are correct.
    await page.locator('#openCheckpoint').click();
    await page.waitForTimeout(250);
    assert.equal(await page.locator('#checkpointContext').innerText(), '技术 · 技术闭环', `${name}: retry did not keep the technical checkpoint context`);
    for (const choice of [1, 1, 1]) {
      await page.locator(`.checkpoint-option[data-checkpoint-option="${choice}"]`).click();
      await page.waitForTimeout(120);
      await page.locator('#checkpointNext').click();
      await page.waitForTimeout(170);
    }
    assert.equal(await page.locator('#checkpointScore').innerText(), '3 / 3', `${name}: correct mastery answers not scored`);
    await page.locator('#checkpointFinish').click();
    await page.waitForTimeout(150);
    await page.locator('#finishSession').click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#completeModal').isVisible(), true, `${name}: passing completion modal missing`);
    assert.match(await page.locator('#completeSummary').innerText(), /还剩 3 次|最后一次/, `${name}: wrong completion summary`);
    await page.locator('#saveCompletion').click();
    await page.waitForTimeout(1000);
    assert.equal(await page.locator('#lessonModal').isVisible(), true, `${name}: next lesson did not open`);
    assert.equal(await page.locator('#lessonTitle').innerText(), '左手也说话', `${name}: wrong next lesson`);
    await page.locator('#closeLesson').click();
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#homeMistakeCoach').isVisible(), false, `${name}: recovered mastery left the mistake coach visible`);
    const lessonXp = Number((await page.locator('#xpValue').innerText()).replace(/\D/g, ''));
    assert.ok(lessonXp >= 30, `${name}: lesson or play-along XP not awarded`);

    assert.equal(await page.locator('#homeWeekTrail .week-trail-item').count(), 4, `${name}: week trail incomplete`);
    assert.equal(await page.locator('#homeWeekTrail .week-trail-item.locked').count(), 2, `${name}: sequential locks incorrect`);
    assert.equal(await page.locator('.home-route span').count(), 3, `${name}: learning route incomplete`);
    assert.equal(await page.locator('#stageGrid .stage-card').count(), 5, `${name}: long-term stages incomplete`);
    assert.equal(await page.locator('#stageGrid .stage-card .stage-start').count(), 5, `${name}: stage practice entry missing`);
    await page.evaluate(() => window.PIANO_APP.updateNav('path'));
    await page.waitForTimeout(180);
    await page.locator('#stageGrid [data-stage-practice="build"]').click();
    await page.waitForTimeout(350);
    assert.equal(await page.locator('#lessonModal').isVisible(), true, `${name}: stage practice did not open`);
    assert.equal(await page.locator('#lessonSteps .lesson-step').count(), 6, `${name}: stage practice steps wrong`);
    assert.match(await page.locator('#lessonPlanLength').innerText(), /阶段训练/, `${name}: stage practice label wrong`);
    for (let i = 0; i < 6; i += 1) {
      await page.locator('#completeStep').click();
      await page.waitForTimeout(35);
    }
    assert.equal(await page.locator('#completeModal').isVisible(), true, `${name}: stage completion summary missing`);
    await page.locator('#saveCompletion').click();
    await page.waitForTimeout(250);
    const stageHistory = await page.evaluate(() => JSON.parse(localStorage.getItem('pianopath-state-v1')).history[0]);
    assert.equal(stageHistory.type, 'stage', `${name}: stage practice was not saved with its own type`);
    assert.equal(stageHistory.stageId, 'build', `${name}: stage practice lost its stage identity`);
    assert.equal(await page.locator('#pathPage').isVisible(), true, `${name}: stage completion did not return to learning path`);
    await page.evaluate(() => window.PIANO_APP.updateNav('today'));
    await page.waitForTimeout(180);
    assert.equal(await page.locator('.home-route span.active').count(), 1, `${name}: active route step missing`);
    assert.equal(await page.locator('.home-route #routeMain').getAttribute('class'), 'done', `${name}: completed lesson not reflected in daily route`);
    assert.equal(await page.locator('.home-route #routeCheck').getAttribute('class'), 'done', `${name}: passed mastery not reflected in daily route`);
    assert.equal(await page.locator('.home-route #routeDone').getAttribute('class'), 'done active', `${name}: daily completion not reflected in route`);
    assert.equal(await page.locator('.game-lab-grid .game-tile').count(), 4, `${name}: game lab incomplete`);
    assert.equal(await page.locator('#startFreePianoHome').isVisible(), true, `${name}: home free-play entry missing`);
    assert.equal(await page.locator('#themeToggle').getAttribute('aria-pressed'), 'false', `${name}: light-theme toggle state is truthful`);
    assert.equal(await page.locator('#themeToggle').getAttribute('aria-label'), '切换深色模式', `${name}: light-theme toggle label is truthful`);
    await page.evaluate(() => {
      const toggle = document.querySelector('#themeToggle');
      if (document.documentElement.dataset.theme !== 'dark') toggle.click();
    });
    await page.waitForTimeout(80);
    const darkSurfaces = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      togglePressed: document.querySelector('#themeToggle')?.getAttribute('aria-pressed'),
      gameLab: getComputedStyle(document.querySelector('.home-game-lab')).backgroundColor,
      gameTile: getComputedStyle(document.querySelector('.note-game-tile')).backgroundColor,
      freePianoTile: getComputedStyle(document.querySelector('.free-piano-game-tile')).backgroundColor,
      dailyQuest: getComputedStyle(document.querySelector('.daily-quest')).backgroundColor
    }));
    assert.equal(darkSurfaces.theme, 'dark', `${name}: dark theme did not activate`);
    assert.equal(darkSurfaces.togglePressed, 'true', `${name}: dark theme toggle state is stale`);
    for (const [key, value] of Object.entries(darkSurfaces)) {
      if (key === 'theme' || key === 'togglePressed') continue;
      assert.ok(!/rgb\(255, 255, 255\)|rgba\(255, 255, 255/.test(value), `${name}: ${key} kept a white surface in dark mode`);
    }
    await page.evaluate(() => {
      const toggle = document.querySelector('#themeToggle');
      if (document.documentElement.dataset.theme === 'dark') toggle.click();
    });
    await page.waitForTimeout(80);
    if (name === 'mobile') {
      for (const selector of ['#startToday', '#quickPractice', '#dueReviewLink', '#profileButton', '#startFreePianoHome']) {
        const box = await page.locator(selector).boundingBox();
        assert.ok(box && box.height >= 44, `${name}: ${selector} touch target is too small`);
      }
    }
    assert.match(await page.locator('#storageStatus').innerText(), /正在准备离线|离线可用|页面可离线 · 音色未缓存完|单文件离线版/, `${name}: offline status should be honest`);
    assert.equal(await page.locator('#startRhythmGame').isVisible(), true, `${name}: note game missing`);
    assert.equal(await page.locator('#startPlayAlongHome').isVisible(), true, `${name}: play-along home entry missing`);
    assert.equal(await page.locator('#startRhythmPianoHome').isVisible(), true, `${name}: rhythm piano entry missing`);
    await page.locator('#startFreePianoHome').click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#rhythmPianoModal').isVisible(), true, `${name}: free-play home entry did not open the piano`);
    assert.equal(await page.locator('#rhythmFreePlay').isVisible(), true, `${name}: free-play home entry did not enter free play`);
    if (await page.locator('#keyboardGuideModal').isVisible()) {
      await page.evaluate(() => {
        document.documentElement.dataset.theme = 'dark';
        document.querySelector('#themeToggle').setAttribute('aria-label', '切换浅色模式');
        document.querySelector('#themeToggle').setAttribute('aria-pressed', 'true');
      });
      const darkTutorial = await page.evaluate(() => {
        const card = document.querySelector('.keyboard-guide-card');
        const map = document.querySelector('#keyboardGuideComputerMap');
        const surface = (element) => getComputedStyle(element).backgroundColor;
        return { card: surface(card), map: surface(map) };
      });
      assert.match(darkTutorial.map, /^rgb\(32, 49, 38\)$/, `${name}: dark-mode computer-key map kept a light surface`);
      assert.notEqual(darkTutorial.card, 'rgb(255, 255, 255)', `${name}: dark-mode tutorial card kept a white surface`);
      await page.evaluate(() => {
        document.documentElement.dataset.theme = 'light';
        document.querySelector('#themeToggle').setAttribute('aria-label', '切换深色模式');
        document.querySelector('#themeToggle').setAttribute('aria-pressed', 'false');
      });
      await page.locator('#closeKeyboardGuide').click();
      await page.waitForTimeout(80);
    }
    await page.locator('#freePlayBack').click();
    await page.waitForTimeout(180);
    await page.locator('#closeRhythmPiano').click();
    await page.evaluate(() => localStorage.removeItem('pianopath-keyboard-guide-seen'));
    await page.waitForTimeout(180);
    await page.locator('#startRhythmPianoHome').click();
    await page.waitForTimeout(250);
    assert.equal(await page.locator('#rhythmPianoModal').isVisible(), true, `${name}: rhythm piano modal missing`);
    assert.equal(await page.locator('#rhythmSongGrid .rhythm-song-card').count(), 12, `${name}: rhythm song picker incomplete`);
    await page.locator('[data-rhythm-filter="入门"]').click();
    assert.equal(await page.locator('#rhythmSongGrid .rhythm-song-card').count(), 6, `${name}: beginner song filter incomplete`);
    await page.locator('[data-rhythm-filter="进阶"]').click();
    assert.equal(await page.locator('#rhythmSongGrid .rhythm-song-card').count(), 2, `${name}: advanced song filter incomplete`);
    assert.equal(await page.locator('[data-rhythm-filter="进阶"]').getAttribute('aria-pressed'), 'true', `${name}: active song filter not exposed`);
    await page.locator('[data-rhythm-filter="流行"]').click();
    assert.equal(await page.locator('#rhythmSongGrid .rhythm-song-card').count(), 4, `${name}: pop song filter incomplete`);
    assert.ok(Number(await page.locator('#rhythmSongGrid .rhythm-song-card').first().getAttribute('data-duration')) >= 30, `${name}: pop practice is too short`);
    await page.locator('[data-rhythm-filter="全部"]').click();
    assert.equal(await page.locator('#rhythmSongGrid .rhythm-song-card').count(), 12, `${name}: all-song filter did not restore songs`);
    const reviewsBeforeFreePlay = await page.evaluate(() => JSON.parse(localStorage.getItem('pianopath-state-v1')).reviews || {});
    const practiceMinutesBeforeFreePlay = await page.evaluate(() => window.PIANO_APP.totalXp());
    const completedBeforeFreePlay = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('pianopath-state-v1')).completed || {}).length);
    assert.equal(await page.locator('#startFreePiano').isVisible(), true, `${name}: free-play entry missing`);
    await page.locator('#startFreePiano').click();
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#keyboardGuideModal').isVisible(), true, `${name}: first free-play tutorial missing`);
    assert.equal(await page.locator('#keyboardGuideRows .keyboard-guide-piano').count(), 1, `${name}: tutorial should use one piano keybed`);
    assert.equal(await page.locator('#keyboardGuideRows .keyboard-guide-whites .keyboard-guide-key').count(), 16, `${name}: tutorial should show 16 white keys`);
    assert.equal(await page.locator('#keyboardGuideRows .keyboard-guide-blacks .keyboard-guide-key').count(), 10, `${name}: tutorial should show 10 black keys`);
    assert.equal(await page.locator('#keyboardGuideRows .keyboard-guide-whites .keyboard-guide-key').first().innerText(), 'Z\nC3', `${name}: keyboard tutorial first key wrong`);
    assert.equal(await page.locator('#keyboardGuideRows .keyboard-guide-whites .keyboard-guide-key').last().innerText(), 'N6\nD5', `${name}: keyboard tutorial last white key wrong`);
    assert.equal(await page.locator('#keyboardGuideRows .keyboard-guide-blacks .keyboard-guide-key').first().innerText(), 'A\nC#3', `${name}: keyboard tutorial first black key wrong`);
    const keyGeometry = await page.evaluate(() => {
      const rect = (selector) => {
        const bounds = document.querySelector(selector).getBoundingClientRect();
        return { left: bounds.left, right: bounds.right, top: bounds.top, bottom: bounds.bottom };
      };
      return {
        c4: rect('.keyboard-guide-key[data-guide-note="60"]'),
        d4: rect('.keyboard-guide-key[data-guide-note="62"]'),
        cs4: rect('.keyboard-guide-key[data-guide-note="61"]'),
        f4: rect('.keyboard-guide-key[data-guide-note="65"]'),
        g4: rect('.keyboard-guide-key[data-guide-note="67"]'),
        fs4: rect('.keyboard-guide-key[data-guide-note="66"]'),
        white: rect('.keyboard-guide-whites .keyboard-guide-key.white'),
        black: rect('.keyboard-guide-blacks .keyboard-guide-key.black')
      };
    });
    assert.ok(keyGeometry.cs4.left > keyGeometry.c4.left && keyGeometry.cs4.right < keyGeometry.d4.right, `${name}: C sharp 4 is not between C4 and D4`);
    assert.ok(keyGeometry.fs4.left > keyGeometry.f4.left && keyGeometry.fs4.right < keyGeometry.g4.right, `${name}: F sharp 4 is not between F4 and G4`);
    const allBlackGeometry = await page.evaluate(() => {
      const piano = document.querySelector('#keyboardGuideRows .keyboard-guide-piano');
      const whites = [...piano.querySelectorAll('.keyboard-guide-whites .keyboard-guide-key')]
        .sort((a, b) => Number(a.dataset.guideNote) - Number(b.dataset.guideNote));
      return [...piano.querySelectorAll('.keyboard-guide-blacks .keyboard-guide-key')]
        .sort((a, b) => Number(a.dataset.guideNote) - Number(b.dataset.guideNote))
        .map((black) => {
          const rect = black.getBoundingClientRect();
          const pair = whites.find((white, index) => {
            const current = white.getBoundingClientRect();
            const next = whites[index + 1]?.getBoundingClientRect();
            return current.left < rect.left && current.right > rect.left && next && rect.right < next.right;
          });
          return { note: black.dataset.guideNote, pair: pair ? [pair.dataset.guideNote, whites[whites.indexOf(pair) + 1].dataset.guideNote] : [] };
        });
    });
    const expectedBlackPairs = {
      '49': ['48', '50'], '51': ['50', '52'], '54': ['53', '55'], '56': ['55', '57'], '58': ['57', '59'],
      '61': ['60', '62'], '63': ['62', '64'], '66': ['65', '67'], '68': ['67', '69'], '70': ['69', '71']
    };
    for (const black of allBlackGeometry) {
      assert.deepEqual(black.pair, expectedBlackPairs[black.note], `${name}: black key ${black.note} is not between its real piano neighbors`);
    }
    const keyLabels = await page.evaluate(() => [...document.querySelectorAll('#keyboardGuideRows .keyboard-guide-key b')].map((label) => {
      const style = getComputedStyle(label);
      return { text: label.textContent, opacity: style.opacity, fontSize: parseFloat(style.fontSize), clipped: label.scrollWidth > label.clientWidth + 1 };
    }));
    for (const label of keyLabels) {
      assert.equal(label.opacity, '1', `${name}: key label ${label.text} is transparent`);
      assert.ok(label.fontSize >= 9, `${name}: key label ${label.text} is too small`);
      assert.equal(label.clipped, false, `${name}: key label ${label.text} is clipped`);
    }
    const computerMap = await page.evaluate(() => {
      const map = document.querySelector('#keyboardGuideComputerMap');
      const keys = [...map.querySelectorAll('.keyboard-guide-computer-key')];
      return {
        count: keys.length,
        black: keys.filter((key) => key.closest('.keyboard-guide-computer-row.top') && !key.classList.contains('gap')).map((key) => key.dataset.computerCode),
        gaps: keys.filter((key) => key.classList.contains('gap')).map((key) => key.dataset.computerCode),
        white: [...map.querySelectorAll('.keyboard-guide-computer-row.bottom .keyboard-guide-computer-key')].map((key) => key.dataset.computerCode),
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
      };
    });
    assert.equal(computerMap.count, 28, `${name}: computer-key map should show 12 black-row positions and 16 white keys`);
    assert.deepEqual(computerMap.black, ['KeyA', 'KeyS', 'KeyF', 'KeyG', 'KeyH', 'KeyK', 'KeyL', 'Semicolon', 'Quote', 'Enter'], `${name}: computer-key black row drifted`);
    assert.deepEqual(computerMap.gaps, ['KeyD', 'KeyJ'], `${name}: computer-key map should expose the D/J real-piano gaps`);
    assert.deepEqual(computerMap.white, ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash', 'Numpad1', 'Numpad2', 'Numpad3', 'Numpad4', 'Numpad5', 'Numpad6'], `${name}: computer-key white row drifted`);
    assert.equal(computerMap.overflow, 0, `${name}: computer-key map caused page overflow`);
    assert.equal(await page.locator('#keyboardGuideComputerMap [data-computer-code="Numpad7"]').count(), 0, `${name}: numpad 7 must not be part of the black-key map`);
    const tinyComputerKeys = await page.evaluate(() => [...document.querySelectorAll('#keyboardGuideComputerMap .keyboard-guide-computer-key')]
      .filter((key) => {
        const bounds = key.getBoundingClientRect();
        return bounds.width < 28 || bounds.height < 40;
      })
      .map((key) => key.dataset.computerCode));
    assert.deepEqual(tinyComputerKeys, [], `${name}: computer-key map contains a clipped or tiny key`);
    const computerGeometry = await page.evaluate(() => {
      const map = document.querySelector('#keyboardGuideComputerMap');
      const white = [...map.querySelectorAll('.bottom .keyboard-guide-computer-key')].map((key) => {
        const bounds = key.getBoundingClientRect();
        return { code: key.dataset.computerCode, center: bounds.left + bounds.width / 2 };
      });
      const expectedPairs = {
        KeyA: [0, 1], KeyS: [1, 2], KeyD: [2, 3], KeyF: [3, 4], KeyG: [4, 5], KeyH: [5, 6],
        KeyJ: [6, 7], KeyK: [7, 8], KeyL: [8, 9], Semicolon: [10, 11], Quote: [11, 12], Enter: [12, 13]
      };
      return [...map.querySelectorAll('.top .keyboard-guide-computer-key')].map((key) => {
        const bounds = key.getBoundingClientRect();
        const pair = expectedPairs[key.dataset.computerCode];
        const expected = (white[pair[0]].center + white[pair[1]].center) / 2;
        return { code: key.dataset.computerCode, offset: Math.abs(bounds.left + bounds.width / 2 - expected), gap: key.classList.contains('gap') };
      });
    });
    assert.equal(computerGeometry.length, 12, `${name}: computer-key black layer is incomplete`);
    for (const key of computerGeometry) {
      assert.ok(key.offset <= 2, `${name}: ${key.code} is not aligned to its real white-key gap`);
    }
    assert.equal(computerGeometry.find((key) => key.code === 'KeyD').gap, true, `${name}: D should be shown as a real-piano gap`);
    assert.equal(computerGeometry.find((key) => key.code === 'KeyJ').gap, true, `${name}: J should be shown as a real-piano gap`);
    const pianoLabels = await page.evaluate(() => [...document.querySelectorAll('#freePlayKeyboard .rhythm-key small')].map((label) => {
      const style = getComputedStyle(label);
      return { text: label.textContent, opacity: style.opacity, fontSize: parseFloat(style.fontSize), clipped: label.scrollWidth > label.clientWidth + 1 };
    }));
    for (const label of pianoLabels) {
      assert.equal(label.opacity, '1', `${name}: piano key label ${label.text} is transparent`);
      assert.ok(label.fontSize >= 9, `${name}: piano key label ${label.text} is too small`);
      assert.equal(label.clipped, false, `${name}: piano key label ${label.text} is clipped`);
    }
    assert.ok(keyGeometry.black.top >= keyGeometry.white.top - 1 && keyGeometry.black.bottom < keyGeometry.white.bottom - 8, `${name}: black keys are not layered over the upper portion of white keys`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, `${name}: keyboard tutorial overflow`);
    if (name === 'mobile') {
      assert.equal(await page.evaluate(() => { const bed = document.querySelector('.keyboard-guide-keybed'); return bed.scrollWidth <= bed.clientWidth + 1; }), true, `${name}: keyboard tutorial should fit without internal scrolling`);
    }
    assert.equal(await page.locator('.keyboard-guide-key.target').getAttribute('data-guide-note'), '48', `${name}: first tutorial target missing`);
    await page.keyboard.press('z');
    await page.waitForTimeout(40);
    assert.equal(await page.locator('#keyboardGuideCount').innerText(), '1 / 3', `${name}: tutorial keyboard progress wrong`);
    assert.equal(await page.locator('.keyboard-guide-key.target').getAttribute('data-guide-note'), '49', `${name}: second tutorial target missing`);
    assert.equal(await page.locator('#keyboardGuideComputerMap .keyboard-guide-computer-key.target').getAttribute('data-computer-code'), 'KeyA', `${name}: computer map did not follow the tutorial target`);
    await page.keyboard.press('a');
    await page.waitForTimeout(40);
    assert.equal(await page.locator('#keyboardGuideCount').innerText(), '2 / 3', `${name}: second tutorial key did not advance`);
    assert.match(await page.locator('#keyboardGuideStatus').innerText(), /D3/, `${name}: tutorial did not point to the next white key`);
    await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: '某', code: 'KeyX', bubbles: true })));
    await page.waitForTimeout(40);
    assert.equal(await page.locator('#keyboardGuideStatus').innerText(), '三键都找到了，开始弹吧。', `${name}: tutorial third-key preview failed`);
    assert.equal(await page.locator('#keyboardGuideCount').innerText(), '3 / 3 ✓', `${name}: tutorial completion count wrong`);
    assert.equal(await page.locator('.keyboard-guide-progress').getAttribute('class'), 'keyboard-guide-progress complete', `${name}: tutorial completion state missing`);
    await page.locator('#keyboardGuideComputerMap [data-computer-code="Enter"]').focus();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(60);
    assert.equal(await page.locator('#keyboardGuideComputerMap [data-computer-code="Enter"]').evaluate((key) => key.classList.contains('pressed')), true, `${name}: Enter on the computer-key map did not play A sharp 4`);
    assert.equal((await page.evaluate(() => window.PIANO_APP.getFreePianoSnapshot())).keyCount, 0, `${name}: tutorial previews polluted free-play stats`);
    await page.locator('#keyboardGuideStart').focus();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(180);
    assert.equal(await page.locator('#keyboardGuideModal').isVisible(), false, `${name}: Enter did not activate the focused tutorial CTA`);
    await page.waitForTimeout(150);
    assert.equal(await page.locator('#rhythmFreePlay').isVisible(), true, `${name}: free-play panel missing`);
    assert.equal(await page.locator('#freePlayLandscape').isVisible(), true, `${name}: free-play landscape control missing`);
    if (name === 'mobile') {
      if (!(await page.evaluate(() => window.PIANO_APP.getPianoLandscapeSnapshot().requested))) {
        await page.evaluate(() => window.PIANO_APP.enterPianoLandscape());
      }
      await page.waitForTimeout(350);
      const landscapeMode = await page.evaluate(() => {
        const modal = document.querySelector('#rhythmPianoModal');
        const card = document.querySelector('#rhythmPianoCard');
        const keyboard = document.querySelector('#freePlayKeyboard');
        return {
          snapshot: window.PIANO_APP.getPianoLandscapeSnapshot(),
          forced: modal.classList.contains('piano-force-landscape'),
          card: { width: card.offsetWidth, height: card.offsetHeight },
          keyboard: { width: keyboard.offsetWidth, height: keyboard.offsetHeight },
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          button: document.querySelector('#freePlayLandscape').innerText
        };
      });
      assert.equal(landscapeMode.snapshot.requested, true, `${name}: landscape request not recorded`);
      assert.equal(landscapeMode.forced, true, `${name}: portrait phone should use rotated landscape fallback`);
      assert.ok(landscapeMode.card.width > landscapeMode.card.height, `${name}: rotated piano card is not horizontal`);
      assert.ok(landscapeMode.keyboard.width > 500, `${name}: landscape piano keys are not wide enough`);
      assert.ok(landscapeMode.keyboard.height >= 90, `${name}: landscape piano keys are too short`);
      assert.equal(landscapeMode.overflow, 0, `${name}: landscape fallback creates horizontal overflow`);
      assert.match(landscapeMode.button, /退出横屏/, `${name}: landscape control state did not update`);
      await page.evaluate(() => window.PIANO_APP.exitPianoLandscape());
      await page.waitForTimeout(220);
      assert.equal(await page.evaluate(() => window.PIANO_APP.getPianoLandscapeSnapshot().requested), false, `${name}: landscape mode did not exit`);
    }
    assert.equal(await page.locator('#freeMetronomeToggle').isVisible(), true, `${name}: free-play metronome missing`);
    assert.equal(await page.locator('#freeTempoValue').innerText(), '80', `${name}: free-play default tempo wrong`);
    await page.locator('#freeTempoUp').click();
    assert.equal(await page.locator('#freeTempoValue').innerText(), '84', `${name}: free-play tempo increment wrong`);
    await page.locator('#freeMetronomeToggle').click();
    await page.waitForTimeout(180);
    const metronome = await page.evaluate(() => window.PIANO_APP.getFreeMetronomeSnapshot());
    assert.equal(metronome.active, true, `${name}: free-play metronome did not start`);
    assert.equal(metronome.bpm, 84, `${name}: free-play metronome tempo drift`);
    assert.ok(metronome.beats.some(Boolean), `${name}: free-play beat indicator did not animate`);
    await page.waitForTimeout(750);
    assert.ok((await page.evaluate(() => window.PIANO_APP.getFreeMetronomeSnapshot().beats.filter(Boolean).length)) <= 1, `${name}: beat indicator should have one active beat`);
    await page.locator('#freeMetronomeToggle').click();
    assert.equal(await page.evaluate(() => window.PIANO_APP.getFreeMetronomeSnapshot().active), false, `${name}: free-play metronome did not stop`);
    await page.waitForTimeout(60);
    assert.equal(await page.locator('#freePlayKeyboard .rhythm-key').count(), 26, `${name}: free-play keyboard should stay touch-sized`);
    assert.equal(await page.locator('#freePlayKeyboard .rhythm-key.white').count(), 16, `${name}: free-play white-key count wrong`);
    assert.deepEqual(await page.evaluate(() => window.PIANO_APP.getFreePianoSnapshot()), {
      active: true,
      octaveOffset: 0,
      range: 'C3–D5',
      lastNote: '按下琴键开始',
      keyCount: 0,
      uniqueNotes: 0
    }, `${name}: free-play initial state wrong`);
    await page.locator('#freePlayKeyboard .rhythm-key[data-note="60"]').click();
    await page.waitForTimeout(100);
    assert.equal(await page.locator('#freePlayNote').innerText(), 'C4', `${name}: free-play touch note feedback wrong`);
    assert.equal(await page.locator('#freePlayKeyCount').innerText(), '1 次触键', `${name}: free-play key counter wrong`);
    assert.equal(await page.locator('#freePlayUniqueCount').innerText(), '1 个音', `${name}: free-play unique-note counter wrong`);
    const audioAfterFirstNote = await page.evaluate(() => window.PIANO_APP.getAudioSnapshot());
    assert.ok(audioAfterFirstNote.sampledPlaybackCount + audioAfterFirstNote.synthPlaybackCount > 0, `${name}: piano produced no audible sound`);
    await page.locator('#freeOctaveUp').click();
    await page.waitForTimeout(80);
    assert.equal(await page.locator('#freePlayOctaveLabel').innerText(), 'C4–D6', `${name}: free-play octave-up range wrong`);
    await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', bubbles: true })));
    await page.waitForTimeout(80);
    assert.equal(await page.locator('#freePlayNote').innerText(), 'C#5', `${name}: free-play computer keyboard did not transpose`);
    await page.locator('#freeOctaveUp').click();
    assert.equal(await page.locator('#freePlayOctaveLabel').innerText(), 'C5–D7', `${name}: free-play high range wrong`);
    assert.equal(await page.locator('#freeOctaveUp').isDisabled(), true, `${name}: free-play high octave should stop at range limit`);
    for (let i = 0; i < 2; i += 1) await page.locator('#freeOctaveDown').click();
    assert.equal(await page.locator('#freePlayOctaveLabel').innerText(), 'C3–D5', `${name}: free-play octave-down range wrong`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(180);
    assert.equal(await page.locator('#rhythmFreePlay').isVisible(), false, `${name}: Escape did not close free-play mode`);
    assert.equal(await page.locator('#rhythmPianoHome').isVisible(), true, `${name}: free-play Escape did not return to songs`);
    const freePractice = await page.evaluate(() => JSON.parse(localStorage.getItem('pianopath-state-v1')).history.find((entry) => entry.type === 'freeplay'));
    assert.ok(freePractice, `${name}: free-play session was not saved`);
    assert.equal(freePractice.freePlayKeys, 2, `${name}: free-play saved key count wrong`);
    assert.equal(freePractice.freePlayUniqueNotes, 2, `${name}: free-play saved unique note count wrong`);
    assert.equal(freePractice.week, 0, `${name}: free-play should not attach to a lesson week`);
    assert.equal(freePractice.ratingLabel, '自由弹', `${name}: free-play history label wrong`);
    assert.match(freePractice.notes, /2 次触键.*2 个不同音/, `${name}: free-play history metrics wrong`);
    const completedAfterFreePlay = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('pianopath-state-v1')).completed || {}).length);
    assert.equal(completedAfterFreePlay, completedBeforeFreePlay, `${name}: free-play incorrectly completed a main lesson`);
    const reviewsAfterFreePlay = await page.evaluate(() => JSON.parse(localStorage.getItem('pianopath-state-v1')).reviews || {});
    assert.deepEqual(reviewsAfterFreePlay, reviewsBeforeFreePlay, `${name}: free-play polluted the review queue`);
    assert.ok(freePractice.durationSeconds > 0, `${name}: free-play duration seconds were not saved`);
    assert.ok(freePractice.durationSeconds < 60, `${name}: short free-play should not be stored as a whole minute`);
    // Headless tabs can all report visible. Drive the same visibility events explicitly.
    const setRhythmPageHidden = (hidden) => page.evaluate((hidden) => {
      if (hidden) Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      else delete document.visibilityState;
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
    await page.locator('[data-rhythm-song="twinkle"]').click();
    await setRhythmPageHidden(true);
    await page.waitForTimeout(750);
    assert.equal(await page.locator('#rhythmCountdown').innerText(), '3', `${name}: countdown advanced in the background`);
    await setRhythmPageHidden(false);
    await page.waitForFunction(() => window.PIANO_APP.getRhythmSnapshot().active, null, { timeout: 5000 });
    assert.equal(await page.locator('#rhythmPianoStage').isVisible(), true, `${name}: rhythm stage missing`);
    assert.equal(await page.locator('#rhythmKeyHint').innerText(), "白键：Z–/ · N1–N6　黑键：A S · F G H · K L · ; ' Enter", `${name}: rhythm keyboard hint drifted`);
    assert.equal(await page.locator('#rhythmKeyboard .rhythm-key').count(), 26, `${name}: rhythm keyboard should have two octaves`);
    assert.equal(await page.locator('#rhythmLanes .rhythm-lane').count(), 16, `${name}: rhythm lanes should align with white keys`);
    assert.equal(await page.locator('#rhythmKeyboard .rhythm-key[data-note="60"]').getAttribute('data-key'), ',', `${name}: C4 keyboard mapping wrong`);
    assert.equal(await page.locator('#rhythmKeyboard .rhythm-key[data-note="60"]').getAttribute('data-code'), 'Comma', `${name}: C4 physical code wrong`);
    assert.equal(await page.locator('#rhythmKeyboard .rhythm-key[data-note="61"]').getAttribute('data-key'), 'k', `${name}: C sharp 4 keyboard mapping wrong`);
    assert.equal(await page.locator('#rhythmKeyboard .rhythm-key[data-note="61"]').getAttribute('data-code'), 'KeyK', `${name}: C sharp 4 physical code wrong`);
    assert.equal(await page.locator('#rhythmKeyboard .rhythm-key[data-note="70"]').getAttribute('data-code'), 'Enter', `${name}: A sharp 4 physical code wrong`);
    const rhythmKeyGroups = await page.evaluate(() => ({
      white: [...document.querySelectorAll('#rhythmKeyboard .rhythm-key.white')].sort((a, b) => Number(a.dataset.note) - Number(b.dataset.note)).map((key) => key.dataset.key),
      black: [...document.querySelectorAll('#rhythmKeyboard .rhythm-key.black')].sort((a, b) => Number(a.dataset.note) - Number(b.dataset.note)).map((key) => key.dataset.key)
    }));
    assert.deepEqual(rhythmKeyGroups, EXPECTED_RHYTHM_KEYS, `${name}: computer keyboard mapping drifted`);
    await page.keyboard.press('Space');
    const pausedRhythm = await page.evaluate(() => window.PIANO_APP.getRhythmSnapshot());
    assert.ok(pausedRhythm.paused, `${name}: Space did not pause rhythm`);
    assert.ok(Number.isInteger(pausedRhythm.events[pausedRhythm.events.length / 2].beat), `${name}: second pass starts off the beat`);
    await page.keyboard.press(',');
    await page.waitForTimeout(100);
    assert.deepEqual(await page.evaluate(() => window.PIANO_APP.getRhythmSnapshot()), pausedRhythm, `${name}: paused rhythm advanced`);
    await page.keyboard.press('Space');
    assert.equal(await page.locator('#rhythmPauseLayer').isVisible(), false, `${name}: Space did not resume rhythm`);
    await setRhythmPageHidden(true);
    const hiddenRhythm = await page.evaluate(() => window.PIANO_APP.getRhythmSnapshot());
    assert.ok(hiddenRhythm.paused, `${name}: switching tabs did not pause rhythm`);
    await page.waitForTimeout(100);
    await setRhythmPageHidden(false);
    assert.deepEqual(await page.evaluate(() => window.PIANO_APP.getRhythmSnapshot()), hiddenRhythm, `${name}: rhythm did not stay paused after switching tabs`);
    await page.keyboard.press('Space');
    await page.locator('#rhythmPause').click();
    assert.equal(await page.locator('#rhythmPauseLayer').isVisible(), true, `${name}: rhythm pause layer missing`);
    assert.equal(await page.locator('#rhythmPause').innerText(), '继续', `${name}: rhythm pause label wrong`);
    await page.locator('#rhythmPause').click();
    assert.equal(await page.locator('#rhythmPauseLayer').isVisible(), false, `${name}: rhythm pause did not resume`);
    // Hit the first falling note with its mapped keyboard key.
    const firstNote = await page.evaluate(() => window.PIANO_APP.getRhythmSnapshot().events.find((event) => !event.hit && !event.missed));
    assert.ok(firstNote, `${name}: rhythm chart has no playable notes`);
    await page.waitForFunction((beat) => {
      const snapshot = window.PIANO_APP.getRhythmSnapshot();
      return Number.isFinite(snapshot.currentBeat) && Math.abs(snapshot.currentBeat - beat) < 0.12;
    }, firstNote.beat, { timeout: 7000, polling: 25 });
    const firstKey = await page.locator(`#rhythmKeyboard .rhythm-key[data-note="${firstNote.note}"]`).getAttribute('data-key');
    await page.keyboard.press(firstKey);
    await page.waitForTimeout(80);
    const hitSnapshot = await page.evaluate(() => window.PIANO_APP.getRhythmSnapshot());
    assert.ok(hitSnapshot.hits >= 1, `${name}: mapped keyboard key did not register a rhythm hit`);
    assert.equal(hitSnapshot.lastNoteDuration, firstNote.duration * 60 / hitSnapshot.bpm, `${name}: piano note length did not follow the written rhythm`);
    assert.ok(hitSnapshot.score > 0, `${name}: successful rhythm hit did not score`);
    assert.ok(hitSnapshot.combo >= 1, `${name}: successful rhythm hit did not build combo`);
    await page.evaluate(() => window.PIANO_APP.finishRhythmPiano());
    await page.waitForTimeout(250);
    assert.equal(await page.locator('#rhythmPianoResult').isVisible(), true, `${name}: rhythm result missing`);
    assert.equal(await page.locator('#rhythmResultTitle').innerText(), '小星星', `${name}: rhythm result title wrong`);
    await page.locator('#rhythmChooseAnother').click();
    await page.waitForTimeout(180);
    assert.ok(Number(await page.locator('[data-rhythm-song="twinkle"]').getAttribute('data-best')) > 0, `${name}: rhythm song best score was not shown`);
    assert.match(await page.locator('#rhythmResultXp').innerText(), /^\+\d+ XP$/, `${name}: rhythm result XP missing`);
    await page.locator('#closeRhythmPiano').click();
    await page.waitForTimeout(150);
    if (name === 'mobile') {
      await page.setViewportSize({ width: 844, height: 390 });
      await page.evaluate(() => window.PIANO_APP.openRhythmPiano());
      await page.locator('[data-rhythm-song="twinkle"]').click();
      await page.waitForTimeout(2200);
      const landscape = await page.evaluate(() => {
        const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
        const card = rect('#rhythmPianoCard');
        const highway = rect('#rhythmHighway');
        const keyboard = rect('#rhythmKeyboard');
        const lane = rect('#rhythmLanes .rhythm-lane');
        const white = rect('#rhythmKeyboard .rhythm-key.white');
        return {
          cardWidth: card.width,
          cardHeight: card.height,
          keyboardBottom: keyboard.bottom,
          highwayHeight: highway.height,
          keyboardHeight: keyboard.height,
          laneLeft: lane.left,
          laneWidth: lane.width,
          whiteLeft: white.left,
          whiteWidth: white.width,
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
        };
      });
      assert.equal(landscape.cardWidth, 844, `${name}: landscape stage should use full width`);
      assert.equal(landscape.cardHeight, 390, `${name}: landscape stage should use full height`);
      assert.ok(landscape.keyboardBottom <= 390, `${name}: landscape piano is clipped`);
      assert.ok(landscape.highwayHeight >= 96, `${name}: landscape highway is too short`);
      assert.ok(landscape.keyboardHeight >= 100, `${name}: landscape keys are too short`);
      assert.ok(Math.abs(landscape.laneLeft - landscape.whiteLeft) <= 1, `${name}: rhythm lanes are not aligned with piano keys`);
      assert.ok(Math.abs(landscape.laneWidth - landscape.whiteWidth) <= 1, `${name}: rhythm lane widths do not match keys`);
      assert.equal(landscape.overflow, 0, `${name}: landscape horizontal overflow`);
      await page.screenshot({ path: path.join(ROOT, 'tests', 'smoke-landscape.png'), fullPage: false });
      await page.locator('#closeRhythmPiano').click();
      await page.evaluate(() => window.PIANO_APP.openRhythmPiano());
      await page.locator('#startFreePiano').click();
      await page.waitForTimeout(180);
      const freeLandscape = await page.evaluate(() => {
        const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
        const card = rect('#rhythmPianoCard');
        const keyboard = rect('#freePlayKeyboard');
        const white = rect('#freePlayKeyboard .rhythm-key.white');
        return {
          cardWidth: card.width,
          cardHeight: card.height,
          keyboardBottom: keyboard.bottom,
          keyboardHeight: keyboard.height,
          whiteWidth: white.width,
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
        };
      });
      assert.equal(freeLandscape.cardWidth, 844, `${name}: free-play landscape width wrong`);
      assert.equal(freeLandscape.cardHeight, 390, `${name}: free-play landscape height wrong`);
      assert.ok(freeLandscape.keyboardBottom <= 390, `${name}: free-play landscape keyboard clipped`);
      assert.ok(freeLandscape.keyboardHeight >= 90, `${name}: free-play landscape keys too short`);
      assert.ok(freeLandscape.whiteWidth >= 30, `${name}: free-play landscape keys too narrow`);
      assert.equal(freeLandscape.overflow, 0, `${name}: free-play landscape overflow`);
      await page.locator('#freePlayBack').click();
      await page.locator('#closeRhythmPiano').click();
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(180);
      assert.equal(await page.locator('#quickPractice').isVisible(), true, `${name}: quick practice shortcut missing after landscape check`);
    }
      const historyBeforeGoals = await page.evaluate(() => {
      const current = JSON.parse(localStorage.getItem('pianopath-state-v1'));
      return { history: current.history, gameSessions: current.gameSessions };
    });
    await page.evaluate(() => {
      const current = JSON.parse(localStorage.getItem('pianopath-state-v1'));
      const today = new Date();
      const key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      current.history = [{ id: 'goal-check', type: 'lesson-practice', title: '目标检查', week: 0, date: key, minutes: 20, rating: 3, ratingLabel: '练习', notes: '', sightDone: 0, completedAt: new Date().toISOString() }, ...current.history];
      current.gameSessions = [{ date: key, mode: 'note', score: 10, completedAt: new Date().toISOString() }, ...(current.gameSessions || [])];
      window.PIANO_APP.replaceState(current);
      window.PIANO_APP.persist();
      window.PIANO_APP.renderAll();
    });
    assert.equal(await page.locator('#dailyQuestCount').innerText(), '3 / 3', `${name}: daily goals did not reach completion`);
    assert.equal(await page.locator('#dailyQuestCelebration').isVisible(), true, `${name}: daily goal completion feedback missing`);
    await page.evaluate((saved) => {
      const current = JSON.parse(localStorage.getItem('pianopath-state-v1'));
      current.history = saved.history;
      current.gameSessions = saved.gameSessions;
      window.PIANO_APP.replaceState(current);
      window.PIANO_APP.persist();
      window.PIANO_APP.renderAll();
    }, historyBeforeGoals);
    assert.equal(await page.locator('#profileButton').getAttribute('aria-label'), '账户与同步', `${name}: account button label is misleading`);
    await page.locator('#profileButton').click();
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#accountModal').isVisible(), true, `${name}: account modal did not open`);
    assert.equal(await page.locator('.local-only-legal a[data-legal-view="privacy"]').count(), 1, `${name}: privacy link missing from account sheet`);
    assert.equal(await page.locator('.local-only-legal a[data-legal-view="terms"]').count(), 1, `${name}: terms link missing from account sheet`);
    await page.locator('.local-only-legal a[data-legal-view="privacy"]').click();
    assert.equal(await page.locator('#legalViewModal').isVisible(), true, `${name}: embedded privacy view did not open`);
    assert.match(await page.locator('#legalViewBody').innerText(), /保存在哪里|明文密码/, `${name}: privacy content missing`);
    await page.locator('#closeLegalView').click();
    assert.equal(await page.locator('#legalViewModal').isVisible(), false, `${name}: privacy view did not close`);
    await page.locator('#accountPlanSettings').click();
    await page.waitForTimeout(250);
    assert.equal(await page.locator('#settingsModal').isVisible(), true, `${name}: plan settings did not open from account`);
    assert.equal(await page.locator('#practiceDayPicker .practice-day-chip').count(), 7, `${name}: weekday picker incomplete`);
    assert.equal(await page.locator('#practiceDayPicker .practice-day-chip.active').count(), 4, `${name}: default practice days wrong`);
    await page.locator('#practiceDayPicker [data-practice-day="6"]').click();
    await page.locator('#practiceDayPicker [data-practice-day="2"]').click();
    assert.match(await page.locator('#practiceDaySummary').innerText(), /周二/, `${name}: practice day did not update`);
    assert.equal(await page.locator('#practiceDayPicker .practice-day-chip.active').count(), 4, `${name}: practice day count exceeded plan`);
    await page.locator('input[name="practiceTime"]').fill('18:30');
    assert.match(await page.locator('#calendarHint').innerText(), /18:30/, `${name}: reminder time did not update`);
    const downloadPromise = page.waitForEvent('download', { timeout: 5000 });
    await page.locator('#exportCalendar').click();
    const calendarDownload = await downloadPromise;
    const calendarPath = path.join(ROOT, 'tests', `calendar-${name}.ics`);
    await calendarDownload.saveAs(calendarPath);
    const calendarText = fs.readFileSync(calendarPath, 'utf8');
    fs.unlinkSync(calendarPath);
    assert.equal((calendarText.match(/BEGIN:VEVENT/g) || []).length, 48, `${name}: calendar event count wrong`);
    assert.match(calendarText, /BEGIN:VCALENDAR/, `${name}: calendar header missing`);
    assert.match(calendarText, /T103000Z/, `${name}: calendar export ignored the current 18:30 time`);
    await page.locator('#planForm').evaluate((form) => form.requestSubmit());
    await page.waitForTimeout(300);
    const schedule = await page.evaluate(() => window.PIANO_APP.getPracticeSchedule());
    assert.equal(schedule.length, 4, `${name}: saved schedule has wrong length`);
    assert.equal(schedule.every((item) => Number.isInteger(item.practiceDay)), true, `${name}: saved schedule lost weekdays`);
    const storedPlan = await page.evaluate(() => JSON.parse(localStorage.getItem('pianopath-state-v1')).profile);
    assert.equal(storedPlan.practiceDays.length, 4, `${name}: practice days were not persisted`);
    assert.equal(new Set(storedPlan.practiceDays).size, 4, `${name}: duplicate practice days persisted`);
    assert.equal(storedPlan.practiceTime, '18:30', `${name}: reminder time was not persisted`);
    assert.ok(await page.locator('#homeLessonIndex').innerText(), `${name}: scheduled home date is missing`);
    await page.locator('#settingsModal').evaluate((modal) => modal.classList.remove('hidden'));
    await page.waitForTimeout(100);
    await page.locator('#clearAllData').click();
    await page.waitForTimeout(120);
    assert.equal(await page.locator('#confirmActionModal').isVisible(), true, `${name}: clear-all confirmation missing`);
    assert.equal(await page.locator('#confirmActionTitle').innerText(), '清除全部本地数据？', `${name}: clear-all confirmation title wrong`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(120);
    assert.equal(await page.locator('#confirmActionModal').isVisible(), false, `${name}: clear-all Escape did not cancel`);
    assert.equal(await page.locator('#settingsModal').isVisible(), true, `${name}: settings closed after canceling clear-all`);
    assert.equal(await page.evaluate(() => Boolean(localStorage.getItem('pianopath-state-v1'))), true, `${name}: canceling clear-all deleted local data`);
    await page.locator('#closeSettings').click();
    await page.waitForTimeout(150);
    await page.locator('#quickPractice').click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#lessonModal').isVisible(), true, `${name}: quick practice did not open`);
    assert.equal(await page.locator('#lessonSteps .lesson-step').count(), 4, `${name}: quick practice should have 4 steps`);
    await page.locator('#completeStep').click();
    await page.waitForTimeout(80);
    await page.locator('#closeLesson').click();
    await page.waitForTimeout(200);
    assert.match(await page.locator('#homeLessonIndex').innerText(), /继续/, `${name}: interrupted quick practice is not resumable`);
    assert.match(await page.locator('#homeLessonTitle').innerText(), /5 分钟快练/, `${name}: resume card lost quick-practice title`);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(450);
    assert.match(await page.locator('#homeLessonIndex').innerText(), /继续/, `${name}: interrupted quick practice was lost after reload`);
    assert.match(await page.locator('#homeLessonTitle').innerText(), /5 分钟快练/, `${name}: reload lost the practice snapshot`);
    await page.evaluate(() => window.PIANO_APP.updateNav('today'));
    await page.waitForTimeout(100);
    await page.locator('#startToday').click();
    await page.waitForTimeout(250);
    assert.equal(await page.locator('#lessonModal').isVisible(), true, `${name}: quick practice did not resume`);
    assert.equal(await page.locator('.lesson-step.active .lesson-step-num').innerText(), '02', `${name}: quick practice resumed at the wrong step`);
    await page.locator('#finishSession').click();
    await page.waitForTimeout(300);
    await page.locator('#saveCompletion').click();
    await page.waitForTimeout(500);
    assert.equal(await page.locator('#homeWeekTrail .week-trail-item.done').count(), 1, `${name}: quick practice should preserve completed lesson only`);

    // Weakness review: create a low-rated lesson record with a concrete note,
    // then verify that the review card can open a 10-minute targeted session.
    if (await page.locator('#lessonModal').isVisible().catch(() => false)) {
      await page.locator('#closeLesson').click();
      await page.waitForTimeout(200);
    }
    await page.locator('#startToday').click();
    await page.waitForTimeout(250);
    await page.locator('#finishSession').click();
    await page.waitForTimeout(250);
    await page.locator('[data-rating="2"]').click();
    await page.locator('#sessionNotes').fill('右手第 4 小节换和弦不稳');
    await page.locator('#saveCompletion').click();
    await page.waitForTimeout(500);
    if (await page.locator('#lessonModal').isVisible().catch(() => false)) {
      await page.locator('#closeLesson').click();
      await page.waitForTimeout(250);
    }
    if (name === 'mobile') await page.locator('.mobile-nav [data-nav="stats"]').click(); else await page.locator('.sidebar .nav-item[data-nav="stats"]').click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#reviewCard').isVisible(), true, `${name}: review card missing`);
    assert.ok(await page.locator('.review-item').count() > 0, `${name}: review item missing`);
    assert.match(await page.locator('#reviewList').innerText(), /缩到 2–4 小节|短段、多次|换和弦不稳/, `${name}: review card does not expose the concrete focus`);
    const reviewBefore = await page.evaluate(() => JSON.parse(localStorage.getItem('pianopath-state-v1')).reviews);
    assert.ok(reviewBefore && Object.keys(reviewBefore).length > 0, `${name}: review queue is empty`);
    await page.evaluate(() => window.PIANO_APP.updateNav('today'));
    await page.waitForTimeout(180);
    assert.match(await page.locator('#dueReviewLink').innerText(), /复习/, `${name}: home due-review shortcut missing`);
    await page.locator('#dueReviewLink').click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#lessonModal').isVisible(), true, `${name}: home due-review shortcut did not open a session`);
    assert.match(await page.locator('#lessonTitle').innerText(), /^复习：/, `${name}: home due-review shortcut opened the wrong lesson`);
    assert.match(await page.locator('.lesson-step.active').innerText(), /先补|旧问题定位/, `${name}: review session did not start from the concrete focus`);
    await page.locator('#finishSession').click();
    await page.waitForTimeout(250);
    await page.locator('#saveCompletion').click();
    await page.waitForTimeout(500);
    if (await page.locator('#lessonModal').isVisible().catch(() => false)) {
      await page.locator('#closeLesson').click();
      await page.waitForTimeout(200);
    }
    if (name === 'mobile') await page.locator('.mobile-nav [data-nav="stats"]').click(); else await page.locator('.sidebar .nav-item[data-nav="stats"]').click();
    await page.waitForTimeout(300);
    const reviewAfter = await page.evaluate(() => JSON.parse(localStorage.getItem('pianopath-state-v1')).reviews);
    const reviewedId = Object.keys(reviewAfter).find((id) => reviewAfter[id]?.lastReviewedAt);
    assert.ok(reviewedId, `${name}: successful review did not update schedule`);
    if (reviewBefore[reviewedId]) {
      assert.ok(reviewAfter[reviewedId].dueAt >= reviewBefore[reviewedId].dueAt, `${name}: review due date moved backwards`);
    }
    const dueAfter = await page.evaluate(() => window.PIANO_APP.dueReviewItems().map((item) => item.sourceId));
    assert.equal(dueAfter.includes(reviewedId), false, `${name}: reviewed item stayed due today`);
    const historyAfterReview = await page.evaluate(() => JSON.parse(localStorage.getItem('pianopath-state-v1')).history[0]);
    assert.match(historyAfterReview.title, /^复习：/, `${name}: home review did not create a review history record`);

    // Placement runs during first-run onboarding, before onboarding is completed.
    // This smoke test has already passed onboarding, so exercise the exposed entry point directly.
    if (await page.locator('#lessonModal').isVisible().catch(() => false)) {
      await page.locator('#closeLesson').click();
      await page.waitForTimeout(200);
    }
    await page.evaluate(() => window.PIANO_APP.openPlacement());
    await page.waitForTimeout(250);
    assert.equal(await page.locator('#placementModal').isVisible(), true, `${name}: placement modal missing`);
    for (let i = 0; i < 5; i += 1) {
      const choices = await page.locator('.placement-option').all();
      await choices[0].click();
      await page.waitForTimeout(850);
    }
    assert.equal(await page.locator('#placementResultPanel').isVisible(), true, `${name}: placement result missing`);
    await page.locator('#usePlacement').click();
    await page.waitForTimeout(300);

    if (name === 'mobile') await page.locator('.mobile-nav [data-nav="today"]').click(); else await page.locator('.sidebar .nav-item[data-nav="today"]').click();
    await page.waitForTimeout(250);
    await page.locator('#startRhythmGame').click();
    await page.waitForTimeout(350);
    assert.equal(await page.locator('#noteGameModal').isVisible(), true, `${name}: game modal missing`);
    const question = await page.locator('#noteGameQuestion').innerText();
    await page.locator(`.note-key[data-note="${question}"]`).click();
    await page.waitForTimeout(180);
    assert.equal(await page.locator('#noteGameScore').innerText(), '10', `${name}: game scoring failed`);
    await page.locator('.note-mode[data-game-mode="ear"]').click();
    await page.waitForTimeout(400);
    assert.equal(await page.locator('#noteGameQuestion').innerText(), '?', `${name}: ear mode question should hide note name`);
    assert.equal(await page.locator('#noteReplay').isVisible(), true, `${name}: ear replay missing`);
    await page.locator('#closeNoteGame').click();

    // Repertoire: cards, modal, phase training, progress advance.
    if (name === 'mobile') await page.locator('.mobile-nav [data-nav="repertoire"]').click(); else await page.locator('.sidebar .nav-item[data-nav="repertoire"]').click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.repertoire-card').count(), 10, `${name}: repertoire cards missing`);
    assert.ok(await page.locator('#repertoireFilters .filter-chip').count() >= 6, `${name}: repertoire filters missing`);
    if (name === 'mobile') {
      const secondaryControls = await page.evaluate(() => [...document.querySelectorAll('#repertoireFilters .filter-chip, .repertoire-actions .btn, .repertoire-actions .text-button')].map((element) => {
        const box = element.getBoundingClientRect();
        return { text: (element.textContent || '').trim(), height: box.height };
      }));
      assert.ok(secondaryControls.length > 0, `${name}: repertoire secondary controls missing`);
      assert.equal(secondaryControls.every((item) => item.height >= 44), true, `${name}: repertoire touch targets are too small`);
      const mobileType = await page.evaluate(() => {
        const chips = [...document.querySelectorAll('#repertoireFilters .filter-chip')];
        const descriptions = [...document.querySelectorAll('.repertoire-desc')];
        return {
          chipMin: Math.min(...chips.map((element) => parseFloat(getComputedStyle(element).fontSize))),
          descriptionMin: Math.min(...descriptions.map((element) => parseFloat(getComputedStyle(element).fontSize)))
        };
      });
      assert.ok(mobileType.chipMin >= 11 && mobileType.descriptionMin >= 11, `${name}: mobile repertoire copy is too small`);
    }
    await page.locator('[data-repertoire-open="ode-to-joy"]').click();
    await page.waitForTimeout(250);
    assert.equal(await page.locator('#repertoireModal').isVisible(), true, `${name}: repertoire modal missing`);
    assert.equal(await page.locator('.repertoire-phase').count(), 5, `${name}: repertoire phases missing`);
    await page.locator('#startRepertoirePractice').click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#lessonTitle').innerText(), '曲目训练：欢乐颂', `${name}: repertoire session title wrong`);
    assert.equal(await page.locator('#lessonSteps .lesson-step').count(), 5, `${name}: repertoire session steps wrong`);
    await page.locator('#finishSession').click();
    await page.waitForTimeout(250);
    assert.match(await page.locator('#completeSummary').innerText(), /曲目阶段完成/, `${name}: repertoire completion missing`);
    await page.locator('#saveCompletion').click();
    await page.waitForTimeout(500);
    assert.equal(await page.locator('#repertoirePage').isVisible(), true, `${name}: did not return to repertoire`);
    const repertoireState = await page.evaluate(() => JSON.parse(localStorage.getItem('pianopath-state-v1')).repertoire?.['ode-to-joy']);
    assert.equal(repertoireState?.phaseIndex, 1, `${name}: repertoire phase did not advance`);

    // Skill report: four capability meters and a next-step recommendation.
    if (name === 'mobile') await page.locator('.mobile-nav [data-nav="stats"]').click(); else await page.locator('.sidebar .nav-item[data-nav="stats"]').click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.skill-meter').count(), 4, `${name}: skill meters missing`);
    assert.ok((await page.locator('#skillFocusText').innerText()).length > 0, `${name}: next skill suggestion missing`);
    assert.equal(await page.locator('#importData').isVisible(), true, `${name}: backup import missing`);
    if (name === 'mobile') {
      await page.evaluate(() => window.PIANO_APP.updateNav('library'));
      await page.waitForTimeout(180);
      const libraryReadability = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        searchHeight: document.querySelector('#librarySearch')?.getBoundingClientRect().height || 0,
        methodLinks: [...document.querySelectorAll('.method-card a')].map((link) => link.getBoundingClientRect().height),
        methodNotes: [...document.querySelectorAll('.method-card span')].map((note) => ({ clipped: note.scrollWidth > note.clientWidth + 2 || note.scrollHeight > note.clientHeight + 2 }))
      }));
      assert.equal(libraryReadability.overflow, 0, `${name}: teaching library gained horizontal overflow`);
      assert.ok(libraryReadability.searchHeight >= 44, `${name}: library search control is too small`);
      assert.ok(libraryReadability.methodLinks.every((height) => height >= 44), `${name}: method links are too small`);
      assert.equal(libraryReadability.methodNotes.every((note) => !note.clipped), true, `${name}: method notes are truncated`);
      await page.evaluate(() => window.PIANO_APP.updateNav('repertoire'));
      await page.waitForTimeout(180);
      const contrastRatios = await page.evaluate(() => {
        const parse = (value) => {
          const match = value.match(/rgba?\(([^)]+)\)/);
          if (!match) return null;
          const [r, g, b, a = 1] = match[1].split(',').map(Number);
          return { r, g, b, a };
        };
        const luminance = (color) => {
          const channel = (value) => {
            const normalized = value / 255;
            return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
        };
        const background = (element) => {
          let node = element;
          while (node && node !== document.documentElement) {
            const color = parse(getComputedStyle(node).backgroundColor);
            if (color && color.a > 0.05) return color;
            node = node.parentElement;
          }
          return parse(getComputedStyle(document.body).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 };
        };
        const ratio = (selector) => {
          const element = document.querySelector(selector);
          if (!element) return null;
          const foreground = parse(getComputedStyle(element).color);
          const backdrop = background(element);
          if (!foreground || !backdrop) return null;
          const first = luminance(foreground);
          const second = luminance(backdrop);
          return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
        };
        return {
          composer: ratio('.repertoire-head p'),
          description: ratio('.repertoire-desc'),
          grade: ratio('.repertoire-grade')
        };
      });
      assert.ok(Object.values(contrastRatios).every((value) => value !== null && value >= 4), `${name}: repertoire secondary copy has insufficient contrast`);
      await page.evaluate(() => window.PIANO_APP.updateNav('stats'));
      await page.waitForTimeout(180);
    }

    // Weekly recap: current vs previous week, attendance and next action.
    assert.equal(await page.locator('#weeklyRecap').isVisible(), true, `${name}: weekly recap missing`);
    const recapStateBefore = await page.evaluate(() => JSON.parse(localStorage.getItem('pianopath-state-v1')));
    await page.evaluate(() => {
      const current = JSON.parse(localStorage.getItem('pianopath-state-v1'));
      const dayKey = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
      const startOfWeek = (offsetWeeks = 0) => {
        const date = new Date();
        date.setHours(12, 0, 0, 0);
        date.setDate(date.getDate() - ((date.getDay() + 6) % 7) + offsetWeeks * 7);
        return date;
      };
      const currentMonday = startOfWeek(0);
      const currentWednesday = new Date(currentMonday);
      currentWednesday.setDate(currentMonday.getDate() + 2);
      const previousMonday = startOfWeek(-1);
      current.history = [
        { id: 'recap-current-1', type: 'lesson', title: '本周练习一', date: dayKey(currentMonday), minutes: 60, rating: 4, ratingLabel: '很顺', sightDone: 1 },
        { id: 'recap-current-2', type: 'quick', title: '本周练习二', date: dayKey(currentWednesday), minutes: 30, rating: 3, ratingLabel: '刚刚好' },
        { id: 'recap-previous-1', type: 'lesson', title: '上周练习', date: dayKey(previousMonday), minutes: 20, rating: 3, ratingLabel: '刚刚好' }
      ];
      current.completed = {};
      current.mastery = {};
      current.repertoire = {};
      current.playAlong = {};
      current.gameSessions = [];
      window.PIANO_APP.replaceState(current);
      window.PIANO_APP.persist();
      window.PIANO_APP.updateNav('stats');
    });
    await page.waitForTimeout(200);
    const recap = await page.evaluate(() => window.PIANO_APP.getWeeklyRecap());
    assert.equal(await page.locator('#weeklyRecapMinutes').innerText(), '90 分钟', `${name}: weekly recap minute label is not explicit`);
    assert.equal(await page.locator('#weeklyRecapCompare').getAttribute('data-trend'), 'up', `${name}: weekly recap trend is not marked as up`);
    assert.equal(recap.currentMinutes, 90, `${name}: weekly recap minutes wrong`);
    assert.equal(recap.previousMinutes, 20, `${name}: previous week minutes wrong`);
    assert.equal(recap.currentDays, 2, `${name}: weekly recap attendance wrong`);
    assert.match(recap.comparison, /多 70 分钟/, `${name}: weekly recap comparison wrong`);
    assert.match(await page.locator('#weeklyRecapMinutes').innerText(), /90 分钟/, `${name}: weekly recap minutes not rendered`);
    assert.match(await page.locator('#weeklyRecapDays').innerText(), /2 \/ \d+ 天/, `${name}: weekly recap days not rendered`);
    assert.ok((await page.locator('#weeklyRecapFocus').innerText()).length > 0, `${name}: next weekly focus missing`);
    assert.equal(await page.locator('#weeklyRecapAction').isVisible(), true, `${name}: weekly recap action missing`);
    const recapTarget = await page.locator('#weeklyRecapAction').getAttribute('data-target');
    assert.ok(['today', 'repertoire', 'game'].includes(recapTarget), `${name}: weekly recap action has no valid target`);
    await page.locator('#weeklyRecapAction').click();
    await page.waitForTimeout(180);
    if (recapTarget === 'repertoire') assert.equal(await page.locator('#repertoirePage').isVisible(), true, `${name}: weekly recap did not open repertoire`);
    else if (recapTarget === 'game') assert.equal(await page.locator('#noteGameModal').isVisible(), true, `${name}: weekly recap did not open note game`);
    else assert.equal(await page.locator('#todayPage').isVisible(), true, `${name}: weekly recap did not open today`);
    if (await page.locator('#noteGameModal').isVisible()) await page.locator('#closeNoteGame').click();
    await page.evaluate((saved) => {
      window.PIANO_APP.replaceState(saved);
      window.PIANO_APP.persist();
      window.PIANO_APP.renderAll();
      window.PIANO_APP.updateNav('stats');
    }, recapStateBefore);
    await page.waitForTimeout(180);

    const backupPath = path.join(ROOT, 'tests', `backup-${name}.json`);
    fs.writeFileSync(backupPath, JSON.stringify({ profile: { weeklyMinutes: 180, daysPerWeek: 3, sessionMinutes: 60, level: 'basic', style: 'mixed', goal: '导入回归' }, completed: { 'week-1-session-1': { date: '2026-11-07', completedAt: '2026-11-07T08:00:00.000Z' } }, mastery: { 'week-1-session-1': { score: 2, total: 3, updatedAt: '2026-11-07T08:00:00.000Z' } }, repertoire: { 'ode-to-joy': { phaseIndex: 1, updatedAt: '2026-11-07T08:00:00.000Z' } }, playAlong: { 'c-five': { attempts: 2, bestAccuracy: 88, xp: 10 } }, reviews: { 'week-1-session-1': { sourceId: 'week-1-session-1', dueAt: '2026-11-08T08:00:00.000Z', level: 1 } }, history: [{ id: 'imported-practice', type: 'lesson', title: '导入练习', week: 1, date: '2026-11-07', minutes: 60, rating: 4, ratingLabel: '已记录', notes: '测试记录', sightDone: 1, completedAt: '2026-11-07T08:00:00.000Z' }], gameSessions: [{ id: 'game-1', score: 10 }], quickPractice: { lastStartedAt: '2026-11-07T08:00:00.000Z' }, unexpected: 'ignored' }));
    await page.locator('#importDataInput').setInputFiles(backupPath);
    await page.waitForTimeout(350);
    await page.evaluate(() => window.PIANO_APP.updateNav('stats'));
    await page.waitForTimeout(120);
    const importedBackup = await page.evaluate(() => JSON.parse(localStorage.getItem('pianopath-state-v1')));
    assert.equal(importedBackup.profile.weeklyMinutes, 180, `${name}: imported plan not restored`);
    assert.equal(importedBackup.unexpected, undefined, `${name}: unknown backup fields were imported`);
    assert.ok(importedBackup.history.length > 0, `${name}: clear-history test starts without practice data`);
    await page.locator('#clearHistory').click();
    await page.waitForTimeout(120);
    assert.equal(await page.locator('#confirmActionModal').isVisible(), true, `${name}: clear-history confirmation missing`);
    assert.equal(await page.evaluate(() => window.PIANO_APP.getModalFocusState().currentModal), 'confirmActionModal', `${name}: clear-history confirmation did not receive focus`);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#confirmActionModal').isVisible(), false, `${name}: clear-history Escape did not cancel`);
    const preserved = await page.evaluate(() => JSON.parse(localStorage.getItem('pianopath-state-v1')));
    assert.deepEqual(preserved.history, importedBackup.history, `${name}: Escape canceled but practice state changed`);
    await page.waitForFunction(() => document.activeElement?.id === 'clearHistory', null, { timeout: 2000 });
    await page.locator('#clearHistory').click();
    await page.locator('#cancelConfirmAction').click();
    assert.equal(await page.locator('#confirmActionModal').isVisible(), false, `${name}: clear-history cancel button failed`);
    await page.locator('#clearHistory').click();
    await page.locator('#confirmActionButton').click();
    await page.waitForTimeout(200);
    const cleared = await page.evaluate(() => JSON.parse(localStorage.getItem('pianopath-state-v1')));
    assert.deepEqual(cleared.history, [], `${name}: practice history was not cleared`);
    assert.deepEqual(cleared.completed, {}, `${name}: completed lessons were not cleared`);
    assert.deepEqual(cleared.mastery, {}, `${name}: mastery evidence was not cleared`);
    assert.deepEqual(cleared.repertoire, {}, `${name}: repertoire progress was not cleared`);
    assert.deepEqual(cleared.playAlong, {}, `${name}: play-along scores were not cleared`);
    assert.deepEqual(cleared.reviews, {}, `${name}: review queue was not cleared`);
    assert.deepEqual(cleared.gameSessions, [], `${name}: game sessions were not cleared`);
    assert.equal(await page.evaluate(() => window.PIANO_APP.getHistoryRecordingIds().length), 0, `${name}: recording metadata survived clearing practice`);
    assert.equal(cleared.quickPractice, null, `${name}: quick practice state was not cleared`);
    assert.equal(cleared.profile.weeklyMinutes, 180, `${name}: clearing records changed the plan`);
    assert.match(await page.locator('#historyList').innerText(), /完成第一次练习/, `${name}: empty history state missing`);
    const emptyState = await page.evaluate(() => JSON.parse(localStorage.getItem('pianopath-state-v1')));
    assert.deepEqual(emptyState.history, [], `${name}: empty history state was not persisted`);
    const clearedRecap = await page.evaluate(() => window.PIANO_APP.getWeeklyRecap());
    assert.equal(clearedRecap.currentMinutes, 0, `${name}: weekly recap minutes did not reset`);
    assert.equal(clearedRecap.currentDays, 0, `${name}: weekly recap attendance did not reset`);
    assert.match(await page.locator('#weeklyRecapMinutes').innerText(), /0 分钟/, `${name}: rendered weekly recap did not reset`);
    fs.unlinkSync(backupPath);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.equal(overflow, 0, `${name}: horizontal overflow ${overflow}px`);
    results.push({ viewport: name, errors, xp: importedBackup ? 'recorded' : await page.locator('#xpValue').innerText(), overflow });
    await page.screenshot({ path: path.join(ROOT, 'tests', `smoke-${name}.png`), fullPage: false });
    await context.close();
  }
  await browser.close();
  console.log(JSON.stringify({ ok: true, results }, null, 2));
})().catch(error => {
  console.error(error.stack || String(error));
  process.exit(1);
});
