/**
 * AviSound – modalità di ascolto (pagina Ascolta, impostazioni).
 * Tre profili che impostano insieme le regolazioni del riconoscimento; chi vuole
 * le cambia una per una in "Opzioni avanzate" (il profilo diventa "personalizzato").
 */
(() => {
  const PROFILES = {
    standard: {
      values: { thresholdRange: 35, sensitivityRange: 1.0, inferenceRateRange: 1.0, inputGainRange: 1.0, rumbleFilterRange: 200 },
      text: "Regolazioni consigliate: mostra le specie dal 35% e taglia i rumori bassi (vento, traffico).",
    },
    lontani: {
      values: { thresholdRange: 30, sensitivityRange: 1.2, inferenceRateRange: 1.0, inputGainRange: 3.0, rumbleFilterRange: 300 },
      text: "Alza il volume del microfono e la sensibilità, e taglia più vento e traffico. Sente gli uccelli lontani, ma può sbagliare un po' di più.",
    },
    pro: {
      values: { thresholdRange: 20, sensitivityRange: 1.1, inferenceRateRange: 1.0, inputGainRange: 1.0, rumbleFilterRange: 100 },
      text: "Mostra anche i segnali deboli (dal 20%), filtra il meno possibile e apre tutte le regolazioni: filtri, spettrogramma, modelli. Il diario usa comunque le sue soglie.",
      advanced: true,
    },
  };
  const KEY = "avisound_profile";
  let applying = false;

  function current() {
    try { return localStorage.getItem(KEY) || "standard"; } catch { return "standard"; }
  }
  function show(name) {
    document.querySelectorAll("#profileGroup .preset").forEach(b => b.classList.toggle("active", b.dataset.profile === name));
    const text = document.getElementById("profileText");
    if (text) text.textContent = PROFILES[name]?.text || "Personalizzata: hai cambiato le regolazioni in Opzioni avanzate.";
  }
  function apply(name) {
    const p = PROFILES[name];
    if (!p) return;
    applying = true;
    for (const [id, v] of Object.entries(p.values)) {
      const input = document.getElementById(id);
      if (!input) continue;
      input.value = v;
      input.dispatchEvent(new Event("input"));
    }
    applying = false;
    try { localStorage.setItem(KEY, name); } catch { /* niente */ }
    const adv = document.getElementById("advancedSettings");
    if (adv && p.advanced) adv.open = true;
    show(name);
  }

  window.addEventListener("load", () => {
    const group = document.getElementById("profileGroup");
    if (!group) return;
    group.querySelectorAll(".preset").forEach(b => b.onclick = () => apply(b.dataset.profile));
    // Una regolazione cambiata a mano: il profilo diventa "personalizzato"
    Object.keys(PROFILES.standard.values).forEach(id => {
      document.getElementById(id)?.addEventListener("input", () => {
        if (applying) return;
        try { localStorage.setItem(KEY, "custom"); } catch { /* niente */ }
        show("custom");
      });
    });
    show(current());
  });
})();
