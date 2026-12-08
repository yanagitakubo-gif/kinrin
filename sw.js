// 版を上げるたびにこの番号を変える
const CACHE_NAME = 'kinrin-v29';
const LOCAL_ASSETS = ['./', './index.html', './manifest.json', './icon.svg', './report-template.xlsx'];
// オフラインでも開けるよう、外部ライブラリも最初にまとめてiPadに保存しておく
const CDN_ASSETS = [
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
  'https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js',
  'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js'
];
const CDN_HOSTS = ['cdnjs.cloudflare.com', 'www.gstatic.com'];
const NETWORK_TIMEOUT_MS = 4000; // 電波が弱い時はこの時間で諦めて保存済みのアプリを開く

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(LOCAL_ASSETS).catch(() => {});
    await Promise.all(CDN_ASSETS.map(u =>
      fetch(new Request(u, { mode: 'cors' })).then(r => { if (r.ok) return cache.put(u, r); }).catch(() => {})
    ));
  })());
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    // 新しい版のキャッシュに無いライブラリは古い版から引き継ぐ（オフライン中の更新対策）
    const cache = await caches.open(CACHE_NAME);
    for (const u of CDN_ASSETS) {
      if (!(await cache.match(u, { ignoreVary: true }))) {
        const old = await caches.match(u, { ignoreVary: true });
        if (old) await cache.put(u, old);
      }
    }
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(r => { clearTimeout(t); resolve(r); }, err => { clearTimeout(t); reject(err); });
  });
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // アプリ本体：ネット優先（更新がすぐ届く）。オフライン・電波が弱い時は保存済みを使う
  if (url.origin === self.location.origin) {
    e.respondWith((async () => {
      try {
        const res = await withTimeout(fetch(req), NETWORK_TIMEOUT_MS);
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then(c => c.put(req, copy));
        }
        return res;
      } catch (err) {
        const cached = await caches.match(req, { ignoreSearch: true, ignoreVary: true });
        if (cached) return cached;
        if (req.mode === 'navigate') return (await caches.match('./index.html', { ignoreVary: true })) || (await caches.match('./', { ignoreVary: true }));
        throw err;
      }
    })());
    return;
  }

  // pdf.js / JSZip / Firebase のライブラリ：保存済み優先（バージョン固定URLなので安全）
  if (CDN_HOSTS.includes(url.hostname)) {
    e.respondWith(
      caches.match(req.url, { ignoreVary: true }).then(cached => cached || fetch(req).then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then(c => c.put(req.url, copy));
        }
        return res;
      }))
    );
  }
  // それ以外（Firestore通信・郵便番号検索など）はそのまま通す
});
