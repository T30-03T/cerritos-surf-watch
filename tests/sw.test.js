import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs/promises';

const code = await fs.readFile(new URL('../sw.js', import.meta.url), 'utf8');
const scope = 'https://example.test/cerritos-surf-watch/';
const cacheName = 'cerritos-shell:%2Fcerritos-surf-watch%2F:6.0.0';
const html = '<!doctype html><meta name="app-version" content="6.0.0"><h1>Saved app</h1>';

function worker({ network = async () => new Response(html), storageFails = false, scopeUrl = scope } = {}) {
  const events = new Map();
  const stores = new Map();
  const deleted = [];
  const requests = [];
  let skipped = 0;
  let claimed = 0;
  const caches = {
    async open(name) {
      if (storageFails) throw Error('Storage denied');
      if (!stores.has(name)) stores.set(name, new Map());
      const data = stores.get(name);
      return {
        async match(key) { return data.get(typeof key === 'string' ? key : key.url)?.clone(); },
        async put(key, response) { data.set(typeof key === 'string' ? key : key.url, response.clone()); },
        async addAll(list) {
          const responses = await Promise.all(list.map(request => network(request)));
          if (responses.some(response => !response.ok)) throw Error('Bad precache response');
          list.forEach((request, index) => data.set(request.url, responses[index].clone()));
        },
      };
    },
    async keys() { if (storageFails) throw Error('Storage denied'); return [...stores.keys()]; },
    async delete(name) { deleted.push(name); return stores.delete(name); },
  };
  vm.runInNewContext(code, {
    URL, Request, Response, Set, Promise, AbortController, setTimeout, clearTimeout, caches,
    fetch: async (...args) => { requests.push(args); return network(...args); },
    self: {
      registration: { scope: scopeUrl },
      addEventListener: (name, handler) => events.set(name, handler),
      clients: { claim: async () => { claimed += 1; } },
      skipWaiting: () => { skipped += 1; },
    },
  });
  return {
    stores, caches, deleted, requests,
    get skipped() { return skipped; }, get claimed() { return claimed; },
    async lifecycle(name) {
      let promise;
      events.get(name)({ waitUntil: result => { promise = result; } });
      return promise;
    },
    async request(url, mode = 'navigate', method = 'GET') {
      let promise;
      events.get('fetch')({ request: { url, mode, method }, respondWith: result => { promise = result; } });
      return promise;
    },
    message(data) { events.get('message')({ data }); },
  };
}

test('installs a complete shell, without forcing activation', async () => {
  const sw = worker();
  await sw.lifecycle('install');
  const cached = sw.stores.get(cacheName);
  assert.equal(cached.size, 15);
  assert.ok(cached.has(scope + 'index.html'));
  assert.ok(cached.has(scope + 'forecast.js'));
  assert.equal(sw.skipped, 0);
  sw.message({ type: 'UNRELATED' });
  assert.equal(sw.skipped, 0);
  sw.message({ type: 'SKIP_WAITING' });
  assert.equal(sw.skipped, 1);
});

test('a failed asset prevents activation of an incomplete release', async () => {
  const sw = worker({ network: async request => new Response('', { status: request.url.endsWith('app.js') ? 503 : 200 }) });
  await assert.rejects(sw.lifecycle('install'), /Bad precache/);
  assert.equal(sw.skipped, 0);
});

test('offline query and root navigations use the same saved index', async () => {
  const sw = worker({ network: async () => { throw Error('offline'); } });
  await (await sw.caches.open(cacheName)).put(scope + 'index.html', new Response(html));
  assert.equal(await (await sw.request(scope + '?v=5.3')).text(), html);
  assert.equal(await (await sw.request(scope + 'index.html?refresh=1')).text(), html);
});

test('navigation is network first and caches only the canonical index', async () => {
  const sw = worker();
  assert.equal(await (await sw.request(scope + '?version=6')).text(), html);
  assert.deepEqual([...sw.stores.get(cacheName).keys()], [scope + 'index.html']);
  assert.equal(sw.requests[0][1].cache, 'no-store');
});

test('a new server release does not mix HTML with the old cached modules', async () => {
  const sw = worker({ network: async () => new Response(html.replace('6.0.0', '6.1.0')) });
  await (await sw.caches.open(cacheName)).put(scope + 'index.html', new Response(html));
  assert.equal(await (await sw.request(scope)).text(), html);
});

test('shell assets are cache first and query variations share a cache entry', async () => {
  const sw = worker();
  await (await sw.caches.open(cacheName)).put(scope + 'app.js', new Response('saved module'));
  assert.equal(await (await sw.request(scope + 'app.js?v=6', 'cors')).text(), 'saved module');
  assert.equal(sw.requests.length, 0);
});

test('storage failure never discards a successful online navigation or asset', async () => {
  const sw = worker({ storageFails: true });
  assert.equal((await sw.request(scope)).status, 200);
  assert.equal((await sw.request(scope + 'app.js', 'cors')).status, 200);
  await sw.lifecycle('activate');
  assert.equal(sw.claimed, 1);
});

test('activation removes only this scope and the known legacy cache', async () => {
  const sw = worker();
  const old = cacheName.replace('6.0.0', '5.9.0');
  for (const key of [cacheName, old, 'cerritos-v3', 'other-app', 'cerritos-shell:%2Fother%2F:1']) sw.stores.set(key, new Map());
  await sw.lifecycle('activate');
  assert.deepEqual(new Set(sw.deleted), new Set([old, 'cerritos-v3']));
  assert.equal(sw.claimed, 1);
  assert.ok(sw.stores.has('other-app'));
});

test('another deployment scope cannot delete the production legacy cache', async () => {
  const sw = worker({ scopeUrl: 'https://example.test/preview/' });
  sw.stores.set('cerritos-v3', new Map());
  await sw.lifecycle('activate');
  assert.ok(sw.stores.has('cerritos-v3'));
});

test('APIs, other scopes, POSTs and unknown assets are not intercepted', async () => {
  const sw = worker();
  for (const [url, mode, method] of [
    ['https://marine-api.open-meteo.com/v1/marine', 'cors', 'GET'],
    ['https://example.test/other/app.js', 'cors', 'GET'],
    [scope, 'navigate', 'POST'],
    [scope + 'not-cached.json', 'cors', 'GET'],
  ]) assert.equal(await sw.request(url, mode, method), undefined);
});

test('first visit while offline has an honest unavailable page', async () => {
  const sw = worker({ network: async () => { throw Error('offline'); } });
  const response = await sw.request(scope);
  assert.equal(response.status, 503);
  assert.match(await response.text(), /once while connected/);
});

test('manifest icons are real PNGs at the declared dimensions', async () => {
  const manifest = JSON.parse(await fs.readFile(new URL('../manifest.webmanifest', import.meta.url), 'utf8'));
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.id, './');
  for (const icon of manifest.icons.filter(icon => icon.type === 'image/png')) {
    const png = await fs.readFile(new URL('../' + icon.src, import.meta.url));
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.sizes);
  }
  const touch = await fs.readFile(new URL('../icons/apple-touch-icon.png', import.meta.url));
  assert.equal(touch.readUInt32BE(16), 180);
  assert.equal(touch.readUInt32BE(20), 180);
});

const pwaCode = (await fs.readFile(new URL('../pwa.js', import.meta.url), 'utf8'))
  .replace('export function setupPWA', 'function setupPWA') + '\nglobalThis.setupPWA = setupPWA;';

function pwa({ waiting = true, registrationFails = false, standalone = false } = {}) {
  const windowEvents = new Map();
  const swEvents = new Map();
  const elements = new Map(['installButton', 'updateButton', 'installHelp', 'offlineStatus'].map(id => [id, {
    hidden: false, disabled: false, textContent: '', handlers: new Map(),
    addEventListener(name, handler) { this.handlers.set(name, handler); },
  }]));
  const messages = [];
  const posts = [];
  const registrations = [];
  let reloads = 0;
  const registration = {
    waiting: waiting ? { postMessage: data => posts.push(data) } : null,
    addEventListener() {}, async update() {},
  };
  const context = {
    document: { hidden: false, getElementById: id => elements.get(id), addEventListener() {} },
    window: {
      isSecureContext: true,
      matchMedia: () => ({ matches: standalone }),
      addEventListener: (name, handler) => windowEvents.set(name, handler),
      location: { reload: () => { reloads += 1; } },
    },
    navigator: {
      onLine: true,
      serviceWorker: {
        controller: {},
        addEventListener: (name, handler) => swEvents.set(name, handler),
        async register(...args) {
          registrations.push(args);
          if (registrationFails) throw Error('Denied');
          return registration;
        },
      },
    },
  };
  vm.runInNewContext(pwaCode, context);
  context.setupPWA({ onStatus: text => messages.push(text) });
  return { context, elements, windowEvents, swEvents, posts, registrations, messages, get reloads() { return reloads; } };
}

test('waiting updates are offered and reload only after an explicit update click', async () => {
  const ui = pwa();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ui.elements.get('updateButton').hidden, false);
  ui.swEvents.get('controllerchange')();
  assert.equal(ui.reloads, 0);
  ui.elements.get('updateButton').handlers.get('click')();
  assert.equal(ui.posts[0].type, 'SKIP_WAITING');
  ui.swEvents.get('controllerchange')();
  ui.swEvents.get('controllerchange')();
  assert.equal(ui.reloads, 1);
  assert.equal(ui.registrations[0][1].updateViaCache, 'none');
});

test('install button requires an actual browser offer and dismissal is not success', async () => {
  const ui = pwa({ waiting: false });
  assert.equal(ui.elements.get('installButton').hidden, true);
  assert.match(ui.elements.get('installHelp').textContent, /Safari/);
  let prompted = 0;
  ui.windowEvents.get('beforeinstallprompt')({
    preventDefault() {}, async prompt() { prompted += 1; }, userChoice: Promise.resolve({ outcome: 'dismissed' }),
  });
  assert.equal(ui.elements.get('installButton').hidden, false);
  await ui.elements.get('installButton').handlers.get('click')();
  assert.equal(prompted, 1);
  assert.equal(ui.elements.get('installButton').hidden, true);
  assert.ok(ui.messages.some(message => /dismissed/.test(message)));
  assert.ok(!ui.messages.some(message => /installed\./.test(message)));
});

test('offline status updates and registration failures leave the page usable', async () => {
  const ui = pwa({ registrationFails: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(ui.messages.some(message => /storage is unavailable/.test(message)));
  ui.context.navigator.onLine = false;
  ui.windowEvents.get('offline')();
  assert.match(ui.elements.get('offlineStatus').textContent, /offline/);
  assert.equal(ui.elements.get('updateButton').hidden, true);
});
