// Loaded into the service worker, so notifications work while Morsel is closed.
self.addEventListener("push", (event) => {
  let message = {};
  try {
    message = event.data?.json() ?? {};
  } catch {
    // Shown anyway: an iPhone cancels the sign-up of an app that gets a push and shows nothing.
  }
  event.waitUntil(self.registration.showNotification(message.title ?? "Morsel", {
    body: message.body ?? "",
    icon: "/icons/icon-192.png",
    tag: message.tag,
    data: { url: message.url ?? "/" },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url ?? "/";
  event.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (!open) return self.clients.openWindow(url);
    open.postMessage({ type: "open", url });
    return open.focus();
  })());
});
