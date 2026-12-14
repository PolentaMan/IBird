/**
 * AviSound – archivio locale (IndexedDB).
 *
 * Tre tabelle:
 *   sessions      { id, start, end, lat, lon, accuracy }
 *   observations  { id, sessionId, day (YYYY-MM-DD), time, sci, name, en,
 *                   best, windows, geoscore, status, alts: [{sci, name, score}],
 *                   lat, lon }
 *   status: "confirmed" | "pending" | "rejected"
 *
 *   clips         le registrazioni WAV (dalla versione 2 del database), salvate
 *                 solo nella modalità "Per ricercatori"
 *
 * Di solito niente audio: si salva cosa è stato trovato, quando e dove.
 * Classic script: espone window.DiarioDB.
 */
(() => {
  const DB_NAME = "diario-canti";   // non cambiare: è dove stanno i dati già salvati
  const DB_VERSION = 2;   // 2: registrazioni (clips)
  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("sessions")) {
          db.createObjectStore("sessions", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("observations")) {
          const obs = db.createObjectStore("observations", { keyPath: "id" });
          obs.createIndex("sessionId", "sessionId");
          obs.createIndex("sci", "sci");
          obs.createIndex("day", "day");
          obs.createIndex("status", "status");
        }
        // Registrazioni per la ricerca: { id (= id dell'osservazione), sessionId, sci, wav (Blob), meta, size }
        if (!db.objectStoreNames.contains("clips")) {
          const clips = db.createObjectStore("clips", { keyPath: "id" });
          clips.createIndex("sessionId", "sessionId");
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    // Chiedi al browser di non cancellare i dati quando lo spazio scarseggia
    navigator.storage?.persist?.().catch(() => {});
    return dbPromise;
  }

  const done = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

  async function tx(stores, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(stores, mode);
      let out;
      Promise.resolve(fn(t)).then(v => { out = v; }, reject);
      t.oncomplete = () => resolve(out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }

  const DiarioDB = {
    async putSession(s) {
      return tx(["sessions"], "readwrite", t => { t.objectStore("sessions").put(s); });
    },
    async putObservations(list) {
      if (!list.length) return;
      return tx(["observations"], "readwrite", t => {
        const os = t.objectStore("observations");
        list.forEach(o => os.put(o));
      });
    },
    async updateObservation(id, patch) {
      return tx(["observations"], "readwrite", async t => {
        const os = t.objectStore("observations");
        const o = await done(os.get(id));
        if (o) os.put({ ...o, ...patch });
      });
    },
    async deleteObservation(id) {
      return tx(["observations"], "readwrite", t => { t.objectStore("observations").delete(id); });
    },
    async allSessions() {
      return tx(["sessions"], "readonly", t => done(t.objectStore("sessions").getAll()));
    },
    async allObservations() {
      return tx(["observations"], "readonly", t => done(t.objectStore("observations").getAll()));
    },
    async observationsBySpecies(sci) {
      return tx(["observations"], "readonly", t => done(t.objectStore("observations").index("sci").getAll(sci)));
    },
    async putClip(c) {
      return tx(["clips"], "readwrite", t => { t.objectStore("clips").put(c); });
    },
    async clip(id) {
      return tx(["clips"], "readonly", t => done(t.objectStore("clips").get(id)));
    },
    async allClips() {
      return tx(["clips"], "readonly", t => done(t.objectStore("clips").getAll()));
    },
    async clipKeys() {
      return tx(["clips"], "readonly", t => done(t.objectStore("clips").getAllKeys()));
    },
    async deleteClip(id) {
      return tx(["clips"], "readwrite", t => { t.objectStore("clips").delete(id); });
    },
    async sessionObservations(id) {
      return tx(["observations"], "readonly", t => done(t.objectStore("observations").index("sessionId").getAll(id)));
    },
    async session(id) {
      return tx(["sessions"], "readonly", t => done(t.objectStore("sessions").get(id)));
    },
    async deleteSession(id) {
      return tx(["sessions", "observations", "clips"], "readwrite", async t => {
        t.objectStore("sessions").delete(id);
        const os = t.objectStore("observations");
        const keys = await done(os.index("sessionId").getAllKeys(id));
        keys.forEach(k => os.delete(k));
        const cs = t.objectStore("clips");
        const ck = await done(cs.index("sessionId").getAllKeys(id));
        ck.forEach(k => cs.delete(k));
      });
    },

    /** Backup: tutto in un oggetto JSON. */
    async exportAll() {
      const [sessions, observations] = await Promise.all([this.allSessions(), this.allObservations()]);
      return { app: "AviSound", format: 1, exported: new Date().toISOString(), sessions, observations };
    },

    /** Ripristino: unisce il backup ai dati presenti (stessi id: vince il backup). */
    async importAll(data) {
      if (!data || !Array.isArray(data.sessions) || !Array.isArray(data.observations)) {
        throw new Error("File di backup non valido");
      }
      await tx(["sessions", "observations"], "readwrite", t => {
        const ss = t.objectStore("sessions"), os = t.objectStore("observations");
        data.sessions.forEach(s => s && s.id && ss.put(s));
        data.observations.forEach(o => o && o.id && os.put(o));
      });
      return { sessions: data.sessions.length, observations: data.observations.length };
    },
  };

  /* ---------------- impostazioni (soglie) ---------------- */

  const SETTINGS_KEY = "diario_settings";
  const DEFAULTS = {
    autoSave: 0.70,      // sopra: salvata direttamente
    pending: 0.40,       // tra pending e autoSave: "da confermare"; sotto: ignorata
    minWindows: 2,       // finestre (secondi di ascolto) necessarie per il salvataggio automatico
    rareGeo: 0.01,       // specie rara per la zona e il periodo (geomodello): sempre da confermare
    clips: null,         // registrazioni da tenere: null = non ancora chiesto, "none", "uncertain", "all"
    research: false,     // modalità ricercatori: registrazioni, esportazioni per lo studio, ascolto Pro
  };
  DiarioDB.settings = () => {
    try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") }; }
    catch { return { ...DEFAULTS }; }
  };
  DiarioDB.saveSettings = (s) => {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch { /* storage non disponibile */ }
  };
  DiarioDB.DEFAULTS = DEFAULTS;
  /** Le parti per i ricercatori si vedono solo con la modalità attiva (classe sul body). */
  DiarioDB.research = () => !!DiarioDB.settings().research;
  document.addEventListener("DOMContentLoaded", () => document.body.classList.toggle("research-on", DiarioDB.research()));

  /* ---------------- utilità comuni alle pagine ---------------- */

  const pad = (n) => String(n).padStart(2, "0");
  DiarioDB.dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  DiarioDB.uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

  window.DiarioDB = DiarioDB;
})();
