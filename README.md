# AviSound

Web app per il telefono che riconosce gli uccelli dal canto e **tiene da sola il diario delle uscite**:
data, ora, posizione e specie trovate, senza salvare l'audio.

- **Ascolta**: riconoscimento in tempo reale nel browser, anche offline (BirdNET+ V3.0).
- **Diario automatico**: sopra il 70% la specie è salvata; tra 40% e 70% va in *Da confermare*, con le specie simili; sotto è ignorata. Le specie rare per la zona vanno sempre confermate.
- **Calendario** delle uscite e **Le mie specie**.
- **Scheda specie**: nome scientifico, descrizione da Wikipedia, mappa dei punti in cui l'hai trovata, mappa mondiale GBIF.
- **Backup** (JSON) ed esportazione CSV. I dati restano solo sul telefono.

## Pubblicazione

Ogni push su `main` costruisce il sito e lo pubblica su GitHub Pages
(`.github/workflows/eleventy_deploy.yaml`). Nelle impostazioni del repository:
*Settings → Pages → Source: GitHub Actions*. L'indirizzo sarà `https://<utente>.github.io/<nome-repository>/`.

In locale: `npm install` e poi `PATH_PREFIX=/diario-canti/ npm run serve` (al primo avvio scarica i modelli, circa 90 MB).

## Riconoscimenti e licenze

- Basata su [Real Time PWA](https://github.com/birdnet-team/real-time-pwa) di BirdNET-Team (codice MIT, vedi `LICENSE`).
  Diario, calendario, schede specie e mappe sono aggiunte di questo progetto, anch'esse MIT.
- Modelli BirdNET+ V3.0 e Geomodel V4.0 (Cornell Lab of Ornithology e TU Chemnitz): Apache 2.0, con la
  [politica d'uso responsabile](https://github.com/birdnet-team/birdnet-live-app/blob/main/ACCEPTABLE_USE.md).
  Vengono scaricati in fase di build, non sono nel repository. Questo progetto è indipendente e non è approvato da BirdNET.
- **BirdBox (AGPL-3.0) non fa parte di questa app**: il suo modello non viene pubblicato né caricato.
- Descrizioni: Wikipedia (CC BY-SA 4.0). Mappe: GBIF.org, © OpenStreetMap, Leaflet (BSD-2-Clause).

## Da fare (idee)

- **Riconoscimento da foto**: carichi una foto (anche dalla Sony) e l'app propone la specie, con il modello aperto BioCLIP (MIT) filtrato per zona e periodo; data e luogo letti dalla foto. Da fare più avanti.
- **Curiosità per specie**: da documenti forniti dall'utente, riscritte con parole nostre e con la fonte, in `public/data/curiosita.json` (`{"Nome scientifico": [{"text": "...", "source": "..."}]}`).
