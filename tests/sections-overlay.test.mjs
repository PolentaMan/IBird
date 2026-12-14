/**
 * AviSound – le schede sopra l'ascolto (public/js/sections-overlay.js): quali link aprono
 * il pannello, quali chiudono, quali restano normali. Il comportamento nella pagina vera
 * (iframe, microfono che continua) va provato sul telefono.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const win = {};
vm.runInNewContext(readFileSync(new URL('../public/js/sections-overlay.js', import.meta.url), 'utf8'), { window: win, URL });
const { classify, tabFor } = win.AviSections._test;
const O = 'https://polentaman.github.io', P = '/IBird/';
const kind = (href) => classify(href, O, P).kind;

test('Ascolta è la pagina principale (con o senza index.html)', () => {
  assert.equal(kind(`${O}/IBird/`), 'home');
  assert.equal(kind(`${O}/IBird/index.html`), 'home');
  assert.equal(kind(`${O}/IBird/?x=1`), 'home');
});

test('le altre pagine dell\'app si aprono nel pannello', () => {
  for (const p of ['diario/', 'diario/#da-confermare', 'specie/?sci=Parus%20major', 'explore/', 'about/'])
    assert.equal(kind(`${O}/IBird/${p}`), 'section', p);
});

test('altri siti, file e altre app sullo stesso dominio restano link normali', () => {
  assert.equal(kind('https://it.wikipedia.org/wiki/Parus_major'), 'external');
  assert.equal(kind(`${O}/AltraApp/`), 'external');
  assert.equal(kind(`${O}/IBird/models/manifest.json`), 'external');
  assert.equal(kind(`${O}/IBird/img/dummy.webp`), 'external');
  assert.equal(kind('non un url'), 'external');
});

test('la scheda attiva nella barra in basso', () => {
  assert.equal(tabFor(`${O}/IBird/diario/`, P), 'diario');
  assert.equal(tabFor(`${O}/IBird/specie/?sci=X`, P), 'diario');
  assert.equal(tabFor(`${O}/IBird/explore/`, P), 'explore');
  assert.equal(tabFor(`${O}/IBird/about/`, P), 'about');
  assert.equal(tabFor(`${O}/IBird/`, P), '');
});
