const fs = require('fs');
const os = require('os');
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const net = require('net');
const path = require('path');
const assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const ORIGIN = process.env.PIANOPATH_ORIGIN || 'https://secularize1.github.io/pianopath/';
const LOCAL_SERVER = process.env.PIANOPATH_OFFLINE_REMOTE !== '1';
const executablePath = process.env.CHROME_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const cacheVersion = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8').match(/const CACHE = '([^']+)'/)?.[1];
const sampleSources = JSON.parse(fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8').match(/const SAMPLE_SOURCES = CACHE === '[^']+' \? (\[[^\]]*\]) : \[\];/)?.[1] || '[]');
const sampleSource = sampleSources.at(-1) || null; // Simulate skipping all intermediate releases.
if (!cacheVersion) throw new Error('Service worker cache version missing');
function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
    server.on('error', reject);
  });
}

async function waitForServer(url) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const response = await fetch(`${url}/api/health`);
      if (response.ok) return;
    } catch (error) {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('PianoPath offline test server did not start');
}

async function waitForOfflineState(page, expectedCache, { coreReady = false, fullReady = false, timeout = 45000 } = {}) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeout) {
    last = await page.evaluate(async ({ expectedCache }) => {
      const registration = await navigator.serviceWorker.getRegistration();
      const keys = await caches.keys();
      let urls = [];
      if (keys.includes(expectedCache)) {
        const cache = await caches.open(expectedCache);
        urls = (await cache.keys()).map((request) => request.url);
      }
      const hasCore = ['/app.js', '/data.js', '/styles.css'].every((suffix) => urls.some((url) => new URL(url).pathname.endsWith(suffix)));
      return {
        active: registration?.active?.state || null,
        installing: registration?.installing?.state || null,
        waiting: registration?.waiting?.state || null,
        count: urls.length,
        samples: urls.filter((url) => url.includes('/assets/audio/piano/')).length,
        hasCore,
        keys
      };
    }, { expectedCache });
    if (coreReady && last.active === 'activated' && last.hasCore) return last;
    const migrated = sampleSources.every(source => !last.keys.includes(source));
    if (fullReady && last.active === 'activated' && last.hasCore && last.samples === 150 && migrated) return last;
    await page.waitForTimeout(500);
  }
  throw new Error(`offline state timeout: ${JSON.stringify(last)}`);
}

(async () => {
  let server = null;
  let browser = null;
  let tempDataDir = null;
  let origin = ORIGIN;
  const stopServer = async () => {
    if (!server) return;
    const child = server;
    server = null;
    if (child.exitCode === null && !child.killed) {
      child.kill();
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 3000);
        child.once('exit', () => { clearTimeout(timer); resolve(); });
      });
    }
  };
  try {
    if (LOCAL_SERVER) {
      const port = await freePort();
      origin = `http://127.0.0.1:${port}`;
      tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pianopath-offline-'));
      server = spawn(process.env.PYTHON || 'python', ['server.py'], {
        cwd: ROOT,
        env: { ...process.env, PORT: String(port), PIANOPATH_DATA_DIR: tempDataDir, PIANOPATH_NO_BROWSER: '1' },
        stdio: ['ignore', 'pipe', 'pipe']
      });
      await waitForServer(origin);
    }
    browser = await chromium.launch({ executablePath, headless: true });
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN', serviceWorkers: 'allow' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const appOrigin = origin.endsWith('/') ? origin : `${origin}/`;
    // Seed Cache Storage before registration, including one genuine recording
    // with a marker to distinguish migration from a fresh download.
    await page.goto(new URL('privacy.html', appOrigin).href);
    await page.evaluate(async (migrate) => {
      await caches.open('another-project');
      await caches.open('pianopath-v0.0.1');
      if (!migrate) return;
      const old = await caches.open(migrate);
      const path = 'assets/audio/piano/C8v11.mp3';
      const response = await fetch(path);
      await old.put(path, new Response(await response.blob(), { headers: { 'X-Sample-Source': 'previous' } }));
    }, sampleSource);
    const activationStarted = Date.now();
    await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForFunction(() => Boolean(window.PIANO_APP), null, { timeout: 15000 });
    const coreState = await waitForOfflineState(page, cacheVersion, { coreReady: true, timeout: 20000 });
    const activationMs = Date.now() - activationStarted;
    assert.ok(activationMs < 20000, `core service worker activation too slow: ${activationMs}ms`);
    const fullState = await waitForOfflineState(page, cacheVersion, { fullReady: true, timeout: 45000 });
    assert.ok(fullState.count >= 179, `offline app shell is incomplete: ${fullState.count} entries`);
    const cachedUrls = fullState.count;
    assert.ok(fullState.keys.includes('another-project'), 'unrelated cache was deleted');
    assert.ok(!fullState.keys.includes('pianopath-v0.0.1'), 'obsolete version was retained');
    if (sampleSource) {
      const marker = await page.evaluate(async (cacheName) => {
        const sample = await caches.match('assets/audio/piano/C8v11.mp3', { cacheName });
        return sample?.headers.get('X-Sample-Source');
      }, cacheVersion);
      assert.equal(marker, 'previous', 'unchanged sample downloaded again');
    }
    assert.ok(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'home not controlled by service worker');
    // A second tab/port joining the same cache task gets completion too.
    const reports = await page.evaluate(async cacheName => {
      const cache=await caches.open(cacheName);
      await cache.delete('assets/audio/piano/C8v11.mp3');
      const worker=navigator.serviceWorker.controller;
      function subscribe(){
        return new Promise((resolve,reject)=>{
          const channel=new MessageChannel();
          const timer=setTimeout(()=>{channel.port1.close();reject(Error('cache completion not delivered'));},20000);
          channel.port1.onmessage=event=>{
            if(event.data.type==='PIANO_CACHE_DONE'){clearTimeout(timer);channel.port1.close();resolve(event.data.cached);}
            if(event.data.type==='PIANO_CACHE_ERROR'){clearTimeout(timer);channel.port1.close();reject(Error(event.data.message));}
          };
          worker.postMessage({type:'PRECACHE_PIANO'},[channel.port2]);
        });
      }
      return Promise.all([subscribe(),subscribe()]);
    },cacheVersion);
    assert.deepEqual(reports,[150,150],'each cache subscriber must receive completion');

    const legal = await context.newPage();
    const pages = [['privacy.html', '隐私政策'], ['terms.html', '服务条款']];
    for (const [route, title] of pages) {
      await legal.goto(new URL(route, appOrigin).href);
      assert.equal(await legal.locator('h1').innerText(), title);
    }
    if (LOCAL_SERVER) {
      const missing = await legal.goto(new URL('missing.html', appOrigin).href);
      assert.equal(missing.status(), 404);
    }
    await context.setOffline(true);
    for (const sample of ['assets/audio/piano/C4v3.mp3', 'assets/audio/piano/C4v16.mp3', 'assets/audio/piano/C8v11.mp3']) {
      const sampleUrl = new URL(sample, appOrigin).href;
      const response = await page.evaluate(async (url) => {
        try {
          const fetched = await fetch(url);
          return { ok: fetched.ok, status: fetched.status, bytes: (await fetched.arrayBuffer()).byteLength };
        } catch (error) {
          return { ok: false, bytes: 0, error: error.message };
        }
      }, sampleUrl);
      assert.equal(response.ok, true, `offline piano sample unavailable: ${sampleUrl} (${response.error || response.status})`);
      assert.ok(response.bytes > 10000, `offline piano sample is truncated: ${sampleUrl}`);
    }
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(1000);
    assert.equal(await page.locator('#todayPage').isVisible(), true, 'offline home unavailable');
    // Simulate a controller change while the current controlled document is
    // still in use. It must offer update, not reload and discard practice.
    await page.evaluate(()=>{
      window.activePracticeSentinel='keep current page';
      navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));
    });
    await page.locator('#pianoUpdateNotice').waitFor({state:'visible'});
    await page.waitForTimeout(600);
    assert.equal(await page.evaluate(()=>window.activePracticeSentinel),'keep current page');
    await page.click('#pianoUpdateLater');
    assert.equal(await page.locator('#pianoUpdateNotice').isVisible(),false);
    assert.equal(await page.evaluate(()=>window.activePracticeSentinel),'keep current page');

    assert.equal(await page.locator('#tutor,#tutorOpen').count(),0);
    await page.evaluate(()=>{PIANO_APP.state.prologue={index:6,completed:true};PIANO_APP.persist();PIANO_APP.renderAll()});
    await page.click('#startToday');
    await page.locator('#lessonModal').waitFor({state:'visible'});
    assert.ok(await page.locator('#stepDetail').textContent());
    await page.click('#closeLesson');
    await page.evaluate(()=>PIANO_APP.openSession('w3d4'));
    assert.equal(await page.evaluate(()=>typeof window.confetti),'function');
    await page.evaluate(step=>{const sel=document.querySelector('#lessonStepSelect');sel.value=String(step);sel.dispatchEvent(new Event('change',{bubbles:true}))},3);
    await page.waitForFunction(()=>{const i=document.querySelector('.historic-score');return i?.complete&&i.naturalWidth>1000});
    assert.ok(await page.locator('.historic-score').isVisible(),'public domain score unavailable offline');
    await page.click('#closeLesson');
    for (const [route, title] of pages) {
      await legal.goto(new URL(`${route}?source=offline`, appOrigin).href);
      assert.equal(await legal.locator('h1').innerText({ timeout: 3000 }), title, `wrong offline page: ${route}`);
    }
    await legal.goto(new URL('index.html?source=offline', appOrigin).href);
    assert.ok(await legal.locator('#todayPage').isVisible(), 'offline index unavailable');
    assert.equal(errors.length, 0, `offline errors: ${errors.join('; ')}`);
    console.log(JSON.stringify({ ok: true, cacheVersion, activationMs, offlineHome: true, cachedUrls, mode: LOCAL_SERVER ? 'local' : 'remote' }, null, 2));
  } finally {
    if (browser) await browser.close();
    await stopServer();
    if (tempDataDir) fs.rmSync(tempDataDir, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error.stack || String(error));
  process.exitCode = 1;
});
