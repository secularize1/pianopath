#!/usr/bin/env node
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

(async () => {
  const executablePath = process.env.CHROME_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage({ locale: 'zh-CN' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(5000);
    await page.addInitScript(() => localStorage.setItem('pianopath-onboarded', '1'));
    await page.goto(pathToFileURL(path.resolve(__dirname, '../index.html')).href);
    const original = await page.evaluate(() => {
      const app = window.PIANO_APP;
      app.state.prologue={index:6,completed:true};
      app.state.profile.daysPerWeek = 2;
      app.state.repertoire['ode-to-joy'] = { phaseIndex: 2, notes: '保留曲目进度' };
      for (const id of ['ode-to-joy', 'stage-build', 'w1d2', 'w1d1-p5']) {
        app.addReviewItem(id, id, '节拍不稳');
      }
      app.renderAll();
      document.querySelector('#startToday').click();
      document.querySelector('#lessonRealMode').click();
      document.querySelector('#completeStep').click();
      document.querySelector('#closeLesson').click();
      return app.state;
    });
    assert.equal(original.activeSession.stepIndex, 1);

    for (const id of Object.keys(original.reviews)) {
      if (id === 'stage-build') {
        await page.evaluate(() => window.PIANO_APP.updateNav('stats'));
        await page.click('[data-review-id="stage-build"]');
      } else {
        await page.click('#dueReviewLink');
      }
      assert.deepEqual(errors, []);
      assert.match(await page.innerText('#lessonTitle'), /^复习：/);
      assert.match(await page.innerText('#lessonPlanLength'), /复习.*10 分钟/);
      assert.match(await page.textContent('#recordingTask'), /卡住/);
      if (id === 'ode-to-joy') {
        await page.click('#completeStep');
        await page.click('#closeLesson');
        await page.reload();
        await page.click('#startToday');
        assert.equal(await page.innerText('#stepIndex'), '02');
      }
      await page.click('#finishSession');
      assert.match(await page.innerText('#completeSummary'), /10 分钟复习完成/);
      assert.equal(await page.innerText('#saveCompletion'), '保存复习');
      await page.click('#saveCompletion');
      assert.notEqual(await page.evaluate(() => document.body.style.overflow), 'hidden');
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('pianopath-state-v1')));
      assert.equal(saved.history[0].sourceId, id);
      assert.equal(saved.history[0].type, 'review');
      assert.equal(saved.reviews[id].lastResult, 'passed');
      for (const key of ['profile', 'repertoire', 'completed', 'mastery', 'activeSession']) {
        assert.deepEqual(saved[key], original[key], `${id} changed ${key}`);
      }
    }
    await page.reload();
    await page.click('#startToday');
    assert.equal(await page.innerText('#stepIndex'), '02');
    assert.deepEqual(errors, []);
    console.log('Review sessions passed for repertoire, stage and rescheduled lessons.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
