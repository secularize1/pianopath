// Run against a local PianoPath server with LITE_URL set to its address.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  try {
    const page = await browser.newPage({ reducedMotion: 'reduce', serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(process.env.LITE_URL || 'http://127.0.0.1:8787/', { waitUntil: 'domcontentloaded' });
    await page.click('#liteHome');
    assert.equal(await page.isVisible('#lake'), false);
    const sequences = await page.evaluate(() => {
      const picker = document.querySelector('#scoreSelect');
      const played = [];
      for (const option of picker.options) {
        picker.value = option.value;
        picker.dispatchEvent(new Event('change'));
        const snapshot = window.PIANO_APP.getPlayAlongSnapshot();
        if (snapshot.lessonId !== option.value) throw Error('Wrong lesson ' + option.value);
        document.querySelector('#playAlongStart').click();
        for (const note of snapshot.sequence) {
          document.querySelector('[data-playalong-midi="' + note + '"]').click();
        }
        if (document.querySelector('#playAlongResult').classList.contains('hidden') ||
            document.querySelector('#playAlongResultAccuracy').textContent !== '100%') {
          throw Error('Could not complete ' + option.value);
        }
        played.push(snapshot.sequence.join(','));
      }
      return played;
    });
    assert.equal(sequences.length, 48);
    console.log('Passed', sequences.length, 'excerpts with', new Set(sequences).size, 'different sequences');
    await page.click('#closePlayAlong');
    for (const name of ['path', 'library', 'repertoire', 'stats', 'today']) {
      await page.click('.sidebar .nav-item[data-nav="' + name + '"]');
      await page.waitForSelector('#' + name + 'Page');
    }
    await page.click('.more-tools summary');
    await page.click('#openSettings');
    await page.waitForSelector('#settingsModal');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
