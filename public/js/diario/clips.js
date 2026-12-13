/**
 * AviSound – registrazioni per la ricerca.
 *
 *  - WAV mono 16 bit a 32 kHz (la frequenza a cui lavora BirdNET+ V3.0), con i metadati
 *    scritti dentro il file (chunk LIST/INFO: titolo, data, software, commento JSON),
 *    così restano attaccati alla registrazione anche se la condividi da sola.
 *  - Nome del file leggibile: 2026-12-13_10-09-15_Cyanocitta-cristata_64.wav
 *  - Esportazione di tutte le registrazioni in un unico ZIP con metadata.csv e metadata.json.
 *  - Condivisione con il menu del telefono (File, AirDrop, Mail, app di iNaturalist...).
 *
 * Classic script: window.DiarioClips.
 */
(() => {
  const APP = "AviSound";
  const MODEL = { audio: "BirdNET+ V3.0 Global 10K FP16 (BNL)", geo: "BirdNET+ Geomodel V4.0", license: "Apache-2.0" };

  /* ---------------- WAV ---------------- */

  function ascii(view, offset, text) { for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i) & 0x7f); }

  /** Un sotto-chunk INFO (testo ASCII, lunghezza pari). */
  function infoChunk(id, text) {
    const bytes = new TextEncoder().encode(text + "\0");
    const len = bytes.length + (bytes.length % 2);
    const buf = new Uint8Array(8 + len);
    const v = new DataView(buf.buffer);
    ascii(v, 0, id); v.setUint32(4, bytes.length, true);
    buf.set(bytes, 8);
    return buf;
  }

  function encodeWav(samples, sampleRate, info = {}) {
    // Normalizza dolcemente se il segnale è molto basso o satura (non cambia la forma)
    const pcm = new DataView(new ArrayBuffer(samples.length * 2));
    if (samples instanceof Int16Array) {
      for (let i = 0; i < samples.length; i++) pcm.setInt16(i * 2, samples[i], true);
    } else {
      let peak = 0;
      for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
      const gain = peak > 0.99 ? 0.99 / peak : 1;   // solo se satura
      for (let i = 0; i < samples.length; i++) {
        const v = Math.max(-1, Math.min(1, samples[i] * gain));
        pcm.setInt16(i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      }
    }
    const chunks = Object.entries(info).filter(([, t]) => t).map(([id, t]) => infoChunk(id, String(t)));
    const listLen = 4 + chunks.reduce((n, c) => n + c.length, 0);
    const header = new DataView(new ArrayBuffer(44));
    const dataLen = pcm.byteLength;
    const riffLen = 36 + dataLen + (chunks.length ? 8 + listLen : 0);
    ascii(header, 0, "RIFF"); header.setUint32(4, riffLen, true); ascii(header, 8, "WAVE");
    ascii(header, 12, "fmt "); header.setUint32(16, 16, true); header.setUint16(20, 1, true); header.setUint16(22, 1, true);
    header.setUint32(24, sampleRate, true); header.setUint32(28, sampleRate * 2, true); header.setUint16(32, 2, true); header.setUint16(34, 16, true);
    ascii(header, 36, "data"); header.setUint32(40, dataLen, true);
    const parts = [header.buffer, pcm.buffer];
    if (chunks.length) {
      const lh = new DataView(new ArrayBuffer(12));
      ascii(lh, 0, "LIST"); lh.setUint32(4, listLen, true); ascii(lh, 8, "INFO");
      parts.push(lh.buffer, ...chunks);
    }
    return new Blob(parts, { type: "audio/wav" });
  }

  /* ---------------- metadati ---------------- */

  const pad = (n) => String(n).padStart(2, "0");
  function localStamp(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
  }
  /** Ora locale con il fuso, es. 2026-12-13T10:09:15+01:00 */
  function isoLocal(d) {
    const off = -d.getTimezoneOffset(), sign = off >= 0 ? "+" : "-", a = Math.abs(off);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
  }

  function fileName(meta) {
    const d = new Date(meta.recordedAt);
    const sci = (meta.final?.sci || meta.predicted.sci).replace(/[^A-Za-z]+/g, "-");
    return `${localStamp(d)}_${sci}_${Math.round(meta.predicted.score * 100)}.wav`;
  }

  /** La registrazione con i metadati aggiornati (stato della conferma) dentro il file. */
  function buildWav(clip, obs, session) {
    const meta = metaFor(clip, obs, session);
    const title = `${meta.final?.name || meta.predicted.name} (${meta.final?.sci || meta.predicted.sci})`;
    const wav = encodeWav(clip.samples, clip.sampleRate, {
      INAM: title,
      ICRD: meta.recordedAtLocal,
      ISFT: `${APP} ${meta.app.version} - ${MODEL.audio}`,
      ICMT: JSON.stringify(meta),
    });
    return { wav, meta, name: fileName(meta) };
  }

  function metaFor(clip, obs, session) {
    const status = obs?.status || "pending";
    return {
      app: { name: APP, version: clip.appVersion || "" },
      recordedAt: clip.recordedAt,
      recordedAtLocal: isoLocal(new Date(clip.recordedAt)),
      durationSec: Math.round((clip.samples.length / clip.sampleRate) * 100) / 100,
      sampleRate: clip.sampleRate,
      location: session?.lat != null ? { lat: session.lat, lon: session.lon, accuracyM: session.accuracy ?? null, place: session.place || null } : null,
      predicted: { sci: clip.sci, name: clip.name, score: clip.score, windowStartSec: 1 },
      candidates: clip.candidates || [],
      geoscore: clip.geoscore ?? null,
      model: MODEL,
      settings: clip.settings || null,
      audioNote: "Audio dopo guadagno e filtro passa-alto dell'app, ricampionato a 32 kHz; l'analisi riguarda gli ultimi 3 s (il primo secondo è contesto).",
      review: {
        status,                                   // pending | confirmed | rejected
        confirmedBy: obs?.manual ? "utente" : (status === "confirmed" ? "automatico" : null),
        chosenFrom: obs?.chosenFrom || null,      // se hai scelto una specie simile al posto di quella proposta
      },
      final: status === "confirmed" ? { sci: obs.sci, name: obs.name } : null,
    };
  }

  /* ---------------- ZIP (senza compressione: il WAV non si comprime molto) ---------------- */

  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  async function makeZip(files) {
    const enc = new TextEncoder();
    const local = [], central = [];
    let offset = 0;
    const now = new Date();
    const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    for (const f of files) {
      const data = f.data instanceof Blob ? new Uint8Array(await f.data.arrayBuffer()) : enc.encode(f.data);
      const name = enc.encode(f.name);
      const crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
      lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true); lh.setUint32(14, crc, true);
      lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
      local.push(lh.buffer, name, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
      ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true); ch.setUint32(16, crc, true);
      ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true);
      ch.setUint32(42, offset, true);
      central.push(ch.buffer, name);
      offset += 30 + name.length + data.length;
    }
    const centralSize = central.reduce((n, p) => n + (p.byteLength ?? p.length), 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, centralSize, true); end.setUint32(16, offset, true);
    return new Blob([...local, ...central, end.buffer], { type: "application/zip" });
  }

  const CSV_COLS = ["file", "data_ora_locale", "data_ora_utc", "durata_s", "specie_proposta", "nome_proposto", "punteggio", "stato_revisione",
    "specie_confermata", "nome_confermato", "scelta_al_posto_di", "candidati", "punteggio_geo", "latitudine", "longitudine", "precisione_m", "luogo",
    "modello", "soglia", "sensibilita", "guadagno", "passa_alto_hz", "versione_app"];

  function csvRow(name, m) {
    const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const s = m.settings || {};
    return [name, m.recordedAtLocal, m.recordedAt, m.durationSec, m.predicted.sci, m.predicted.name, m.predicted.score.toFixed(3), m.review.status,
      m.final?.sci, m.final?.name, m.review.chosenFrom, (m.candidates || []).map(c => `${c.sci} ${c.score.toFixed(2)}`).join(" | "),
      m.geoscore, m.location?.lat, m.location?.lon, m.location?.accuracyM, m.location?.place,
      m.model.audio, s.threshold, s.sensitivity, s.inputGain, s.highpassHz, m.app.version].map(q).join(",");
  }

  /* ---------------- condivisione ---------------- */

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  /** Il menu Condividi del telefono; se il browser non lo permette, scarica il file. */
  async function share(blob, name, text) {
    const file = new File([blob], name, { type: blob.type });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name, text }); return "shared"; }
      catch (e) { if (e.name === "AbortError") return "cancelled"; }
    }
    download(blob, name);
    return "downloaded";
  }

  /** Float32 (-1..1) a Int16, per tenere la registrazione in metà spazio. */
  function toInt16(f32) {
    let peak = 0;
    for (let i = 0; i < f32.length; i++) peak = Math.max(peak, Math.abs(f32[i]));
    const gain = peak > 0.99 ? 0.99 / peak : 1;
    const out = new Int16Array(f32.length);
    for (let i = 0; i < f32.length; i++) { const v = Math.max(-1, Math.min(1, f32[i] * gain)); out[i] = v < 0 ? v * 0x8000 : v * 0x7fff; }
    return out;
  }

  window.DiarioClips = { toInt16, encodeWav, buildWav, metaFor, makeZip, csvRow, CSV_COLS, share, download, fileName, MODEL };
})();
