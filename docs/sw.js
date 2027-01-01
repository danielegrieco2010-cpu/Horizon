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

async function respond(request) {
  const cache = await caches.open(CACHE);
  try {
    // no-cache: revalidate instead of trusting GitHub Pages' 10-minute browser cache.
    const response = await fetch(request.url, { cache: 'no-cache', mode: request.mode === 'navigate' ? 'same-origin' : request.mode });
    if (response.redirected && request.mode === 'navigate') return Response.redirect(response.url);
    if (response.ok || response.type === 'opaque') await cache.put(request, response.clone()).catch(() => {});
    // A server error must not hide the last good copy.
    if (response.status >= 500) return (await cache.match(request)) || response;
    return response;
  } catch (error) {
    const cached = (await cache.match(request)) || (await cache.match(request, { ignoreSearch: true }));
    if (cached) return cached;
    if (request.mode !== 'navigate') throw error;
    return new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
      '<title>Non in linea</title><body style="font-family:sans-serif;padding:2rem;background:#000;color:#eeebf6"><h1>Non sei in linea</h1>' +
      '<p>Questa pagina non è ancora stata aperta.<br><span lang="en">You are offline and have not opened this page yet.</span></p><p><a style="color:#b9a4ff" href="' + self.registration.scope + '">Horizon</a></p>',
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }
}

self.addEventListener('fetch', (event) => {
  if (event.request.method === 'GET' && event.request.url.startsWith('http')) {
    event.respondWith(respond(event.request));
  }
});
