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
 *
 * L'uscita aperta sopravvive al cambio di pagina e alla ricarica: in localStorage
 * (OPEN_KEY) resta un puntatore { id, stato, ultimaAttivita, fermataAlle, motivo }.
 *   - stato "ascolto": in corso; ultimaAttivita si aggiorna a ogni salvataggio. Se la pagina
 *     viene chiusa senza stop, vale come interruzione all'ultima attività.
 *   - stato "fermata": motivo "utente" (tasto Ferma) o "interrotta" (pagina in secondo
 *     piano o chiusa, microfono perso).
 * Entro RESUME_MS dalla fine l'uscita si riprende (sessione e specie riletti da IndexedDB);
 * dopo è conclusa e il prossimo avvio ne apre una nuova. Il microfono riparte solo con un
 * tocco (Diario.interruption() dice alla pagina Ascolta cosa mostrare).
 */
(() => {
  const RESUME_MS = 2 * 60 * 1000;
  const SAVE_EVERY_MS = 5000;
  const OPEN_KEY = "diario_uscita_aperta";
  const NOTICE_MAX_MS = 12 * 3600 * 1000;   // un'interruzione più vecchia non viene più segnalata
  let clock = () => Date.now();             // sostituibile nei test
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

  /* ---------------- uscita aperta (persistente) ---------------- */

  function readOpen() {
    try {
      const v = JSON.parse(localStorage.getItem(OPEN_KEY) || "null");
      return v && typeof v.id === "string" ? v : null;
    } catch { return null; }
  }
  function writeOpen(v) {
    try { if (v) localStorage.setItem(OPEN_KEY, JSON.stringify(v)); else localStorage.removeItem(OPEN_KEY); }
    catch { /* storage non disponibile: resta solo la sessione in memoria */ }
  }
  function markListening() {
    if (session) writeOpen({ id: session.id, stato: "ascolto", ultimaAttivita: clock() });
  }

  /** L'ultima uscita registrata: null, oppure { id, endedAt, motivo, resumable }. */
  function lastExit(t = clock()) {
    const p = readOpen();
    if (!p) return null;
    const endedAt = Number(p.stato === "fermata" ? p.fermataAlle : p.ultimaAttivita) || 0;
    const motivo = p.stato === "fermata" ? (p.motivo === "interrotta" ? "interrotta" : "utente") : "interrotta";
    return { id: p.id, endedAt, motivo, resumable: t - endedAt >= 0 && t - endedAt < RESUME_MS };
  }

  /** Riprende un'uscita salvata: la sessione e le specie già trovate, da IndexedDB. */
  async function resumeFrom(id) {
    const s = await DiarioDB.session(id);
    if (!s) return false;
    const list = await DiarioDB.sessionObservations(id);
    session = { ...s, end: null };
    species = new Map();
    for (const o of list) {
      // La chiave è la specie proposta dal modello (parte finale dell'id), anche se poi l'hai corretta
      const sci = o.id.startsWith(`${id}|`) ? o.id.slice(id.length + 1) : o.sci;
      species.set(sci, {
        sci, name: o.name, en: o.en, best: o.best || 0, windows: o.windows || 0, first: o.time || s.start,
        geoscore: o.geoscore, credit: o.credit || null, manual: null,
        alts: new Map((o.alts || []).map(a => [a.sci, { ...a }])),
      });
    }
    placeAsked = !!session.place;
    return true;
  }

  /** Un'uscita conclusa senza nessuna specie non entra nel diario (come il timer di stop()). */
  async function closeOld(id) {
    try {
      const obs = await DiarioDB.sessionObservations(id);
      if (!obs.length && await DiarioDB.session(id)) await DiarioDB.deleteSession(id);
    } catch { /* resta: non è visibile nel diario senza specie */ }
  }

  /** Se il filtro geografico è spento, la posizione la chiediamo noi, una volta. */
  function askPositionOnce() {
    if (getPos() || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(pos => {
      const own = { lat: pos.coords.latitude, lon: pos.coords.longitude, accuracy: pos.coords.accuracy };
      const outer = getPos;
      getPos = () => outer() || own;
      scheduleSave();
    }, () => {}, { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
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
    if (session.end == null) markListening();   // l'ultima attività, per riconoscere una chiusura improvvisa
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
    const now = clock();
    hideInterruption();
    if (session && session.end == null) { markListening(); return; }   // già in corso: nessuna uscita nuova
    if (session && session.end != null && now - lastStop < RESUME_MS) {
      session.end = null;   // stessa uscita, stessa pagina: si continua
      markListening();
      return;
    }
    // Dopo un cambio di pagina o una ricarica: l'uscita salvata, se è finita da poco
    const prev = lastExit(now);
    if (prev && (!session || session.id !== prev.id)) {
      if (prev.resumable && await resumeFrom(prev.id).catch(() => false)) {
        markListening();
        if (session.lat == null) askPositionOnce();
        dirty = true;
        renderHistory([]);
        await save();
        return;
      }
      await closeOld(prev.id);
    }
    session = { id: DiarioDB.uid(), start: new Date(now).toISOString(), end: null, lat: null, lon: null, accuracy: null, place: null };
    species = new Map();
    placeAsked = false;
    dirty = true;
    askPositionOnce();
    markListening();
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

  /** motivo: "utente" (tasto Ferma, cambio di impostazioni) o "interrotta" (pagina nascosta o chiusa, microfono perso). */
  async function stop(motivo = "utente") {
    if (!session) return;
    if (session.end != null) {
      // Già fermata: un secondo stop non sposta l'ora, ma può dire che era un'interruzione
      const p = readOpen();
      if (motivo === "interrotta" && p?.id === session.id && p.stato === "fermata") writeOpen({ ...p, motivo });
      return;
    }
    lastStop = clock();
    // Subito, prima di ogni attesa: la pagina può chiudersi in questo istante
    writeOpen({ id: session.id, stato: "fermata", fermataAlle: lastStop, ultimaAttivita: lastStop, motivo: motivo === "interrotta" ? "interrotta" : "utente" });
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

  /* ---------------- avviso di interruzione (pagina di ascolto) ---------------- */

  /** Cosa mostrare tornando alla pagina: null, o { at (ms), resumable }. Solo per le interruzioni. */
  function interruption() {
    if (session && session.end == null) return null;   // si sta ascoltando
    const e = lastExit();
    if (!e || e.motivo !== "interrotta" || clock() - e.endedAt > NOTICE_MAX_MS) return null;
    return { at: e.endedAt, resumable: e.resumable };
  }

  /** Chiude l'avviso senza riprendere: l'uscita resta riprendibile con Avvia entro i 2 minuti. */
  function dismissInterruption() {
    const p = readOpen();
    if (p) writeOpen({ ...p, stato: "fermata", fermataAlle: Number(p.stato === "fermata" ? p.fermataAlle : p.ultimaAttivita) || clock(), motivo: "utente" });
    hideInterruption();
  }

  let noticeTimer = 0;
  function hideInterruption() {
    clearInterval(noticeTimer); noticeTimer = 0;
    if (typeof document === "undefined") return;
    document.getElementById("interruptBanner")?.classList.add("d-none");
  }

  /**
   * Mostra (o aggiorna) l'avviso nella pagina Ascolta. onResume parte solo dal tocco sul
   * pulsante: è lì che il browser concede di nuovo il microfono. ready: modelli pronti.
   */
  function showInterruption({ onResume, ready = true } = {}) {
    if (typeof document === "undefined") return;
    const el = document.getElementById("interruptBanner");
    if (!el) return;
    const info = interruption();
    if (!info) { hideInterruption(); return; }
    const when = hhmm.format(new Date(info.at));
    el.innerHTML = `<div class="d-flex align-items-start gap-2">
        <i class="bi bi-pause-circle fs-5" aria-hidden="true"></i>
        <div class="flex-grow-1">
          <div class="fw-semibold">Ascolto interrotto alle ${when}</div>
          <div class="small">${info.resumable
            ? "Lo schermo si è spento, hai cambiato app o pagina, o il microfono si è fermato. Puoi riprendere la stessa uscita."
            : "Sono passati più di 2 minuti: quell'uscita è conclusa ed è salvata nel diario."}</div>
          <button type="button" class="btn btn-sm btn-success mt-2" id="interruptResume"${ready ? "" : " disabled"}>
            <i class="bi bi-mic me-1" aria-hidden="true"></i>${info.resumable ? "Riprendi l'uscita" : "Avvia nuova uscita"}</button>
          ${ready ? "" : `<span class="small text-muted ms-2">Caricamento dei modelli…</span>`}
        </div>
        <button type="button" class="btn-close" id="interruptClose" aria-label="Chiudi"></button>
      </div>`;
    el.classList.remove("d-none");
    el.querySelector("#interruptResume").onclick = () => onResume?.();
    el.querySelector("#interruptClose").onclick = dismissInterruption;
    // Il testo cambia da "Riprendi" a "nuova uscita" allo scadere dei 2 minuti
    clearInterval(noticeTimer);
    if (info.resumable) noticeTimer = setInterval(() => showInterruption({ onResume, ready }), 15000);
  }

  window.Diario = {
    start, stop, onWindow, interruption, showInterruption, dismissInterruption,
    _test: { setClock: (fn) => { clock = fn; }, lastExit, RESUME_MS, OPEN_KEY },
  };
})();
