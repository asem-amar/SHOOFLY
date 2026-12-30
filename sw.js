/* Service Worker لتطبيق «سوق المزارع» (PWA)
 * يحفظ ملفات الواجهة للفتح السريع والعمل بدون إنترنت،
 * ويترك طلبات قاعدة بيانات Supabase للإنترنت دائماً لضمان أحدث بيانات.
 */
var CACHE_NAME = "souq-mazare3-v2";
var APP_SHELL = [
  "./",
  "./index.html",
  "./db-config.js",
  "./db-supabase.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png"
];

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(APP_SHELL);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.map(function (k) {
          if (k !== CACHE_NAME) return caches.delete(k);
        })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") return;

  var url = new URL(req.url);

  // لا تخزّن أبداً طلبات Supabase API أو المصادقة
  if (
    url.hostname.indexOf("supabase.co") > -1 ||
    url.hostname.indexOf("supabase.in") > -1 ||
    url.pathname.indexOf("/rest/v1/") > -1 ||
    url.pathname.indexOf("/auth/v1/") > -1
  ) {
    return;
  }

  // صور Supabase Storage: كاش مع تحديث بالخلفية لسرعة التصفح
  if (url.pathname.indexOf("/storage/v1/object/public/") > -1) {
    event.respondWith(
      caches.open(CACHE_NAME).then(function (cache) {
        return cache.match(req).then(function (cached) {
          var net = fetch(req).then(function (res) {
            if (res && res.status === 200) cache.put(req, res.clone());
            return res;
          }).catch(function () {
            return cached;
          });
          return cached || net;
        });
      })
    );
    return;
  }

  // ملفات التطبيق نفسه: حاول الشبكة أولاً للتحديث السريع، وإلا ارجع للنسخة المحفوظة
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req).then(function (res) {
        if (res && res.status === 200) {
          var copy = res.clone();
          caches.open(CACHE_NAME).then(function (cache) {
            cache.put(req, copy);
          });
        }
        return res;
      }).catch(function () {
        return caches.match(req).then(function (cached) {
          if (cached) return cached;
          if (req.mode === "navigate") return caches.match("./index.html");
        });
      })
    );
  }
});
