const CACHE_NAME = 'estate-centric-crm-v6'
const APP_SHELL = [
  '/',
  '/index.html',
  '/manifest.json',
  '/favicon.png',
  '/apple-touch-icon.png',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
]
const cacheable = (response) => response && response.ok

async function put(request, response) {
  const cache = await caches.open(CACHE_NAME)
  await cache.put(request, response)
}

// Pre-cache the app shell. A missing optional asset must not fail the install.
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.all(
        APP_SHELL.map((url) =>
          cache.add(url).catch(() => {})
        )
      )
      await self.skipWaiting()
    })
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  )
})

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting()
})

self.addEventListener('push', (event) => {
  let data = {}
  try { data = event.data?.json() || {} } catch { data = { body: event.data?.text() || 'You have a new notification.' } }
  event.waitUntil(self.registration.showNotification(data.title || 'Estate Centric', {
    body: data.body || 'You have a new notification.',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    data: { leadId: data.leadId || null },
    vibrate: data.call ? [300, 150, 300, 150, 300] : [120, 60, 120],
    // a ringing call stays on screen until dismissed and replaces an older ring card
    ...(data.call ? { requireInteraction: true, tag: 'incoming-call', renotify: true } : {}),
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const leadId = event.notification.data?.leadId
  const target = leadId ? `/#/leads/${leadId}` : '/'
  event.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(openWindows => {
    const existing = openWindows.find(client => 'focus' in client)
    if (existing) { existing.navigate(target); return existing.focus() }
    return clients.openWindow(target)
  }))
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)

  if (request.method !== 'GET') return
  if (url.origin === self.location.origin && url.pathname.startsWith('/api')) return

  // App shell navigations: network-first, so a new build is picked up on the next load.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (cacheable(response)) put('/index.html', response.clone())
          return response
        })
        .catch(async () => (await caches.match('/index.html')) || (await caches.match('/')) || Response.error())
    )
    return
  }

  // Web fonts are cross-origin and the document's CSP blocks a service-worker fetch for them,
  // so they go straight to the browser's own cache.
  if (url.origin !== self.location.origin) return

  // Hashed build assets never change: serve from cache, fall back to network.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request).then((cached) => cached || fetch(request).then((response) => {
        if (cacheable(response)) put(request, response.clone())
        return response
      }))
    )
    return
  }

  // Everything else (icons, manifest): stale-while-revalidate.
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (cacheable(response)) put(request, response.clone())
          return response
        })
        .catch(() => cached || Response.error())
      return cached || network
    })
  )
})
