/* 피쿠리 AI 전담팀 · 오프라인 앱 셸 캐시
   - HTML/CSS/JS 는 네트워크 우선(새 배포가 바로 반영), 실패하면 캐시로 연다.
*/
var CACHE = 'pikuri-team-v12';
var ASSETS = [
  './',
  './index.html',
  './styles.css?v=10',
  './app.js?v=10',
  './blog.json',
  './manifest.json',
  './hero-art.jpg',
  './icon-192.png',
  './icon.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      return c.addAll(ASSETS).catch(function () {});
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;

  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return; // API 호출은 건드리지 않음

  // 블로그 카드 데이터(blog.json?ts=...) 는 CDN 캐시를 피하려고 매번 다른 쿼리가 붙는다.
  // 그 요청은 캐시에 쌓지 않고 네트워크에서 바로 받아오며, 오프라인이면 받아둔 blog.json 으로 연다.
  if (url.searchParams && url.searchParams.has('ts')) {
    e.respondWith(fetch(req).catch(function () {
      return caches.match('./blog.json').then(function (hit) {
        return hit || Response.error();
      });
    }));
    return;
  }

  e.respondWith(
    fetch(req).then(function (res) {
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); });
      }
      return res;
    }).catch(function () {
      return caches.match(req).then(function (hit) {
        if (hit) return hit;
        if (req.mode === 'navigate') return caches.match('./index.html');
        return Response.error();
      });
    })
  );
});
