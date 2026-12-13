/**
 * Diario dei Canti – registrazione automatica delle specie durante l'ascolto.
 *
 * app.js chiama:
 *   Diario.start(getPosition)  quando l'ascolto parte
 *   Diario.onWindow(detections, candidates)  a ogni finestra analizzata
 *   Diario.stop()              quando l'ascolto si ferma
 *
 * Per ogni specie della sessione tiene il punteggio migliore, quante finestre l'hanno
 * vista e le specie simili (le altre candidate delle finestre in cui c'era lei).
 * Le regole (DiarioDB.settings()):
 *   - migliore >= autoSave e almeno minWindows finestre, e non rara per la zona: confermata
 *   - migliore >= pending: da confermare (con le specie simili)
 *   - sotto: ignorata
 * Si salva mentre ascolti (ogni pochi secondi), così niente va perso se la pagina si chiude.
 * Un nuovo avvio entro RESUME_MS dalla fine continua la stessa sessione.
 */
(() => {
  const RESUME_MS = 2 * 60 * 1000;
  const SAVE_EVERY_MS = 5000;
  const cap = (s) => (s ? s.charAt(0).toLocaleUpperCase('it-IT') + s.slice(1) : s);

  let session = null;       // { id, start, end, lat, lon, accuracy }
  let species = new Map();  // sci -> stato in memoria
  let getPos = () => null;
  let lastStop = 0;
  let saveTimer = 0;
  let dirty = false;

  function statusFor(sp, cfg) {
    if (sp.manual) return sp.manual;  // già confermata o scartata da te: resta così
    if (sp.best < cfg.pending) return null;
    const rare = typeof sp.geoscore === "number" && sp.geoscore < cfg.rareGeo;
    if (sp.best >= cfg.autoSave && sp.windows >= cfg.minWindows && !rare) return "confirmed";
    return "pending";
  }

  function applyPosition() {
    const p = getPos();
    if (!session || !p) return;
    // La posizione più precisa vista durante la sessione
    if (session.lat == null || (p.accuracy != null && (session.accuracy == null || p.accuracy < session.accuracy))) {
      session.lat = p.lat; session.lon = p.lon; session.accuracy = p.accuracy ?? null;
      dirty = true;
    }
  }

  async function save() {
    if (!session || !dirty) return;
    dirty = false;
    applyPosition();
    const cfg = DiarioDB.settings();
    const start = new Date(session.start);
    const obs = [];
    for (const sp of species.values()) {
      const status = statusFor(sp, cfg);
      if (!status) continue;
      const alts = [...sp.alts.values()]
        .filter(a => a.sci !== sp.sci && !(species.get(a.sci) && statusFor(species.get(a.sci), cfg) === "confirmed"))
        .sort((a, b) => b.score - a.score)
        .slice(0, 3);
      obs.push({
        id: `${session.id}|${sp.sci}`,
        sessionId: session.id,
        day: DiarioDB.dayKey(start),
        time: sp.first,
        sci: sp.sci, name: sp.name, en: sp.en,
        best: sp.best, windows: sp.windows,
        geoscore: sp.geoscore ?? null,
        credit: sp.credit,
        status, alts,
        lat: session.lat ?? null, lon: session.lon ?? null,
      });
    }
    try {
      // Quello che hai già confermato o scartato tu nel diario non viene toccato
      const existing = new Map((await DiarioDB.sessionObservations(session.id)).map(o => [o.id, o]));
      obs.forEach(o => {
        const e = existing.get(o.id);
        if (e?.manual) { o.status = e.status; o.manual = true; o.sci = e.sci; o.name = e.name; o.en = e.en; o.chosenFrom = e.chosenFrom; }
      });
      await DiarioDB.putSession({ ...session });
      await DiarioDB.putObservations(obs);
    } catch (e) {
      console.error("Diario: salvataggio non riuscito", e);
      dirty = true;
    }
    renderBanner(obs);
  }

  function scheduleSave() {
    dirty = true;
    if (saveTimer) return;
    saveTimer = setTimeout(() => { saveTimer = 0; save(); }, SAVE_EVERY_MS);
  }

  async function start(getPosition) {
    if (typeof getPosition === "function") getPos = getPosition;
    const now = Date.now();
    if (session && now - lastStop < RESUME_MS) {
      session.end = null;   // stessa uscita: si continua
      return;
    }
    session = { id: DiarioDB.uid(), start: new Date(now).toISOString(), end: null, lat: null, lon: null, accuracy: null };
    species = new Map();
    dirty = true;
    // Se il filtro geografico è spento, la posizione la chiediamo noi, una volta
    if (!getPos() && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(pos => {
        const own = { lat: pos.coords.latitude, lon: pos.coords.longitude, accuracy: pos.coords.accuracy };
        const outer = getPos;
        getPos = () => outer() || own;
        scheduleSave();
      }, () => {}, { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
    }
    renderBanner([]);
    await save();
  }

  function onWindow(detections, candidates) {
    if (!session) return;
    const cfg = DiarioDB.settings();
    const nowIso = new Date().toISOString();
    const animals = detections.filter(d => !d.isSound && d.scientificName);
    for (const d of animals) {
      if (d.confidence < cfg.pending) continue;
      let sp = species.get(d.scientificName);
      if (!sp) {
        sp = { sci: d.scientificName, name: cap(d.commonNameI18n || d.commonName), en: d.commonName,
               best: 0, windows: 0, first: nowIso, geoscore: d.geoscore, credit: d.photoCredit || null, alts: new Map(), manual: null };
        species.set(sp.sci, sp);
      }
      sp.best = Math.max(sp.best, d.confidence);
      sp.windows += 1;
      if (typeof d.geoscore === "number") sp.geoscore = d.geoscore;
      // Le altre candidate delle finestre in cui lei è la prima: le specie che si
      // potrebbero confondere con lei (non quelle che cantano insieme a lei)
      const top = candidates.find(c => !c.isSound);
      if (!top || top.scientificName !== sp.sci) continue;
      for (const c of candidates) {
        if (c.scientificName === sp.sci || c.isSound) continue;
        const prev = sp.alts.get(c.scientificName);
        if (!prev || c.confidence > prev.score) {
          sp.alts.set(c.scientificName, { sci: c.scientificName, name: cap(c.commonNameI18n || c.commonName), score: c.confidence });
        }
      }
    }
    scheduleSave();
  }

  async function stop() {
    if (!session) return;
    lastStop = Date.now();
    session.end = new Date(lastStop).toISOString();
    clearTimeout(saveTimer); saveTimer = 0;
    dirty = true;
    await save();
    const saved = session;
    // Una sessione senza nessuna specie non entra nel diario
    setTimeout(async () => {
      if (session !== saved || session.end == null) return;   // ripresa nel frattempo
      const has = [...species.values()].some(sp => statusFor(sp, DiarioDB.settings()));
      if (!has) await DiarioDB.deleteSession(saved.id).catch(() => {});
    }, RESUME_MS + 1000);
  }

  /* ---------------- riquadro sulla pagina di ascolto ---------------- */

  function renderBanner(obs) {
    const el = document.getElementById("diarioBanner");
    if (!el) return;
    const ok = obs.filter(o => o.status === "confirmed").length;
    const pend = obs.filter(o => o.status === "pending").length;
    el.classList.remove("d-none");
    el.innerHTML = `<i class="bi bi-journal-bookmark me-1" aria-hidden="true"></i>`
      + `Diario: <strong>${ok}</strong> ${ok === 1 ? "specie salvata" : "specie salvate"}`
      + (pend ? ` · <a href="${(window.PATH_PREFIX || "/")}diario/#da-confermare">${pend} da confermare</a>` : "");
  }

  window.Diario = { start, stop, onWindow };
})();
