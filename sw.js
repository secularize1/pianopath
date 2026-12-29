/* PianoPath service worker - offline-first app shell with redesigned online model picker */
const CACHE = 'pianopath-v2.4.1';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css?v=multimodel2',
  './data.js',
  './app.js',
  './knowledge.js',
  './tutor.js',
  './tutor-guide.js',
  './assets/chat-render.js',
  './tutor-ui.js?v=multimodel3',
  './coach-model.js',
  './lake.js',
  './assets/serif.woff2',
  './manifest.webmanifest',
  './privacy.html',
  './terms.html',
  './legal.css',
  './assets/hero-piano.jpg',
  './assets/icon.svg',
  './assets/fallback.svg',
  './assets/covers/abrsm.svg',
  './assets/covers/trinity.svg',
  './assets/covers/rcm.svg',
  './assets/covers/faber.svg',
  './assets/covers/method.svg',
  './assets/covers/nainai.jpg',
  './assets/covers/yumu.jpg',
  './assets/covers/xiaohui.jpg',
  './assets/covers/xin_beyer.jpg',
  './assets/covers/xin_hanon.jpg',
  './assets/covers/pedal.jpg',
  './assets/covers/xinhui_system.jpg',
  './assets/audio/piano/A0v11.mp3',
  './assets/audio/piano/A0v13.mp3',
  './assets/audio/piano/A0v16.mp3',
  './assets/audio/piano/A0v3.mp3',
  './assets/audio/piano/A0v7.mp3',
  './assets/audio/piano/A1v11.mp3',
  './assets/audio/piano/A1v13.mp3',
  './assets/audio/piano/A1v16.mp3',
  './assets/audio/piano/A1v3.mp3',
  './assets/audio/piano/A1v7.mp3',
  './assets/audio/piano/A2v11.mp3',
  './assets/audio/piano/A2v13.mp3',
  './assets/audio/piano/A2v16.mp3',
  './assets/audio/piano/A2v3.mp3',
  './assets/audio/piano/A2v7.mp3',
  './assets/audio/piano/A3v11.mp3',
  './assets/audio/piano/A3v13.mp3',
  './assets/audio/piano/A3v16.mp3',
  './assets/audio/piano/A3v3.mp3',
  './assets/audio/piano/A3v7.mp3',
  './assets/audio/piano/A4v11.mp3',
  './assets/audio/piano/A4v13.mp3',
  './assets/audio/piano/A4v16.mp3',
  './assets/audio/piano/A4v3.mp3',
  './assets/audio/piano/A4v7.mp3',
  './assets/audio/piano/A5v11.mp3',
  './assets/audio/piano/A5v13.mp3',
  './assets/audio/piano/A5v16.mp3',
  './assets/audio/piano/A5v3.mp3',
  './assets/audio/piano/A5v7.mp3',
  './assets/audio/piano/A6v11.mp3',
  './assets/audio/piano/A6v13.mp3',
  './assets/audio/piano/A6v16.mp3',
  './assets/audio/piano/A6v3.mp3',
  './assets/audio/piano/A6v7.mp3',
  './assets/audio/piano/A7v11.mp3',
  './assets/audio/piano/A7v13.mp3',
  './assets/audio/piano/A7v16.mp3',
  './assets/audio/piano/A7v3.mp3',
  './assets/audio/piano/A7v7.mp3',
  './assets/audio/piano/C1v11.mp3',
  './assets/audio/piano/C1v13.mp3',
  './assets/audio/piano/C1v16.mp3',
  './assets/audio/piano/C1v3.mp3',
  './assets/audio/piano/C1v7.mp3',
  './assets/audio/piano/C2v11.mp3',
  './assets/audio/piano/C2v13.mp3',
  './assets/audio/piano/C2v16.mp3',
  './assets/audio/piano/C2v3.mp3',
  './assets/audio/piano/C2v7.mp3',
  './assets/audio/piano/C3v11.mp3',
  './assets/audio/piano/C3v13.mp3',
  './assets/audio/piano/C3v16.mp3',
  './assets/audio/piano/C3v3.mp3',
  './assets/audio/piano/C3v7.mp3',
  './assets/audio/piano/C4v11.mp3',
  './assets/audio/piano/C4v13.mp3',
  './assets/audio/piano/C4v16.mp3',
  './assets/audio/piano/C4v3.mp3',
  './assets/audio/piano/C4v7.mp3',
  './assets/audio/piano/C5v11.mp3',
  './assets/audio/piano/C5v13.mp3',
  './assets/audio/piano/C5v16.mp3',
  './assets/audio/piano/C5v3.mp3',
  './assets/audio/piano/C5v7.mp3',
  './assets/audio/piano/C6v11.mp3',
  './assets/audio/piano/C6v13.mp3',
  './assets/audio/piano/C6v16.mp3',
  './assets/audio/piano/C6v3.mp3',
  './assets/audio/piano/C6v7.mp3',
  './assets/audio/piano/C7v11.mp3',
  './assets/audio/piano/C7v13.mp3',
  './assets/audio/piano/C7v16.mp3',
  './assets/audio/piano/C7v3.mp3',
  './assets/audio/piano/C7v7.mp3',
  './assets/audio/piano/C8v11.mp3',
  './assets/audio/piano/C8v13.mp3',
  './assets/audio/piano/C8v16.mp3',
  './assets/audio/piano/C8v3.mp3',
  './assets/audio/piano/C8v7.mp3',
  './assets/audio/piano/Ds1v11.mp3',
  './assets/audio/piano/Ds1v13.mp3',
  './assets/audio/piano/Ds1v16.mp3',
  './assets/audio/piano/Ds1v3.mp3',
  './assets/audio/piano/Ds1v7.mp3',
  './assets/audio/piano/Ds2v11.mp3',
  './assets/audio/piano/Ds2v13.mp3',
  './assets/audio/piano/Ds2v16.mp3',
  './assets/audio/piano/Ds2v3.mp3',
  './assets/audio/piano/Ds2v7.mp3',
  './assets/audio/piano/Ds3v11.mp3',
  './assets/audio/piano/Ds3v13.mp3',
  './assets/audio/piano/Ds3v16.mp3',
  './assets/audio/piano/Ds3v3.mp3',
  './assets/audio/piano/Ds3v7.mp3',
  './assets/audio/piano/Ds4v11.mp3',
  './assets/audio/piano/Ds4v13.mp3',
  './assets/audio/piano/Ds4v16.mp3',
  './assets/audio/piano/Ds4v3.mp3',
  './assets/audio/piano/Ds4v7.mp3',
  './assets/audio/piano/Ds5v11.mp3',
  './assets/audio/piano/Ds5v13.mp3',
  './assets/audio/piano/Ds5v16.mp3',
  './assets/audio/piano/Ds5v3.mp3',
  './assets/audio/piano/Ds5v7.mp3',
  './assets/audio/piano/Ds6v11.mp3',
  './assets/audio/piano/Ds6v13.mp3',
  './assets/audio/piano/Ds6v16.mp3',
  './assets/audio/piano/Ds6v3.mp3',
  './assets/audio/piano/Ds6v7.mp3',
  './assets/audio/piano/Ds7v11.mp3',
  './assets/audio/piano/Ds7v13.mp3',
  './assets/audio/piano/Ds7v16.mp3',
  './assets/audio/piano/Ds7v3.mp3',
  './assets/audio/piano/Ds7v7.mp3',
  './assets/audio/piano/Fs1v11.mp3',
  './assets/audio/piano/Fs1v13.mp3',
  './assets/audio/piano/Fs1v16.mp3',
  './assets/audio/piano/Fs1v3.mp3',
  './assets/audio/piano/Fs1v7.mp3',
  './assets/audio/piano/Fs2v11.mp3',
  './assets/audio/piano/Fs2v13.mp3',
  './assets/audio/piano/Fs2v16.mp3',
  './assets/audio/piano/Fs2v3.mp3',
  './assets/audio/piano/Fs2v7.mp3',
  './assets/audio/piano/Fs3v11.mp3',
  './assets/audio/piano/Fs3v13.mp3',
  './assets/audio/piano/Fs3v16.mp3',
  './assets/audio/piano/Fs3v3.mp3',
  './assets/audio/piano/Fs3v7.mp3',
  './assets/audio/piano/Fs4v11.mp3',
  './assets/audio/piano/Fs4v13.mp3',
  './assets/audio/piano/Fs4v16.mp3',
  './assets/audio/piano/Fs4v3.mp3',
  './assets/audio/piano/Fs4v7.mp3',
  './assets/audio/piano/Fs5v11.mp3',
  './assets/audio/piano/Fs5v13.mp3',
  './assets/audio/piano/Fs5v16.mp3',
  './assets/audio/piano/Fs5v3.mp3',
  './assets/audio/piano/Fs5v7.mp3',
  './assets/audio/piano/Fs6v11.mp3',
  './assets/audio/piano/Fs6v13.mp3',
  './assets/audio/piano/Fs6v16.mp3',
  './assets/audio/piano/Fs6v3.mp3',
  './assets/audio/piano/Fs6v7.mp3',
  './assets/audio/piano/Fs7v11.mp3',
  './assets/audio/piano/Fs7v13.mp3',
  './assets/audio/piano/Fs7v16.mp3',
  './assets/audio/piano/Fs7v3.mp3',
  './assets/audio/piano/Fs7v7.mp3'
];

const CORE_SHELL = APP_SHELL.filter((url) => !url.includes('/assets/audio/piano/'));
const PIANO_SHELL = APP_SHELL.filter((url) => url.includes('/assets/audio/piano/'));
// These releases have identical recordings. Never assume that for future updates.
const SAMPLE_SOURCE = CACHE === 'pianopath-v2.4.1' ? 'pianopath-v2.4.0' : null;
const PIANO_URLS = new Set(PIANO_SHELL.map((path) => new URL(path, self.registration.scope).href));

async function previousSample(url) {
  if (!SAMPLE_SOURCE || !PIANO_URLS.has(url)) return;
  const sample = await caches.match(url, { cacheName: SAMPLE_SOURCE });
  if (sample?.status === 200) return sample;
}

async function cacheWithRetry(cache, url, attempts = 3) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetch(url, { cache: 'reload' });
      if (!response.ok) throw new Error(`Precache failed: ${url} (${response.status})`);
      await cache.put(url, response);
      return true;
    } catch (error) {
      lastError = error;
      if (attempt + 1 < attempts) await new Promise((resolve) => setTimeout(resolve, 250 * (2 ** attempt)));
    }
  }
  throw lastError;
}

async function precacheInBatches(cache, urls, batchSize, required = true, onProgress = null) {
  const failures = [];
  let completed = 0;
  for (let index = 0; index < urls.length; index += batchSize) {
    const batch = urls.slice(index, index + batchSize);
    const results = await Promise.allSettled(batch.map(async (url) => {
      if (urls !== CORE_SHELL && await cache.match(url)) return true;
      const previous = await previousSample(new URL(url, self.registration.scope).href);
      if (previous) return cache.put(url, previous);
      return cacheWithRetry(cache, url);
    }));
    results.forEach((result, batchIndex) => {
      if (result.status === 'rejected') failures.push({ url: batch[batchIndex], reason: result.reason });
    });
    completed += batch.length;
    onProgress?.({ completed, total: urls.length, failed: failures.length });
  }
  if (required && failures.length) {
    throw new Error(`Required offline shell failed: ${failures.map((item) => item.url).join(', ')}`);
  }
  return failures;
}

let pianoCacheTask = null;
async function cachePianoSamples(port = null) {
  if (pianoCacheTask) return pianoCacheTask;
  pianoCacheTask = (async () => {
    const cache = await caches.open(CACHE);
    const failures = await precacheInBatches(cache, PIANO_SHELL, 12, false, (progress) => {
      port?.postMessage({ type: 'PIANO_CACHE_PROGRESS', ...progress });
    });
    const cached = (await cache.keys()).filter((request) => PIANO_URLS.has(request.url)).length;
    if (SAMPLE_SOURCE && cached === PIANO_SHELL.length) await caches.delete(SAMPLE_SOURCE);
    port?.postMessage({ type: 'PIANO_CACHE_DONE', total: PIANO_SHELL.length, cached, failed: failures.length });
    return { cached, failed: failures.length };
  })().finally(() => { pianoCacheTask = null; });
  return pianoCacheTask;
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Core pages activate quickly. Piano samples are warmed after activation.
    await precacheInBatches(cache, CORE_SHELL, 6, true);
    await self.skipWaiting();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type !== 'PRECACHE_PIANO') return;
  const port = event.ports?.[0] || null;
  event.waitUntil(cachePianoSamples(port).catch((error) => {
    port?.postMessage({ type: 'PIANO_CACHE_ERROR', message: error.message });
  }));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    // Cache Storage is shared by all projects on a GitHub Pages origin.
    const old = keys.filter((key) => /^pianopath-v\d+\.\d+\.\d+$/.test(key) && key !== CACHE && key !== SAMPLE_SOURCE);
    await Promise.all(old.map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.pathname.startsWith('/api/') || url.href.startsWith(new URL('api/', self.registration.scope).href)) return;
  if (request.mode === 'navigate') {
    // Keep the versioned HTML installed with its scripts. Navigation responses
    // (including the legal pages and 404s) must never replace the offline home.
    event.respondWith(fetch(request).catch(async () => {
      const options = { cacheName: CACHE, ignoreSearch: true };
      return await caches.match(request, options) || caches.match('./index.html', options);
    }));
    return;
  }
  event.respondWith(caches.match(request, { cacheName: CACHE }).then(async (cached) => {
    if (cached) return cached;
    // The first key can be pressed before background migration finishes.
    const previous = await previousSample(request.url);
    if (previous) return previous;
    return fetch(request).then((response) => {
      if (response.ok && (url.origin === location.origin || /ytimg|hdslb|biliimg/.test(url.hostname))) {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(request, copy));
      }
      return response;
    });
  }));
});
