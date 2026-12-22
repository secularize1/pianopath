const { chromium } = require('playwright');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH});
  try {
    for(const width of [320,390,821,1280]) {
      const page=await browser.newPage({viewport:{width,height:760},serviceWorkers:'block'});
      const errors=[], requests=[];
      page.on('pageerror',e=>errors.push(e.message));
      page.on('request',r=>{if (/wikipedia|api\/(lite|tutor)/.test(r.url())) requests.push(r.url());});
      page.setDefaultTimeout(8000);
      await page.goto(process.env.TUTOR_URL || 'http://127.0.0.1:8787/',{waitUntil:'domcontentloaded'});
      await page.waitForFunction(()=>window.PIANO_APP && window.PIANO_BACKEND_AVAILABLE!==undefined);
      await page.click('#tutorOpen');
      const ask=async q=>{
        await page.fill('#tutorInput',q);
        await page.press('#tutorInput','Enter');
        return page.innerText('#tutorAnswer');
      };
      assert.match(await ask('弹琴时手指发麻'),/停止弹奏/);
      assert.equal(await page.isDisabled('#tutorSearch'),true);
      assert.match(await ask('C 大调指法'),/1 2 3 1 2 3 4 5/);
      assert.equal(await page.evaluate(()=>document.querySelector('#tutor').scrollWidth<=document.querySelector('#tutor').clientWidth),true);
      assert.match(await ask('哈农'),/教学库/);
      assert.deepEqual(requests,[]);
      await page.route(/wikipedia.org\/w\/rest.php|api\/tutor\/web/,r=>r.fulfill({json:{pages:[{title:'钢琴',excerpt:'<img src=x onerror=alert(1)>资料'}]}}));
      await page.fill('#tutorInput','钢琴');
      await page.click('#tutorSearch');
      await page.waitForSelector('#tutorLinks section a');
      assert.equal(await page.locator('#tutorLinks img').count(),0);
      assert.equal(requests.length,1);
      await page.route(/wikipedia.org\/w\/rest.php|api\/tutor\/web/,r=>r.abort());
      await page.click('#tutorSearch');
      await page.waitForFunction(()=>document.querySelector('#tutorLinks').textContent.includes('暂时无法'));
      assert.match(await ask('双手配合'),/落点/);
      await page.keyboard.press('Escape');
      await page.waitForSelector('#tutor',{state:'hidden'});
      assert.deepEqual(errors,[]);
      await page.close();
      console.log('Tutor passed',width);
    }
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
