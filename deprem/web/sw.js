/* Yalnızca bildirimler için: tıklanınca ilgili depremi açar. */
self.addEventListener("notificationclick", e => { e.notification.close(); e.waitUntil(clients.openWindow(new URL(`../#${e.notification.tag}`, registration.scope))); });
