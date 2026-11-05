// The build replaces these two strings with the real asset list and a build id.
const ASSETS = '__PRECACHE_MANIFEST__' as unknown as string[];
const CACHE = 'bangla-study-__BUILD_ID__';

interface InstallEvent extends Event {
  waitUntil(work: Promise<unknown>): void;
}
interface FetchEvent extends InstallEvent {
  request: Request;
  respondWith(response: Promise<Response>): void;
}
const worker = self as unknown as {
  addEventListener(type: 'install' | 'activate', listener: (event: InstallEvent) => void): void;
  addEventListener(type: 'fetch', listener: (event: FetchEvent) => void): void;
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
  location: Location;
};

worker.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => worker.skipWaiting()),
  );
});

worker.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => worker.clients.claim()),
  );
});

worker.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== worker.location.origin) return;

  // Every navigation opens the same app page, including shares and the return from sign-in.
  const target = request.mode === 'navigate' ? new URL('./', worker.location.href).href : request;
  event.respondWith(caches.match(target).then((cached) => cached ?? fetch(request)));
});
