const prefix = 'tage-' + self.registration.scope + '-',
  cacheName = prefix + '3.0.0'
const assets = [
  './',
  'index.html',
  'manifest.webmanifest',
  'core.js',
  'storage.js',
  'app.js',
  'editor.js',
  'actions.js',
  'style.css',
  ...'dm.woff2 temporal.js icons.js logo.svg icon192.png icon512.png sea.webp party.webp alps.webp show.webp flora.webp city.webp study.webp'
    .split(' ')
    .map((file) => 'assets/' + file),
]
self.addEventListener('install', (event) =>
  event.waitUntil(
    caches
      .open(cacheName)
      .then((cache) =>
        cache.addAll(
          assets.map((file) => new Request(new URL(file, self.registration.scope), { cache: 'reload' })),
        ),
      ),
  ),
)
self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      const path = new URL(self.registration.scope).pathname
      const legacyPrefix = 'tageszaehler:' + encodeURIComponent(path) + ':shell-'
      for (const key of await caches.keys())
        if ((key.startsWith(prefix) && key !== cacheName) || key.startsWith(legacyPrefix))
          await caches.delete(key)
      await self.clients.claim()
    })(),
  ),
)
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || !url.href.startsWith(self.registration.scope)) return
  event.respondWith(
    caches
      .open(cacheName)
      .then(
        async (cache) => (await cache.match(event.request, { ignoreSearch: true })) || fetch(event.request),
      ),
  )
})
