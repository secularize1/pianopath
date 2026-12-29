const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
  try {
    const page=await browser.newPage({serviceWorkers:'block'});
    page.setDefaultTimeout(8000);
    const site='https://secularize1.github.io/pianopath/';
    const requests=[];
    await page.route('**/*',route=>{
      const request=route.request(), url=request.url();
      if(url==='https://api.example.com/api/tutor/qwen'){
        const headers={'Access-Control-Allow-Origin':new URL(site).origin,
          'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Content-Type'};
        if(request.method()==='OPTIONS')return route.fulfill({status:204,headers});
        requests.push(request.postDataJSON());
        return route.fulfill({headers,status:requests.length===1?429:200,json:{answer:'先把一拍均分成三份。'}});
      }
      if(!url.startsWith(site))return route.abort();
      const file=new URL(url).pathname.slice('/pianopath/'.length);
      if(!file)return route.fulfill({contentType:'text/html',body:fs.readFileSync('index.html','utf8')
        .replace(/name="qwen-api" content="[^"]*"/,'name="qwen-api" content="https://api.example.com"')});
      return fs.existsSync(file)?route.fulfill({path:path.resolve(file)}):route.abort();
    });
    await page.goto(site,{waitUntil:'domcontentloaded'});
    await page.click('#tutorOpen');
    const q='三连音怎么练？';
    await page.fill('#tutorInput',q);
    await page.press('#tutorInput','Enter');
    const button=page.getByRole('button',{name:'问在线知音'});
    await button.waitFor();
    assert.deepEqual(requests,[]);
    await button.click();
    await page.getByText('模型忙，请稍后重试。').waitFor();
    await button.click();
    await page.getByText('先把一拍均分成三份。',{exact:false}).waitFor();
    assert.deepEqual(requests,[{q},{q}]);
    console.log('Pages tutor passed');
  } finally {await browser.close();}
})();
