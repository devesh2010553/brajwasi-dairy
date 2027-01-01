self.addEventListener("notificationclick", (event) => {
  event.stopImmediatePropagation();
  event.notification.close();
  event.waitUntil(clients.openWindow("/"));
});
self.addEventListener("fetch", (event) => {
  if (
    event.request.mode === "navigate" &&
    ["/", "/adminbd", "/adminbd/"].includes(new URL(event.request.url).pathname)
  ) {
    event.respondWith(
      fetch(event.request).catch(
        () =>
          new Response(
            '<meta name="viewport" content="width=device-width"><h2>Brajwasi Dairy</h2><p>Connect to the internet to view your milk records.</p><a href="">Retry</a>',
            { headers: { "Content-Type": "text/html" } },
          ),
      ),
    );
  }
});
if (WEB_CONFIG.apiKey) {
  importScripts("/firebase-app.js", "/firebase-messaging.js");
  firebase.initializeApp(WEB_CONFIG);
  firebase.messaging();
}
