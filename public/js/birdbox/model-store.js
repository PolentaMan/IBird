/**
 * Model and data downloads for BirdBox.
 * Ported from the BirdNET website (birdnet-team/birdnet-website, dev branch):
 * public/js/demo/model-store.js. Changes: the cache name, and the manifest
 * is kept too, so BirdBox also starts offline.
 *
 * Files listed in models/manifest.json are fetched once with progress,
 * verified against their SHA-256, and kept in Cache Storage so later visits
 * start without a download. AviSound: what is stored starts without waiting for the
 * network, and an interrupted download resumes. Concurrent requests for the same file share one
 * download. The service worker (sw.js) keeps this cache.
 */
import { CONFIG } from './config.js';

export const CACHE_NAME = 'real-time-pwa-birdbox-models-v1';
const inflight = new Map();
let manifestPromise = null;

// AviSound: con il segnale debole la rete può non rispondere mai. Ogni attesa ha un limite.
const MANIFEST_TIMEOUT_MS = 8000;    // l'elenco dei modelli, quando serve la rete
const STALL_MS = 20000;              // un download senza nuovi byte per questo tempo è fermo
const RETRY_MS = 1500;               // prima di riprendere un download che stava avanzando
const PART_BYTES = 4 * 1048576;      // un download interrotto riprende da pezzi di questa misura
const REFRESH_DELAY_MS = 5000;       // il controllo degli aggiornamenti lascia prima partire l'app

const manifestUrl = () => `${CONFIG.models}manifest.json`;

/** fetch() e lettura della risposta, insieme, entro `ms`. */
async function fetchJsonWithin(url, ms) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, { cache: 'no-cache', signal: ctl.signal });
    if (!res.ok) throw new Error(`models/manifest.json: HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** I file senza i quali l'app non può ascoltare. */
const coreEntries = m => [m.v3.model, m.v3.labels, m.v3.credits, m.geo.model, m.geo.index].filter(Boolean);

async function hasAll(entries) {
  return (await Promise.all(entries.map(isStored))).every(Boolean);
}

/** True se modelli ed etichette sono tutti sul telefono: l'app parte senza rete. */
export async function modelsStored() {
  const manifest = await storedManifest(await openCache());
  return !!manifest && hasAll(coreEntries(manifest));
}

async function storedManifest(cache) {
  try {
    const hit = await cache?.match(manifestUrl());
    return hit ? await hit.json() : null;
  } catch {
    return null;
  }
}

async function storeManifest(cache, manifest) {
  try {
    await cache?.put(manifestUrl(), new Response(JSON.stringify(manifest), { headers: { 'Content-Type': 'application/json' } }));
  } catch { /* quota */ }
}

/**
 * L'elenco dei modelli. AviSound: se quello salvato ha tutti i suoi file sul telefono si usa
 * subito, senza aspettare la rete; gli aggiornamenti si cercano dopo (refresh). Altrimenti
 * serve la rete, e se non risponde vale l'ultimo elenco salvato.
 */
export function getManifest() {
  if (!manifestPromise) {
    manifestPromise = (async () => {
      const cache = await openCache();
      const stored = await storedManifest(cache);
      if (stored && await hasAll(coreEntries(stored))) {
        if (window.top === window) setTimeout(() => refresh(stored).catch(() => {}), REFRESH_DELAY_MS);
        return stored;
      }
      try {
        const manifest = await fetchJsonWithin(manifestUrl(), MANIFEST_TIMEOUT_MS);
        await storeManifest(cache, manifest);
        prune(manifest).catch(() => {});
        return manifest;
      } catch (err) {
        if (stored) return stored;
        throw err;
      }
    })();
    manifestPromise.catch(() => { manifestPromise = null; });
  }
  return manifestPromise;
}

/**
 * Modelli nuovi sul server: si scaricano a pezzi, senza tenerli in memoria, e l'elenco nuovo
 * prende il posto del vecchio solo quando c'è tutto. Fino ad allora l'app parte con i modelli
 * di prima. I file vecchi si tolgono al primo avvio in cui l'elenco non è cambiato.
 */
async function refresh(stored) {
  const latest = await fetchJsonWithin(manifestUrl(), MANIFEST_TIMEOUT_MS);
  if (JSON.stringify(latest) === JSON.stringify(stored)) return prune(stored);
  const cache = await openCache();
  if (!cache) return;
  const wanted = coreEntries(latest);
  for (const [lang, entry] of Object.entries(stored.v3.names || {})) {
    if (latest.v3.names?.[lang] && await isStored(entry)) wanted.push(latest.v3.names[lang]);
  }
  for (const entry of wanted) {
    if (await isStored(entry)) continue;
    const have = usableParts(await listParts(cache, entry), entry.size);
    await stream(entry, have.at(-1)?.to || 0, savePart(cache, entry));
  }
  if (await hasAll(wanted)) await storeManifest(cache, latest);
}

/**
 * Drop cached files the manifest no longer lists: after a model update, the
 * previous model would otherwise stay in the browser's storage for good.
 */
async function prune(manifest) {
  const cache = await openCache();
  if (!cache) return;
  const listed = new Set();   // path and version
  const walk = value => {
    if (!value || typeof value !== 'object') return;
    if (typeof value.path === 'string' && value.sha256) listed.add(fileKey(assetUrl(value)));
    Object.values(value).forEach(walk);
  };
  walk(manifest);
  listed.add(fileKey(manifestUrl()));
  const root = new URL(CONFIG.models, location.href).pathname;   // only this site's models folder
  for (const req of await cache.keys()) {
    if (new URL(req.url).pathname.startsWith(root) && !listed.has(fileKey(req.url))) await cache.delete(req);
  }
}

/** Percorso e versione di un file, uguali per il file intero e per i suoi pezzi. */
function fileKey(url) {
  const u = new URL(url, location.href);
  return `${u.pathname}?${u.searchParams.get('v') || ''}`;
}

const assetUrl = entry => `${CONFIG.models}${entry.path}?v=${entry.sha256.slice(0, 12)}`;

async function openCache() {
  try {
    return 'caches' in self ? await caches.open(CACHE_NAME) : null;
  } catch {
    return null; // storage blocked (private mode, disabled site data)
  }
}

async function sha256Hex(buffer) {
  if (!crypto?.subtle) return null;
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** True if the file is already in Cache Storage (no network needed). */
export const isCached = entry => isStored(entry);

/**
 * Fetch a manifest entry as an ArrayBuffer.
 * @param {{path:string,size:number,sha256:string}} entry
 * @param {(p:{loaded:number,total:number,cached:boolean})=>void} [onProgress]
 */
export function fetchAsset(entry, onProgress) {
  const url = assetUrl(entry);
  let job = inflight.get(url);
  if (!job) {
    job = { listeners: new Set(), promise: null };
    job.promise = download(entry, url, p => job.listeners.forEach(fn => fn(p)))
      .finally(() => inflight.delete(url));
    inflight.set(url, job);
  }
  if (onProgress) job.listeners.add(onProgress);
  return job.promise;
}

export async function fetchJson(entry, onProgress) {
  const buffer = await fetchAsset(entry, onProgress);
  return JSON.parse(new TextDecoder().decode(buffer));
}

/* ---------------- pezzi di un download ---------------- */

const partUrl = (entry, from, to) => `${assetUrl(entry)}&from=${from}&to=${to}`;

/** I pezzi salvati di un file: [{ from, to, req }]. */
async function listParts(cache, entry) {
  const key = fileKey(assetUrl(entry)), parts = [];
  for (const req of await cache.keys(assetUrl(entry), { ignoreSearch: true })) {
    const q = new URL(req.url).searchParams;
    if (q.has('to') && fileKey(req.url) === key) parts.push({ from: +q.get('from'), to: +q.get('to'), req });
  }
  return parts;
}

/** I pezzi che coprono il file dall'inizio senza buchi (due pagine insieme possono averne salvati di sovrapposti). */
export function usableParts(parts, size) {
  const chain = [];
  for (let at = 0; at < size;) {
    const next = parts.filter(p => p.from === at && p.to > at && p.to <= size).sort((a, b) => b.to - a.to)[0];
    if (!next) break;
    chain.push(next);
    at = next.to;
  }
  return chain;
}

const savePart = (cache, entry) => (from, bytes) =>
  cache.put(partUrl(entry, from, from + bytes.length), new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream' } }));

async function dropParts(cache, entry) {
  for (const p of await listParts(cache, entry)) await cache.delete(p.req);
}

/** True se il file è sul telefono, intero o in tutti i suoi pezzi. */
async function isStored(entry) {
  const cache = await openCache();
  if (!cache) return false;
  try {
    if (await cache.match(assetUrl(entry))) return true;
    return usableParts(await listParts(cache, entry), entry.size).at(-1)?.to === entry.size;
  } catch {
    return false;
  }
}

/**
 * Scarica un file dal byte `from` e lo consegna a pezzi, in ordine: onPart(inizio, byte).
 * Se la rete cade, consegna anche l'ultimo pezzo incompleto prima dell'errore, così il
 * tentativo dopo riparte da lì. Un server che non sa riprendere manda il file dall'inizio.
 */
async function stream(entry, from, onPart, onBytes) {
  const ctl = new AbortController();
  let timer = 0;
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => ctl.abort(), STALL_MS); };
  let at = from, chunks = [], pending = 0;
  const flush = async () => {
    if (!pending) return;
    const bytes = new Uint8Array(pending);
    let o = 0;
    for (const c of chunks) { bytes.set(c, o); o += c.length; }
    const start = at;
    at += pending; chunks = []; pending = 0;
    await onPart(start, bytes);
  };
  try {
    alive();
    const res = await fetch(assetUrl(entry), {
      signal: ctl.signal, ...(from ? { headers: { Range: `bytes=${from}-` }, cache: 'no-store' } : {}),
    });
    if (!res.ok) throw new Error(`${entry.path}: HTTP ${res.status}`);
    if (from && !(res.status === 206 && res.headers.get('Content-Range')?.startsWith(`bytes ${from}-`))) at = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      alive();
      if (at + pending + value.length > entry.size) {
        chunks = []; pending = 0;
        throw new Error(`${entry.path}: unexpected size`);
      }
      chunks.push(value);
      pending += value.length;
      onBytes?.(at + pending);
      if (pending >= PART_BYTES) await flush();
    }
    if (at + pending !== entry.size) throw new Error(`${entry.path}: download incomplete (${at + pending} of ${entry.size} bytes)`);
    await flush();
  } catch (err) {
    ctl.abort();
    // Solo i file grandi riprendono: quelli piccoli il server li comprime, e i byte non corrisponderebbero
    if (entry.size > PART_BYTES) await flush().catch(() => {});
    throw err.name === 'AbortError' ? new Error(`${entry.path}: la rete non risponde`) : err;
  } finally {
    clearTimeout(timer);
  }
}

async function download(entry, url, report) {
  const cache = await openCache();
  if (cache) {
    try {
      const hit = await cache.match(url);
      if (hit) {
        const buffer = await hit.arrayBuffer();
        if (buffer.byteLength === entry.size) {
          report({ loaded: entry.size, total: entry.size, cached: true });
          return buffer;
        }
        await cache.delete(url);
      }
    } catch { /* fall through to the network */ }
  }

  const total = entry.size, out = new Uint8Array(total);
  let loaded = 0;
  // Quello che un download interrotto ha lasciato
  try {
    for (const p of cache ? usableParts(await listParts(cache, entry), total) : []) {
      const bytes = new Uint8Array(await (await cache.match(p.req)).arrayBuffer());
      if (bytes.length !== p.to - p.from) break;
      out.set(bytes, p.from);
      loaded = p.to;
    }
  } catch { /* si riprende da dove si è arrivati */ }

  const save = cache && savePart(cache, entry);
  let lastReport = 0;
  while (loaded < total) {
    const before = loaded;
    try {
      await stream(entry, loaded, async (from, bytes) => {
        out.set(bytes, from);
        loaded = from + bytes.length;
        // I file piccoli arrivano interi: solo quelli grandi tengono i pezzi
        if (save && total > PART_BYTES) await save(from, bytes).catch(() => { /* quota */ });
      }, n => {
        const now = performance.now();
        if (now - lastReport > 80) { lastReport = now; report({ loaded: n, total, cached: false }); }
      });
    } catch (err) {
      if (loaded <= before) throw err;   // nessun passo avanti: decide chi ha chiesto il file
      await new Promise(r => setTimeout(r, RETRY_MS));
    }
  }
  const buffer = out.buffer;
  report({ loaded: total, total, cached: false });

  const hash = await sha256Hex(buffer);
  if (hash && entry.sha256 && hash !== entry.sha256) {
    if (cache) await dropParts(cache, entry).catch(() => {});
    throw new Error(`${entry.path}: checksum mismatch, please reload the page`);
  }

  if (cache) {
    try {
      await cache.put(url, new Response(buffer.slice(0), { headers: { 'Content-Type': 'application/octet-stream' } }));
      await dropParts(cache, entry);
    } catch { /* quota exceeded: keep working without the cache (i pezzi, se ci sono, restano) */ }
  }
  return buffer;
}
