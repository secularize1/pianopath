#!/usr/bin/env node
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const INDEX = pathToFileURL(path.join(ROOT, 'index.html')).href;
const executablePath = process.env.CHROME_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

function mappedKey(mapping, note) {
  for (const row of mapping) {
    const index = row.notes.indexOf(note);
    if (index >= 0) return { key: row.keys[index], code: row.codes[index] };
  }
  return null;
}

(async () => {
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const desktop = await browser.newPage({ viewport: { width: 1366, height: 900 }, locale: 'zh-CN' });
    const desktopErrors = [];
    desktop.on('pageerror', error => desktopErrors.push(error.message));
    await desktop.addInitScript(() => {
      localStorage.setItem('pianopath-onboarded', '1');
      localStorage.setItem('pianopath-keyboard-guide-seen', '1');
    });
    await desktop.goto(INDEX, { waitUntil: 'domcontentloaded' });
    await desktop.waitForFunction(() => Boolean(window.PIANO_APP));
    await desktop.evaluate(() => {
      window.PIANO_APP.openRhythmPiano();
      window.PIANO_APP.openFreePiano(false);
    });
    assert.equal(await desktop.locator('#freePlayKeyboard').isVisible(), true);
    assert.equal(await desktop.locator('#keymapSettingsButton').isVisible(), true, 'desktop should expose key settings');

    const original = await desktop.evaluate(() => window.PIANO_APP.getKeyboardMap());
    const oldC3 = mappedKey(original, 48);
    const oldD3 = mappedKey(original, 50);
    assert.deepEqual(oldC3, { key: 'z', code: 'KeyZ' }, 'default C3 mapping changed unexpectedly');
    assert.deepEqual(oldD3, { key: 'x', code: 'KeyX' }, 'default D3 mapping changed unexpectedly');

    await desktop.locator('#keymapSettingsButton').click();
    assert.equal(await desktop.locator('#keymapModal').isVisible(), true);
    const c3Button = desktop.locator('#keymapRows [data-keymap-note="48"]');
    await c3Button.click();
    assert.equal(await c3Button.getAttribute('aria-pressed'), 'true', 'key capture should be announced');
    await desktop.keyboard.press('Space');
    assert.match(await desktop.locator('#keymapStatus').innerText(), /不能分配/, 'Space should remain reserved for the sustain pedal');
    assert.deepEqual(mappedKey(await desktop.evaluate(() => window.PIANO_APP.getKeyboardMap()), 48), oldC3, 'a reserved key changed the map');
    await desktop.keyboard.press('Escape');
    assert.equal(await desktop.locator('#keymapModal').isVisible(), true, 'Escape should cancel capture without closing the editor');
    assert.equal(await desktop.locator('#keymapModal').evaluate(element => element.classList.contains('capturing')), false);
    await desktop.locator('#keymapRows [data-keymap-note="48"]').click();
    await desktop.keyboard.press('x');
    await desktop.waitForFunction(() => !document.querySelector('#keymapModal').classList.contains('capturing'));

    const changed = await desktop.evaluate(() => window.PIANO_APP.getKeyboardMap());
    assert.deepEqual(mappedKey(changed, 48), { key: 'x', code: 'KeyX' }, 'C3 did not receive KeyX');
    assert.deepEqual(mappedKey(changed, 50), oldC3, 'the occupied KeyX assignment was not swapped');
    const codes = changed.flatMap(row => row.codes);
    assert.equal(new Set(codes).size, codes.length, 'custom mapping contains a duplicate physical key');
    assert.equal(await desktop.locator('#freePlayKeyboard [data-note="48"]').getAttribute('data-code'), 'KeyX');
    assert.equal(await desktop.locator('#freePlayKeyboard [data-note="50"]').getAttribute('data-code'), 'KeyZ');
    await desktop.locator('#closeKeymapModal').click();
    await desktop.locator('#freePlayKeyboardGuide').click();
    assert.equal(await desktop.locator('#keyboardGuideRows [data-guide-note="48"]').getAttribute('data-guide-code'), 'KeyX');
    assert.equal(await desktop.locator('#keyboardGuideComputerMap [data-computer-code="KeyX"] small').innerText(), 'C3');
    await desktop.locator('#closeKeyboardGuide').click();
    await desktop.keyboard.press('x');
    assert.equal(await desktop.locator('#freePlayNote').innerText(), 'C3', 'custom physical key did not play C3');
    assert.equal(await desktop.locator('#freePlayKeyCount').innerText(), '1 次触键');

    await desktop.reload({ waitUntil: 'domcontentloaded' });
    await desktop.waitForFunction(() => Boolean(window.PIANO_APP));
    const persisted = await desktop.evaluate(() => window.PIANO_APP.getKeyboardMap());
    assert.deepEqual(mappedKey(persisted, 48), { key: 'x', code: 'KeyX' }, 'custom mapping did not survive reload');
    assert.deepEqual(mappedKey(persisted, 50), oldC3, 'swapped key did not survive reload');
    await desktop.evaluate(() => window.PIANO_APP.openPlayAlong());
    assert.equal(await desktop.locator('#playAlongKeyboard [data-playalong-midi="48"] small').innerText(), 'X', 'course play-along did not use the saved key');
    await desktop.locator('#closePlayAlong').click();
    await desktop.evaluate(() => window.PIANO_APP.openRhythmPiano());
    await desktop.locator('[data-rhythm-song]').first().click();
    assert.equal(await desktop.locator('#rhythmKeyboard [data-note="48"]').getAttribute('data-code'), 'KeyX', 'rhythm practice did not use the saved key');
    await desktop.locator('#closeRhythmPiano').click();
    await desktop.evaluate(() => {
      window.PIANO_APP.openRhythmPiano();
      window.PIANO_APP.openFreePiano(false);
    });
    await desktop.locator('#keymapSettingsButton').click();
    await desktop.locator('#keymapReset').click();
    const reset = await desktop.evaluate(() => window.PIANO_APP.getKeyboardMap());
    assert.deepEqual(mappedKey(reset, 48), oldC3, 'reset did not restore the default C3 key');
    assert.deepEqual(mappedKey(reset, 50), oldD3, 'reset did not restore the default D3 key');
    assert.equal(await desktop.locator('#freePlayKeyboard [data-note="48"]').getAttribute('data-code'), 'KeyZ');
    await desktop.locator('#closeKeymapModal').click();
    await desktop.keyboard.press('z');
    assert.equal(await desktop.locator('#freePlayNote').innerText(), 'C3', 'reset default key did not play C3');
    assert.deepEqual(desktopErrors, [], `desktop page errors: ${desktopErrors.join('; ')}`);

    const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: 'zh-CN' });
    const mobileErrors = [];
    mobile.on('pageerror', error => mobileErrors.push(error.message));
    await mobile.addInitScript(() => {
      localStorage.setItem('pianopath-onboarded', '1');
      localStorage.setItem('pianopath-keyboard-guide-seen', '1');
    });
    await mobile.goto(INDEX, { waitUntil: 'domcontentloaded' });
    await mobile.waitForFunction(() => Boolean(window.PIANO_APP));
    await mobile.evaluate(() => {
      window.PIANO_APP.openRhythmPiano();
      window.PIANO_APP.openFreePiano(false);
    });
    assert.equal(await mobile.locator('#keymapSettingsButton').isVisible(), false, 'custom key settings should be hidden on phones');
    await mobile.locator('#freePlayKeyboard [data-note="60"]').tap();
    assert.equal(await mobile.locator('#freePlayNote').innerText(), 'C4', 'touch piano stopped working on phones');
    assert.equal(await mobile.locator('#freePlayKeyCount').innerText(), '1 次触键');
    assert.ok(await mobile.locator('#freePlayLandscape').isVisible());
    // The user chooses rotation; simply entering a portrait keyboard never forces fullscreen.
    assert.equal(await mobile.evaluate(()=>document.querySelector('#rhythmPianoModal').classList.contains('piano-force-landscape')),false);
    await mobile.locator('#freePlayLandscape').click();
    await mobile.waitForFunction(()=>document.querySelector('#rhythmPianoModal').classList.contains('piano-force-landscape')||matchMedia('(orientation:landscape)').matches);
    if(await mobile.evaluate(()=>matchMedia('(orientation:portrait)').matches)){
      await mobile.waitForFunction(()=>!document.fullscreenElement&&getComputedStyle(document.querySelector('#rhythmPianoCard')).transform!=='none');
      assert.ok(await mobile.evaluate(()=>{let r=document.querySelector('#rhythmPianoCard').getBoundingClientRect();return Math.abs(r.width-innerWidth)<2&&Math.abs(r.height-innerHeight)<2;}));
    }
    await mobile.locator('#freePlayLandscape').click();
    await mobile.waitForFunction(()=>!document.querySelector('#rhythmPianoModal').classList.contains('piano-force-landscape'));
    assert.deepEqual(mobileErrors, [], `mobile page errors: ${mobileErrors.join('; ')}`);
    console.log('Desktop custom keyboard map, key swapping, persistence, reset and phone touch keyboard passed.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error.stack || String(error)); process.exitCode = 1; });
