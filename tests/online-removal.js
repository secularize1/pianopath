const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
const ROOT = path.resolve(__dirname, '..');

const retired = /(?:<meta name="qwen-api"|PIANO_QWEN_URL|id="aiChat"|id="aiOpen"|id="liteAsk"|id="liteOnline"|id="tutorSearch"|assets\/chat-render\.js|ngrok-free\.dev|\/api\/tutor\/(?:qwen|web)|\/api\/lite\b|wikipedia\.org\/w\/rest\.php)/i;
for (const file of ['index.html', 'app.js', 'tutor-ui.js', 'tutor-guide.js', 'styles.css', 'sw.js', 'tools/build-standalone.py']) {
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, file), 'utf8'), retired, file + ': removed online dialogue reference');
}
assert.equal(fs.existsSync(path.join(ROOT, 'assets/chat-render.js')), false);
if (process.argv.includes('--static')) {
  console.log('Retired online dialogue static audit passed');
} else {
  const { chromium } = require('playwright');
  (async () => {
    const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
    try {
      for (const entry of [
        { name: 'Pages', url: 'https://secularize1.github.io/pianopath/', prefix: '/pianopath/' },
        { name: 'Local backend', url: 'http://piano.local.test/', prefix: '/' },
        { name: 'Standalone', url: pathToFileURL(path.join(ROOT, '琴阶PianoPath.html')).href }
      ]) {
        const page = await browser.newPage({ viewport: { width: 390, height: 800 }, serviceWorkers: 'block' });
        page.setDefaultTimeout(10000);
        const errors = [], requests = [];
        const oldHistory = JSON.stringify([{ name: '旧记录', turns: [{ q: '旧问题', a: '旧回答' }] }]);
        page.on('pageerror', err => errors.push(err.message));
        page.on('request', request => {
          if (/ngrok|\/api\/(?:lite\b|tutor\/)|wikipedia\.org|brave\.com/i.test(request.url()) ||
              request.postData()?.includes('offline-private-marker')) requests.push(request.url());
        });
        await page.addInitScript(history => {
          if (!localStorage.getItem('pianopath.chat.v1')) localStorage.setItem('pianopath.chat.v1', history);
          localStorage.setItem('pianopath-onboarded', '1');
        }, oldHistory);
        if (entry.prefix) {
          const origin = new URL(entry.url).origin;
          await page.route('**/*', route => {
            const url = new URL(route.request().url());
            if (url.origin !== origin || !url.pathname.startsWith(entry.prefix)) return route.abort();
            const file = url.pathname.slice(entry.prefix.length) || 'index.html';
            // A legacy server may still advertise old model capabilities.
            if (file === 'api/health') return route.fulfill({ json: { ok: true, accounts: true, lite: true, qwen: true } });
            if (file === 'api/auth/me') return route.fulfill({ status: 401, json: {} });
            if (file.startsWith('api/')) return route.fulfill({ json: {} });
            const resolved = path.resolve(ROOT, file);
            if (!resolved.startsWith(ROOT + path.sep) || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) return route.abort();
            return route.fulfill({ path: resolved });
          });
        } else {
          assert.doesNotMatch(fs.readFileSync(new URL(entry.url), 'utf8'), retired, 'rebuild standalone before this test');
          await page.route(/^https?:\/\//, route => route.abort());
        }
        await page.goto(entry.url, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.PIANO_APP && window.PIANO_BACKEND_AVAILABLE !== undefined);
        // Verify the actual header remains within the viewport when old UI is removed.
        for (const width of [320, 390, 821, 980, 1024, 1200, 1280]) {
          await page.setViewportSize({ width, height: 800 });
          const box = await page.locator('.topbar-actions').boundingBox();
          assert.ok(box.x + box.width <= width + 1, entry.name + ': header overflow ' + width);
        }
        assert.equal(await page.locator('#aiChat,#aiOpen,#tutorSearch,#liteAsk,#liteOnline').count(), 0);
        assert.equal(await page.evaluate(() => typeof window.PIANO_QWEN_URL), 'undefined');
        assert.equal(await page.evaluate(() => typeof window.renderPianoMarkdown), 'undefined');
        assert.equal(await page.locator('#tutor,#tutorInput,#tutorOpen').count(),0);
        await page.evaluate(()=>{PIANO_APP.state.prologue={index:6,completed:true};PIANO_APP.persist();PIANO_APP.renderAll()});
        await page.click('#startToday');
        await page.waitForSelector('#lessonModal',{state:'visible'});
        assert.ok(await page.locator('#stepDetail').textContent());
        await page.click('#closeLesson');
        await page.click('#homePianoShortcut');
        await page.waitForSelector('#rhythmPianoModal',{state:'visible'});
        await page.keyboard.press('Escape');
        assert.equal(await page.evaluate(() => localStorage.getItem('pianopath.chat.v1')), oldHistory,
          entry.name + ': legacy data must not be implicitly deleted');
        assert.deepEqual(requests, [], entry.name + ': removed network feature was invoked');
        assert.deepEqual(errors, [], entry.name + ': runtime errors');
        await page.close();
        console.log(entry.name + ': challenge and piano operate without any retired controls or requests');
      }
    } finally { await browser.close(); }
  })().catch(error => { console.error(error); process.exitCode = 1; });
}
