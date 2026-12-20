const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  try {
    for (const width of [375, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 740 }, hasTouch: width < 500 });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.setDefaultTimeout(15000);
      const click = selector => width < 500 ? page.tap(selector) : page.click(selector);
      const play = async notes => {
        for (const note of notes) await click('[data-playalong-midi="' + note + '"]');
      };
      await page.goto(process.env.LITE_URL || pathToFileURL(width < 500 ? '琴阶PianoPath.html' : 'index.html').href);
      assert.equal(await page.isVisible('#onboardingModal'), false);
      assert.equal(await page.locator('#studioKeys button:visible').count(), width < 500 ? 13 : 37);
      await click('[data-pitch="C4"]');
      assert.equal(await page.innerText('#studioPitch'), 'C4');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await click('#studioPlan');
      await click('#liteTrial');
      await play([60, 62, 65, 65, 64, 65, 67]);
      assert.match(await page.innerText('#liteFocus'), /第3音 · E4 重试了 2 次/);
      assert.match(await page.innerText('#methodLabel'), /定位/);
      assert.match(await page.innerText('#liteTip'), /F4.+D4 → E4 → F4/);
      if (process.env.LITE_AI) {
        const request = page.waitForRequest('**/api/lite');
        await click('#liteAsk');
        assert.deepEqual((await request).postDataJSON(), {notes:[62,64,65],target:64,wrong:65,count:2});
        await page.waitForFunction(() => document.querySelector('#liteAnswer').textContent.startsWith('AI 建议'), null, { timeout: 32000 });
        console.log(await page.innerText('#liteAnswer'));
      } else assert.equal(await page.isVisible('#liteAsk'), false);
      if (process.env.LITE_SCREEN) await page.screenshot({path:'/tmp/result'+width+'.png'});
      await click('#liteDrill');
      await play([62,64,65]);
      assert.equal(await page.isVisible('#liteDrill'), false);
      await click('#playAlongRetry');
      await play([60,62,64,65,67]);
      assert.match(await page.innerText('#liteFocus'), /一次弹对/);
      assert.equal(await page.evaluate(() => window.PIANO_APP.state.history.length), 0);
      await click('#playAlongReturn');
      await click('#closeOnboarding');
      await click('#coachEntry');
      assert.equal(await page.locator('#scoreSelect option').count(), 48);
      assert.match(await page.innerText('#coachIntro'), /欢乐颂/);
      await click('#playAlongStart');
      await play([64,64,65,67,67,65,64,62,60]);
      assert.match(await page.innerText('#methodLabel'), /记忆/);
      await click('#scoreNext');
      assert.equal(await page.inputValue('#scoreSelect'), 'w3d3');
      await page.selectOption('#scoreSelect','w4d4');
      assert.match(await page.innerText('#playAlongPatternTitle'), /绿袖子/);
      await click('#closePlayAlong');
      await click('#liteHome');
      assert.equal(await page.inputValue('#scoreSelect'), 'w4d4');
      await click('#closePlayAlong');
      assert.equal(await page.evaluate(() => window.PIANO_APP.state.history.length), 1);
      assert.deepEqual(errors, []);
      console.log('Lite passed', width);
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
