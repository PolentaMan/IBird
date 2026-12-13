/**
 * AviSound – registrazione automatica delle specie durante l'ascolto.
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
  let placeAsked = false;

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
        best: Math.round(sp.best * 1000) / 1000, windows: sp.windows,
        geoscore: sp.geoscore == null ? null : Math.round(sp.geoscore * 1000) / 1000,
        credit: sp.credit,
        status, alts: status === "confirmed" ? [] : alts.map(a => ({ ...a, score: Math.round(a.score * 1000) / 1000 })),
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
      await saveClips(obs, cfg);
    } catch (e) {
      console.error("Diario: salvataggio non riuscito", e);
      dirty = true;
    }
    renderBanner(obs);
    renderHistory(obs);
    // Il nome del posto, una volta per uscita (serve la rete; se manca, lo cerca il diario dopo)
    if (session.lat != null && !session.place && !placeAsked && window.DiarioInfo) {
      placeAsked = true;
      const s = session;
      DiarioInfo.placeName(s.lat, s.lon).then(pl => {
        if (!pl) { placeAsked = false; return; }
        s.place = pl.label;
        if (session === s) renderPlace();
        DiarioDB.putSession({ ...s }).catch(() => {});
      });
    }
  }

  /** Le registrazioni da tenere: solo quelle incerte, o di tutte le specie (impostazione). */
  async function saveClips(obs, cfg) {
    if (!cfg.research || (cfg.clips !== "uncertain" && cfg.clips !== "all")) return;
    const version = (document.getElementById("appVersionText")?.textContent || "").replace(/^\S+\s*/, "");
    for (const o of obs) {
      const sp = species.get(o.sci) || [...species.values()].find(x => `${session.id}|${x.sci}` === o.id);
      if (!sp?.clip || !sp.clipDirty) continue;
      if (cfg.clips === "uncertain" && o.status !== "pending") continue;
      const c = sp.clip;
      const pcm = DiarioClips.toInt16(c.samples);
      await DiarioDB.putClip({
        id: o.id, sessionId: session.id, sci: sp.sci, name: sp.name, score: Math.round(c.score * 1000) / 1000,
        candidates: c.candidates, geoscore: sp.geoscore ?? null, recordedAt: c.recordedAt, sampleRate: c.sampleRate,
        samples: pcm, settings: c.settings, appVersion: version, size: pcm.byteLength,
      });
      sp.clipDirty = false;
    }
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
    session = { id: DiarioDB.uid(), start: new Date(now).toISOString(), end: null, lat: null, lon: null, accuracy: null, place: null };
    species = new Map();
    placeAsked = false;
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
    renderHistory([]);
    askClipsOnce();
    await save();
  }

  function onWindow(detections, candidates, clip) {
    if (!session) return;
    const keepClips = DiarioDB.research() ? DiarioDB.settings().clips : "none";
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
      // Registrazione: la finestra in cui la specie ha il punteggio più alto finora
      if (clip && (keepClips === "uncertain" || keepClips === "all") && d.confidence > (sp.clip?.score ?? 0)) {
        sp.clip = {
          samples: clip.samples, sampleRate: clip.sampleRate, score: d.confidence, recordedAt: nowIso,
          candidates: candidates.filter(c => !c.isSound).slice(0, 5).map(c => ({ sci: c.scientificName, name: cap(c.commonNameI18n || c.commonName), score: Math.round(c.confidence * 1000) / 1000 })),
          settings: typeof currentAudioSettings === "function" ? currentAudioSettings() : null,
        };
        sp.clipDirty = true;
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

  /** La prima volta: chiede se tenere pochi secondi dei versi incerti. */
  function askClipsOnce() {
    const el = document.getElementById("clipsPrompt");
    if (!el || !DiarioDB.research() || DiarioDB.settings().clips != null) return;
    el.classList.remove("d-none");
    el.innerHTML = `<div class="fw-semibold mb-1"><i class="bi bi-mic me-1"></i>Tenere i versi incerti?</div>
      <div class="small mb-2">Quando l'app non è sicura, può tenere <strong>pochi secondi</strong> di quel verso: li riascolti prima di confermare e, se vuoi, li salvi o li esporti per la ricerca. Restano solo sul telefono finché non decidi tu. Lo puoi cambiare nel Diario.</div>
      <div class="d-flex gap-2"><button class="btn btn-sm btn-success" data-c="uncertain">Sì, tienili</button><button class="btn btn-sm btn-outline-secondary" data-c="none">No</button></div>`;
    el.querySelectorAll("button").forEach(b => b.onclick = () => {
      DiarioDB.saveSettings({ ...DiarioDB.settings(), clips: b.dataset.c });
      el.classList.add("d-none");
    });
  }

  /* ---------------- cronologia dell'uscita (pagina di ascolto) ---------------- */

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const hhmm = new Intl.DateTimeFormat("it-IT", { hour: "2-digit", minute: "2-digit" });

  function renderPlace() {
    const el = document.getElementById("storiaPlace");
    if (!el || !session) return;
    el.innerHTML = session.place ? `<i class="bi bi-geo-alt me-1"></i>${esc(session.place)}` : "";
  }

  function renderHistory(obs) {
    const box = document.getElementById("storia");
    const list = document.getElementById("storiaList");
    if (!box || !list) return;
    const items = obs.filter(o => o.status !== "rejected").sort((a, b) => (b.time || "").localeCompare(a.time || ""));
    box.classList.toggle("d-none", !items.length);
    const prefix = window.PATH_PREFIX || "/";
    list.innerHTML = items.map(o => `
      <a class="storia-item" href="${prefix}specie/?sci=${encodeURIComponent(o.sci)}">
        <span class="storia-time">${o.time ? hhmm.format(new Date(o.time)) : ""}</span>
        <img src="https://birdnet.cornell.edu/taxonomy/api/image/${encodeURIComponent(o.sci)}?size=medium" alt="" loading="lazy" onerror="this.onerror=null;this.src='${prefix}img/dummy.webp'">
        <span class="flex-grow-1" style="min-width:0">
          <span class="d-block fw-semibold text-truncate">${esc(o.name)}</span>
          ${o.status === "pending" ? `<span class="storia-pend">da confermare</span>` : `<span class="small text-muted fst-italic">${esc(o.sci)}</span>`}
        </span>
        <span class="small text-muted">${Math.round(o.best * 100)}%</span>
      </a>`).join("");
    renderPlace();
  }

  window.Diario = { start, stop, onWindow };
})();
