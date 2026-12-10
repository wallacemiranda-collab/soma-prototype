const hostname = self.location.hostname
const productionHostEnabled =
  '__ENDO_REMINDERS_PRODUCTION_ENABLED__' === 'true'
const reminderIcon = productionHostEnabled
  ? '/icons/endo-192.png'
  : '/icons/endo-preview-192.png'
const allowedHost =
  ['localhost', '127.0.0.1', '[::1]'].includes(hostname) ||
  (productionHostEnabled && hostname === 'endoplus.vercel.app') ||
  /^soma-prototype-nc87-(?:[a-z0-9]+|git-[a-z0-9-]+)-wallace-miranda-s-projects\.vercel\.app$/.test(
    hostname,
  ) ||
  /^endoplus-(?:[a-z0-9]+|git-[a-z0-9-]+)-wallace-miranda-s-projects\.vercel\.app$/.test(
    hostname,
  )

self.addEventListener('install', (event) => {
  if (!allowedHost)
    event.waitUntil(Promise.reject(new Error('Homologation origin required')))
})

self.addEventListener('push', (event) => {
  if (!allowedHost) return
  event.waitUntil(
    self.registration.showNotification('Endo +', {
      body: 'Você tem um lembrete. Abra o Endo + para consultar.',
      icon: reminderIcon,
      badge: reminderIcon,
      tag: 'endo-reminder',
      data: { path: '/lembretes' },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  if (!allowedHost) return
  event.waitUntil(
    (async () => {
      const destination = new URL('/lembretes', self.location.origin)
      const windows = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      })
      const existing = windows.find(
        (client) => new URL(client.url).origin === self.location.origin,
      )
      if (existing) {
        const focused = await existing.focus()
        if (new URL(existing.url).pathname !== destination.pathname)
          await focused.navigate(destination.href).catch(() => undefined)
        return
      }
      await self.clients.openWindow(destination.href)
    })(),
  )
})
