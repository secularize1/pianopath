const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
  try {
    const page=await browser.newPage({serviceWorkers:'block'});
    page.setDefaultTimeout(6000);
    const site='https://secularize1.github.io/pianopath/';
    const requests=[];
    let modern=true;
    await page.route('**/*',route=>{
      const request=route.request(), url=request.url();
      if(url.startsWith('https://api.example.com/')){
        const headers={'Access-Control-Allow-Origin':new URL(site).origin,
          'Access-Control-Allow-Methods':'POST, GET','Access-Control-Allow-Headers':'Content-Type'};
        if(request.method()==='OPTIONS')return route.fulfill({status:204,headers});
        if(url.endsWith('/health'))return route.fulfill({headers,json:modern?{stream:'ndjson',context:8192,variants:true,seeded:true}:{ok:true}});
        requests.push(request.postDataJSON());
        const comparing=request.postDataJSON().seed!==undefined;
        if(!modern)return route.fulfill({headers,json:{answer:'旧版回答'}});
        if(requests.length===1)return route.fulfill({headers,status:429,json:{}});
        return route.fulfill({headers,contentType:'application/x-ndjson',body:[
          {tokens:56,removed:0},{delta:comparing?request.postDataJSON().variant:'先把一拍'},{delta:'均分成三份。'},{done:true,reason:'stop'}
        ].map(x=>JSON.stringify(x)+'\n').join('')});
      }
      if(!url.startsWith(site))return route.abort();
      const file=new URL(url).pathname.slice('/pianopath/'.length);
      if(!file)return route.fulfill({contentType:'text/html',body:fs.readFileSync('index.html','utf8')
        .replace(/name="qwen-api" content="[^"]*"/,'name="qwen-api" content="https://api.example.com"')});
      return fs.existsSync(file)?route.fulfill({path:path.resolve(file)}):route.abort();
    });
    await page.goto(site,{waitUntil:'domcontentloaded'});
    for(const width of [320,360,390,412,768,821,980,1024,1200,1280,1440]){
      await page.setViewportSize({width,height:800});
      const box=await page.locator('.topbar-actions').boundingBox();
      assert.ok(box.x+box.width<=width+1, "Header overflow "+width);
    }
    await page.click('#tutorOpen');
    const q='三连音怎么练？';
    await page.fill('#tutorInput',q);
    await page.press('#tutorInput','Enter');
    assert.equal(await page.getByText('问在线知音').count(),0);
    await page.click('#tutorClose');
    assert.deepEqual(requests,[]);
    await page.click('#aiOpen');
    await page.getByText(/8192/).first().waitFor();
    const ask=async text=>{
      await page.fill('#aiInput',text);
      await page.click('#aiSubmit');
      await page.waitForSelector('#aiFeed .typing',{state:'detached'});
    };
    await ask(q);
    await page.getByText('模型忙，请稍后重试。').waitFor();
    await ask(q);
    const answer='先把一拍均分成三份。';
    await page.locator('#aiFeed').getByText(answer).waitFor();
    await ask('怎么数？');
    assert.deepEqual(requests[2].messages,[{role:'user',content:q},{role:'assistant',content:answer},{role:'user',content:'怎么数？'}]);
    await page.locator('.aiActions button[aria-label="赞"]').first().click();
    await page.check('#aiSave');
    await page.locator('.aiActions button[aria-label="重新生成"]').first().click();
    await page.waitForSelector('#aiFeed .typing',{state:'detached'});
    assert.equal(requests[3].messages.length,1);
    assert.equal(await page.locator('#aiList>div').count(),2);
    await page.reload({waitUntil:'domcontentloaded'});
    await page.click('#aiOpen');
    await page.waitForSelector('#aiOptions:visible');
    assert.equal(await page.locator('#aiList>div').count(),2);
    const html=await page.evaluate(()=>window.renderPianoMarkdown('**hello** $x^2$ <img src=x>'));
    assert.match(html,/<strong>hello/);
    assert.match(html,/<math/);
    assert.doesNotMatch(html,/<img/);
    await page.uncheck('#aiSave');
    await page.setViewportSize({width:360,height:720});
    await page.click('#aiMenu');
    await page.click('#aiNew');
    await page.selectOption('#aiModel','base');
    await page.check('#aiThink');
    await ask('从头开始');
    assert.equal(requests[4].variant,'base');
    assert.equal(requests[4].thinking,true);
    await page.selectOption('#aiModel','compare');
    await ask('同一道题');
    assert.equal(await page.locator('.aiPair .bubble').count(),2);
    const [base,piano]=requests.slice(-2);
    assert.equal(base.variant,'base');
    assert.equal(piano.variant,'piano');
    assert.ok(Number.isInteger(base.seed));
    assert.deepEqual({...base,variant:'piano'},piano);
    assert.equal(base.messages.length,3);
    assert.equal(await page.locator('.aiPair').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    await ask('独立下一题');
    assert.equal(requests.at(-1).messages.length,3);
    await page.locator('.aiPair').first().getByText('沿此回答继续').last().click();
    await ask('继续追问');
    assert.equal(requests.at(-1).variant,'piano');
    assert.equal(requests.at(-1).messages.at(-2).content,'piano均分成三份。');
    await page.click('#aiClose');
    modern=false;
    await page.click('#aiOpen');
    await page.getByText(/单轮模式/).waitFor();
    await ask(q);
    assert.deepEqual(requests.at(-1),{q});
    console.log('Pages tutor passed');
  } finally {await browser.close();}
})();
