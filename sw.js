// Network first: online always shows the latest edition; offline shows what was already opened.
const CACHE = 'horizon-v2';
const SHELL = ['./', 'assets/css/horizon.css', 'assets/js/horizon.js',
  'assets/js/pwa.js', 'manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
    .then(() => self.clients.claim()));
});

async function fromNetwork(cache, request) {
  // no-cache: revalidate instead of trusting GitHub Pages' 10-minute browser cache.
  const response = await fetch(request.url, { cache: 'no-cache', mode: request.mode === 'navigate' ? 'same-origin' : request.mode });
  if (response.redirected && request.mode === 'navigate') return Response.redirect(response.url);
  if (response.ok || response.type === 'opaque') {
    // one saved copy per versioned file
    if (request.url.includes('?v=')) await cache.delete(request, { ignoreSearch: true });
    await cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

function offlinePage() {
    return new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
      '<title>Non in linea</title><body style="font-family:sans-serif;padding:2rem;background:#000;color:#eeebf6"><h1>Non sei in linea</h1>' +
      '<p>Questa pagina non è ancora stata aperta.<br><span lang="en">You are offline and have not opened this page yet.</span></p><p><a style="color:#b9a4ff" href="' + self.registration.scope + '">Horizon</a></p>',
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

async function respond(event) {
  const request = event.request;
  const cache = await caches.open(CACHE);
  const exact = await cache.match(request);
  const saved = exact || (await cache.match(request, { ignoreSearch: true })); // another version: offline only
  const network = fromNetwork(cache, request);
  // A slow answer still refreshes the saved copy after the page has been shown.
  event.waitUntil(network.catch(() => {}));
  try {
    const response = await (exact
      // The waits add up (page, then its files): about five seconds in all.
      ? Promise.race([network, new Promise((done) => setTimeout(done, request.mode === 'navigate' ? 4000 : 1000, exact.clone()))])
      : network);
    // A server error must not hide the last good copy.
    return response.status >= 500 && saved ? saved : response;
  } catch (error) {
    if (saved) return saved;
    if (request.mode !== 'navigate') throw error;
    return offlinePage();
  }
}

self.addEventListener('fetch', (event) => {
  if (event.request.method === 'GET' && event.request.url.startsWith('http')) {
    event.respondWith(respond(event));
  }
});
