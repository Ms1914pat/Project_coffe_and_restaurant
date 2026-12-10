// Con internet trae la versión nueva; sin internet usa la guardada.
const CACHE="cafeteria-v2", ARCHIVOS=["./","index.html","datos.js","manifest.json","icono-192.png","icono-512.png"];
self.addEventListener("install",e=>{self.skipWaiting();e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ARCHIVOS)))});
self.addEventListener("activate",e=>e.waitUntil(clients.claim()));
self.addEventListener("fetch",e=>{
  if(e.request.method!=="GET")return;
  e.respondWith(fetch(e.request).then(r=>{
    if(r.ok){const copia=r.clone();caches.open(CACHE).then(c=>c.put(e.request,copia))}
    return r;
  }).catch(()=>caches.match(e.request,{ignoreSearch:true})));
});
