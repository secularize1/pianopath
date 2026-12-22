const { chromium } = require('playwright');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH});
  try {
    for(const width of [320,390,821,1280]) {
      const page=await browser.newPage({viewport:{width,height:760},serviceWorkers:'block'});
      const errors=[], requests=[];
      page.on('pageerror',e=>errors.push(e.message));
      page.on('request',r=>{if (/wikipedia|api\/(lite|tutor)/.test(r.url())) requests.push(r.postData() ? JSON.parse(r.postData()).q : new URL(r.url()).searchParams.get('q'));});
      page.setDefaultTimeout(8000);
      await page.goto(process.env.TUTOR_URL || 'http://127.0.0.1:8787/',{waitUntil:'domcontentloaded'});
      await page.waitForFunction(()=>window.PIANO_APP && window.PIANO_BACKEND_AVAILABLE!==undefined);
      await page.click('#tutorOpen');
      const ask=async q=>{
        await page.fill('#tutorInput',q);
        await page.press('#tutorInput','Enter');
        await page.waitForFunction(()=>!document.querySelector('#tutor .typing'));
        return page.locator('#tutorAnswer .guide').last().innerText();
      };
      assert.match(await ask('弹琴时手指发麻'),/停止弹奏/);
      assert.match(await ask('C 大调指法'),/1 2 3 1 2 3 4 5/);
      assert.match(await ask('左手呢'),/5 4 3 2 1 3 2 1/);
      assert.equal(await page.evaluate(()=>document.querySelector('#tutor').scrollWidth<=document.querySelector('#tutor').clientWidth),true);
      assert.match(await ask('哈农'),/教学库/);
      assert.deepEqual(requests,[]);
      const service=/wikipedia.org\/w\/rest.php|api\/tutor\/web/;
      await page.route(service,r=>r.fulfill({json:{pages:[
        {title:'鏡音鈴、連',excerpt:'无关'},
        {title:'連音 (節奏)',excerpt:'<img src=x onerror=alert(1)>三連音是最常見的連音。'}
      ]}}));
      await ask('请问三连音怎么练？我的姓名是测试');
      await page.click('#tutorSearch');
      await page.waitForSelector('.web-note a');
      assert.match(await page.innerText('.web-note'),/連音 \(節奏\)/);
      assert.equal(await page.locator('.web-note img').count(),0);
      assert.equal(requests.length,1);
      assert.equal(requests[0],'三连音');
      await ask('欢乐颂');
      await page.waitForFunction(()=>document.querySelector('#tutorAnswer').innerText.includes('已略过'));
      await page.route(service,r=>r.abort());
      await ask('钢琴');
      await page.waitForFunction(()=>document.querySelector('#tutorAnswer').innerText.includes('暂时无法'));
      assert.match(await ask('双手配合'),/落点/);
      await page.click('#tutorReset');
      await ask('今天练什么');
      const piano=page.locator('.tutor-piano').last();
      await piano.locator('.gold').click();
      for(const midi of [62,60,62,64,65,67])await piano.locator('[data-pitch-midi="'+midi+'"]').click();
      assert.match(await page.innerText('#tutorAnswer'),/音高 83%/);
      assert.equal(await page.evaluate(()=>PIANO_APP.tutorLesson().last),83);
      await page.locator('#tutorAnswer button:text("进入本课")').last().click();
      await page.click('#lessonTutor');
      await page.locator('#tutorAnswer button:text("我练好了")').last().click();
      assert.equal(await page.evaluate(()=>PIANO_APP.tutorLesson().index),1);
      assert.match(await page.innerText('#tutorLesson'),/2\/7/);
      await page.keyboard.press('Escape');
      await page.waitForSelector('#tutor',{state:'hidden'});
      assert.deepEqual(errors,[]);
      await page.close();
      console.log('Tutor passed',width);
    }
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
