/**
 * AviSound – l'uscita che sopravvive alle interruzioni (public/js/diario/live.js).
 *
 * live.js gira qui in Node, in un contesto vm, con un archivio in memoria al posto di
 * IndexedDB (stessi metodi di DiarioDB usati da live.js) e un localStorage condiviso.
 * "Ricaricare la pagina" = caricare live.js di nuovo in un contesto nuovo, con lo stesso
 * archivio e lo stesso localStorage: la memoria della pagina si perde, i dati restano.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SRC = readFileSync(new URL('../public/js/diario/live.js', import.meta.url), 'utf8');
const MIN = 60 * 1000;
const T0 = Date.parse('2026-12-13T10:00:00Z');

/** Il telefono: archivio, localStorage e orologio, che restano tra un caricamento e l'altro. */
function phone() {
  const sessions = new Map(), observations = new Map();
  const ls = new Map();
  let uid = 0;
  const DiarioDB = {
    async putSession(s) { sessions.set(s.id, structuredClone(s)); },
    async putObservations(list) { for (const o of list) observations.set(o.id, structuredClone(o)); },
    async sessionObservations(id) { return [...observations.values()].filter(o => o.sessionId === id).map(o => structuredClone(o)); },
    async session(id) { return sessions.has(id) ? structuredClone(sessions.get(id)) : undefined; },
    async deleteSession(id) { sessions.delete(id); for (const [k, o] of observations) if (o.sessionId === id) observations.delete(k); },
    async putClip() {},
    settings: () => ({ autoSave: 0.70, pending: 0.40, minWindows: 2, rareGeo: 0.01, clips: 'none', research: false }),
    research: () => false,
    dayKey: (d) => d.toISOString().slice(0, 10),
    uid: () => `sess-${++uid}`,
  };
  const localStorage = {
    getItem: k => (ls.has(k) ? ls.get(k) : null),
    setItem: (k, v) => ls.set(k, String(v)),
    removeItem: k => ls.delete(k),
  };
  const timers = [];
  const p = { now: T0, sessions, observations, ls, DiarioDB, localStorage };
  /** Esegue il salvataggio periodico in attesa (il timer di 5 s di live.js). */
  p.flush = async () => { while (timers.length) await timers.shift()(); };
  /** Carica la pagina: un'istanza nuova di live.js. */
  p.load = () => {
    const win = {};
    const ctx = {
      window: win, DiarioDB, localStorage, navigator: {}, console, Intl, Date, JSON, Math, Map, Set, Promise, Number, String, Error,
      document: { getElementById: () => null, addEventListener() {} },
      // Solo il salvataggio periodico (5 s) si può far scattare; il resto non parte mai
      setTimeout: (fn, ms) => { if (ms <= 5000) timers.push(fn); return timers.length; },
      clearTimeout() { timers.length = 0; }, setInterval: () => 0, clearInterval() {},
    };
    vm.runInNewContext(SRC, ctx);
    win.Diario._test.setClock(() => p.now);
    return win.Diario;
  };
  return p;
}

const bird = (sci, confidence, geoscore = 0.5) => ({ scientificName: sci, commonName: sci, commonNameI18n: sci, confidence, geoscore, isSound: false });
/** Una finestra analizzata ogni secondo, per n secondi. */
async function hear(p, D, list, n = 3) {
  for (let i = 0; i < n; i++) { p.now += 1000; D.onWindow(list, list); }
}

test('cambio pagina e ritorno entro 2 minuti: stessa uscita, stesso id', async () => {
  const p = phone();
  let D = p.load();
  await D.start(() => null);
  await hear(p, D, [bird('Parus major', 0.9)]);
  await D.stop('interrotta');                       // si apre il Diario: pagehide
  const id = [...p.sessions.keys()][0];

  p.now += 60 * 1000;
  D = p.load();                                     // si torna su Ascolta: pagina nuova
  const info = D.interruption();
  assert.equal(info.resumable, true);
  assert.equal(info.at, T0 + 3000);
  await D.start(() => null);
  await hear(p, D, [bird('Erithacus rubecula', 0.8)]);
  await D.stop('utente');

  assert.equal(p.sessions.size, 1, 'nessuna uscita in più');
  assert.deepEqual([...p.sessions.keys()], [id]);
  const obs = [...p.observations.values()];
  assert.equal(obs.length, 2);
  assert.ok(obs.every(o => o.sessionId === id));
  assert.equal(p.observations.get(`${id}|Parus major`).windows, 3, 'le finestre di prima restano');
  assert.equal(p.sessions.get(id).end != null, true);
});

test('pagina chiusa dal sistema senza stop: vale come interruzione all\'ultima attività', async () => {
  const p = phone();
  let D = p.load();
  await D.start(() => null);
  await hear(p, D, [bird('Turdus merula', 0.85)]);
  await p.flush();                                  // salvataggio periodico: segna l'ultima attività
  const lastSeen = p.now;
  assert.equal(JSON.parse(p.ls.get(D._test.OPEN_KEY)).stato, 'ascolto');
  // Nessuno stop: il sistema chiude la pagina

  p.now += 30 * 1000;
  D = p.load();
  const info = D.interruption();
  assert.ok(info, 'avviso presente');
  assert.equal(info.at, lastSeen);
  assert.equal(info.resumable, true);
  await D.start(() => null);
  assert.equal(p.sessions.size, 1);
  assert.equal(p.observations.size, 1);
});

test('ritorno dopo più di 2 minuti: uscita conclusa, ne nasce una nuova', async () => {
  const p = phone();
  let D = p.load();
  await D.start(() => null);
  await hear(p, D, [bird('Parus major', 0.9)]);
  await D.stop('interrotta');

  p.now += 3 * MIN;
  D = p.load();
  const info = D.interruption();
  assert.equal(info.resumable, false);             // avviso: "quell'uscita è conclusa"
  await D.start(() => null);
  assert.equal(p.sessions.size, 2, 'l\'uscita vecchia (con una specie) resta, più quella nuova');
});

test('un\'uscita conclusa senza nessuna specie viene tolta anche dopo un cambio pagina', async () => {
  const p = phone();
  let D = p.load();
  await D.start(() => null);
  await hear(p, D, [bird('Parus major', 0.2)]);    // sotto il 40%: ignorata
  await D.stop('interrotta');
  assert.equal(p.sessions.size, 1);

  p.now += 5 * MIN;
  D = p.load();
  await D.start(() => null);
  assert.equal(p.sessions.size, 1, 'resta solo la nuova');
});

test('stop con il tasto Ferma: nessun avviso, ma Avvia entro 2 minuti continua la stessa uscita', async () => {
  const p = phone();
  let D = p.load();
  await D.start(() => null);
  await hear(p, D, [bird('Parus major', 0.9)]);
  await D.stop('utente');
  p.now += 30 * 1000;
  D = p.load();
  assert.equal(D.interruption(), null);
  await D.start(() => null);
  assert.equal(p.sessions.size, 1);
});

test('stessa pagina: stop e nuovo avvio entro 2 minuti non creano uscite doppie', async () => {
  const p = phone();
  const D = p.load();
  await D.start(() => null);
  await hear(p, D, [bird('Parus major', 0.9)]);
  await D.stop('interrotta');
  p.now += 20 * 1000;
  assert.equal(D.interruption().resumable, true);
  await D.start(() => null);
  assert.equal(D.interruption(), null, 'mentre si ascolta nessun avviso');
  await hear(p, D, [bird('Parus major', 0.9)]);
  await D.stop('utente');
  assert.equal(p.sessions.size, 1);
  assert.equal(p.observations.size, 1);
  assert.equal([...p.observations.values()][0].windows, 6);
});

test('un secondo stop non sposta l\'ora dell\'interruzione', async () => {
  const p = phone();
  const D = p.load();
  await D.start(() => null);
  await hear(p, D, [bird('Parus major', 0.9)]);
  await D.stop('utente');
  const at = p.now;
  p.now += 5000;
  await D.stop('interrotta');                       // es. pagehide dopo un altro stop
  const info = D.interruption();
  assert.equal(info.at, at);
});

test('le scelte fatte a mano restano dopo la ripresa', async () => {
  const p = phone();
  let D = p.load();
  await D.start(() => null);
  await hear(p, D, [bird('Turdus merula', 0.5)]);  // da confermare
  await D.stop('interrotta');
  const id = [...p.sessions.keys()][0];
  const key = `${id}|Turdus merula`;
  assert.equal(p.observations.get(key).status, 'pending');
  // Nel Diario la correggi in un'altra specie
  Object.assign(p.observations.get(key), { status: 'confirmed', manual: true, chosenFrom: 'Turdus merula', sci: 'Turdus philomelos', name: 'Tordo bottaccio' });

  p.now += MIN;
  D = p.load();
  await D.start(() => null);
  await hear(p, D, [bird('Turdus merula', 0.55)]);
  await D.stop('utente');
  assert.equal(p.observations.size, 1, 'nessuna osservazione doppia');
  const o = p.observations.get(key);
  assert.equal(o.sci, 'Turdus philomelos');
  assert.equal(o.status, 'confirmed');
  assert.equal(o.manual, true);
});

test('chiudere l\'avviso non chiude l\'uscita', async () => {
  const p = phone();
  let D = p.load();
  await D.start(() => null);
  await hear(p, D, [bird('Parus major', 0.9)]);
  await D.stop('interrotta');
  p.now += 30 * 1000;
  D = p.load();
  D.dismissInterruption();
  assert.equal(D.interruption(), null);
  await D.start(() => null);
  assert.equal(p.sessions.size, 1);
});

test('dati senza puntatore (versioni precedenti): il primo avvio apre un\'uscita nuova come prima', async () => {
  const p = phone();
  p.sessions.set('vecchia', { id: 'vecchia', start: '2026-12-01T08:00:00Z', end: '2026-12-01T09:00:00Z', lat: null, lon: null });
  p.observations.set('vecchia|Parus major', { id: 'vecchia|Parus major', sessionId: 'vecchia', sci: 'Parus major', status: 'confirmed', best: 0.9, windows: 4 });
  const D = p.load();
  assert.equal(D.interruption(), null);
  await D.start(() => null);
  assert.equal(p.sessions.size, 2);
  assert.ok(p.sessions.has('vecchia') && p.observations.has('vecchia|Parus major'), 'i dati vecchi restano intatti');
});

test('un secondo avvio mentre si ascolta non apre un\'altra uscita', async () => {
  const p = phone();
  const D = p.load();
  await D.start(() => null);
  await hear(p, D, [bird('Parus major', 0.9)]);
  await D.start(() => null);
  await D.stop('utente');
  assert.equal(p.sessions.size, 1);
});
