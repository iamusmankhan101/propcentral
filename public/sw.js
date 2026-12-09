const CACHE_NAME = 'estate-centric-crm-v7'
// last good answer of each GET /api call, so the app opens and shows data offline (cleared on sign-out)
const API_CACHE = 'ec-api'
const NO_API_CACHE = /^\/api\/(logout|login|push|cron|health|calls\/|wa\/calls)/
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
      // the current build's JS/CSS, so the very first install already works offline
      try {
        const html = await (await fetch('/index.html', { cache: 'no-cache' })).text()
        const assets = [...new Set(html.match(/\/assets\/[^"'\s>]+/g) || [])]
        await Promise.all(assets.map((url) => cache.add(url).catch(() => {})))
      } catch { /* offline during install: assets get cached on first use */ }
      await self.skipWaiting()
    })
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME && key !== API_CACHE).map((key) => caches.delete(key))))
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
  if (url.origin === self.location.origin && url.pathname.startsWith('/api')) {
    if (NO_API_CACHE.test(url.pathname)) return
    // network first; offline, the saved copy marked with x-offline so the app can say so
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) { const copy = response.clone(); caches.open(API_CACHE).then((c) => c.put(request, copy)) }
          return response
        })
        .catch(async () => {
          const cached = await caches.match(request, { cacheName: API_CACHE })
          if (!cached) return Response.error()
          const headers = new Headers(cached.headers)
          headers.set('x-offline', '1')
          return new Response(cached.body, { status: 200, headers })
        })
    )
    return
  }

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
