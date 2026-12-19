const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const assert = require('assert');
const { spawn } = require('child_process');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const executablePath = process.env.CHROME_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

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

async function waitForServer(base) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok) return;
    } catch (error) {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('PianoPath audio test server did not start');
}

(async () => {
  let server;
  let browser;
  let dataDir;
  try {
    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pianopath-audio-'));
    server = spawn(process.env.PYTHON || 'python', ['server.py'], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(port), PIANOPATH_DATA_DIR: dataDir, PIANOPATH_NO_BROWSER: '1' },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    await waitForServer(base);

    browser = await chromium.launch({ executablePath, headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, hasTouch: true, locale: 'zh-CN' });
    await context.addInitScript(() => {
      // Observe actual signal before the room effect without recording the system output.
      const connect = AudioNode.prototype.connect;
      AudioNode.prototype.connect = function (destination, ...args) {
        if (this instanceof GainNode && destination instanceof BiquadFilterNode && destination.type === 'lowshelf') {
          const meter = this.context.createAnalyser();
          connect.call(this, meter);
          window.pianoPeak = () => {
            const samples = new Float32Array(meter.fftSize);
            meter.getFloatTimeDomainData(samples);
            return samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
          };
        }
        return connect.call(this, destination, ...args);
      };
      const startBuffer = AudioBufferSourceNode.prototype.start;
      window.pianoSampleLeads = [];
      AudioBufferSourceNode.prototype.start = function (...args) {
        if (this.buffer && this.buffer.duration >= 2 && this.buffer.duration <= 7.1) {
          const channels = Array.from({ length: this.buffer.numberOfChannels }, (_, channel) => this.buffer.getChannelData(channel));
          const scanLength = Math.min(this.buffer.length, Math.floor(this.buffer.sampleRate * .12));
          let peak = 0;
          for (const samples of channels) for (let index = 0; index < scanLength; index++) peak = Math.max(peak, Math.abs(samples[index]));
          let onset = 0;
          for (let index = 0; index < scanLength && !onset; index++) {
            if (channels.some((samples) => Math.abs(samples[index]) >= peak * .02)) onset = index;
          }
          window.pianoSampleLeads.push(onset / this.buffer.sampleRate);
        }
        return startBuffer.apply(this, args);
      };
      localStorage.setItem('pianopath-onboarded', '1');
      localStorage.setItem('pianopath-keyboard-guide-seen', '1');
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.goto(`${base}/index.html`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForFunction(() => Boolean(window.PIANO_APP), null, { timeout: 15000 });
    await page.evaluate(() => window.PIANO_APP.openRhythmPiano());
    await page.locator('#startFreePiano').click();
    await page.waitForFunction(() => window.PIANO_APP.getAudioSnapshot().loadedZones >= 10, null, { timeout: 20000 });
    await page.locator('#freePlayKeyboard .rhythm-key[data-note="60"]').click();
    await page.waitForTimeout(200);
    const audio = await page.evaluate(() => window.PIANO_APP.getAudioSnapshot());
    assert.equal(audio.samples, 30, 'piano sample manifest should contain 30 zones');
    assert.equal(audio.totalSamples, 150, 'piano sample manifest should contain five layers per zone');
    assert.ok(audio.loadedZones >= 10, 'the common range should preload across several pitch zones');
    assert.equal(audio.sampleSource, 'Salamander Grand Piano V3', 'unexpected piano sample source');
    assert.equal(audio.sampleRange, 'A0–C8', 'unexpected piano sample range');
    assert.deepEqual(audio.velocityLayers, [3, 7, 11, 13, 16], 'unexpected piano velocity layers');
    assert.equal(audio.room, 'subtle-concert-room', 'unexpected piano room treatment');
    assert.ok(audio.sampledPlaybackCount >= 1, 'sampled piano should play at least once');
    assert.equal(audio.lastPlaybackEngine, 'sample', 'last piano note should use a sample');
    const performanceState = () => page.evaluate(() => window.PIANO_APP.getPerformanceSnapshot());
    const waitForSilence = () => page.waitForFunction(() =>
      window.PIANO_APP.getPerformanceSnapshot().activeVoices === 0 && window.pianoPeak() < .0001,
      null, { timeout: 2500 });
    await waitForSilence();
    await page.keyboard.press('Enter');
    assert.equal((await performanceState()).lastPianoMidi, 70, 'Enter plays A#4 without closing the piano');
    await waitForSilence();
    await page.keyboard.down('Space');
    for (const key of ['z', 'c', 'b']) await page.keyboard.down(key);
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#freeChord').innerText(), 'C 大三和弦');
    assert.equal(await page.locator('#freePlayKeyboard .pressed').count(), 3);
    for (const key of ['z', 'c', 'b']) await page.keyboard.up(key);
    assert.equal((await performanceState()).sustainedVoices, 3);
    assert.equal(await page.locator('#freePlayKeyboard .pressed').count(), 0);
    await page.waitForTimeout(260);
    assert.ok(await page.evaluate(() => window.pianoPeak() > .0001), 'pedal must keep audio sounding');
    await page.keyboard.up('Space');
    await waitForSilence();

    // Keep the key-up and pedal-down in the same task to avoid transport delays.
    await page.keyboard.down('z');
    await page.waitForTimeout(130);
    const attacks = await page.evaluate(() => window.PIANO_APP.getAudioSnapshot().sampledPlaybackCount);
    await page.evaluate(() => {
      document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyZ', key: 'z' }));
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ' }));
    });
    await page.keyboard.up('z');
    assert.equal((await performanceState()).sustainedVoices, 1, 'pedal can catch a recently released note');
    await page.waitForTimeout(490);
    assert.ok(await page.evaluate(() => window.pianoPeak() > .0001), 'caught note should outlast its normal release');
    assert.equal(await page.evaluate(() => window.PIANO_APP.getAudioSnapshot().sampledPlaybackCount), attacks);
    await page.keyboard.up('Space');
    await waitForSilence();
    await page.keyboard.down('z');
    await page.evaluate(() => {
      const hold = AudioParam.prototype.cancelAndHoldAtTime;
      try {
        AudioParam.prototype.cancelAndHoldAtTime = undefined;
        document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyZ', key: 'z' }));
        document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ' }));
      } finally {
        AudioParam.prototype.cancelAndHoldAtTime = hold;
      }
    });
    await page.keyboard.up('z');
    await page.waitForTimeout(490);
    assert.ok(await page.evaluate(() => window.pianoPeak() > .0001), 'pedal catch without cancelAndHoldAtTime');
    await page.keyboard.up('Space');
    await waitForSilence();
    await page.keyboard.press('z');
    await page.waitForTimeout(125);
    await page.keyboard.down('Space');
    assert.equal((await performanceState()).sustainedVoices, 0, 'late pedal should not revive a damped note');
    await page.keyboard.up('Space');
    await waitForSilence();

    await page.locator('#freeSustain').click();
    assert.equal((await performanceState()).sustain, true, 'a quick pedal tap should latch sustain');
    await page.keyboard.down('z');
    await page.keyboard.up('z');
    assert.equal((await performanceState()).sustainedVoices, 1, 'latched pedal should hold a released key');
    const markers = page.locator('#freePlayKeyboard .ringing');
    assert.equal(await markers.count(), 1);
    assert.equal(await page.locator('#freeSustain').getAttribute('data-mode'), 'locked');
    await page.keyboard.down('c');
    await page.keyboard.press('Space');
    assert.equal((await performanceState()).sustainedVoices, 0);
    assert.deepEqual((await performanceState()).held, [52]);
    assert.equal(await markers.count(), 0);
    await page.keyboard.up('c');
    assert.equal(await markers.count(), 1);
    await page.keyboard.down('b');
    await page.locator('#freeRepedal').tap();
    assert.equal(await markers.count(), 0);
    assert.equal((await performanceState()).sustain, true);
    assert.deepEqual((await performanceState()).held, [55]);
    await page.keyboard.up('b');
    assert.equal(await markers.count(), 1);
    await page.locator('#freeSustain').click();
    assert.equal((await performanceState()).sustain, false, 'a second pedal tap should release sustain');
    assert.equal(await markers.count(), 0);
    assert.equal(await page.locator('#freeRepedal').isVisible(), false);
    await waitForSilence();

    const pedalBox = await page.locator('#freeSustain').boundingBox();
    await page.mouse.move(pedalBox.x + pedalBox.width / 2, pedalBox.y + pedalBox.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(220);
    await page.keyboard.down('z');
    await page.keyboard.up('z');
    assert.equal((await performanceState()).sustainedVoices, 1, 'press-and-hold pedal should hold the released key');
    await page.mouse.up();
    assert.equal((await performanceState()).sustain, false, 'releasing a held pedal should end sustain');
    await waitForSilence();

    const cdp = await context.newCDPSession(page);
    const point = async (note, id) => {
      const key = await page.locator('#freePlayKeyboard [data-note="' + note + '"]').boundingBox();
      return { id, x: key.x + key.width / 2, y: key.y + key.height * .8 };
    };
    const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    const left = await point(48, 1);
    const right = await point(55, 2);
    await page.keyboard.down('z');
    await touch('touchStart', [left, right]);
    assert.deepEqual((await performanceState()).held.sort(), [48, 48, 55]);
    await touch('touchMove', [await point(52, 1), right]);
    assert.deepEqual((await performanceState()).held.sort(), [48, 52, 55]);
    assert.equal(await page.locator('#freePlayKeyboard .pressed').count(), 3);
    await touch('touchCancel', []);
    assert.deepEqual((await performanceState()).held, [48]);
    await page.keyboard.up('z');
    await waitForSilence();

    const pedal = { id: 3, x: pedalBox.x + pedalBox.width / 2, y: pedalBox.y + pedalBox.height / 2 };
    await touch('touchStart', [pedal, left, right]);
    assert.equal((await performanceState()).sustain, true);
    assert.deepEqual((await performanceState()).held.sort(), [48, 55]);
    await touch('touchCancel', []);
    assert.equal((await performanceState()).sustain, false, 'cancelled touch should never latch');
    assert.deepEqual((await performanceState()).held, []);
    assert.equal(await markers.count(), 0);
    await waitForSilence();
    await page.locator('#freeSustain').tap();
    await page.keyboard.press('c');
    await page.keyboard.down('z');
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    assert.equal((await performanceState()).sustain, false);
    assert.deepEqual((await performanceState()).held, []);
    assert.equal(await markers.count(), 0);
    await page.keyboard.up('z');
    await waitForSilence();

    await page.locator('[data-instrument="electric"]').click();
    await page.keyboard.down('x');
    assert.equal(await page.evaluate(() => window.PIANO_APP.getAudioSnapshot().lastPlaybackEngine), 'electric');
    await page.waitForFunction(() => window.pianoPeak() > .001, null, { timeout: 1500 });
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    assert.deepEqual((await performanceState()).held, []);
    await page.keyboard.up('x');
    await waitForSilence();
    await page.locator('[data-instrument="grand"]').click();
    await page.locator('#freeSustain').click();
    const burst = await page.evaluate(() => {
      for (let i = 0; i < 96; i++) {
        for (const type of ['keydown', 'keyup']) {
          document.dispatchEvent(new KeyboardEvent(type, { code: 'Comma', key: ',', bubbles: true }));
        }
      }
      return window.PIANO_APP.getPerformanceSnapshot();
    });
    assert.equal(burst.sustainedVoices, burst.maxVoices);
    assert.equal(burst.activeVoices, 32);
    await page.locator('#freeOctaveUp').click();
    assert.equal((await performanceState()).sustain, false);
    await waitForSilence();
    await page.locator('#freeOctaveDown').click();
    await page.evaluate(() => document.querySelector('#noteReplay').click());
    assert.equal((await performanceState()).lastPianoMidi, 60, 'frequency-only C4 should not be interpreted as MIDI 0');
    assert.deepEqual(errors, []);
    const rangePlayback = [];
    for (const midi of [21, 24, 36, 48, 72, 84, 96, 108]) {
      const before = await page.evaluate(() => window.PIANO_APP.getAudioSnapshot().sampledPlaybackCount);
      const played = await page.evaluate((note) => window.PIANO_APP.previewPianoLayer(note, .62), midi);
      await page.waitForTimeout(40);
      const after = await page.evaluate(() => window.PIANO_APP.getAudioSnapshot());
      rangePlayback.push({ midi, played, count: after.sampledPlaybackCount - before, engine: after.lastPlaybackEngine });
    }
    assert.equal(rangePlayback.every((item) => item.played && item.count === 1 && item.engine === 'sample'), true, 'every sampled piano zone should load and stay on the sampled engine');
    const velocityLayers = [];
    for (const velocity of [.12, .38, .6, .78, .95]) {
      const played = await page.evaluate(({ note, velocity: value }) => window.PIANO_APP.previewPianoLayer(note, value), { note: 60, velocity });
      await page.waitForTimeout(100);
      const take = await page.evaluate(() => window.PIANO_APP.getAudioSnapshot());
      velocityLayers.push({ velocity, played, layer: take.velocityLayer, engine: take.lastPlaybackEngine });
    }
    assert.deepEqual(velocityLayers.map((item) => item.layer), [3, 7, 11, 13, 16], 'soft-to-hard touch should select distinct recorded layers');
    assert.equal(velocityLayers.every((item) => item.played && item.engine === 'sample'), true, 'every velocity layer should load and stay on the sampled engine');
    const sampleLeads = await page.evaluate(() => window.pianoSampleLeads.slice());
    assert.ok(sampleLeads.length >= 10, 'sample onset check did not inspect enough piano notes');
    assert.ok(Math.max(...sampleLeads) <= .006, `sample onset is uneven or delayed: ${Math.round(Math.max(...sampleLeads) * 1000)} ms`);
    const cache = await page.evaluate(() => window.PIANO_APP.getPianoCacheSnapshot());
    assert.ok(cache.entries >= 34, 'piano cache should retain preload and played samples');
    assert.ok(cache.bytes <= cache.limitBytes, 'piano decoded cache should stay within its memory cap');
    console.log(JSON.stringify({ ok: true, audio, rangePlayback, velocityLayers, maxSampleLeadMs: Math.round(Math.max(...sampleLeads) * 1000), cache }, null, 2));
  } finally {
    if (browser) await browser.close();
    if (server) {
      server.kill();
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 3000);
        server.once('exit', () => { clearTimeout(timer); resolve(); });
      });
    }
    if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error.stack || String(error));
  process.exit(1);
});
