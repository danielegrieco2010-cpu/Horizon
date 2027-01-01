// Network first: online always shows the latest edition; offline shows what was already opened.
const CACHE = 'horizon-v4';
const SHELL = ['./', 'assets/css/horizon.css', 'assets/js/ink.js', 'assets/js/horizon.js', 'assets/js/pwa.js',
  'assets/fonts/schibsted-latin.woff2', 'assets/fonts/schibsted-latin-ext.woff2', 'manifest.webmanifest',
  ...['alba', 'luna'].flatMap((shape) => ['aperta', 'uscita', 'in-arrivo'].map((state) => `assets/edizioni/${shape}-${state}.webp`))];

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
  const scope = self.registration.scope;
  return new Response('<!doctype html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width,viewport-fit=cover">' +
    '<meta name="theme-color" content="#e2e6e7"><title>Non in linea</title><style>' +
    '@font-face{font-family:"Schibsted Grotesk";font-weight:400 900;src:url(' + scope + 'assets/fonts/schibsted-latin.woff2) format("woff2")}' +
    'body{margin:0;padding:64px 24px;background:#e2e6e7;color:#0e1116;font:17px/1.47 "Schibsted Grotesk",system-ui,sans-serif}' +
    'h1{font-size:34px;font-weight:800;line-height:1.02;letter-spacing:-.02em}p{color:#565d66;font-size:15px}' +
    'a{color:#0e1116;font-weight:600;display:inline-block;padding:12px 0}</style>' +
    '<h1>Non sei in linea</h1><p>Questa pagina non è ancora stata aperta.<br><span lang="en">You are offline and have not opened this page yet.</span></p>' +
    '<a href="' + scope + '">Horizon</a>',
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
