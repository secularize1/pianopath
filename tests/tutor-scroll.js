const {chromium}=require('playwright');
const assert=require('node:assert/strict');

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
  try {
    for(const width of [390,1280]){
      const page=await browser.newPage({viewport:{width,height:780},hasTouch:width<500,serviceWorkers:'block'});
      page.setDefaultTimeout(6000);
      await page.goto(process.env.TUTOR_URL || 'http://127.0.0.1:8787/',{waitUntil:'domcontentloaded'});
      await page.click('#tutorOpen');
      const feed=page.locator('#tutorAnswer');
      const arrow=page.locator('#tutorLatest');
      const pos=()=>feed.evaluate(e=>e.scrollTop);
      const send=async q=>{
        await page.fill('#tutorInput',q);
        await page.press('#tutorInput','Enter');
      };
      const settled=()=>page.waitForFunction(()=>{
        const f=document.querySelector('#tutorAnswer');
        return !f.querySelector('.typing') && f.scrollHeight-f.scrollTop-f.clientHeight<3;
      });
      await send('双手配合');
      await settled();
      await send('D大调指法');
      await page.waitForFunction(()=>document.querySelector('#tutorAnswer').scrollTop>110);
      const rect=await feed.boundingBox();
      await page.mouse.move(rect.x+80,rect.y+90);
      await page.mouse.wheel(0,-100);
      await arrow.waitFor();
      await page.waitForTimeout(120);
      const stopped=await pos();
      await page.waitForTimeout(900);
      assert.equal(await pos(),stopped);
      await send('三连音');
      await page.waitForTimeout(1100);
      assert.equal(await pos(),stopped);
      await page.click('#tutorClose');
      await page.click('#tutorOpen');
      await page.waitForTimeout(350);
      assert.equal(await pos(),stopped);
      await arrow.click();
      await settled();
      assert.equal(await arrow.isVisible(),false);
      await send('今天练什么？');
      await arrow.waitFor();
      const top=await feed.evaluate(f=>[...f.querySelectorAll('.student')].at(-1).nextElementSibling.getBoundingClientRect().top-f.getBoundingClientRect().top);
      assert.ok(top>=0,'start of answer in view');
      await feed.evaluate(f=>f.scrollTop=f.scrollHeight);
      await arrow.waitFor({state:'hidden'});
      await page.emulateMedia({reducedMotion:'reduce'});
      await send('双手配合');
      await settled();
      await page.close();
      console.log('Tutor scrolling passed',width);
    }
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
