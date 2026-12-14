/**
 * AviSound – le altre schede sopra l'ascolto.
 *
 * Ogni scheda (Ascolta, Diario, Esplora, Info, la scheda di una specie) è una pagina a sé:
 * aprirne un'altra chiudeva la pagina Ascolta, e con lei il microfono. Mentre si ascolta,
 * i link interni aprono invece la pagina scelta in un pannello a schermo intero (un iframe)
 * sopra Ascolta, che resta viva sotto: microfono, BirdNET, diario e blocco schermo vanno avanti.
 *
 *   - Il tasto Ascolta della barra in basso, o la barra "In ascolto" in cima al pannello,
 *     lo chiudono e riportano alla registrazione com'era.
 *   - Dentro il pannello si naviga liberamente; un link verso Ascolta chiude il pannello
 *     (mai una seconda pagina di ascolto, mai un secondo microfono).
 *   - Quando non si ascolta, i link funzionano come sempre (pagine normali).
 *   - Chiuso il pannello, l'iframe torna vuoto: la memoria della pagina aperta si libera.
 *
 * app.js chiama AviSections.setup({ isListening }) sulla pagina Ascolta e AviSections.close()
 * quando l'ascolto si ferma.
 */
(() => {
  const EMBEDDED = (() => { try { return window.top !== window; } catch { return true; } })();
  const CLOSE_MSG = "avisound-close-sections";

  /**
   * Che cosa fare con un link: "external" (altro sito, file, nuova finestra: come sempre),
   * "home" (la pagina Ascolta), "section" (un'altra pagina dell'app). href: già risolto.
   */
  function classify(href, origin, prefix) {
    let url;
    try { url = new URL(href); } catch { return { kind: "external" }; }
    if (url.origin !== origin || !url.pathname.startsWith(prefix)) return { kind: "external" };
    const rest = url.pathname.slice(prefix.length);
    if (rest === "" || rest === "index.html") return { kind: "home", url: url.href };
    // Solo le pagine dell'app (cartelle), non file come registrazioni o modelli
    if (/\.[a-z0-9]+$/i.test(rest) && !/\.html$/i.test(rest)) return { kind: "external" };
    return { kind: "section", url: url.href };
  }

  /** La scheda della barra in basso che corrisponde a una pagina ("" = Ascolta). */
  function tabFor(href, prefix) {
    let path = "";
    try { path = new URL(href).pathname.slice(prefix.length); } catch { /* Ascolta */ }
    if (path.startsWith("diario") || path.startsWith("specie")) return "diario";
    if (path.startsWith("explore")) return "explore";
    if (path.startsWith("about")) return "about";
    return "";
  }

  const prefix = () => window.PATH_PREFIX || "/";
  const linkOf = (e) => {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
    const a = e.target?.closest?.("a[href]");
    if (!a || a.hasAttribute("download") || (a.target && a.target !== "_self")) return null;
    if (a.getAttribute("href").startsWith("#")) return null;   // ancore nella stessa pagina
    return a;
  };

  /* ---------------- dentro il pannello ---------------- */

  if (EMBEDDED && typeof document !== "undefined") {
    document.documentElement.classList.add("embedded");
    const closeParent = () => { try { window.parent.postMessage({ type: CLOSE_MSG }, location.origin); } catch { /* niente */ } };
    document.addEventListener("click", (e) => {
      const a = linkOf(e);
      if (!a) return;
      if (classify(a.href, location.origin, prefix()).kind === "home") { e.preventDefault(); closeParent(); }
    }, true);
    // Una pagina di ascolto non deve mai partire dentro il pannello
    document.addEventListener("DOMContentLoaded", () => {
      if (document.getElementById("recordButton")) closeParent();
    });
  }

  /* ---------------- sulla pagina Ascolta ---------------- */

  let panel = null, frame = null, getListening = () => false;

  function build() {
    if (panel) return;
    panel = document.createElement("div");
    panel.id = "sectionsPanel";
    panel.className = "sections-panel d-none";
    panel.innerHTML = `<button type="button" class="sections-back" id="sectionsBack">
        <span class="sections-dot" aria-hidden="true"></span><span>In ascolto</span>
        <span class="ms-auto">Torna ad Ascolta <i class="bi bi-chevron-down" aria-hidden="true"></i></span>
      </button>
      <iframe class="sections-frame" title="Sezione di AviSound" allow="geolocation; web-share; clipboard-write"></iframe>`;
    document.body.appendChild(panel);
    frame = panel.querySelector("iframe");
    panel.querySelector("#sectionsBack").onclick = close;
  }

  function setActiveTab(tab) {
    document.querySelectorAll(".tabbar .tab").forEach(t => {
      t.classList.toggle("active", tabFor(t.href, prefix()) === tab);
    });
  }

  function isOpen() { return !!panel && !panel.classList.contains("d-none"); }

  function open(href) {
    build();
    frame.src = href;
    panel.classList.remove("d-none");
    document.body.classList.add("sections-open");
    setActiveTab(tabFor(href, prefix()));
    window.AviLog?.add("EVENTO", `Scheda aperta sopra l'ascolto: ${tabFor(href, prefix()) || "pagina"}`);
  }

  function close() {
    if (!isOpen()) return;
    panel.classList.add("d-none");
    document.body.classList.remove("sections-open");
    frame.src = "about:blank";   // libera la pagina aperta (memoria, geomodello)
    setActiveTab("");
  }

  function setup({ isListening } = {}) {
    if (EMBEDDED) return;
    if (typeof isListening === "function") getListening = isListening;
    document.addEventListener("click", (e) => {
      const a = linkOf(e);
      if (!a) return;
      const c = classify(a.href, location.origin, prefix());
      if (c.kind === "home") {
        if (isOpen()) { e.preventDefault(); close(); }
        return;
      }
      if (c.kind !== "section" || !getListening()) return;
      e.preventDefault();
      open(c.url);
    }, true);
    window.addEventListener("message", (e) => {
      if (e.origin === location.origin && e.data?.type === CLOSE_MSG) close();
    });
  }

  window.AviSections = { setup, open, close, isOpen, _test: { classify, tabFor } };
})();
