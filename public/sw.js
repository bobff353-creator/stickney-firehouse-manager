const CACHE_NAME = "stickney-firehouse-shell-v5";
// Android uses the alpha silhouette here, not the colors of the full app logo.
const NOTIFICATION_BADGE = "/icons/notification-badge-v1.png";
// IDs only, no call details or credentials. Keep across service-worker upgrades.
const PUSH_RECEIPTS = "stickney-cad-receipts-v1";
const SCHEDULER_RECEIPTS = "stickney-scheduler-receipts-v1";
const CREW_RECEIPTS = "stickney-crew-receipts-v1";
const OFFLINE_URL = "/offline.html";
const SAFE_STATIC_ASSETS = [
  OFFLINE_URL,
  "/arrival-offline/index.html",
  "/arrival-offline/offline.css",
  "/arrival-offline/offline.js",
  "/manifest.webmanifest",
  "/icons/pwa-96.png",
  NOTIFICATION_BADGE,
  "/icons/pwa-192.png",
  "/icons/pwa-512.png",
  "/icons/pwa-maskable-512.png",
  "/icons/apple-touch-icon.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(SAFE_STATIC_ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith("stickney-firehouse-shell-") && ![CACHE_NAME, PUSH_RECEIPTS, SCHEDULER_RECEIPTS].includes(key)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(() => caches.match(url.pathname.startsWith("/arrival-offline/") ? "/arrival-offline/index.html" : OFFLINE_URL)));
    return;
  }

  if (SAFE_STATIC_ASSETS.includes(url.pathname)) {
    event.respondWith(caches.match(request).then((cached) => cached || fetch(request)));
  }
});

let pushSequence = Promise.resolve();
let schedulerSequence = Promise.resolve();
async function displayCadPush(payload) {
  const routine = payload.kind === 'scheduler' || payload.kind === 'crew';
  const eventId = typeof payload.eventId === "string" && /^[0-9a-f-]{36}$/i.test(payload.eventId) ? payload.eventId : null;
  const receiptUrl = eventId ? new URL(`/__cad_receipt__/${eventId}`, self.location.origin).href : null;
  let receipts = null;
  try {
    if (receiptUrl) {
      receipts = await caches.open(payload.kind === 'crew' ? CREW_RECEIPTS : routine ? SCHEDULER_RECEIPTS : PUSH_RECEIPTS);
      if (await receipts.match(receiptUrl)) return;
    }
  } catch { /* Storage failure must not suppress an emergency notification. */ }
  const title = payload.title || "New Stickney CAD call";
  await self.registration.showNotification(title, {
    body: payload.body || "Open Respond for call details.",
    icon: payload.icon || "/icons/pwa-192.png",
    // Also correct older queued payloads that still name the opaque app icon.
    badge: NOTIFICATION_BADGE,
    tag: payload.tag || "stickney-cad-call",
    renotify: false,
    requireInteraction: !routine,
    data: { url: payload.url || "/?page=respond", incidentId: payload.incidentId || "", kind: payload.kind || "cad" }
  });
  // Record only after display succeeds: recording beforehand could lose an alert.
  try {
    if (receipts && receiptUrl) {
      await receipts.put(receiptUrl, new Response("", { status: 200 }));
      const keys = await receipts.keys();
      await Promise.all(keys.slice(0, Math.max(0, keys.length - 200)).map(key => receipts.delete(key)));
    }
    } catch { /* Stable notification tag still avoids replacing alerts noisily. */ }
    return routine ? payload.kind : 'cad';
  }
  async function wakeOpenScreens(kind) {
    if (!kind) return; // Duplicate delivery did not display a new notification.
    try {
      const screens = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      screens.forEach(screen => screen.postMessage({ type: 'firehouse:records-changed', kind }));
    } catch { /* Polling remains the recovery path; never fail push display. */ }
  }
self.addEventListener("push", (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch { payload = {}; }
  // Routine work never queues in front of incoming CAD notifications, and its
  // receipts cannot evict CAD duplicate protection.
  if (payload.kind === 'scheduler' || payload.kind === 'crew') {
    schedulerSequence = schedulerSequence.catch(() => {}).then(() => displayCadPush(payload));
      event.waitUntil(schedulerSequence.then(wakeOpenScreens));
  } else {
    pushSequence = pushSequence.catch(() => {}).then(() => displayCadPush(payload));
      // Waking screens stays outside the notification queue: a stalled window
      // lookup cannot hold up the next CAD alert. Only hints cross this boundary;
      // each screen fetches records through its own current permissions.
      event.waitUntil(pushSequence.then(wakeOpenScreens));
  }
});

function notificationTarget(data = {}) {
  const fallback = new URL(data.kind === 'crew' ? '/?page=my-account&crew=work' : data.kind === "scheduler" ? "/?page=scheduling" : "/?page=respond", self.location.origin);
  let target = fallback;
  try {
    const requested = new URL(data.url || fallback.href, self.location.origin);
    if (requested.origin === self.location.origin) target = requested;
  } catch { /* Older or malformed notifications still open their own module. */ }
  target.searchParams.set("display", "portal");
  if (target.searchParams.get("page") === "respond") {
    // Previously queued CAD alerts used call=, while Respond reads report=.
    const report = target.searchParams.get("report") || target.searchParams.get("call") || data.incidentId;
    if (report && report !== "TEST") target.searchParams.set("report", report);
    else target.searchParams.delete("report");
    target.searchParams.delete("call");
  }
  return target;
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = notificationTarget(event.notification.data || {});
  event.waitUntil((async () => {
    let clients = [];
    try { clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true }); } catch { /* Open a fresh window below. */ }
    // Keep TV boards and unrelated forms on their current screen.
    const matching = clients.filter((client) => {
      try {
        const url = new URL(client.url);
        return url.origin === target.origin && url.pathname === target.pathname &&
          url.searchParams.get("display") === "portal" && url.searchParams.get("page") === target.searchParams.get("page");
      } catch { return false; }
    });
    const existing = matching.find(client => client.url === target.href) || matching[0];
    if (existing) {
      try {
        const opened = existing.url === target.href ? existing : await existing.navigate(target.href);
        if (opened) return await opened.focus();
      } catch { /* Closed tabs or failed navigation must not swallow the tap. */ }
    }
    return self.clients.openWindow(target.href);
  })());
});
