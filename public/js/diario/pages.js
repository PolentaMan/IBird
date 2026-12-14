/**
 * AviSound – pagine "Diario" (calendario, da confermare, specie, backup)
 * e "Scheda specie" (descrizione Wikipedia, mappa dei miei punti, mappa mondiale GBIF).
 * Classic script: window.DiarioPages.
 */
(() => {
  const PREFIX = window.PATH_PREFIX || "/";
  const cap = (s) => (s ? String(s).charAt(0).toLocaleUpperCase("it-IT") + String(s).slice(1) : s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const pct = (v) => `${Math.round(v * 100)}%`;
  const fmtDay = new Intl.DateTimeFormat("it-IT", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const fmtShort = new Intl.DateTimeFormat("it-IT", { day: "numeric", month: "short", year: "numeric" });
  const fmtTime = new Intl.DateTimeFormat("it-IT", { hour: "2-digit", minute: "2-digit" });
  const fmtMonth = new Intl.DateTimeFormat("it-IT", { month: "long", year: "numeric" });
  const fmtShortDay = new Intl.DateTimeFormat("it-IT", { weekday: "long", day: "numeric", month: "long" });
  const dayDate = (key) => { const [y, m, d] = key.split("-").map(Number); return new Date(y, m - 1, d); };
  const photo = (sci) => `https://birdnet.cornell.edu/taxonomy/api/image/${encodeURIComponent(sci)}?size=medium`;
  const PLACEHOLDER = `${PREFIX}img/dummy.webp`;
  const speciesUrl = (sci) => `${PREFIX}specie/?sci=${encodeURIComponent(sci)}`;
  const coords = (lat, lon) => (lat == null ? "posizione non disponibile" : `${lat.toFixed(4)}, ${lon.toFixed(4)}`);
  /** Il posto: nome del paese (se già trovato) e, a lato, le coordinate. */
  const placeHtml = (s) => {
    if (!s || s.lat == null) return `<span class="text-muted">posizione non disponibile</span>`;
    return `<span class="place-name" data-session="${esc(s.id)}">${s.place ? esc(s.place) : ""}</span> <span class="place-coords">${coords(s.lat, s.lon)}</span>`;
  };
  /** Cerca il nome del paese per le uscite che non l'hanno ancora, e lo salva. */
  async function fillPlaces(sessions) {
    for (const s of sessions) {
      if (s.lat == null || s.place) continue;
      const pl = await DiarioInfo.placeName(s.lat, s.lon);
      if (!pl) continue;
      s.place = pl.label;
      DiarioDB.putSession(s).catch(() => {});
      document.querySelectorAll(`.place-name[data-session="${CSS.escape(s.id)}"]`).forEach(el => { el.textContent = s.place; });
    }
  }

  /* ================================================================== */
  /* Diario                                                              */
  /* ================================================================== */

  let month = new Date(); month.setDate(1);
  let selectedDay = null;
  let data = { sessions: [], obs: [] };

  async function load() {
    const [sessions, obs] = await Promise.all([DiarioDB.allSessions(), DiarioDB.allObservations()]);
    data = { sessions, obs };
  }

  async function diary() {
    await load();
    // Si apre su oggi; il calendario del mese è chiuso e serve per andare indietro
    selectDay(DiarioDB.dayKey(new Date()));
    document.getElementById("calPrev").onclick = () => { month.setMonth(month.getMonth() - 1); renderCalendar(); };
    document.getElementById("calNext").onclick = () => { month.setMonth(month.getMonth() + 1); renderCalendar(); };
    document.getElementById("calToggle").onclick = () => toggleCalendar();
    document.getElementById("dayToday").onclick = () => { selectDay(DiarioDB.dayKey(new Date())); renderCalendar(); };
    document.getElementById("dayPrev").onclick = () => stepDay(-1);
    document.getElementById("dayNext").onclick = () => stepDay(1);
    document.getElementById("speciesFilter").oninput = renderSpecies;
    initTabs();
    renderAll();
    initSettings();
    document.getElementById("clipsZip").onclick = exportClipsZip;
    initBackup();
    if (location.hash === "#da-confermare") document.getElementById("da-confermare").scrollIntoView();
  }

  function renderAll() {
    renderPending();
    renderCalendar();
    renderSpecies();
    renderClips();
  }

  /* ---------------- registrazioni ---------------- */

  const urls = [];
  function audioUrl(blob) { const u = URL.createObjectURL(blob); urls.push(u); return u; }
  function freeUrls() { while (urls.length) URL.revokeObjectURL(urls.pop()); }

  async function attachPendingAudio(box) {
    if (!DiarioDB.research()) return;
    for (const el of box.querySelectorAll(".pending-audio")) {
      const c = await DiarioDB.clip(el.dataset.clip).catch(() => null);
      if (!c) continue;
      const o = data.obs.find(x => x.id === c.id);
      const { wav } = DiarioClips.buildWav(c, o, data.sessions.find(s => s.id === c.sessionId));
      el.innerHTML = `<audio controls preload="none" src="${audioUrl(wav)}"></audio><div class="small text-muted">Riascolta il verso registrato (${(c.samples.length / c.sampleRate).toFixed(0)} s) prima di decidere.</div>`;
    }
  }

  async function renderClips() {
    const list = document.getElementById("clipsList");
    if (!list) return;
    freeUrls();
    const clips = (await DiarioDB.allClips()).sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
    const sess = new Map(data.sessions.map(s => [s.id, s]));
    document.getElementById("clipsCount").textContent = clips.length || "";
    const total = clips.reduce((n, c) => n + (c.size || 0), 0);
    document.getElementById("clipsInfo").textContent = clips.length
      ? `${clips.length} ${clips.length === 1 ? "registrazione" : "registrazioni"}, ${(total / 1048576).toFixed(1)} MB sul telefono.`
      : "";
    document.getElementById("clipsZip").disabled = !clips.length;
    if (!clips.length) {
      const mode = DiarioDB.settings().clips;
      list.innerHTML = `<p class="small text-muted mb-0">${mode === "uncertain" || mode === "all" ? "Nessuna registrazione ancora: arriveranno con le prossime uscite." : "Le registrazioni sono spente: attivale in Impostazioni e backup."}</p>`;
      return;
    }
    const label = { pending: "da confermare", confirmed: "confermata", rejected: "scartata" };
    list.innerHTML = clips.map(c => {
      const o = data.obs.find(x => x.id === c.id);
      const s = sess.get(c.sessionId);
      const status = o?.status || "pending";
      const name = status === "confirmed" ? o.name : c.name;
      const d = new Date(c.recordedAt);
      return `<div class="clip-item" data-id="${esc(c.id)}">
        <div class="d-flex justify-content-between align-items-start gap-2">
          <div style="min-width:0">
            <div class="fw-semibold text-truncate">${esc(name)}</div>
            <div class="small text-muted"><span class="clip-status ${status}">${label[status]}</span> ${fmtShort.format(d)}, ${fmtTime.format(d)} · ${pct(c.score)}${s?.place ? ` · ${esc(s.place)}` : ""}</div>
            ${o?.chosenFrom ? `<div class="small text-muted">proposta: ${esc(c.name)}</div>` : ""}
          </div>
          <div class="d-flex gap-1 flex-shrink-0">
            <button class="btn btn-sm btn-outline-primary" data-c="play" aria-label="Ascolta"><i class="bi bi-play-fill"></i></button>
            <button class="btn btn-sm btn-outline-primary" data-c="share" aria-label="Condividi"><i class="bi bi-share"></i></button>
            <button class="btn btn-sm btn-outline-danger" data-c="del" aria-label="Elimina"><i class="bi bi-trash"></i></button>
          </div>
        </div>
        <div class="clip-player"></div>
      </div>`;
    }).join("");
    list.querySelectorAll("button[data-c]").forEach(btn => btn.onclick = async () => {
      const item = btn.closest("[data-id]"), id = item.dataset.id;
      const c = clips.find(x => x.id === id);
      const o = data.obs.find(x => x.id === id);
      const built = DiarioClips.buildWav(c, o, sess.get(c.sessionId));
      if (btn.dataset.c === "play") {
        const box = item.querySelector(".clip-player");
        if (!box.firstChild) box.innerHTML = `<audio controls autoplay src="${audioUrl(built.wav)}"></audio>`;
      } else if (btn.dataset.c === "share") {
        const m = built.meta;
        const where = m.location ? `${m.location.place ? m.location.place + " " : ""}(${m.location.lat.toFixed(5)}, ${m.location.lon.toFixed(5)})` : "luogo non disponibile";
        const what = m.final ? `${m.final.name} (${m.final.sci})` : `${m.predicted.name}? (${m.predicted.sci}, da confermare)`;
        await DiarioClips.share(built.wav, built.name, `${what} – ${m.recordedAtLocal} – ${where}. Registrato con AviSound, identificazione BirdNET+ V3.0 ${pct(m.predicted.score)}.`);
      } else if (btn.dataset.c === "del") {
        if (!confirm("Eliminare questa registrazione? La specie resta nel diario.")) return;
        await DiarioDB.deleteClip(id);
        renderClips();
      }
    });
  }

  async function exportClipsZip() {
    const btn = document.getElementById("clipsZip");
    btn.disabled = true; const old = btn.innerHTML; btn.innerHTML = "Preparo lo ZIP…";
    try {
      const clips = await DiarioDB.allClips();
      const sess = new Map(data.sessions.map(s => [s.id, s]));
      const files = [], rows = [DiarioClips.CSV_COLS.join(",")], metas = [];
      const used = new Set();
      for (const c of clips) {
        const built = DiarioClips.buildWav(c, data.obs.find(x => x.id === c.id), sess.get(c.sessionId));
        let name = built.name, k = 2;
        while (used.has(name)) name = built.name.replace(/\.wav$/, `_${k++}.wav`);
        used.add(name);
        files.push({ name: `audio/${name}`, data: built.wav });
        rows.push(DiarioClips.csvRow(`audio/${name}`, built.meta));
        metas.push({ file: `audio/${name}`, ...built.meta });
      }
      files.push({ name: "metadata.csv", data: "\ufeff" + rows.join("\r\n") });
      files.push({ name: "metadata.json", data: JSON.stringify(metas, null, 1) });
      files.push({ name: "LEGGIMI.txt", data: "Registrazioni esportate da AviSound.\r\nAudio: WAV mono 16 bit, 32 kHz, dopo guadagno e filtro passa-alto dell'app; il primo secondo è contesto, l'analisi riguarda i 3 s successivi.\r\nIdentificazione: BirdNET+ V3.0 Global 10K (Cornell Lab of Ornithology e TU Chemnitz, Apache-2.0), con filtro geografico BirdNET+ Geomodel V4.0.\r\nstato_revisione: pending = non verificata; confirmed = confermata (automatica sopra soglia o dall'utente); rejected = scartata dall'utente.\r\nI metadati sono anche dentro ogni file WAV (chunk LIST/INFO, campo ICMT in JSON).\r\n" });
      const zip = await DiarioClips.makeZip(files);
      await DiarioClips.share(zip, `avisound-registrazioni-${DiarioDB.dayKey(new Date())}.zip`, "Registrazioni AviSound con metadati");
    } finally { btn.disabled = false; btn.innerHTML = old; }
  }

  /* ---------------- da confermare ---------------- */

  function renderPending() {
    const box = document.getElementById("pendingList");
    const sec = document.getElementById("da-confermare");
    const list = data.obs.filter(o => o.status === "pending").sort((a, b) => (b.time || "").localeCompare(a.time || ""));
    sec.classList.toggle("d-none", !list.length);
    box.innerHTML = list.map(o => `
      <div class="card border-0 shadow-sm pending-card" data-id="${esc(o.id)}">
        <div class="card-body p-3">
          <div class="d-flex gap-3">
            <img class="pending-photo" src="${photo(o.sci)}" alt="" loading="lazy" onerror="this.onerror=null;this.src='${PLACEHOLDER}'">
            <div style="min-width:0" class="flex-grow-1">
              <div class="d-flex justify-content-between align-items-start">
                <div class="fw-bold text-truncate">${esc(o.name)}?</div>
                <span class="badge bg-warning-subtle text-warning-emphasis ms-2">${pct(o.best)}</span>
              </div>
              <div class="fst-italic small text-muted">${esc(o.sci)}</div>
              <div class="small text-muted">${fmtShort.format(dayDate(o.day))}${o.time ? `, ${fmtTime.format(new Date(o.time))}` : ""}</div>
            </div>
          </div>
          <div class="pending-audio" data-clip="${esc(o.id)}"></div>
          ${o.alts?.length ? `<div class="small text-muted mt-2 mb-1">Specie simili:</div>
          <div class="d-flex flex-wrap gap-1">${o.alts.map(a => `
            <button class="btn btn-sm btn-outline-secondary alt-btn" data-act="alt" data-sci="${esc(a.sci)}" data-name="${esc(a.name)}">${esc(a.name)} <span class="opacity-75">${pct(a.score)}</span></button>`).join("")}
          </div>` : ""}
          <div class="d-flex gap-2 mt-3">
            <button class="btn btn-sm btn-success flex-grow-1" data-act="ok"><i class="bi bi-check-lg me-1"></i>Sì, è ${esc(o.name)}</button>
            <button class="btn btn-sm btn-outline-danger" data-act="no"><i class="bi bi-x-lg me-1"></i>Scarta</button>
          </div>
        </div>
      </div>`).join("");
    attachPendingAudio(box);
    box.querySelectorAll("button[data-act]").forEach(btn => btn.onclick = async () => {
      const id = btn.closest("[data-id]").dataset.id;
      const o = data.obs.find(x => x.id === id);
      let patch;
      if (btn.dataset.act === "ok") patch = { status: "confirmed", manual: true, alts: [] };
      else if (btn.dataset.act === "no") patch = { status: "rejected", manual: true };
      else patch = { status: "confirmed", manual: true, alts: [], chosenFrom: o.sci, sci: btn.dataset.sci, name: btn.dataset.name, en: null, credit: null };
      await DiarioDB.updateObservation(id, patch);
      Object.assign(o, patch);
      renderAll();
    });
  }

  /* ---------------- calendario ---------------- */

  /* ---------------- giorno ---------------- */

  /** I giorni con almeno una specie confermata, in ordine. */
  function daysWithSpecies() {
    return [...new Set(data.obs.filter(o => o.status === "confirmed").map(o => o.day))].sort();
  }

  function selectDay(key) {
    selectedDay = key;
    const d = dayDate(key);
    month = new Date(d.getFullYear(), d.getMonth(), 1);
  }

  /** Frecce: al giorno con uscite prima o dopo; dopo oggi non si va. */
  function stepDay(dir) {
    const today = DiarioDB.dayKey(new Date());
    const days = daysWithSpecies();
    const target = dir < 0
      ? days.filter(k => k < selectedDay).pop()
      : (days.find(k => k > selectedDay && k <= today) || (selectedDay < today ? today : null));
    if (!target) return;
    selectDay(target);
    renderCalendar();
  }

  function toggleCalendar(open) {
    const box = document.getElementById("calBox"), btn = document.getElementById("calToggle");
    const show = open ?? box.classList.contains("d-none");
    box.classList.toggle("d-none", !show);
    btn.classList.toggle("active", show);
    btn.setAttribute("aria-expanded", String(show));
    btn.setAttribute("aria-label", show ? "Chiudi il calendario" : "Apri il calendario");
  }

  /** "1 h 20 min", "35 min", "meno di 1 min". */
  function fmtDuration(ms) {
    const min = Math.round(ms / 60000);
    if (min < 1) return "meno di 1 min";
    const h = Math.floor(min / 60), m = min % 60;
    return h ? `${h} h${m ? ` ${m} min` : ""}` : `${m} min`;
  }

  /** Oggi ancora niente: la frase scelta da te. */
  function emptyToday() {
    return esc("🦉 Silenzio di tomba… anche i gufi stanno dormendo. Avvia l'ascolto e svegliali tu! 🎧");
  }

  function renderDayNav() {
    const today = DiarioDB.dayKey(new Date());
    const days = daysWithSpecies();
    const yesterday = DiarioDB.dayKey(new Date(Date.now() - 864e5));
    const d = dayDate(selectedDay);
    const text = (d.getFullYear() === new Date().getFullYear() ? fmtShortDay : fmtDay).format(d);
    const label = selectedDay === today ? `Oggi, ${text}` : selectedDay === yesterday ? `Ieri, ${text}` : text.charAt(0).toUpperCase() + text.slice(1);
    document.getElementById("dayTitle").textContent = label;
    document.getElementById("dayToday").classList.toggle("d-none", selectedDay === today);
    document.getElementById("dayPrev").disabled = !days.some(k => k < selectedDay);
    document.getElementById("dayNext").disabled = selectedDay >= today;
  }

  function renderCalendar() {
    document.getElementById("calTitle").textContent = fmtMonth.format(month);
    const grid = document.getElementById("calGrid");
    const byDay = new Map();
    data.obs.filter(o => o.status === "confirmed").forEach(o => {
      if (!byDay.has(o.day)) byDay.set(o.day, new Set());
      byDay.get(o.day).add(o.sci);
    });
    const first = new Date(month);
    const offset = (first.getDay() + 6) % 7;   // lunedì per primo
    const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    const today = DiarioDB.dayKey(new Date());
    let html = "";
    for (let i = 0; i < offset; i++) html += `<span></span>`;
    for (let d = 1; d <= days; d++) {
      const key = DiarioDB.dayKey(new Date(month.getFullYear(), month.getMonth(), d));
      const n = byDay.get(key)?.size || 0;
      const cls = ["cal-day", n ? "has" : "", key === today ? "today" : "", key === selectedDay ? "sel" : ""].join(" ");
      html += `<button class="${cls}" data-day="${key}" ${n ? "" : "disabled"} aria-label="${d}${n ? `, ${n} specie` : ""}">
        <span>${d}</span>${n ? `<small>${n}</small>` : ""}</button>`;
    }
    grid.innerHTML = html;
    grid.querySelectorAll(".cal-day.has").forEach(b => b.onclick = () => { selectDay(b.dataset.day); toggleCalendar(false); renderCalendar(); });
    renderDayNav();
    renderDay();
  }

  function renderDay() {
    const box = document.getElementById("dayDetail");
    if (!selectedDay) selectDay(DiarioDB.dayKey(new Date()));
    const sessions = data.sessions
      .filter(s => DiarioDB.dayKey(new Date(s.start)) === selectedDay)
      .sort((a, b) => a.start.localeCompare(b.start));
    // Una sola scheda per giorno: dal primo avvio all'ultimo stop, le pause non contano.
    // I dati restano salvati per singolo ascolto; qui sono solo mostrati insieme.
    const withSpecies = sessions.filter(s => data.obs.some(o => o.sessionId === s.id && o.status === "confirmed"));
    let parts = "";
    if (withSpecies.length) {
      const ids = new Set(withSpecies.map(s => s.id));
      // Ogni specie una volta, con la percentuale migliore del giorno
      const bySci = new Map();
      for (const o of data.obs) {
        if (!ids.has(o.sessionId) || o.status !== "confirmed") continue;
        const had = bySci.get(o.sci);
        if (!had || (o.best || 0) > (had.best || 0)) bySci.set(o.sci, o);
      }
      const obs = [...bySci.values()].sort((a, b) => (b.best || 0) - (a.best || 0));
      const first = withSpecies[0].start;
      const running = withSpecies.some(x => !x.end);
      const lastEnd = withSpecies.map(x => x.end).filter(Boolean).sort().pop();
      const listened = withSpecies.reduce((t, x) => t + Math.max(0, new Date(x.end || Date.now()) - new Date(x.start)), 0);
      // Luoghi: uno per riga, senza ripetere lo stesso paese
      const seen = new Set();
      const places = withSpecies.filter(x => {
        const k = x.place || (x.lat == null ? "?" : `${x.lat.toFixed(2)},${x.lon.toFixed(2)}`);
        if (seen.has(k)) return false;
        seen.add(k); return true;
      });
      parts = `<div class="card border-0 shadow-sm mb-2"><div class="card-body p-3">
        <div class="d-flex justify-content-between align-items-start mb-2">
          <div>
            <div class="fw-semibold"><i class="bi bi-clock me-1"></i>Dalle ${fmtTime.format(new Date(first))} ${running ? "– in corso" : `alle ${fmtTime.format(new Date(lastEnd || first))}`}</div>
            <div class="small text-muted"><i class="bi bi-hourglass-split me-1"></i>Ascolto effettivo: ${fmtDuration(listened)}${withSpecies.length > 1 ? ` · ${withSpecies.length} ascolti` : ""}</div>
            <ul class="day-places small list-unstyled mb-0 mt-1">${places.map(x => `<li><i class="bi bi-geo-alt me-1"></i>${placeHtml(x)}</li>`).join("")}</ul>
          </div>
          <button class="btn btn-link btn-sm text-danger p-0" data-del-day aria-label="Elimina la giornata"><i class="bi bi-trash"></i></button>
        </div>
        <div class="small text-muted mb-1">${obs.length} ${obs.length === 1 ? "specie" : "specie"} del giorno</div>
        <div class="d-flex flex-wrap gap-1">${obs.map(o => `<a class="sp-chip" href="${speciesUrl(o.sci)}">${esc(o.name)} <span class="sp-chip-pct">${pct(o.best || 0)}</span></a>`).join("")}</div>
      </div></div>`;
    }
    const isToday = selectedDay === DiarioDB.dayKey(new Date());
    const last = daysWithSpecies().filter(k => k < selectedDay).pop();
    const empty = isToday
      ? `<div class="text-center text-muted py-3">
          <p class="mb-2">${emptyToday()}</p>
          ${last ? `<button type="button" class="btn btn-outline-success btn-sm" id="dayLast">Vai all'ultima uscita (${esc(fmtShortDay.format(dayDate(last)))})</button>` : ""}</div>`
      : `<p class="small text-muted">Nessuna specie confermata.</p>`;
    box.innerHTML = parts || empty;
    const lastBtn = box.querySelector("#dayLast");
    if (lastBtn) lastBtn.onclick = () => { selectDay(last); renderCalendar(); };
    fillPlaces(sessions);
    const delDay = box.querySelector("[data-del-day]");
    if (delDay) delDay.onclick = async () => {
      if (!confirm("Eliminare tutta la giornata e le sue specie dal diario?")) return;
      for (const x of sessions) await DiarioDB.deleteSession(x.id);
      await load();
      renderAll();
    };
  }

  /* ---------------- schede: calendario / specie avvistate ---------------- */

  let speciesSort = (() => { try { return localStorage.getItem("diario_species_sort") || "recenti"; } catch { return "recenti"; } })();

  function initTabs() {
    const pick = (tab) => {
      for (const [t, pane, btn] of [["calendario", "paneCalendario", "tabBtnCalendario"], ["specie", "paneSpecie", "tabBtnSpecie"]]) {
        document.getElementById(pane).classList.toggle("d-none", t !== tab);
        const b = document.getElementById(btn);
        b.classList.toggle("active", t === tab);
        b.setAttribute("aria-selected", String(t === tab));
      }
      try { localStorage.setItem("diario_tab", tab); } catch { /* niente */ }
    };
    document.querySelector(".diario-tabs").addEventListener("click", (e) => { const b = e.target.closest("[data-tab]"); if (b) pick(b.dataset.tab); });
    let start = "calendario";
    try { start = localStorage.getItem("diario_tab") || start; } catch { /* niente */ }
    if (location.hash === "#specie") start = "specie";
    if (location.hash === "#calendario") start = "calendario";
    pick(start);
    document.getElementById("speciesSort").addEventListener("click", (e) => {
      const b = e.target.closest("[data-sort]"); if (!b) return;
      speciesSort = b.dataset.sort;
      try { localStorage.setItem("diario_species_sort", speciesSort); } catch { /* niente */ }
      renderSpecies();
    });
  }

  /* ---------------- le mie specie ---------------- */

  function speciesSummary(obs) {
    const map = new Map();
    obs.filter(o => o.status === "confirmed").forEach(o => {
      let s = map.get(o.sci);
      if (!s) { s = { sci: o.sci, name: o.name, days: new Set(), first: o.day, last: o.day, best: 0 }; map.set(o.sci, s); }
      s.days.add(o.day);
      if (o.day < s.first) s.first = o.day;
      if (o.day > s.last) { s.last = o.day; s.name = o.name || s.name; }
      s.best = Math.max(s.best, o.best || 0);
    });
    return [...map.values()];
  }

  function renderSpecies() {
    const q = document.getElementById("speciesFilter").value.trim().toLowerCase();
    const byName = (a, b) => (a.name || a.sci).localeCompare(b.name || b.sci, "it");
    const order = {
      recenti: (a, b) => b.last.localeCompare(a.last) || byName(a, b),
      nome: byName,
      giorni: (a, b) => b.days.size - a.days.size || byName(a, b),
      prime: (a, b) => b.first.localeCompare(a.first) || byName(a, b),
    };
    const all = speciesSummary(data.obs).sort(order[speciesSort] || order.recenti);
    document.getElementById("speciesCount").textContent = all.length ? `${all.length} specie` : "";
    document.getElementById("tabSpeciesCount").textContent = all.length ? all.length : "";
    document.querySelectorAll("#speciesSort [data-sort]").forEach(b => b.classList.toggle("active", b.dataset.sort === speciesSort));
    const sub = (s) => speciesSort === "prime" ? `dal ${fmtShort.format(dayDate(s.first))}` : fmtShort.format(dayDate(s.last));
    const list = all.filter(s => !q || s.name.toLowerCase().includes(q) || s.sci.toLowerCase().includes(q));
    const box = document.getElementById("speciesList");
    if (!all.length) {
      box.innerHTML = `<p class="small text-muted text-center py-3">Ancora nessuna specie. Vai su <a href="${PREFIX}">Ascolta</a>, tocca Avvia e le specie riconosciute arriveranno qui da sole.</p>`;
      return;
    }
    box.innerHTML = list.map(s => `
      <a class="list-group-item list-group-item-action d-flex gap-3 align-items-center px-0" href="${speciesUrl(s.sci)}">
        <img class="list-photo" src="${photo(s.sci)}" alt="" loading="lazy" onerror="this.onerror=null;this.src='${PLACEHOLDER}'">
        <div class="flex-grow-1" style="min-width:0">
          <div class="fw-semibold text-truncate">${esc(s.name)}</div>
          <div class="small text-muted fst-italic text-truncate">${esc(s.sci)}</div>
        </div>
        <div class="text-end small text-muted flex-shrink-0">
          <div>${s.days.size} ${s.days.size === 1 ? "giorno" : "giorni"}</div>
          <div>${sub(s)}</div>
        </div>
      </a>`).join("") || `<p class="small text-muted py-2">Nessuna specie trovata.</p>`;
  }

  /* ---------------- impostazioni e backup ---------------- */

  const PRESETS = {
    sicura:  { autoSave: 0.80, pending: 0.50, text: "Salva da sola solo sopra l'80%. Tra 50% e 80% ti chiede conferma." },
    normale: { autoSave: 0.70, pending: 0.40, text: "Salva da sola sopra il 70%. Tra 40% e 70% ti chiede conferma." },
    tante:   { autoSave: 0.60, pending: 0.35, text: "Salva da sola sopra il 60%. Tra 35% e 60% ti chiede conferma: più specie, ma controllale." },
  };

  function initSettings() {
    const a = document.getElementById("autoSaveRange"), p = document.getElementById("pendingRange");
    const av = document.getElementById("autoSaveValue"), pv = document.getElementById("pendingValue");
    const text = document.getElementById("presetText");
    const buttons = document.querySelectorAll("#presetGroup .preset");
    const show = () => {
      const cfg = DiarioDB.settings();
      a.value = Math.round(cfg.autoSave * 100); p.value = Math.round(cfg.pending * 100);
      av.textContent = `${a.value}%`; pv.textContent = `${p.value}%`;
      const match = Object.entries(PRESETS).find(([, v]) => Math.abs(v.autoSave - cfg.autoSave) < 0.001 && Math.abs(v.pending - cfg.pending) < 0.001);
      buttons.forEach(btn => btn.classList.toggle("active", match?.[0] === btn.dataset.preset));
      text.textContent = match ? match[1].text : `Regolata a mano: salva da sola sopra il ${a.value}%, chiede conferma sopra il ${p.value}%.`;
    };
    const set = (autoSave, pending) => { DiarioDB.saveSettings({ ...DiarioDB.settings(), autoSave, pending }); show(); };
    buttons.forEach(btn => btn.onclick = () => { const v = PRESETS[btn.dataset.preset]; set(v.autoSave, v.pending); });
    const slide = (changed) => {
      let hi = +a.value, lo = +p.value;
      if (lo > hi - 5) { if (changed === a) lo = hi - 5; else hi = lo + 5; }
      set(hi / 100, lo / 100);
    };
    a.oninput = () => slide(a); p.oninput = () => slide(p);
    show();

    const CLIPS = {
      none: "Nessun audio viene tenuto: si salvano solo specie, data e luogo.",
      uncertain: "Tiene pochi secondi (circa 4) dei versi incerti, per riascoltarli prima di confermare e condividerli. Circa 250 KB l'uno.",
      all: "Tiene pochi secondi del verso migliore di ogni specie trovata, anche quelle sicure: utile per uno studio. Circa 250 KB per specie a uscita.",
    };
    const showClips = () => {
      const mode = DiarioDB.settings().clips || "none";
      document.querySelectorAll("#clipsGroup .preset").forEach(b => b.classList.toggle("active", b.dataset.clips === mode));
      document.getElementById("clipsText").textContent = CLIPS[mode];
    };
    document.querySelectorAll("#clipsGroup .preset").forEach(b => b.onclick = () => {
      DiarioDB.saveSettings({ ...DiarioDB.settings(), clips: b.dataset.clips });
      showClips(); renderClips();
    });
    showClips();

    const rt = document.getElementById("researchToggle");
    rt.checked = DiarioDB.research();
    rt.onchange = () => {
      DiarioDB.saveSettings({ ...DiarioDB.settings(), research: rt.checked, clips: rt.checked ? (DiarioDB.settings().clips || "uncertain") : DiarioDB.settings().clips });
      document.body.classList.toggle("research-on", rt.checked);
      showClips(); renderAll();
    };
  }

  async function showStorage() {
    const el = document.getElementById("storageInfo");
    if (!el) return;
    const all = await DiarioDB.exportAll();
    const kb = new Blob([JSON.stringify(all)]).size / 1024;
    const species = new Set(all.observations.filter(o => o.status === "confirmed").map(o => o.sci)).size;
    const days = new Set(all.observations.filter(o => o.status === "confirmed").map(o => o.day)).size;
    el.innerHTML = `<i class="bi bi-hdd me-1"></i>Il tuo diario: ${days} ${days === 1 ? "giorno" : "giorni"} di uscite, ${species} specie, occupa ${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB.`;
  }

  function download(name, text, type) {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const link = Object.assign(document.createElement("a"), { href: url, download: name });
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  function initBackup() {
    const msg = document.getElementById("backupMsg");
    const stamp = () => DiarioDB.dayKey(new Date());
    showStorage();
    document.getElementById("exportJson").onclick = async () => {
      const all = await DiarioDB.exportAll();
      download(`avisound-copia-${stamp()}.json`, JSON.stringify(all), "application/json");
      msg.textContent = "Copia salvata. Su iPhone la trovi nell'app File, nella cartella Download: tienila anche su iCloud Drive.";
    };
    document.getElementById("exportCsv").onclick = async () => {
      await load();
      const sess = new Map(data.sessions.map(s => [s.id, s]));
      const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const rows = [["data", "ora_inizio", "ora_fine", "nome", "nome_scientifico", "punteggio", "stato", "luogo", "latitudine", "longitudine"]];
      data.obs.filter(o => o.status !== "rejected").sort((a, b) => (a.time || "").localeCompare(b.time || "")).forEach(o => {
        const s = sess.get(o.sessionId) || {};
        rows.push([o.day, s.start ? fmtTime.format(new Date(s.start)) : "", s.end ? fmtTime.format(new Date(s.end)) : "",
          o.name, o.sci, (o.best * 100).toFixed(0), o.status === "confirmed" ? "confermata" : "da confermare", s.place || "", o.lat ?? "", o.lon ?? ""]);
      });
      download(`avisound-${stamp()}.csv`, "﻿" + rows.map(r => r.map(q).join(";")).join("\r\n"), "text/csv");
    };
    document.getElementById("importJson").onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const res = await DiarioDB.importAll(JSON.parse(await file.text()));
        msg.textContent = `Copia recuperata: ${res.sessions} uscite, ${res.observations} specie trovate.`;
        await load(); renderAll(); showStorage();
      } catch (err) {
        msg.textContent = `Non sono riuscito a leggere il file: ${err.message}`;
      }
      e.target.value = "";
    };
  }

  /* ================================================================== */
  /* Scheda specie                                                       */
  /* ================================================================== */

  async function species() {
    const sci = new URLSearchParams(location.search).get("sci");
    if (!sci) { location.href = `${PREFIX}diario/`; return; }
    const obs = (await DiarioDB.observationsBySpecies(sci)).filter(o => o.status === "confirmed");
    const sessions = new Map((await DiarioDB.allSessions()).map(s => [s.id, s]));
    const name = cap(obs.slice().sort((a, b) => b.day.localeCompare(a.day))[0]?.name || new URLSearchParams(location.search).get("n")) || sci;
    document.title = `${name} – AviSound`;
    document.getElementById("spName").textContent = name;
    document.getElementById("spSci").textContent = sci;
    const img = document.getElementById("spPhoto");
    img.onerror = () => { img.onerror = null; img.src = PLACEHOLDER; document.getElementById("spCredit").textContent = ""; };
    img.src = photo(sci);
    const credit = obs.find(o => o.credit)?.credit;
    if (credit) document.getElementById("spCredit").innerHTML = `Foto: ${esc(credit.author)}${credit.license ? ` (${esc(credit.license)})` : ""}${credit.source ? `, ${esc(credit.source)}` : ""}`;

    // Numeri
    const days = [...new Set(obs.map(o => o.day))].sort();
    const stat = (label, value) => `<div class="col-4"><div class="stat p-2 rounded-3 bg-light"><div class="fw-bold">${value}</div><div class="small text-muted">${label}</div></div></div>`;
    document.getElementById("spStats").innerHTML = days.length
      ? stat("prima volta", fmtShort.format(dayDate(days[0]))) + stat("ultima volta", fmtShort.format(dayDate(days[days.length - 1]))) + stat(days.length === 1 ? "giorno" : "giorni", days.length)
      : `<div class="col-12 small text-muted">Non è ancora nel tuo diario.</div>`;

    // Le mie uscite
    document.getElementById("spSessions").innerHTML = obs.slice().sort((a, b) => (b.time || b.day).localeCompare(a.time || a.day)).map(o => {
      const s = sessions.get(o.sessionId);
      return `<div class="list-group-item px-0 d-flex justify-content-between">
        <div><div class="text-capitalize">${fmtDay.format(dayDate(o.day))}</div>
        <div class="small text-muted">${s ? fmtTime.format(new Date(s.start)) : ""} · ${placeHtml(s || { lat: o.lat, lon: o.lon })}</div></div>
        <span class="small text-muted">${pct(o.best)}</span></div>`;
    }).join("");

    fillPlaces([...new Set(obs.map(o => sessions.get(o.sessionId)).filter(Boolean))]);
    rangeMap(sci, []);
    speciesSound(sci);
    seasonGallery(sci);
    if (!obs.length) document.getElementById("sessionsSection").classList.add("d-none");
    curiosities(sci);
    worldMap(sci);
    description(sci);
    DiarioInfo.gbifKey(sci).then(k => {
      if (k && (k.order || k.family)) document.getElementById("spTaxon").textContent = [k.order, k.family].filter(Boolean).join(" · ");
    }).catch(() => {});
  }

  const OSM = { url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' };

  function myMap(obs, sessions) {
    const pts = obs.filter(o => o.lat != null);
    const note = document.getElementById("myMapNote");
    const el = document.getElementById("myMap");
    if (!window.L) { el.remove(); note.textContent = "Mappa non disponibile senza connessione."; return; }
    if (!pts.length) { el.remove(); note.textContent = "Nessuna posizione salvata per questa specie (il GPS era spento o non ha risposto)."; return; }
    const map = L.map(el, { scrollWheelZoom: false });
    L.tileLayer(OSM.url, { maxZoom: 18, attribution: OSM.attribution }).addTo(map);
    const markers = pts.map(o => L.circleMarker([o.lat, o.lon], { radius: 8, color: "#fff", weight: 2, fillColor: "#2f7d4f", fillOpacity: 0.95 })
      .bindPopup(`${fmtShort.format(dayDate(o.day))}${sessions?.get(o.sessionId)?.place ? `<br>${esc(sessions.get(o.sessionId).place)}` : ""}<br>${pct(o.best)}`).addTo(map));
    const group = L.featureGroup(markers);
    if (pts.length === 1) map.setView([pts[0].lat, pts[0].lon], 14);
    else map.fitBounds(group.getBounds().pad(0.3), { maxZoom: 15 });
    note.textContent = `${pts.length} ${pts.length === 1 ? "punto" : "punti"}. Le posizioni restano solo sul tuo telefono.`;
  }

  async function worldMap(sci) {
    const el = document.getElementById("worldMap");
    const note = document.getElementById("worldNote");
    if (!window.L) { el.remove(); note.textContent = "Mappa non disponibile senza connessione."; return; }
    let k;
    try { k = await DiarioInfo.gbifKey(sci); } catch { k = null; }
    if (!k) { el.remove(); note.textContent = "Mappa mondiale non disponibile (serve la connessione, oppure GBIF non conosce questo nome)."; return; }
    const map = L.map(el, { scrollWheelZoom: false, worldCopyJump: true, minZoom: 0 }).setView([30, 10], 1);
    L.tileLayer(OSM.url, { maxZoom: 8, attribution: OSM.attribution }).addTo(map);
    L.tileLayer(`https://api.gbif.org/v2/map/occurrence/density/{z}/{x}/{y}@1x.png?taxonKey=${k.key}&srs=EPSG:3857&bin=hex&hexPerTile=30&style=classic.poly`, {
      maxZoom: 8, opacity: 0.85, attribution: `<a href="https://www.gbif.org/species/${k.key}" target="_blank" rel="noopener">GBIF</a>`,
    }).addTo(map);
    note.innerHTML = `Dove la specie è stata osservata nel mondo, dai dati aperti di <a href="https://www.gbif.org/species/${k.key}" target="_blank" rel="noopener">GBIF</a>. Colori più intensi = più osservazioni.`;
  }

  async function description(sci) {
    const box = document.getElementById("spDesc");
    let d = null;
    try { d = await DiarioInfo.description(sci); } catch { d = null; }
    if (!d) { box.innerHTML = `<p class="small text-muted">Descrizione non disponibile (serve la connessione la prima volta che apri la scheda).</p>`; document.getElementById("sexSection").classList.add("d-none"); return; }
    const body = d.blocks.map(b => (b.h ? `<h3 class="h6 mt-3 mb-1">${esc(b.h)}</h3>` : `<p>${esc(b.p)}</p>`)).join("");
    const note = d.lang === "en" ? " (voce in inglese: quella italiana non c'è o non ha una descrizione)" : "";
    const kind = d.kind === "introduzione" ? "Introduzione della voce" : "Sezione «Descrizione» della voce";
    renderSex(sci, d);
    box.innerHTML = body + `<p class="small text-muted mt-2 mb-0">${kind} <a href="${esc(d.url)}" target="_blank" rel="noopener">${esc(d.title)}</a> di Wikipedia${note}. Testo disponibile secondo la licenza <a href="https://creativecommons.org/licenses/by-sa/4.0/deed.it" target="_blank" rel="noopener">CC BY-SA 4.0</a>.</p>`;
  }

  /* ---------------- il verso ---------------- */

  async function speciesSound(sci) {
    const box = document.getElementById("spSound");
    let s = null;
    try { s = await DiarioInfo.speciesSound(sci); } catch { s = null; }
    if (!s) {
      box.innerHTML = `<p class="small text-muted mb-0">${navigator.onLine ? "Nessuna registrazione libera trovata per questa specie." : "Serve la connessione per ascoltare il verso."}</p>`;
      return;
    }
    box.innerHTML = `<audio controls preload="none" src="${esc(s.url)}"></audio>
      <div class="small text-muted mt-1">${esc(s.title)} · ${esc(s.author || "autore sconosciuto")}${s.license ? `, ${esc(s.license)}` : ""} · <a href="${esc(s.page)}" target="_blank" rel="noopener">Wikimedia Commons</a></div>`;
    box.querySelector("audio").addEventListener("error", () => {
      box.innerHTML = `<p class="small text-muted mb-0">La registrazione trovata non si riesce a riprodurre su questo telefono.</p>`;
      console.warn("Verso non riproducibile:", sci, s.url);
    });
  }

  /* ---------------- foto nelle stagioni ---------------- */

  async function seasonGallery(sci) {
    const strip = document.getElementById("seasonPhotos"), chips = document.getElementById("seasonChips");
    let photos;
    try { photos = await DiarioInfo.seasonPhotos(sci); }
    catch { strip.innerHTML = `<div class="small text-muted">Foto non disponibili senza rete.</div>`; return; }
    if (!photos.length) { document.getElementById("photoSection").classList.add("d-none"); return; }
    const names = [["tutte", "Tutte"], ["primavera", "Primavera"], ["estate", "Estate"], ["autunno", "Autunno"], ["inverno", "Inverno"]]
      .filter(([k]) => k === "tutte" || photos.some(p => p.season === k));
    let current = "tutte";
    const credit = (p) => `${esc(p.author || "autore sconosciuto")}${p.license ? `, ${esc(p.license)}` : ""}`;
    const label = (k) => names.find(n => n[0] === k)?.[1] || "";
    const show = () => {
      chips.innerHTML = names.length > 2 ? names.map(([k, n]) => `<button type="button" class="month-chip${k === current ? " active" : ""}" data-season="${k}">${n}</button>`).join("") : "";
      const list = current === "tutte" ? photos : photos.filter(p => p.season === current);
      strip.innerHTML = list.map((p, i) => `<figure data-i="${photos.indexOf(p)}"><img src="${esc(p.url)}" alt="" loading="lazy">
        <figcaption>${p.season ? `<strong>${label(p.season)}</strong> · ` : ""}${credit(p)}</figcaption></figure>`).join("");
      strip.scrollLeft = 0;
    };
    chips.addEventListener("click", (e) => { const b = e.target.closest("[data-season]"); if (b) { current = b.dataset.season; show(); } });
    const viewer = document.getElementById("photoViewer");
    strip.addEventListener("click", (e) => {
      const f = e.target.closest("figure[data-i]"); if (!f) return;
      const p = photos[Number(f.dataset.i)];
      document.getElementById("photoViewerImg").src = p.url;
      document.getElementById("photoViewerCredit").innerHTML = `${p.season ? label(p.season) + " · " : ""}Foto: ${credit(p)} · <a href="${esc(p.page)}" target="_blank" rel="noopener">Wikimedia Commons</a>`;
      viewer.classList.remove("d-none");
    });
    viewer.addEventListener("click", (e) => { if (e.target.tagName !== "A") viewer.classList.add("d-none"); });
    show();
  }

  /* ---------------- maschio e femmina ---------------- */

  async function renderSex(sci, d) {
    const box = document.getElementById("spSex");
    const sex = d.sex || { kind: "unknown", sentences: [] };
    const src = `<p class="small text-muted mt-2 mb-0">Dal testo di <a href="${esc(d.url)}" target="_blank" rel="noopener">Wikipedia</a> (CC BY-SA 4.0).</p>`;
    if (sex.kind !== "different") {
      box.innerHTML = `<div class="sex-badge"><i class="bi bi-gender-ambiguous me-1"></i>Maschio e femmina sono quasi identici</div>`
        + (sex.sentences.length ? sex.sentences.map(s => `<p class="mb-1">${esc(s)}</p>`).join("") + src
          : `<p class="small text-muted mb-0">La descrizione non riporta differenze evidenti tra i sessi.</p>`);
      return;
    }
    box.innerHTML = `<div class="sex-badge"><i class="bi bi-gender-male me-1"></i><i class="bi bi-gender-female me-1"></i>Maschio e femmina sono diversi</div>
      <div class="sex-grid" id="sexPhotos"></div>` + sex.sentences.map(s => `<p class="mb-1">${esc(s)}</p>`).join("") + src;
    const [m, f] = await Promise.all([DiarioInfo.sexPhoto(sci, "male"), DiarioInfo.sexPhoto(sci, "female")]);
    const fig = (p, label) => p ? `<figure><a href="${esc(p.page)}" target="_blank" rel="noopener"><img src="${esc(p.url)}" alt="${label}" loading="lazy"></a>
      <figcaption><strong>${label}</strong> · ${esc(p.author || "autore sconosciuto")}${p.license ? `, ${esc(p.license)}` : ""}</figcaption></figure>` : "";
    const grid = document.getElementById("sexPhotos");
    if (m && f) grid.innerHTML = fig(m, "Maschio") + fig(f, "Femmina");
    else grid.remove();   // senza tutte e due le foto, meglio nessun confronto
  }

  /* ---------------- curiosità (dai tuoi documenti, scritte in parole nostre) ---------------- */

  async function curiosities(sci) {
    try {
      const r = await fetch(`${PREFIX}data/curiosita.json`);
      if (!r.ok) return;
      const all = await r.json();
      const list = all[sci];
      if (!list?.length) return;
      document.getElementById("curSection").classList.remove("d-none");
      document.getElementById("spCur").innerHTML = list.map(c => `<div class="cur-item"><div>${esc(c.text)}</div>${c.source ? `<div class="small text-muted mt-1">Fonte: ${esc(c.source)}</div>` : ""}</div>`).join("");
    } catch { /* nessuna curiosità */ }
  }

  /* ---------------- "Dove vive": areale dal geomodello ---------------- */

  const MONTHS = ["G", "F", "M", "A", "M", "G", "L", "A", "S", "O", "N", "D"];
  const MONTH_NAMES = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
  let landRings = null;

  async function rangeMap(sci, obs) {
    const canvas = document.getElementById("rangeMap");
    const wrap = document.getElementById("rangeWrap");
    const status = document.getElementById("rangeStatus");
    const chips = document.getElementById("monthChips");
    const points = obs.filter(o => o.lat != null).map(o => [o.lat, o.lon]);
    const now = new Date();
    let month = now.getMonth();
    const cache = new Map();
    let last = null;

    const detector = () => new Promise((resolve) => {
      if (window.BirdNETDetector) return resolve(window.BirdNETDetector);
      window.addEventListener("birdnetdetector-ready", () => resolve(window.BirdNETDetector), { once: true });
      setTimeout(() => resolve(window.BirdNETDetector || null), 20000);
    });

    chips.innerHTML = MONTHS.map((m, i) => `<button type="button" data-m="${i}" aria-label="${MONTH_NAMES[i]}">${m}</button>`).join("");
    const markChips = () => chips.querySelectorAll("button").forEach(b => b.classList.toggle("active", +b.dataset.m === month));
    chips.querySelectorAll("button").forEach(b => b.onclick = () => { month = +b.dataset.m; markChips(); compute(); });
    wrap.onclick = () => { wrap.classList.toggle("big"); if (last) draw(canvas, last, points); };
    markChips();

    try {
      if (!landRings) landRings = (await (await fetch(`${PREFIX}data/land.json`)).json()).rings;
    } catch { landRings = []; }

    let run = 0, bgRun = 0;
    const stepGrid = (step, week) => (step === 3 ? cache.get(week) : coarseCache.get(week)) || loadGrid(sci, week, step);
    const coarseCache = new Map();

    /** Una mappa: dalla memoria, dal telefono, o calcolata (null se interrotta). */
    async function grid(step, week, stopped) {
      const mem = step === 3 ? cache : coarseCache;
      let g = mem.get(week) || loadGrid(sci, week, step);
      if (g) { mem.set(week, g); return { g, saved: true }; }
      const d = await detector();
      if (!d) throw new Error("modello non disponibile");
      g = await d.rangeGrid(sci, week, step, landMask(step), stopped);
      if (!g) return null;
      mem.set(week, g); saveGrid(sci, week, g);
      return { g, saved: false };
    }

    async function compute() {
      const mine = ++run; bgRun++;   // ferma i calcoli di prima (mese precedente, anticipi)
      const stopped = () => mine !== run;
      document.getElementById("rangeWhen").textContent = month === now.getMonth() ? `adesso (${MONTH_NAMES[month]})` : MONTH_NAMES[month];
      const week = month * 4 + 2, t0 = performance.now();
      try {
        let fine = stepGrid(3, week);
        if (!fine) {
          const coarse = await grid(6, week, stopped);
          if (!coarse || stopped()) return;
          last = coarse.g; draw(canvas, coarse.g, points); status.classList.add("d-none");
          const tc = performance.now() - t0;
          const r = await grid(3, week, stopped);
          if (!r || stopped()) return;
          fine = r.g;
          window.AviLog?.add("INFO", `Mappa ${sci}, ${MONTH_NAMES[month]}: anteprima ${(tc / 1000).toFixed(1)} s${coarse.saved ? " (salvata)" : ""}, dettagliata ${((performance.now() - t0) / 1000).toFixed(1)} s`);
        } else cache.set(week, fine);
        if (!fine) { status.textContent = "Questa specie non è nel modello geografico."; return; }
        last = fine;
        draw(canvas, fine, points);
        let max = 0; for (const v of fine.values) max = Math.max(max, v);
        if (max < 0.02) { status.textContent = `In ${MONTH_NAMES[month]} il modello non la dà presente da nessuna parte.`; status.classList.remove("d-none"); last = null; }
        else status.classList.add("d-none");
        prefetch(month);
      } catch (e) {
        if (e?.cancelled || /cancel/i.test(e?.message || "")) return;   // pagina lasciata
        console.warn("Mappa dove vive:", e);
        status.textContent = "Mappa non disponibile: apri prima una volta la pagina Ascolta o Esplora, per scaricare il modello.";
        status.classList.remove("d-none");
      }
    }

    /**
     * Mentre guardi la mappa, prepara le altre: prima i mesi vicini in dettaglio, poi
     * l'anteprima di tutto l'anno. Si ferma appena tocchi un mese.
     */
    async function prefetch(from) {
      const mine = ++bgRun, stopped = () => mine !== bgRun;
      const order = [];
      for (const dm of [1, -1]) order.push([3, (from + dm + 12) % 12]);
      for (let i = 2; i <= 6; i++) for (const dm of [i, -i]) order.push([6, (from + dm + 12) % 12]);
      for (const [step, m] of order) {
        await new Promise(r => setTimeout(r, 150));   // lascia respirare l'interfaccia
        if (stopped()) return;
        try { await grid(step, m * 4 + 2, stopped); } catch { return; }
      }
    }

    compute();
  }

  /** Le celle della griglia sulle terre emerse, allargate di una cella verso il mare. */
  const masks = new Map();
  function landMask(step) {
    if (masks.has(step)) return masks.get(step);
    if (!landRings?.length) return null;
    const lons = Math.round(360 / step), rows = [];
    for (let la = 78 - step / 2; la > -58; la -= step) rows.push(la);
    const c = document.createElement("canvas");
    const S = 4;   // 4 pixel per cella, per non perdere isole e penisole
    c.width = lons * S; c.height = rows.length * S;
    const x = c.getContext("2d");
    const px = (lo) => ((lo + 180) / 360) * c.width, py = (la) => ((78 - la) / (rows.length * step)) * c.height;
    x.beginPath();
    for (const ring of landRings) for (let i = 0; i < ring.length; i += 2) {
      const jump = i && Math.abs(ring[i] - ring[i - 2]) > 180;
      (i && !jump ? x.lineTo : x.moveTo).call(x, px(ring[i]), py(ring[i + 1]));
    }
    x.fill("evenodd");
    const img = x.getImageData(0, 0, c.width, c.height).data;
    const land = new Uint8Array(lons * rows.length);
    for (let r = 0; r < rows.length; r++) for (let q = 0; q < lons; q++) {
      let hit = 0;
      for (let dy = 0; dy < S && !hit; dy++) for (let dx = 0; dx < S && !hit; dx++) hit = img[(((r * S + dy) * c.width) + q * S + dx) * 4 + 3] > 0;
      land[r * lons + q] = hit;
    }
    const mask = new Uint8Array(land.length);
    for (let r = 0; r < rows.length; r++) for (let q = 0; q < lons; q++) {
      let near = 0;
      for (let dr = -1; dr <= 1 && !near; dr++) for (let dq = -1; dq <= 1 && !near; dq++) {
        const rr = r + dr, qq = (q + dq + lons) % lons;
        if (rr >= 0 && rr < rows.length) near = land[rr * lons + qq];
      }
      mask[r * lons + q] = near;
    }
    masks.set(step, mask);
    return mask;
  }

  /** Le mappe calcolate restano sul telefono (1 byte per cella, ~5 KB l'una). */
  function saveGrid(sci, week, g) {
    try {
      const q = new Uint8Array(g.values.length);
      for (let i = 0; i < q.length; i++) q[i] = Math.round(Math.min(1, g.values[i]) * 255);
      let s = ""; for (let i = 0; i < q.length; i += 8192) s += String.fromCharCode(...q.subarray(i, i + 8192));
      localStorage.setItem(`avisound_range_${g.step}_${week}_${sci}`, btoa(s));
    } catch { /* spazio pieno: si ricalcola */ }
  }
  function loadGrid(sci, week, step = 3) {
    try {
      const b = localStorage.getItem(`avisound_range_${step}_${week}_${sci}`);
      if (!b) return null;
      const bin = atob(b), values = new Float32Array(bin.length);
      for (let i = 0; i < bin.length; i++) values[i] = bin.charCodeAt(i) / 255;
      const lats = [], lons = [];
      for (let la = 78 - step / 2; la > -58; la -= step) lats.push(la);
      for (let lo = -180 + step / 2; lo < 180; lo += step) lons.push(lo);
      return values.length === lats.length * lons.length ? { step, lats, lons, values } : null;
    } catch { return null; }
  }

  function draw(canvas, grid, points) {
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.clientWidth, H = canvas.clientHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);
    // Riquadro: dove la specie è più probabile, con margine; tutto il mondo se è ovunque
    let x0 = 180, x1 = -180, y0 = 90, y1 = -90, any = false;
    const { lats, lons, values, step } = grid;
    let max = 0; for (const v of values) max = Math.max(max, v);
    const thr = Math.max(0.02, max * 0.15);
    lats.forEach((la, r) => lons.forEach((lo, c) => {
      if (values[r * lons.length + c] < thr) return;
      any = true; x0 = Math.min(x0, lo); x1 = Math.max(x1, lo); y0 = Math.min(y0, la); y1 = Math.max(y1, la);
    }));
    points.forEach(([la, lo]) => { any = true; x0 = Math.min(x0, lo); x1 = Math.max(x1, lo); y0 = Math.min(y0, la); y1 = Math.max(y1, la); });
    if (!any) { x0 = -180; x1 = 180; y0 = -58; y1 = 80; }
    x0 -= 12; x1 += 12; y0 -= 8; y1 += 8;
    // Proporzioni del riquadro come quelle della mappa (gradi di longitudine "corti" alle nostre latitudini)
    const midLat = (y0 + y1) / 2, kx = Math.cos(midLat * Math.PI / 180);
    let spanX = (x1 - x0) * kx, spanY = y1 - y0;
    const want = W / H;
    if (spanX / spanY < want) { const add = (spanY * want - spanX) / kx / 2; x0 -= add; x1 += add; }
    else { const add = (spanX / want - spanY) / 2; y0 -= add; y1 += add; }
    if (x1 - x0 > 360) { x0 = -180; x1 = 180; }
    const px = (lo) => ((lo - x0) / (x1 - x0)) * W;
    const py = (la) => ((y1 - la) / (y1 - y0)) * H;

    ctx.fillStyle = "#dfe8ee"; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#fbfaf5";
    const landPath = () => {
      ctx.beginPath();
      for (const ring of landRings || []) {
        for (let i = 0; i < ring.length; i += 2) {
          // Un salto attraverso la linea del cambio di data: si riparte, niente righe sulla mappa
          const jump = i && Math.abs(ring[i] - ring[i - 2]) > 180;
          (i && !jump ? ctx.lineTo : ctx.moveTo).call(ctx, px(ring[i]), py(ring[i + 1]));
        }
      }
    };
    landPath();
    ctx.fill("evenodd");
    // Probabilità: una cella per pixel, poi ingrandita e sfumata; verde più scuro dove è più alta
    const off = document.createElement("canvas");
    off.width = lons.length; off.height = lats.length;
    const octx = off.getContext("2d"), img = octx.createImageData(off.width, off.height);
    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      if (v < 0.02) continue;
      img.data[i * 4] = 36; img.data[i * 4 + 1] = 120; img.data[i * 4 + 2] = 70;
      img.data[i * 4 + 3] = Math.round(255 * Math.min(0.9, 0.18 + (v / Math.max(max, 0.05)) * 0.72));
    }
    octx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
    const gx0 = lons[0] - step / 2, gy0 = lats[0] + step / 2;
    // Solo sulle terre emerse, come le mappe degli areali; leggero anche sul mare vicino alla costa
    ctx.save(); ctx.globalAlpha = 0.25;
    ctx.drawImage(off, px(gx0), py(gy0), px(gx0 + lons.length * step) - px(gx0), py(gy0 - lats.length * step) - py(gy0));
    ctx.restore();
    ctx.save(); landPath(); ctx.clip("evenodd");
    ctx.drawImage(off, px(gx0), py(gy0), px(gx0 + lons.length * step) - px(gx0), py(gy0 - lats.length * step) - py(gy0));
    ctx.restore();
    ctx.strokeStyle = "rgba(80,90,85,.45)"; ctx.lineWidth = 0.6;
    landPath();
    ctx.stroke();
    // I tuoi punti
    for (const [la, lo] of points) {
      ctx.beginPath(); ctx.arc(px(lo), py(la), 4, 0, Math.PI * 2);
      ctx.fillStyle = "#e8743b"; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = "#fff"; ctx.stroke();
    }
  }

  window.DiarioPages = { diary, species };
})();
