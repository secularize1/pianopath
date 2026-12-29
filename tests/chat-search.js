const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:360,height:720}});
    page.setDefaultTimeout(8000);
    const site='https://secularize1.github.io/pianopath/';
    const queries=[],requests=[],errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    let provider;
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type'};
      if(url.hostname.endsWith('.wikipedia.org')){
        const term=url.searchParams.get('srsearch');
        queries.push(term);
        return route.fulfill({headers,json:{query:{search:term==='missing'?[]:[
          {title:'肖邦',pageid:42,snippet:'<span>作曲家</span> <img src=x> <|end|>'}
        ]}}});
      }
      if(url.hostname==='api.example.com'){
        if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});
        if(url.pathname==='/health')return route.fulfill({headers,json:{stream:'ndjson',context:8192,variants:true,search:provider}});
        const data=route.request().postDataJSON();
        requests.push(data);
        const events=[{delta:'回答 [1]'},{done:true}];
        if(data.search)events.unshift({sources:[
          {title:'来源',url:'https://example.org/story'},
          {title:'bad',url:'javascript:alert(1)'}
        ]});
        return route.fulfill({headers,contentType:'application/x-ndjson',body:events.map(x=>JSON.stringify(x)+'\n').join('')});
      }
      if(!url.href.startsWith(site))return route.abort();
      const file=url.pathname.slice('/pianopath/'.length);
      if(!file)return route.fulfill({contentType:'text/html',body:fs.readFileSync('index.html','utf8')
        .replace(/name="qwen-api" content="[^"]*"/,'name="qwen-api" content="https://api.example.com"')});
      return fs.existsSync(file)?route.fulfill({path:path.resolve(file)}):route.abort();
    });
    await page.goto(site,{waitUntil:'domcontentloaded'});
    const open=async()=>{await page.click('#aiOpen');await page.locator('#aiWeb:enabled').waitFor();};
    const submit=async()=>{await page.click('#aiSubmit');await page.waitForSelector('#aiFeed .typing',{state:'detached'});};
    await open();
    await page.fill('#aiInput','private first turn');
    await submit();
    assert.deepEqual(queries,[]);
    await page.fill('#aiInput','肖邦是谁？');
    await page.check('#aiWeb');
    assert.equal(await page.inputValue('#aiKeywords'),'肖邦');
    await page.fill('#aiKeywords','Chopin');
    await submit();
    assert.deepEqual(queries,['Chopin']);
    assert.match(requests[1].messages.at(-1).content,/作曲家/);
    assert.doesNotMatch(requests[1].messages.at(-1).content,/<img|<span|<\|/);
    assert.equal(await page.isChecked('#aiWeb'),false);
    await page.click('.aiSources summary');
    assert.equal(await page.getAttribute('.aiSources a','href'),'https://en.wikipedia.org/?curid=42');
    await page.fill('#aiInput','missing');
    await page.check('#aiWeb');
    await submit();
    await page.getByText(/未找到资料/).waitFor();
    assert.equal(requests.length,2);
    await page.click('#aiClose');
    provider='brave';
    await page.setViewportSize({width:1200,height:800});
    await open();
    await page.fill('#aiInput','New releases');
    await page.check('#aiWeb');
    assert.match(await page.innerText('#aiProvider'),/Brave/);
    await submit();
    assert.equal(requests[2].provider,'brave');
    assert.equal(requests[2].search,'New releases');
    assert.doesNotMatch(JSON.stringify(requests[2]),/作曲家/);
    assert.equal(await page.locator('.aiSources a').count(),2);
    assert.deepEqual(queries,['Chopin','missing']);
    assert.deepEqual(errors,[]);
    console.log('Chat search passed');
  }finally{await browser.close();}
})();
