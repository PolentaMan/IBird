/**
 * AviSound – registro degli eventi e degli errori, da copiare e mandare a chi sviluppa.
 *
 * Tiene le ultime 200 righe (errori, avvisi, eventi importanti) sul telefono. Il tasto
 * "Log" in fondo alla pagina le mostra insieme alle informazioni sul dispositivo e
 * sull'app, con i tasti Copia, Condividi e Svuota. Non contiene audio né posizioni.
 * Caricato prima di tutti gli altri script, per vedere anche gli errori dell'avvio.
 */
(() => {
  const KEY = "avisound_log";
  const MAX = 200;
  const t0 = performance.now();

  function read() {
    try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; }
  }
  function write(list) {
    try { localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX))); } catch { /* memoria piena: pazienza */ }
  }
  const text = (a) => {
    if (a instanceof Error) return `${a.name}: ${a.message}`;
    if (typeof a === "object") { try { return JSON.stringify(a).slice(0, 300); } catch { return String(a); } }
    return String(a);
  };
  // Niente coordinate nel log: le righe che le contengono vengono accorciate
  const scrub = (s) => s.replace(/-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/g, "[posizione]");

  function add(level, ...args) {
    const seg = location.pathname.split("/").filter(Boolean).pop();
    const page = { diario: "diario", specie: "specie", explore: "esplora", about: "info" }[seg] || "ascolta";
    const msg = scrub(args.map(text).join(" ")).slice(0, 500);
    const list = read();
    const last = list[list.length - 1];
    // La stessa riga ripetuta di fila conta una volta sola
    if (last && last.m === msg && last.l === level) { last.n = (last.n || 1) + 1; last.t = new Date().toISOString(); write(list); return; }
    list.push({ t: new Date().toISOString(), l: level, p: page, m: msg });
    write(list);
  }

  // Errori del browser e delle promesse
  window.addEventListener("error", (e) => {
    if (e.message) add("ERRORE", `${e.message} (${(e.filename || "").split("/").pop()}:${e.lineno}:${e.colno})`);
    // Script e stili dell'app che non si caricano (le foto mancanti offline non sono errori)
    else if (e.target?.tagName === "SCRIPT" || e.target?.tagName === "LINK") add("AVVISO", `Risorsa non caricata: ${(e.target.src || e.target.href).split("?")[0]}`);
  }, true);
  window.addEventListener("unhandledrejection", (e) => {
    const r = e.reason;
    if (r && (r.cancelled || r.message === "stopped")) return;
    add("ERRORE", "Promessa non gestita:", r?.stack ? r.stack.split("\n").slice(0, 3).join(" | ") : text(r));
  });
  // console.error / warn / info del codice dell'app
  for (const [fn, level] of [["error", "ERRORE"], ["warn", "AVVISO"], ["info", "INFO"]]) {
    const orig = console[fn].bind(console);
    console[fn] = (...args) => { try { add(level, ...args); } catch { /* niente */ } orig(...args); };
  }
  window.addEventListener("pagehide", () => add("EVENTO", `Pagina chiusa dopo ${Math.round((performance.now() - t0) / 1000)} s`));
  document.addEventListener("visibilitychange", () => add("EVENTO", document.hidden ? "App in secondo piano" : "App di nuovo in primo piano"));

  /* ---------------- il rapporto da copiare ---------------- */

  async function report() {
    const lines = [];
    const v = document.getElementById("appVersionText")?.textContent || "";
    lines.push(`=== AviSound – log ===`);
    lines.push(`Versione: ${v}`);
    lines.push(`Creato: ${new Date().toLocaleString("it-IT")}`);
    lines.push(`Dispositivo: ${navigator.userAgent}`);
    lines.push(`Schermo: ${screen.width}x${screen.height} @${window.devicePixelRatio}x · App sulla Home: ${matchMedia("(display-mode: standalone)").matches || navigator.standalone ? "sì" : "no"} · Rete: ${navigator.onLine ? "sì" : "no"}`);
    if (navigator.deviceMemory) lines.push(`Memoria del dispositivo: ~${navigator.deviceMemory} GB`);
    try {
      const est = await navigator.storage?.estimate?.();
      if (est) lines.push(`Spazio usato dall'app: ${(est.usage / 1048576).toFixed(1)} MB${est.quota ? ` su ${(est.quota / 1048576).toFixed(0)} MB disponibili` : ""}`);
      const persisted = await navigator.storage?.persisted?.();
      if (persisted !== undefined) lines.push(`Dati protetti dalla cancellazione automatica: ${persisted ? "sì" : "no"}`);
    } catch { /* non disponibile */ }
    try {
      if (window.DiarioDB) {
        const [s, o, c] = await Promise.all([DiarioDB.allSessions(), DiarioDB.allObservations(), DiarioDB.clipKeys()]);
        const by = (st) => o.filter(x => x.status === st).length;
        lines.push(`Diario: ${s.length} uscite, ${by("confirmed")} confermate, ${by("pending")} da confermare, ${by("rejected")} scartate, ${c.length} registrazioni`);
        const cfg = DiarioDB.settings();
        lines.push(`Impostazioni diario: salva da ${Math.round(cfg.autoSave * 100)}%, conferma da ${Math.round(cfg.pending * 100)}%, registrazioni: ${cfg.clips || "non scelto"}`);
      }
    } catch (e) { lines.push(`Diario: non leggibile (${e.message})`); }
    const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
    lines.push(`Modalità ascolto: ${get("avisound_profile") || "standard"} · soglia ${get("bn_v3_threshold") ?? "def"} · sensibilità ${get("bn_sensitivity") ?? "def"} · guadagno ${get("bn_input_gain") ?? "def"} · passa-alto ${get("bn_rumble_freq") ?? "def"} Hz · posizione ${get("bn_geo_enabled") ?? "def"}`);
    lines.push("");
    const list = read();
    lines.push(`--- Eventi (${list.length}, i più recenti in fondo) ---`);
    if (!list.length) lines.push("Nessun evento registrato: tutto tranquillo.");
    for (const e of list) {
      const d = new Date(e.t);
      lines.push(`${d.toLocaleDateString("it-IT")} ${d.toLocaleTimeString("it-IT")} [${e.l}] (${e.p}) ${e.m}${e.n > 1 ? ` ×${e.n}` : ""}`);
    }
    return lines.join("\n");
  }

  /* ---------------- finestra del log ---------------- */

  async function open() {
    const body = await report();
    const wrap = document.createElement("div");
    wrap.className = "log-sheet";
    wrap.innerHTML = `<div class="log-panel" role="dialog" aria-label="Log">
      <div class="d-flex justify-content-between align-items-center mb-2">
        <strong>Log degli errori</strong>
        <button type="button" class="btn-close" aria-label="Chiudi"></button>
      </div>
      <p class="small text-muted mb-2">Copia questo testo e mandalo a chi sviluppa l'app. Non contiene audio né le tue posizioni.</p>
      <textarea class="form-control log-text" readonly></textarea>
      <div class="d-flex gap-2 mt-2">
        <button type="button" class="btn btn-success flex-grow-1" data-a="copy"><i class="bi bi-clipboard me-1"></i>Copia</button>
        <button type="button" class="btn btn-outline-primary" data-a="share" aria-label="Condividi"><i class="bi bi-share"></i></button>
        <button type="button" class="btn btn-outline-danger" data-a="clear">Svuota</button>
      </div>
      <div class="small text-muted mt-2" data-msg></div>
    </div>`;
    document.body.append(wrap);
    const ta = wrap.querySelector("textarea"), msg = wrap.querySelector("[data-msg]");
    ta.value = body;
    const close = () => wrap.remove();
    wrap.addEventListener("click", (e) => { if (e.target === wrap) close(); });
    wrap.querySelector(".btn-close").onclick = close;
    wrap.querySelector('[data-a="copy"]').onclick = async () => {
      try { await navigator.clipboard.writeText(ta.value); msg.textContent = "Copiato: ora incollalo nella chat."; }
      catch { ta.focus(); ta.select(); document.execCommand?.("copy"); msg.textContent = "Testo selezionato: se non è stato copiato, tienilo premuto e scegli Copia."; }
    };
    wrap.querySelector('[data-a="share"]').onclick = async () => {
      const blob = new Blob([ta.value], { type: "text/plain" });
      const file = new File([blob], `avisound-log-${new Date().toISOString().slice(0, 10)}.txt`, { type: "text/plain" });
      try {
        if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: "Log AviSound" });
        else await navigator.share?.({ title: "Log AviSound", text: ta.value });
      } catch { /* annullato */ }
    };
    wrap.querySelector('[data-a="clear"]').onclick = async () => {
      if (!confirm("Svuotare il log?")) return;
      write([]); try { localStorage.removeItem("avisound_lasterr"); } catch { /* niente */ }
      ta.value = await report(); msg.textContent = "Log svuotato.";
    };
  }

  document.addEventListener("DOMContentLoaded", () => {
    document.getElementById("openLog")?.addEventListener("click", open);
  });
  add("EVENTO", "Pagina aperta");

  window.AviLog = { add, report, open };
})();
