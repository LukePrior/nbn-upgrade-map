// The first version of this site kept its files in the browser with a service worker. This one takes its place, clears
// what the old one stored and removes itself, so returning visitors always get the current site. Keep this file: someone
// who last came years ago still has the old worker, and their browser looks for its replacement here.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (/^cache-(tiles|persistent|other)$/.test(name)) await caches.delete(name);
      await self.registration.unregister();
    })(),
  ),
);
