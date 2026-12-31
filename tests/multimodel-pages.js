const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:360,height:720}});
    page.setDefaultTimeout(7000);
    const site='https://secularize1.github.io/pianopath/';
    const headers={'Access-Control-Allow-Origin':new URL(site).origin,
      'Access-Control-Allow-Methods':'POST, GET, OPTIONS','Access-Control-Allow-Headers':'Content-Type'};
    const requests=[];
    let modern=false;
    await page.route('**/*',async route=>{
      const req=route.request(),url=req.url();
      if(url.startsWith('https://api.example.com/')){
        if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
        if(url.endsWith('/health'))return route.fulfill({headers,json:modern?{
          apiVersion:18,reasoningLevels:{light:0,medium:256,high:1024,max:2048},ok:true,stream:'ndjson',context:8192,variants:true,models:[
            {id:'piano',context:8192,maxTokens:4096,cached:true,resident:true,thinking:true},
            {id:'base',context:8192,maxTokens:4096,cached:true,resident:true,thinking:true},
            {id:'gemma4',context:16384,maxTokens:4096,cached:modern!=='missing',resident:false,thinking:true},
            {id:'qwen35',context:32768,maxTokens:4096,cached:true,resident:false,thinking:true}]
        }:{ok:true,stream:'ndjson',context:8192,variants:true}});
        const data=req.postDataJSON();requests.push(data);
        let events;
        if(data.variant==='gemma4'){
          events=[{queue:1},{heartbeat:true},{phase:'verifying'},{phase:'loading',model:'gemma4'},
            {requested:'gemma4',model:'gemma4',modelName:'Gemma 4 E2B',fallback:null,queueSeconds:1.5,loadSeconds:8},
            {tokens:83,removed:0,model:'gemma4'},{delta:'来自 Gemma 的回答。',speed:10},
            {done:true,model:'gemma4',reason:'stop',output:12,speed:10,performance:{prepareSeconds:0.05,promptSeconds:0.7,cachedPromptTokens:60,decodeSeconds:1.2,searchPlanSeconds:0,reasoningWaitSeconds:null}}];
        }else if(data.variant==='qwen35'){
          events=[{phase:'loading',model:'qwen35'},{phase:'fallback',requested:'qwen35',model:'piano'},
            {requested:'qwen35',model:'piano',modelName:'PianoLM',fallback:'model_exited',queueSeconds:0,loadSeconds:3},
            {tokens:90,removed:1,model:'piano'},{delta:'由 PianoLM 回答。'},
            {done:true,model:'piano',reason:'stop',output:9,speed:12}];
        }else{events=[{tokens:35},{delta:'旧版回答。'},{done:true,reason:'stop'}];}
        await new Promise(resolve=>setTimeout(resolve,650));
        return route.fulfill({headers,contentType:'application/x-ndjson',body:events.map(e=>JSON.stringify(e)+'\n').join('')});
      }
      if(!url.startsWith(site))return route.abort();
      const file=new URL(url).pathname.slice('/pianopath/'.length);
      if(!file)return route.fulfill({contentType:'text/html',body:fs.readFileSync('index.html','utf8')
        .replace(/name="qwen-api" content="[^"]*"/,'name="qwen-api" content="https://api.example.com"')});
      return fs.existsSync(file)?route.fulfill({path:path.resolve(file)}):route.abort();
    });
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(site,{waitUntil:'domcontentloaded'});
    await page.click('#aiOpen');
    await page.getByText(/8192/).first().waitFor();
    assert.match(await page.locator('#aiMode').innerText(),/8192 tokens/);
    await page.click('#aiPicker');
    assert.equal(await page.locator('[data-model=gemma4]').isDisabled(),true);
    assert.equal(await page.locator('[data-model=qwen35]').isDisabled(),true);
    assert.equal(await page.locator('#aiChoices button:not(:disabled)').count(),2);
    assert.match(await page.locator('[data-model=gemma4]').innerText(),/待服务器升级/);
    await page.click('#aiClose');
    modern='missing';
    await page.click('#aiOpen');
    await page.getByText(/8192/).first().waitFor();
    await page.click('#aiPicker');
    assert.equal(await page.locator('[data-model=gemma4]').isDisabled(),true);
    assert.match(await page.locator('[data-model=gemma4]').innerText(),/服务器待就绪/);
    await page.click('#aiClose');
    modern=true;
    await page.click('#aiOpen');
    await page.getByText(/8192/).first().waitFor();
    await page.click('#aiPicker');
    assert.equal(await page.locator('#aiChoices button:not(:disabled)').count(),4);
    const cards=await page.locator('#aiChoices button').evaluateAll(items=>items.map(b=>[b.dataset.model,b.querySelector('b').innerText.trim(),b.querySelector('small').textContent]));
    assert.deepEqual(cards,[
      ['gemma4','Gemma 4 E2B · 推荐','Google 轻量级模型，适合日常交流、多语言问答与创意写作。'],
      ['qwen35','Qwen3.5-4B · 推理','擅长复杂问题分析、知识问答与逻辑推理，响应时间较长。'],
      ['piano','PianoLM · 自研','基于 Qwen3 微调的钢琴专项模型，专注音乐学习与练习指导。'],
      ['base','Qwen3-0.6B · 极速','轻量基础模型，适合简单问答和快速响应。']
    ]);
    assert.equal(await page.locator('#aiModelName').innerText(),'PianoLM');
    assert.equal(await page.locator('#aiBadge').innerText(),'自研');

    assert.equal(await page.locator('[data-model=gemma4] .aiModelState').isVisible(),false);
    assert.equal(await page.locator('[data-model=qwen35] .aiModelState').isVisible(),false);
    assert.equal(await page.locator('#aiModelHint').isVisible(),false);
    for(const width of [320,360,390,680,1024,1440]){
      await page.setViewportSize({width,height:720});
      const menu=await page.locator('#aiChoices').boundingBox();
      assert.ok(menu.x>=0&&menu.x+menu.width<=width+1,'model menu outside viewport '+width);
      assert.ok(menu.y+menu.height<=721,'model menu too tall '+width);
      const pickerBox=await page.locator('#aiPicker').boundingBox();
      const iconBox=await page.locator('#aiMark').boundingBox();
      assert.ok(pickerBox.x>=0&&pickerBox.x+pickerBox.width<=width+1&&pickerBox.height>=44,'model entry outside viewport '+width);
      assert.ok(iconBox&&iconBox.width>=24,'model icon missing '+width);
      assert.notEqual(await page.locator('#aiPicker').evaluate(e=>getComputedStyle(e).borderTopWidth),'0px');
      assert.equal(await page.locator('#aiPicker').getAttribute('aria-label'),'切换模型，当前 PianoLM');
    }
    await page.setViewportSize({width:360,height:720});
    if(process.env.PIANO_PREVIEW_SCREENSHOT)await page.screenshot({path:process.env.PIANO_PREVIEW_SCREENSHOT});
    await page.click('[data-model=gemma4]');
    assert.equal(await page.locator('#aiModelName').innerText(),'Gemma 4 E2B');
    assert.match(await page.locator('#aiMode').innerText(),/16384 tokens/);
    assert.equal(await page.locator('#aiBadge').innerText(),'推荐');
    assert.equal(await page.locator('#aiPicker').getAttribute('data-model'),'gemma4');
    assert.equal(await page.locator('#aiPicker').getAttribute('aria-label'),'切换模型，当前 Gemma 4 E2B');
    await page.getByText('试试从新的角度探索').waitFor();
    assert.equal(requests.length,0,'choosing does not start a model download');
    await page.evaluate(()=>{
      window.statusHistory=[];
      const target=document.getElementById('aiFeed');
      new MutationObserver(records=>{
        for(const r of records)for(const n of r.addedNodes)window.statusHistory.push(n.textContent);
        window.statusHistory.push(document.getElementById('aiMode').textContent);
      }).observe(target,{subtree:true,childList:true,characterData:true});
    });
    const ask=async (q,label)=>{
      await page.fill('#aiInput',q);await page.click('#aiSubmit');
      const pending=page.locator('#aiFeed .aiPendingLabel');
      await pending.waitFor();assert.equal(await pending.innerText(),label);
      assert.equal(await page.locator('#aiFeed .aiPendingDots i').count(),3);
      if(process.env.PIANO_THINK_SCREENSHOT&&label==='思考中')await page.screenshot({path:process.env.PIANO_THINK_SCREENSHOT});
      await page.waitForSelector('#aiFeed .typing',{state:'detached'});
      assert.equal(await page.locator('#aiFeed .aiPending').count(),0);
    };
    await ask('三连音怎么练？','正在回复');
    assert.equal(requests[0].variant,'gemma4');
    assert.equal(requests[0].stream,true);
    assert.equal(requests[0].reasoningLevel,'light');
    await page.getByText('来自 Gemma 的回答。').waitFor();
    assert.equal(await page.locator('.aiByline').last().innerText(),'Gemma 4 E2B');
    const details=page.locator('.aiActions details').last();
    await details.locator('summary').click();
    assert.match(await details.locator('small').textContent(),/预填充 0.7 秒/);
    assert.match(await details.locator('small').textContent(),/缓存 60 tokens/);
    assert.match(await details.locator('small').textContent(),/解码 1.2 秒/);
    assert.doesNotMatch(await details.locator('small').textContent(),/思考等待|搜索规划/);
    await details.locator('summary').click();
    const progress=await page.evaluate(()=>window.statusHistory.join('\n'));
    assert.match(progress,/排队中/);
    assert.doesNotMatch(progress,/加载模型|校验模型文件|下载量化模型/);
    await page.click('#aiPicker');
    assert.equal(await page.locator('[data-model=gemma4] .aiModelState').isVisible(),false);
    await page.click('[data-model=qwen35]');
    assert.equal(await page.locator('#aiModelName').innerText(),'Qwen3.5-4B');
    assert.match(await page.locator('#aiMode').innerText(),/32768 tokens/);
    assert.equal(await page.locator('#aiBadge').innerText(),'推理');
    assert.equal(await page.locator('#aiEffortName').innerText(),'轻度');
    await page.click('#aiEffortToggle');
    assert.deepEqual(await page.locator('.aiEffortTicks span').allTextContents(),['轻度','中','高','MAX']);
    const slider=page.locator('#aiEffortRange');
    const panel=await page.locator('#aiEffortPanel').boundingBox();
    assert.ok(panel.x>=0&&panel.x+panel.width<=361&&panel.y>=0,'effort slider fits mobile screen');
    if(process.env.PIANO_EFFORT_SCREENSHOT)await page.screenshot({path:process.env.PIANO_EFFORT_SCREENSHOT});
    await slider.press('End');assert.equal(await slider.getAttribute('aria-valuetext'),'MAX');
    await slider.press('ArrowLeft');assert.equal(await slider.getAttribute('aria-valuetext'),'高');
    await slider.press('ArrowLeft');assert.equal(await slider.getAttribute('aria-valuetext'),'中');
    await slider.press('End');
    await page.click('#aiEffortToggle');
    await ask('如何计算节拍？','思考中');
    assert.equal(requests[1].variant,'qwen35');
    assert.equal(requests[1].thinking,true);
    assert.equal(requests[1].reasoningLevel,'max');
    await page.getByText('由 PianoLM 回答。').waitFor();
    assert.equal(await page.locator('.aiByline').last().innerText(),'PianoLM');
    await page.locator('.aiActions details summary').last().click();
    await page.getByText(/从 Qwen3.5-4B 回退/).waitFor();
    assert.equal(await page.locator('#aiModelName').innerText(),'Qwen3.5-4B','fallback is per request');
    assert.match(await page.locator('#aiMode').innerText(),/32768 tokens/);
    await page.click('#aiMenu');
    assert.equal(await page.locator('#aiSave').count(),0);
    const stored=await page.evaluate(()=>JSON.parse(localStorage.getItem('pianopath.chat.v1')));
    assert.equal(stored[0].turns[0].model,'gemma4');
    assert.equal(stored[0].turns[1].requestedModel,'qwen35');
    assert.equal(stored[0].turns[1].model,'piano');
    assert.equal(stored[0].preferredModel,'qwen35');
    assert.equal(stored[0].preferredReasoning,'max');
    // Simulate history created before model preferences were stored.
    await page.evaluate(()=>{
      const key='pianopath.chat.v1',history=JSON.parse(localStorage.getItem(key));
      delete history[0].preferredModel;
      localStorage.setItem(key,JSON.stringify(history));
    });
    await page.reload({waitUntil:'domcontentloaded'});
    await page.click('#aiOpen');
    await page.getByText('由 PianoLM 回答。').waitFor();
    assert.equal(await page.locator('.aiByline').last().innerText(),'PianoLM');
    const modelName=()=>page.locator('#aiModelName').innerText();
    await page.waitForSelector('#aiPicker:enabled');
    assert.equal(await modelName(),'Qwen3.5-4B');
    assert.equal(await page.locator('#aiEffortName').innerText(),'MAX');
    await page.click('#aiQuick');
    await page.click('#aiPicker');
    await page.click('[data-model=gemma4]');
    const switchTo=async name=>{
      await page.click('#aiMenu');
      await page.locator('#aiList button:first-child').filter({hasText:name}).click();
    };
    await switchTo('三连音');
    assert.equal(await modelName(),'Qwen3.5-4B');
    await page.reload({waitUntil:'domcontentloaded'});
    await page.click('#aiOpen');
    await page.waitForSelector('#aiPicker:enabled');
    assert.equal(await modelName(),'Qwen3.5-4B','restore the last open chat');
    await switchTo('新对话');
    assert.equal(await modelName(),'Gemma 4 E2B','save even before sending');
    await page.click('#aiClose');
    modern='missing';
    await page.click('#aiOpen');
    await page.waitForSelector('#aiPicker:enabled');
    assert.equal(await modelName(),'Gemma 4 E2B');
    assert.equal(await page.isDisabled('#aiSubmit'),true);
    await page.click('#aiClose');
    modern=true;
    await page.click('#aiOpen');
    await page.waitForSelector('#aiPicker:enabled');
    await ask('继续练习','正在回复');
    assert.equal(requests.at(-1).variant,'gemma4');
    await page.click('#aiPicker');await page.click('[data-model=piano]');
    assert.match(await page.locator('#aiMode').innerText(),/4096/);
    await page.evaluate(()=>{
      window.pianoTimeouts=[];
      const native=window.setTimeout.bind(window);
      window.setTimeout=(callback,delay,...args)=>{window.pianoTimeouts.push(delay);return native(callback,delay,...args);};
    });
    await ask('长回答测试','正在回复');
    assert.equal(requests.at(-1).variant,'piano');
    const times=await page.evaluate(()=>window.pianoTimeouts);
    assert.ok(times.includes(3600000),'4096-token PianoLM request has extended ceiling');
    assert.ok(times.includes(90000),'long request keeps idle heartbeat timeout');
    assert.deepEqual(errors,[]);
    console.log('Multimodel Pages UI: availability, mobile layout, NDJSON progress, fallback identity and saved history passed');
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
