const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
  try{
    for(const width of [1200,375]){
      const page=await browser.newPage({serviceWorkers:'block',viewport:{width,height:720}});
      page.setDefaultTimeout(8000);
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      const site='https://secularize1.github.io/pianopath/';
      await page.route('**/*',route=>{
        const url=route.request().url();
        if(!url.startsWith(site))return route.abort();
        const file=new URL(url).pathname.slice('/pianopath/'.length)||'index.html';
        return fs.existsSync(file)?route.fulfill({path:path.resolve(file)}):route.abort();
      });
      await page.addInitScript(()=>{
        const original=window.fetch;
        window.streams=[];
        window.fetch=async(url,options)=>{
          if(String(url).endsWith('/health'))return Response.json({stream:'ndjson',context:8192,variants:true});
          if(options?.method!=='POST'||String(url)!==window.PIANO_QWEN_URL)return original(url,options);
          return new Response(new ReadableStream({start(controller){
            streams.push({signal:options.signal,body:JSON.parse(options.body),
              emit:event=>controller.enqueue(new TextEncoder().encode(JSON.stringify(event)+'\n')),
              raw:bytes=>controller.enqueue(bytes),end:()=>controller.close()});
            options.signal.addEventListener('abort',()=>controller.error(options.signal.reason));
          }}));
        };
      });
      await page.goto(site,{waitUntil:'domcontentloaded'});
      const feed=page.locator('#aiFeed'),input=page.locator('#aiInput');
      const click=id=>page.click('#ai'+id);
      const ask=async q=>{await input.fill(q);await click('Submit');};
      const switchTo=async name=>{
        if(width<=900)await click('Menu');
        await page.locator('#aiList button:first-child').filter({hasText:name}).click();
      };
      const emit=(i,event)=>page.evaluate(([i,event])=>streams[i].emit(event),[i,event]);
      const frames=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
      const top=()=>feed.evaluate(f=>f.scrollTop);
      const gap=()=>feed.evaluate(f=>f.scrollHeight-f.scrollTop-f.clientHeight);
      await click('Open');
      await page.locator('#aiMode').filter({hasText:'8192'}).waitFor();
      await ask('Alpha');
      await emit(0,{delta:'第一段'});
      await click(width<=900?'Quick':'New');
      await input.fill('draft');
      await switchTo('Alpha');
      assert.equal(await feed.locator('.typing').textContent(),'第一段');
      await switchTo('新对话');
      assert.equal(await input.inputValue(),'draft');
      await ask('Beta');
      await emit(1,{delta:'部分内容'});
      await click('Close');
      await emit(0,{delta:'第二段'});
      await click('Open');
      await click('Submit');
      await feed.getByText(/已停止生成/).waitFor();
      assert.deepEqual(await page.evaluate(()=>streams.map(s=>s.signal.aborted)),[false,true]);
      await switchTo('Alpha');
      await emit(0,{delta:'长回复内容\n'.repeat(70)});
      await frames();
      assert.ok(await top()>100);
      assert.ok(await gap()<=1);
      await feed.hover();
      await page.mouse.wheel(0,-24);
      await page.waitForFunction(()=>!document.getElementById('aiLatest').hidden);
      const paused=await top();
      for(let i=0;i<8;i++){
        await emit(0,{delta:'继续\n',speed:i%2?10:9.9});await frames();
        assert.equal(await top(),paused);
      }
      await switchTo('Beta');
      assert.equal(await input.inputValue(),'Beta');
      await switchTo('Alpha');
      assert.equal(await top(),paused);
      await click('Latest');
      await emit(0,{delta:'末尾\n'});await frames();
      assert.ok(await gap()<=1);
      await switchTo('Beta');
      await ask('重试');
      await emit(0,{done:true});
      await frames();
      assert.ok(await input.isDisabled());
      assert.doesNotMatch(await feed.innerText(),/第一段|已停止/);
      if(width>900)await click('Hide');
      await click('Menu');
      await page.fill('#aiSearch','第一段');
      assert.equal(await page.locator('#aiList>div:visible').count(),1);
      await page.press('#aiSearch','Enter');
      await feed.getByText(/第一段第二段/).waitFor();
      await input.fill('new draft');
      await emit(2,{error:'queue_timeout'});
      await frames();
      assert.equal(await input.inputValue(),'new draft');
      await switchTo('Beta');
      await feed.getByText(/排队超时/).waitFor();
      assert.equal(await input.inputValue(),'重试');
      await ask('删除测试');
      assert.deepEqual(await page.evaluate(()=>streams[3].body.messages),[{role:'user',content:'删除测试'}]);
      if(width<=900)await click('Menu');
      await page.click('#aiList .running .aiDots');
      await click('Rename');
      await page.fill('.aiRenameField','后台任务');
      await page.press('.aiRenameField','Enter');
      assert.equal(await page.locator('#aiList .running button:first-child').innerText(),'后台任务');
      page.once('dialog',dialog=>dialog.accept());
      await page.click('#aiList .running .aiDots');
      await click('Delete');
      assert.equal(await page.evaluate(()=>streams[3].signal.aborted),true);
      assert.equal(await input.inputValue(),'new draft');
      assert.equal(await page.locator('#aiList>div').count(),1);
      // Default local history restores an interrupted reply and retry draft,
      // while failed assistant text never becomes a model context turn.
      assert.equal(await page.locator('#aiSave').count(),0);
      await click(width<=900?'Quick':'New');
      await ask('断线测试');
      await emit(4,{delta:'部分回答仍可找回'});
      await emit(4,{error:'incomplete'});
      await feed.getByText('回答未完整生成，请重试。').waitFor();
      assert.equal(await feed.getByText('部分回答仍可找回').count(),1);
      assert.equal(await feed.getByRole('button',{name:'复制部分回答'}).count(),1);
      const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('pianopath.chat.v1')).find(c=>c.lastActive));
      assert.equal(saved.turns.length,0);
      assert.equal(saved.interrupted.answer,'部分回答仍可找回');
      await page.reload({waitUntil:'domcontentloaded'});
      await click('Open');
      await page.locator('#aiMode').filter({hasText:'8192'}).waitFor();
      await feed.getByText('部分回答仍可找回').waitFor();
      assert.equal(await input.inputValue(),'断线测试');
      await feed.getByRole('button',{name:'重试此问题'}).click();
      await page.waitForFunction(()=>window.streams.length===1);
      assert.deepEqual(await page.evaluate(()=>streams[0].body.messages),[{role:'user',content:'断线测试'}]);
      // Split multi-byte characters and omit the final newline deliberately.
      await page.evaluate(()=>{
        const bytes=new TextEncoder().encode(JSON.stringify({delta:'恢复完成'})+'\n'+JSON.stringify({done:true}));
        for(let i=0;i<bytes.length;i+=2)streams[0].raw(bytes.slice(i,i+2));
        streams[0].end();
      });
      await feed.getByText('恢复完成').waitFor();
      await page.waitForFunction(()=>!document.querySelector('#aiFeed .typing'));
      const recovered=await page.evaluate(()=>JSON.parse(localStorage.getItem('pianopath.chat.v1')).find(c=>c.lastActive));
      assert.equal(recovered.turns.length,1);
      assert.equal(recovered.turns[0].answer,'恢复完成');
      assert.equal(recovered.interrupted,undefined);
      // A browser reload can happen before fetch rejects. Checkpoint the active
      // streamed text and retry draft on pagehide, without adding a new turn.
      await ask('刷新测试');
      await emit(1,{delta:'刷新之前的部分回答'});
      await feed.getByText('刷新之前的部分回答').waitFor();
      await page.reload({waitUntil:'domcontentloaded'});
      await click('Open');
      await page.locator('#aiMode').filter({hasText:'8192'}).waitFor();
      await feed.getByText('刷新之前的部分回答').waitFor();
      assert.equal(await input.inputValue(),'刷新测试');
      const checkpoint=await page.evaluate(()=>JSON.parse(localStorage.getItem('pianopath.chat.v1')).find(c=>c.lastActive));
      assert.equal(checkpoint.turns.length,1);
      assert.equal(checkpoint.interrupted.answer,'刷新之前的部分回答');
      await feed.getByRole('button',{name:'重试此问题'}).click();
      await page.waitForFunction(()=>window.streams.length===1);
      assert.deepEqual(await page.evaluate(()=>streams[0].body.messages),[
        {role:'user',content:'断线测试'}, {role:'assistant',content:'恢复完成'}, {role:'user',content:'刷新测试'}]);
      await emit(0,{delta:'重新生成'});await emit(0,{done:true});
      await page.waitForFunction(()=>!document.querySelector('#aiFeed .typing'));
      const finished=await page.evaluate(()=>JSON.parse(localStorage.getItem('pianopath.chat.v1')).find(c=>c.lastActive));
      assert.equal(finished.turns.length,2);
      assert.equal(finished.interrupted,undefined);
      // The switch is gone, but deletion must remove saved history as before.
      if(width<=900)await click('Menu');
      await page.click('#aiList .selected .aiDots');
      page.once('dialog',dialog=>dialog.accept());
      await click('Delete');
      const remaining=await page.evaluate(()=>JSON.parse(localStorage.getItem('pianopath.chat.v1')));
      assert.ok(!remaining.some(c=>c.turns.some(t=>t.q==='刷新测试')));
      await page.reload({waitUntil:'domcontentloaded'});
      await click('Open');
      assert.equal(await feed.getByText('重新生成',{exact:true}).count(),0);
      await page.locator('#aiMode').filter({hasText:'8192'}).waitFor();
      await ask('清除全部数据测试');await emit(0,{delta:'不要重新保存'});
      await feed.getByText('不要重新保存').waitFor();
      await page.evaluate(()=>{
        window.dispatchEvent(new Event('piano:clear-local-data'));
        localStorage.clear();
        window.dispatchEvent(new PageTransitionEvent('pagehide'));
      });
      assert.ok(await page.evaluate(()=>streams[0].signal.aborted));
      assert.equal(await page.evaluate(()=>localStorage.getItem('pianopath.chat.v1')),null);
      assert.deepEqual(errors,[]);
      await page.close();
      console.log('Chat streaming passed',width);
    }
  }finally{await browser.close();}
})();
