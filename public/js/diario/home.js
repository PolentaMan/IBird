/**
 * AviSound – pagina iniziale: gli uccelli della tua zona in questo periodo, in una
 * vetrina che scorre piano (come la home di Merlin). Durante l'ascolto lascia il posto
 * allo spettrogramma. Le specie vengono dal geomodello (posizione e settimana).
 */
(() => {
  const PREFIX = () => window.PATH_PREFIX || "/";
  const photo = (sci) => `https://birdnet.cornell.edu/taxonomy/api/image/${encodeURIComponent(sci)}?size=medium`;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const cap = (s) => (s ? s.charAt(0).toLocaleUpperCase("it-IT") + s.slice(1) : s);
  const MONTHS = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
  const SLIDE_MS = 5500;
  let timer = 0, shownKey = "", paused = false;

  /** Le specie da mostrare: uccelli probabili qui, un po' mescolati ogni volta. */
  function pick(list) {
    const birds = list.filter(s => s.isBird !== false && !s.isSound && typeof s.geoscore === "number" && s.geoscore >= 0.05)
      .sort((a, b) => b.geoscore - a.geoscore).slice(0, 40);
    // Mescolate pesando la frequenza: le comuni compaiono spesso, ma non sempre le stesse
    const keyed = birds.map(s => ({ s, k: Math.random() ** (1 / Math.max(0.05, s.geoscore)) }));
    return keyed.sort((a, b) => b.k - a.k).slice(0, 10).map(x => x.s);
  }

  function label(g) {
    if (g >= 0.5) return "Molto comune qui";
    if (g >= 0.2) return "Comune qui";
    return "Presente qui";
  }

  function update(list) {
    const track = document.getElementById("heroTrack");
    if (!track) return;
    const chosen = pick(list || []);
    if (!chosen.length) {
      const w = document.getElementById("heroWaiting");
      if (w && list?.length && !list.some(s => typeof s.geoscore === "number")) w.textContent = "Attiva la posizione per vedere gli uccelli della tua zona";
      return;
    }
    const key = chosen.map(s => s.scientificName).join("|");
    if (shownKey) return;   // la vetrina si sceglie una volta per apertura: niente salti mentre la guardi
    shownKey = key;
    const month = MONTHS[new Date().getMonth()];
    track.innerHTML = chosen.map((s, i) => {
      const name = cap(s.commonNameI18n || s.commonName);
      const c = s.photoCredit;
      return `<a class="hero-slide" href="${PREFIX()}specie/?sci=${encodeURIComponent(s.scientificName)}&n=${encodeURIComponent(name)}" data-i="${i}">
        <img src="${photo(s.scientificName)}" alt="${esc(name)}" ${i ? 'loading="lazy"' : ""} onerror="this.closest('.hero-slide').classList.add('no-photo')">
        <div class="hero-caption">
          <div class="hero-kicker">Qui a ${month} · ${label(s.geoscore)}</div>
          <div class="hero-name">${esc(name)}</div>
          <div class="hero-sci">${esc(s.scientificName)}</div>
        </div>
        ${c?.author ? `<div class="hero-credit">© ${esc(c.author)}</div>` : ""}
      </a>`;
    }).join("");
    const dots = document.getElementById("heroDots");
    dots.innerHTML = chosen.map((_, i) => `<span class="${i ? "" : "on"}"></span>`).join("");
    track.addEventListener("scroll", onScroll, { passive: true });
    track.addEventListener("touchstart", () => { paused = true; }, { passive: true });
    track.addEventListener("touchend", () => { setTimeout(() => { paused = false; }, 4000); }, { passive: true });
    start();
  }

  function current(track) { return Math.round(track.scrollLeft / Math.max(1, track.clientWidth)); }

  function onScroll() {
    const track = document.getElementById("heroTrack");
    const i = current(track);
    document.querySelectorAll("#heroDots span").forEach((d, k) => d.classList.toggle("on", k === i));
  }

  function start() {
    clearInterval(timer);
    timer = setInterval(() => {
      const track = document.getElementById("heroTrack");
      if (!track || paused || document.hidden || document.body.classList.contains("listening")) return;
      const n = track.children.length;
      if (n < 2) return;
      const next = (current(track) + 1) % n;
      track.scrollTo({ left: next * track.clientWidth, behavior: next === 0 ? "auto" : "smooth" });
    }, SLIDE_MS);
  }

  window.HomeHero = { update };
})();
