/* The worker and app-version meta tag must change together on each release. */
const VERSION = '6.0.0';
const SCOPE = new URL(self.registration.scope);
const PREFIX = `cerritos-shell:${encodeURIComponent(SCOPE.pathname)}:`;
const CACHE = `${PREFIX}${VERSION}`;
const INDEX = new URL('index.html', SCOPE).href;
const SHELL = [
  'index.html', 'styles.css', 'app.js', 'forecast.js', 'breaklab.js',
  'journal.js', 'tide-data.js', 'data/tides.json', 'pwa.js',
  'manifest.webmanifest', 'icon.svg', 'icons/icon-192.png',
  'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png',
].map(path => new URL(path, SCOPE).href);
const SHELL_URLS = new Set(SHELL);

self.addEventListener('install', event => {
  // Failure leaves the previous complete version in control.
  // Never activate a partially cached shell or force an update mid-session.
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL.map(url => new Request(url, { cache: 'reload' })));
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.filter(key =>
        (key.startsWith(PREFIX) && key !== CACHE) ||
        (SCOPE.pathname === '/cerritos-surf-watch/' && key === 'cerritos-v3')
      ).map(key => caches.delete(key)));
    } catch { /* Blocked storage must not break online use. */ }
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

async function cached(url) {
  try { return await (await caches.open(CACHE)).match(url); }
  catch { return undefined; }
}

async function store(url, response) {
  try { await (await caches.open(CACHE)).put(url, response.clone()); }
  catch { /* Return successful network responses even when storage fails. */ }
}

async function navigation(request) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const response = await fetch(request, { cache: 'no-store', signal: controller.signal });
    if (response.ok) {
      const html = await response.clone().text();
      const version = html.match(/<meta\s+name=["']app-version["']\s+content=["']([^"']+)["']/i)?.[1];
      if (version === VERSION) {
        await store(INDEX, response);
        return response;
      }
      // Keep the old HTML and modules together until the user accepts an update.
      return await cached(INDEX) || response;
    }
    return await cached(INDEX) || response;
  } catch {
    return await cached(INDEX) || new Response(
      '<!doctype html><html lang="en"><title>Cerritos Surf Watch</title><meta name="viewport" content="width=device-width"><h1>You are offline</h1><p>Open Cerritos Surf Watch once while connected to save the app for offline use.</p></html>',
      { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  } finally { clearTimeout(timeout); }
}

async function shellAsset(request, canonicalUrl) {
  const hit = await cached(canonicalUrl);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) await store(canonicalUrl, response);
  return response;
}

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return;
  if (request.mode === 'navigate') {
    event.respondWith(navigation(request));
    return;
  }
  url.search = '';
  url.hash = '';
  if (SHELL_URLS.has(url.href)) event.respondWith(shellAsset(request, url.href));
  // Forecast API snapshots are age-checked by the app; never cache them here.
});
