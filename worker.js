importScripts("/firebase-app.js", "/firebase-messaging.js");
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(clients.openWindow("/"));
});
// Config supplied by the server when serving this worker.
firebase.initializeApp(WEB_CONFIG);
firebase.messaging();
