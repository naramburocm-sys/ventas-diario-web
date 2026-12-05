/* ===================================================================================
   Service Worker · Terminal de Ventas / Prospección / Venta a bordo
   Permite abrir y usar las 3 pantallas SIN señal:
   - Guarda las pantallas y las librerías externas (Leaflet, Firebase, XLSX, fuentes).
   - Guarda los mosaicos del mapa (OpenStreetMap) que se van viendo o se descargan.
   - Guarda las fotos de fachada ya vistas.
   NO toca Firestore, Storage (subidas), Nominatim ni Overpass: esas llamadas siguen
   su camino normal y la app ya las encola cuando no hay red.
   Para publicar una versión nueva de este archivo basta con cambiar VERSION.
   =================================================================================== */
var VERSION = 'v2';
var SHELL   = 'shell-' + VERSION;   /* pantallas + librerías (se renueva con VERSION) */
var TILES   = 'tiles-v1';           /* mapa: se conserva entre versiones */
var FOTOS   = 'fotos-v1';
var FUENTES = 'fuentes-v1';
var MAX_TILES = 4000;
var MAX_FOTOS = 250;
var NAV_TIMEOUT_MS = 4000;          /* con señal débil: tras 4 s se usa la copia guardada */

var PAGES = [
  'terminal.html', 'prospeccion.html', 'venta-bordo.html', 'recuperar.html',
  'manifest-terminal.webmanifest', 'manifest-prospeccion.webmanifest',
  'icon-terminal-192.png', 'icon-prospeccion-192.png'
];
var CDN = [
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
  'https://unpkg.com/leaflet@1.9.4/dist/images/layers.png',
  'https://unpkg.com/leaflet@1.9.4/dist/images/layers-2x.png',
  'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js',
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-compat.js',
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-storage-compat.js',
  'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js'
];
var FONT_CSS = 'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;600;700;800&display=swap';
var PAGE_RE  = /\/(terminal|prospeccion|venta-bordo|recuperar)\.html$/;
var TILE_HOST_RE = /^([abc]\.)?tile\.openstreetmap\.org$/;
/* PNG transparente de 1x1: se muestra en lugar de un mosaico que no está guardado (el mapa no se rompe) */
var BLANK_PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), function(c){ return c.charCodeAt(0); });

var putCount = { tiles: 0, fotos: 0 };

function abs(p){ return new URL(p, self.registration.scope).href; }
function cleanKey(url){ return url.split('#')[0].split('?')[0]; }

/* ---------- instalación: guarda todo lo necesario para trabajar sin señal ---------- */
async function precacheFonts(){
  var cache = await caches.open(FUENTES);
  var res = await fetch(FONT_CSS, {mode: 'cors'});
  if(!res.ok) return;
  await cache.put(FONT_CSS, res.clone());
  var css = await res.text();
  var urls = css.match(/https:\/\/fonts\.gstatic\.com[^)\s'"]+/g) || [];
  await Promise.all(urls.map(function(u){
    return fetch(u, {mode: 'cors'}).then(function(r){ if(r.ok) return cache.put(u, r); }).catch(function(){});
  }));
}

self.addEventListener('install', function(e){
  e.waitUntil((async function(){
    var cache = await caches.open(SHELL);
    await Promise.all(PAGES.map(function(p){
      return cache.add(new Request(abs(p), {cache: 'reload'})).catch(function(){});   /* si falta un archivo, no se cancela todo */
    }));
    await Promise.all(CDN.map(function(u){
      return fetch(u, {mode: 'cors'}).then(function(r){ if(r.ok) return cache.put(u, r); }).catch(function(){});
    }));
    try{ await precacheFonts(); }catch(err){}
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', function(e){
  e.waitUntil((async function(){
    var keep = [SHELL, TILES, FOTOS, FUENTES];
    var names = await caches.keys();
    await Promise.all(names.filter(function(n){ return keep.indexOf(n) < 0; }).map(function(n){ return caches.delete(n); }));
    await self.clients.claim();
  })());
});

/* ---------- utilidades ---------- */
async function trim(name, max){
  var cache = await caches.open(name);
  var keys = await cache.keys();
  for(var i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);   /* se borran los más antiguos */
}

function offlinePage(){
  return new Response(
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<body style="font-family:system-ui;padding:32px;text-align:center;color:#14213d">' +
    '<h2>Sin conexión</h2><p>Esta pantalla aún no se guardó en el dispositivo.<br>Ábrela una vez con señal para poder usarla después sin conexión.</p>' +
    '<button onclick="location.reload()" style="padding:10px 18px;font-size:16px">Reintentar</button></body>',
    {status: 503, headers: {'Content-Type': 'text/html; charset=utf-8'}});
}

/* Pantallas: con señal manda la red (así llegan las versiones nuevas); sin señal o con señal débil, la copia guardada */
async function networkFirst(req){
  var cache = await caches.open(SHELL);
  var key = new Request(cleanKey(req.url));
  var cached = await cache.match(key);
  var net = fetch(req).then(function(res){
    if(res && res.ok){ cache.put(key, res.clone()); return res; }
    return cached || res;
  });
  if(!cached) return net.catch(function(){ return offlinePage(); });
  return Promise.race([
    net.catch(function(){ return cached; }),
    new Promise(function(resolve){ setTimeout(function(){ resolve(cached); }, NAV_TIMEOUT_MS); })
  ]);
}

async function staleWhileRevalidate(req, cacheName){
  var cache = await caches.open(cacheName);
  var cached = await cache.match(req.url);
  var net = fetch(req.url, {mode: 'cors'}).then(function(res){ if(res.ok) cache.put(req.url, res.clone()); return res; }).catch(function(){ return cached; });
  return cached || net;
}

async function cacheFirst(req, cacheName){
  var cache = await caches.open(cacheName);
  var cached = await cache.match(req.url);
  if(cached) return cached;
  var res = await fetch(req.url, {mode: 'cors'});
  if(res.ok) cache.put(req.url, res.clone());
  return res;
}

/* Mosaicos del mapa: una sola clave por mosaico (a/b/c.tile = tile), se guardan al verlos y se sirven sin red */
async function tileHandler(url){
  var key = 'https://tile.openstreetmap.org' + url.pathname;
  var cache = await caches.open(TILES);
  var hit = await cache.match(key);
  if(hit) return hit;
  try{
    var res = await fetch(key, {mode: 'cors', credentials: 'omit'});
    if(res.ok){
      cache.put(key, res.clone());
      if(++putCount.tiles % 50 === 0) trim(TILES, MAX_TILES);
    }
    return res;
  }catch(err){
    return new Response(BLANK_PNG, {status: 200, headers: {'Content-Type': 'image/png'}});
  }
}

async function fotoHandler(req){
  var cache = await caches.open(FOTOS);
  var hit = await cache.match(req.url);
  if(hit) return hit;
  try{
    var res = await fetch(req.url, {mode: 'cors', credentials: 'omit'});
    if(res.ok){
      cache.put(req.url, res.clone());
      if(++putCount.fotos % 20 === 0) trim(FOTOS, MAX_FOTOS);
    }
    return res;
  }catch(err){
    try{ return await fetch(req); }catch(err2){ return Response.error(); }
  }
}

/* ---------- enrutador ---------- */
self.addEventListener('fetch', function(e){
  var req = e.request;
  if(req.method !== 'GET') return;                 /* subidas, POST de Firestore, etc.: no se tocan */
  var url;
  try{ url = new URL(req.url); }catch(err){ return; }

  if(TILE_HOST_RE.test(url.hostname)){ e.respondWith(tileHandler(url)); return; }

  if(url.origin === self.location.origin){
    if(PAGE_RE.test(url.pathname)){ e.respondWith(networkFirst(req)); return; }
    if(/\.(webmanifest|png)$/.test(url.pathname)){ e.respondWith(staleWhileRevalidate(req, SHELL)); return; }
    return;                                        /* index, dashboard, gerente, sw.js, etc.: sin cambios */
  }

  if(url.hostname === 'unpkg.com' || url.hostname === 'cdn.jsdelivr.net' ||
     (url.hostname === 'www.gstatic.com' && url.pathname.indexOf('/firebasejs/') === 0)){
    e.respondWith(cacheFirst(req, SHELL)); return;
  }
  if(url.hostname === 'fonts.googleapis.com'){ e.respondWith(staleWhileRevalidate(req, FUENTES)); return; }
  if(url.hostname === 'fonts.gstatic.com'){ e.respondWith(cacheFirst(req, FUENTES)); return; }
  if(url.hostname === 'firebasestorage.googleapis.com' && req.destination === 'image'){ e.respondWith(fotoHandler(req)); return; }
  /* Firestore, Nominatim, Overpass y todo lo demás: se deja pasar sin interceptar */
});
