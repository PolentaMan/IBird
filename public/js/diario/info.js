/**
 * AviSound – informazioni sulla specie da fonti aperte.
 *
 *  - Wikipedia (CC BY-SA 4.0): la sezione "Descrizione" della voce italiana; se manca,
 *    l'introduzione; se la voce italiana non c'è, la voce inglese ("Description").
 *    Il testo viene mostrato con il link alla voce e la licenza.
 *  - GBIF: la chiave della specie, per la mappa mondiale delle osservazioni.
 *
 * Le risposte restano in cache (localStorage) per 30 giorni: una scheda già aperta
 * funziona anche senza rete. Classic script: window.DiarioInfo.
 */
(() => {
  const TTL = 30 * 24 * 3600 * 1000;
  const cacheGet = (key) => {
    try {
      const v = JSON.parse(localStorage.getItem(key) || "null");
      return v && Date.now() - v.t < TTL ? v.d : null;
    } catch { return null; }
  };
  const cacheSet = (key, d) => {
    try { localStorage.setItem(key, JSON.stringify({ t: Date.now(), d })); } catch { /* pieno: pazienza */ }
  };

  /** Il testo semplice di una voce, con i titoli delle sezioni come "== Titolo ==". */
  async function wikiExtract(lang, title) {
    const url = `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&origin=*`
      + `&prop=extracts|info&inprop=url&explaintext=1&exsectionformat=wiki&redirects=1`
      + `&titles=${encodeURIComponent(title)}`;
    const r = await fetch(url);
    if (!r.ok) throw new Error(`Wikipedia ${r.status}`);
    const j = await r.json();
    const page = Object.values(j.query?.pages || {})[0];
    if (!page || page.missing !== undefined || !page.extract) return null;
    return { title: page.title, url: page.fullurl || `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(page.title)}`, text: page.extract };
  }

  /** Divide il testo in introduzione e sezioni di primo livello (con le loro sottosezioni). */
  function sections(text) {
    const lines = text.split("\n");
    const out = { intro: [], list: [] };
    let cur = null;
    for (const line of lines) {
      const m = line.match(/^==\s*([^=].*?)\s*==\s*$/);
      if (m) { cur = { title: m[1], lines: [] }; out.list.push(cur); continue; }
      (cur ? cur.lines : out.intro).push(line);
    }
    return out;
  }

  /** Testo pulito in paragrafi; le sottosezioni ("=== Dimensioni ===") diventano titoletti. */
  function toBlocks(lines) {
    const blocks = [];
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      const sub = line.match(/^={3,}\s*(.*?)\s*={3,}$/);
      if (sub) blocks.push({ h: sub[1] });
      else blocks.push({ p: line });
    }
    // Togli i titoletti rimasti senza testo sotto
    return blocks.filter((b, i) => !b.h || (blocks[i + 1] && blocks[i + 1].p));
  }

  const DESC = { it: ["Descrizione", "Morfologia", "Caratteristiche"], en: ["Description", "Appearance", "Identification"] };

  async function description(sci) {
    const key = `diario_wiki2_${sci}`;
    const cached = cacheGet(key);
    if (cached) return cached;
    for (const lang of ["it", "en"]) {
      let page;
      try { page = await wikiExtract(lang, sci); } catch { continue; }
      if (!page) continue;
      const s = sections(page.text);
      const sec = s.list.find(x => DESC[lang].some(n => x.title.toLowerCase().startsWith(n.toLowerCase())));
      let blocks = sec ? toBlocks(sec.lines) : [];
      let kind = "descrizione";
      if (!blocks.length) { blocks = toBlocks(s.intro); kind = "introduzione"; }
      if (!blocks.length) continue;
      const res = { lang, title: page.title, url: page.url, kind, blocks, sex: sexInfo(page.text, lang) };
      cacheSet(key, res);
      return res;
    }
    return null;
  }

  /**
   * Maschio e femmina dal testo della voce: le frasi che ne parlano e se dicono che i
   * sessi sono simili. { kind: "different" | "similar" | "unknown", sentences: [...] }
   */
  function sexInfo(text, lang) {
    const sentences = text.replace(/\n+/g, " ").split(/(?<=[.!?])\s+(?=[A-ZÀ-Ý])/);
    const about = lang === "it" ? /\b(maschi[oe]?|femmin[ae]|dimorfismo|sessi)\b/i : /\b(males?|females?|dimorphi\w*|sexes)\b/i;
    const similar = lang === "it"
      ? /(sessi|maschi(o)? e (la )?femmin[ae])[^.]{0,80}\b(simili|uguali|identic[ie]|indistinguibili|non distinguibili|si somigliano)\b|(dimorfismo sessuale)[^.]{0,40}\b(assente|scarso|poco (evidente|marcato)|lieve|non (è )?(evidente|marcato|presente))\b|\b(privo|priva|assenza) di dimorfismo|\bnon (presenta|mostra) dimorfismo/i
      : /(sexes|male and female)[^.]{0,80}\b(alike|similar|identical|indistinguishable)\b|\b(no|little|slight) (obvious )?sexual dimorphism|\bmonomorphic\b/i;
    const hits = sentences.filter(s => about.test(s) && s.length < 400).slice(0, 5);
    const kind = similar.test(text) ? "similar" : hits.length ? "different" : "unknown";
    return { kind, sentences: kind === "similar" ? hits.filter(s => similar.test(s)).slice(0, 2) : hits };
  }

  /** Una foto da Wikimedia Commons il cui titolo contiene la specie e "male"/"female". */
  async function sexPhoto(sci, sex) {
    const key = `diario_sexphoto_${sex}_${sci}`;
    const cached = cacheGet(key);
    if (cached) return cached.url ? cached : null;
    const q = `intitle:"${sci}" intitle:${sex}${sex === "male" ? " -intitle:female" : ""} -intitle:juvenile -intitle:egg -intitle:map`;
    const url = "https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrnamespace=6&gsrlimit=6"
      + `&gsrsearch=${encodeURIComponent(q)}&prop=imageinfo&iiprop=url|mime|extmetadata&iiurlwidth=480`;
    let res = {};
    try {
      const r = await fetch(url);
      if (r.ok) {
        const pages = Object.values((await r.json()).query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
        const p = pages.find(x => /image\/(jpeg|png|webp)/.test(x.imageinfo?.[0]?.mime || ""));
        if (p) {
          const ii = p.imageinfo[0], m = ii.extmetadata || {};
          const strip = (h) => String(h || "").replace(/<[^>]+>/g, "").trim();
          res = { url: ii.thumburl || ii.url, page: ii.descriptionurl, author: strip(m.Artist?.value).slice(0, 80), license: strip(m.LicenseShortName?.value) };
        }
      }
    } catch { return null; }
    cacheSet(key, res);
    return res.url ? res : null;
  }

  async function gbifKey(sci) {
    const key = `diario_gbif_${sci}`;
    const cached = cacheGet(key);
    if (cached) return cached;
    const r = await fetch(`https://api.gbif.org/v1/species/match?name=${encodeURIComponent(sci)}&kingdom=Animalia`);
    if (!r.ok) throw new Error(`GBIF ${r.status}`);
    const j = await r.json();
    const k = j.usageKey ? { key: j.acceptedUsageKey || j.usageKey, name: j.scientificName, family: j.family, order: j.order } : null;
    if (k) cacheSet(key, k);
    return k;
  }

  /**
   * Il nome del posto (paese o città, con la provincia) per una posizione, da
   * OpenStreetMap Nominatim. Una richiesta alla volta, al massimo una al secondo
   * (regole d'uso di Nominatim), e in cache per posizione arrotondata (~100 m).
   */
  let queue = Promise.resolve();
  function placeName(lat, lon) {
    if (lat == null || lon == null) return Promise.resolve(null);
    const key = `diario_place_${lat.toFixed(3)}_${lon.toFixed(3)}`;
    const cached = cacheGet(key);
    if (cached) return Promise.resolve(cached);
    const run = queue.then(async () => {
      const again = cacheGet(key);
      if (again) return again;
      const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=14&accept-language=it&lat=${lat}&lon=${lon}`);
      await new Promise(res => setTimeout(res, 1100));
      if (!r.ok) return null;
      const j = await r.json();
      const a = j.address || {};
      const town = a.village || a.town || a.city || a.municipality || a.hamlet || a.suburb || a.county;
      if (!town) return null;
      const area = a["ISO3166-2-lvl6"] ? a["ISO3166-2-lvl6"].split("-").pop() : (a.county && a.county !== town ? a.county : a.state);
      const label = area && area !== town ? `${town} (${area})` : town;
      const res = { label, country: a.country || "" };
      cacheSet(key, res);
      return res;
    });
    queue = run.catch(() => null);
    return run.catch(() => null);
  }

  window.DiarioInfo = { description, gbifKey, placeName, sexPhoto, sexInfo };
})();
