const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:360,height:720}});
    page.setDefaultTimeout(10000);
    const site='https://secularize1.github.io/pianopath/';
    const requests=[],errors=[],external=[];
    page.on('pageerror',e=>errors.push(e.message));
    const call={id:'abc',query:'Claude 黎曼猜想'};
    let provider='wiki',enabled=false;
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type'};
      if(url.hostname==='api.example.com'){
        if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});
        if(url.pathname==='/health')return route.fulfill({headers,json:{stream:'ndjson',context:8192,variants:true,search:provider,searchTool:enabled}});
        const data=route.request().postDataJSON();
        requests.push(data);
        const events=[{delta:'回答 [1] `[1]`'},{done:true}];
        if(data.search)events.unshift({phase:'planning'},{phase:'searching'},{searchCall:call,sources:[
          {title:'黎曼猜想',url:'https://example.org/topic',snippet:'未解決的問題'},
          {title:'论证',url:'https://example.org/proof',snippet:'作者借助 Claude 构建论证 <img src=x>'},
          {title:'bad',url:'javascript:alert(1)'}
        ]});
        if(data.messages.at(-1).content==='今天是几月几号')events.splice(0,events.length,{searchSkipped:true},{delta:'日期回答测试'},{done:true});
        if(data.messages.at(-1).content==='missing')events.splice(0,events.length,{error:'no_sources'});
        return route.fulfill({headers,contentType:'application/x-ndjson',body:events.map(x=>JSON.stringify(x)+'\n').join('')});
      }
      if(!url.href.startsWith(site)){
        if(url.hostname.endsWith('wikipedia.org'))external.push(url.href);
        return route.abort();
      }
      const file=url.pathname.slice('/pianopath/'.length);
      if(!file)return route.fulfill({contentType:'text/html',body:fs.readFileSync('index.html','utf8')
        .replace(/name="qwen-api" content="[^"]*"/,'name="qwen-api" content="https://api.example.com"')});
      return fs.existsSync(file)?route.fulfill({path:path.resolve(file)}):route.abort();
    });
    await page.goto(site,{waitUntil:'domcontentloaded'});
    const open=async()=>{await page.click('#aiOpen');await page.locator('#aiPicker:enabled').waitFor();};
    const ask=async(q,search=false)=>{
      await page.fill('#aiInput',q);
      if(search)await page.check('#aiWeb');
      await page.click('#aiSubmit');
      await page.waitForSelector('#aiFeed .typing',{state:'detached'});
    };
    await open();
    assert.equal(await page.isDisabled('#aiWeb'),true);
    await page.click('#aiClose');
    enabled=true;
    await open();
    const q='claude是怎么证明黎曼猜想的';
    await ask(q,true);
    assert.equal(requests.length,1);
    assert.equal(requests[0].search,true);
    assert.deepEqual(requests[0].messages,[{role:'user',content:q}]);
    assert.equal(await page.isChecked('#aiWeb'),false);
    assert.equal(await page.locator('.aiCitation').count(),1);
    assert.equal(await page.getAttribute('.aiCitation','href'),'https://example.org/topic');
    assert.equal(await page.locator('.aiSources a').count(),2);
    assert.deepEqual(await page.locator(".aiSources summary").allTextContents(),["回答引用 · 1","未引用的搜索结果 · 1"]);
    await page.click('#aiMenu');
    assert.equal(await page.locator('#aiSave').count(),0);
    await page.reload({waitUntil:'domcontentloaded'});
    await page.setViewportSize({width:1200,height:800});
    await open();
    const follow='所以他怎么证的你给我讲讲啊';
    await ask(follow);
    const second=requests.at(-1);
    assert.equal(second.search,undefined);
    assert.deepEqual(second.searchHistory.call,call);
    assert.equal(second.searchHistory.position,0);
    assert.match(second.searchHistory.sources[1].snippet,/借助 Claude/);
    assert.doesNotMatch(JSON.stringify(second.messages),/借助 Claude/);
    assert.deepEqual(second.messages.at(-1),{role:'user',content:follow});
    await page.locator('.aiSources summary').last().click();
    assert.equal(await page.locator('.aiSources img').count(),0);
    await ask('怎么煮咖啡？');
    assert.equal(requests.at(-1).searchHistory,undefined);
    await page.click('#aiClose');
    provider='brave';
    await open();
    await ask('今天是几月几号',true);
    assert.ok(requests.at(-1).timeZone);
    await page.getByText('日期回答测试').waitFor();
    await ask('missing',true);
    assert.equal(requests.at(-1).provider,'brave');
    await page.getByText(/未找到相关资料/).waitFor();
    assert.deepEqual(external,[]);
    assert.deepEqual(errors,[]);
    console.log('Chat search passed');
  }finally{await browser.close();}
})();
