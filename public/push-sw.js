// 推播：收到通知時顯示，點通知打開對應頁面（由 Workbox 產生的 service worker 匯入）
self.addEventListener('push', (event) => {
  let d = {}
  try { d = event.data ? event.data.json() : {} } catch { d = { title: 'TOURWEB', body: event.data && event.data.text() } }
  event.waitUntil(self.registration.showNotification(d.title || 'TOURWEB', {
    body: d.body || '', tag: d.tag, icon: '/icon-192.png', badge: '/icon-192.png', data: { url: d.url || '/' },
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || '/'
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const w of wins) {
      if ('focus' in w) { await w.focus(); if ('navigate' in w) return w.navigate(url) }
    }
    return self.clients.openWindow(url)
  })())
})
