// v13.5 (29 nov 2026): dos fallos del bot privado que reportó Rtj por
// nota de voz (11:27). (1) El bot soltaba los precios sin que se los
// pidieran: cualquier mención de una plataforma (p. ej. "te mando el
// acceso de Disney") disparaba las líneas de precio. Ahora solo muestra
// precios cuando el cliente PREGUNTA ("tienes Disney", "tiene perfil de
// Disney", "tiene cuenta de Disney", "cuánto cuesta"); si solo la
// menciona, el bot escucha y pregunta qué necesita. (2) El bot no
// entendía los combos: preguntar por combos de 2, 3 o 4 plataformas caía
// en "No te entendí" porque no había un paso para la palabra "combo".
// Ahora el bot lee cada sección del catálogo y muestra los combos que
// sí tiene el admin (nombrados y por tamaño). Nada de esto toca el .n
// (v13.3/v13.4), los grupos ni la Tienda.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectAskPlatform, detectAskCombo, comboSizeFromText,
  parseComboList, buildComboListReply, decideClientReply
} from '../privado-logica.js';

const CATALOG = {
  stock: 'Netflix Perfil $100\nDisney+ Perfil $65, Completa $150\nParamount+ Perfil $65',
  pago: 'Mercado Pago 722969013574123528\nBeneficiario: Rosario Torres Jerónimo',
  combos: '• Dúo Netflix Disney (Netflix + Disney+): $150\n• Trío Disney Max Vix (Disney+ + Max + ViX Premium): $200\nCombo de 2 plataformas: $120\nCombo de 3 plataformas: $170\nCombo de 4 plataformas: $210',
  platforms: {
    disney: 'Perfil $65, Completa $150',
    netflix: 'Perfil $100',
    paramount: 'Perfil $65'
  }
};
const now = Date.now();
const conv = (state = 'greeted', platforms = [], kind = null, comboOffered = false) =>
  ({ state, platforms, kind, comboOffered });
const reply = (text, c = conv()) =>
  decideClientReply({ text, hasImage: false, conv: c, catalog: CATALOG, now });
const joined = (r) => r.replies.join('\n');

// ---- (1) detectAskPlatform: preguntar vs. solo mencionar ----
test('v13.5: preguntar por una plataforma sí dispara precios', () => {
  for (const q of [
    'tienes Disney', 'tiene perfil de Disney', 'tiene cuenta de Disney',
    'tienes Disney?', '¿tienen Disney?', 'cuánto cuesta Disney',
    'qué precio tiene Disney', 'hay Disney', 'vendes Disney',
    'tienes perfil de Netflix'
  ]) assert.ok(detectAskPlatform(q), `debió detectar pregunta: ${q}`);
});

test('v13.5: solo mencionar la plataforma NO es preguntar', () => {
  for (const q of [
    'Disney', 'te mando el acceso de Disney', 'te mando el acceso de Vix',
    'mi Disney', 'hola', 'ya te mandé el comprobante de Disney'
  ]) assert.ok(!detectAskPlatform(q), `no debió detectar pregunta: ${q}`);
});

// ---- (1) flujo: sin pregunta no hay precios ----
test('v13.5: mandar un acceso de Disney no suelta precios', () => {
  const r = reply('te mando el acceso de Disney');
  assert.ok(!joined(r).includes('$'), `soltó precios sin que se los pidieran: ${joined(r)}`);
  assert.ok(/te escucho/i.test(joined(r)), `debió escuchar, no dar precios: ${joined(r)}`);
  assert.deepEqual(r.platforms, ['disney']);
});

test('v13.5: solo decir "Disney" no suelta precios', () => {
  const r = reply('Disney');
  assert.ok(!joined(r).includes('$'), `soltó precios con solo mencionar: ${joined(r)}`);
});

test('v13.5: preguntar "tienes Disney" sí muestra los precios', () => {
  const r = reply('tienes Disney');
  assert.ok(joined(r).includes('Perfil $65'), `no mostró el precio: ${joined(r)}`);
  assert.ok(/perfil|cuenta completa/i.test(joined(r)), `no preguntó perfil o completa: ${joined(r)}`);
});

test('v13.5: preguntar "tiene perfil de Disney" muestra precios y confirma el tipo', () => {
  const r = reply('tiene perfil de Disney');
  assert.ok(joined(r).includes('Perfil $65'), `no mostró el precio: ${joined(r)}`);
  assert.ok(/perfil/i.test(joined(r)), `no confirmó perfil: ${joined(r)}`);
});

test('v13.5: tras escuchar, contestar "perfil" muestra el precio', () => {
  const first = reply('Disney');
  assert.ok(!joined(first).includes('$'));
  const second = reply('perfil', conv('browsing', ['disney']));
  assert.ok(joined(second).includes('Perfil $65'), `no mostró el precio al contestar perfil: ${joined(second)}`);
  assert.ok(/Perfecto/i.test(joined(second)), `no confirmó: ${joined(second)}`);
});

// ---- (2) combos: detección y tamaño ----
test('v13.5: detectAskCombo y comboSizeFromText', () => {
  assert.ok(detectAskCombo('tienes combos'));
  assert.ok(detectAskCombo('combo de 2 plataformas'));
  assert.ok(detectAskCombo('un combo de tres'));
  assert.ok(!detectAskCombo('tienes Disney'));
  assert.equal(comboSizeFromText('combo de 2 plataformas'), 2);
  assert.equal(comboSizeFromText('combo de tres'), 3);
  assert.equal(comboSizeFromText('un cuarteto'), 4);
  assert.equal(comboSizeFromText('tienes combos'), null);
});

test('v13.5: parseComboList lee nombrados y precios por tamaño', () => {
  const { named, sizePrice } = parseComboList(CATALOG.combos);
  assert.equal(named.length, 2);
  assert.deepEqual(named[0].items, ['Netflix', 'Disney+']);
  assert.equal(named[0].price, 150);
  assert.equal(named[1].items.length, 3);
  assert.equal(sizePrice[2], 120);
  assert.equal(sizePrice[3], 170);
  assert.equal(sizePrice[4], 210);
});

// ---- (2) flujo: preguntar por combos ya no es "no te entendí" ----
test('v13.5: "tienes combos?" muestra los combos del catálogo', () => {
  const r = reply('tienes combos?');
  assert.ok(!/no te entend/i.test(joined(r)), `siguió sin entender: ${joined(r)}`);
  assert.ok(joined(r).includes('Netflix + Disney+'), `no mostró los combos: ${joined(r)}`);
  assert.ok(joined(r).includes('$150'), `no mostró el precio del combo: ${joined(r)}`);
});

test('v13.5: "combo de 3 plataformas" muestra solo los de 3', () => {
  const r = reply('combo de 3 plataformas');
  assert.ok(joined(r).includes('Disney+ + Max + ViX Premium'), `no mostró el trío: ${joined(r)}`);
  assert.ok(!joined(r).includes('Netflix + Disney+'), `mostró un dúo en un combo de 3: ${joined(r)}`);
  assert.ok(joined(r).includes('$170'), `no mostró el precio del combo de 3: ${joined(r)}`);
});

test('v13.5: "combo de Netflix y Disney" ofrece el combo de 2', () => {
  const r = reply('combo de Netflix y Disney');
  assert.ok(/combo de \*2 plataformas\*/i.test(joined(r)), `no ofreció el combo de 2: ${joined(r)}`);
  assert.ok(joined(r).includes('$120'), `no mostró el precio del combo de 2: ${joined(r)}`);
});

test('v13.5: sin combos cargados el bot no inventa precios', () => {
  const empty = { stock: '', pago: '', combos: '', platforms: {} };
  const r = decideClientReply({ text: 'tienes combos?', hasImage: false, conv: conv(), catalog: empty, now });
  assert.ok(!joined(r).includes('$'), `inventó precios de combo: ${joined(r)}`);
  assert.ok(/no tengo combos/i.test(joined(r)), `no avisó que no hay combos: ${joined(r)}`);
});

// ---- Regresión: lo demás sigue igual ----
test('v13.5: "quiero" sigue mandando los datos bancarios', () => {
  const r = reply('quiero Disney perfil', conv('browsing', ['disney'], 'perfil', true));
  assert.ok(joined(r).includes('Mercado Pago'), `no mandó los datos: ${joined(r)}`);
});

test('v13.5: pedir la lista sigue mostrando el stock', () => {
  const r = reply('qué precios tienes');
  assert.ok(joined(r).includes('CUENTAS DISPONIBLES'), `no mostró el stock: ${joined(r)}`);
});

test('v13.5: un saludo no suelta precios', () => {
  const r = reply('buenos días');
  assert.ok(!joined(r).includes('$'), `el saludo soltó precios: ${joined(r)}`);
});
