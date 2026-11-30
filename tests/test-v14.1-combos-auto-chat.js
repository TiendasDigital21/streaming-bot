// Tests v14.1 (2026-11-30): recomendación de combos solo con la
// plataforma preguntada (Rtj: Disney solo está en tríos y cuartetos, y
// el bot recomendaba dúos sin Disney) y auto-chat del bot (sock.user).
// Lógica pura (privado-logica.js). Se corren con: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  comboItemMatchesPlatform,
  comboContainsPlatform,
  buildComboRecommendation,
  buildComboListReply,
  decideClientReply,
  isSelfChatJid
} from '../privado-logica.js';

// Catálogo de Rtj (como lo deja .url): Disney solo está en el trío y en
// el cuarteto; los dúos no lo traen. Precios genéricos: dúo $90.
const COMBOS_RTJ = [
  { name: 'Dúo Netflix Prime', type: 'Dúo', items: ['Netflix', 'Prime Video'], price: 90 },
  { name: 'Dúo Max ViX', type: 'Dúo', items: ['Max', 'ViX Premium'], price: 90 },
  { name: 'Trío Disney Max Vix', type: 'Trío', items: ['Disney+', 'Max', 'ViX Premium'], price: 200 },
  { name: 'Cuarteto Disney Netflix Prime Vix', type: 'Cuarteto', items: ['Disney+', 'Netflix', 'Prime Video', 'ViX Premium'], price: 250 }
];
const PRICES_RTJ = { 2: 90, 3: 150, 4: 180 };
const COMBOS_TXT = '• Dúo Netflix Prime (Netflix + Prime Video): $90\n' +
  '• Dúo Max ViX (Max + ViX Premium): $90\n' +
  '• Trío Disney Max Vix (Disney+ + Max + ViX Premium): $200\n' +
  '• Cuarteto Disney Netflix Prime Vix (Disney+ + Netflix + Prime Video + ViX Premium): $250\n' +
  'Combo de 2 plataformas: $90\nCombo de 3 plataformas: $150\nCombo de 4 plataformas: $180';

// ---- comboItemMatchesPlatform / comboContainsPlatform ----

test('v14.1: un ítem de combo se reconoce por etiqueta y alias', () => {
  assert.equal(comboItemMatchesPlatform('Disney+', 'disney'), true);
  assert.equal(comboItemMatchesPlatform('Max', 'hbo'), true);
  assert.equal(comboItemMatchesPlatform('ViX Premium', 'vix'), true);
  assert.equal(comboItemMatchesPlatform('Prime Video', 'prime video'), true);
  assert.equal(comboItemMatchesPlatform('Netflix', 'disney'), false);
  assert.equal(comboItemMatchesPlatform('Prime Video', 'disney'), false);
  assert.equal(comboItemMatchesPlatform('Disney+ Perfil', 'disney'), true, 'el ítem puede traer el tipo de cuenta');
});

test('v14.1: comboContainsPlatform revisa los ítems del combo', () => {
  assert.equal(comboContainsPlatform({ items: ['Netflix', 'Prime Video'] }, ['disney']), false);
  assert.equal(comboContainsPlatform({ items: ['Disney+', 'Max'] }, ['disney']), true);
  assert.equal(comboContainsPlatform({ items: [] }, ['disney']), false);
  assert.equal(comboContainsPlatform(null, ['disney']), false);
});

// ---- buildComboRecommendation: solo combos con la plataforma ----

test('v14.1: al preguntar por Disney solo recomienda los combos que traen Disney', () => {
  const rec = buildComboRecommendation(['disney'], PRICES_RTJ, COMBOS_RTJ);
  assert.ok(rec.includes('Trío Disney Max Vix (Disney+ + Max + ViX Premium): *$200*'), 'el trío con Disney sí se recomienda');
  assert.ok(rec.includes('Cuarteto Disney Netflix Prime Vix'), 'el cuarteto con Disney sí se recomienda');
  assert.ok(!rec.includes('Dúo Netflix Prime'), 'el dúo sin Disney NO se recomienda');
  assert.ok(!rec.includes('Dúo Max ViX'), 'el dúo sin Disney NO se recomienda');
  // La oferta genérica solo cubre trío y cuarteto (los tamaños con Disney).
  const firstBlock = rec.split('\n\n')[0];
  assert.ok(firstBlock.includes('3 plataformas'), 'la oferta genérica incluye el trío');
  assert.ok(firstBlock.includes('4 plataformas'), 'la oferta genérica incluye el cuarteto');
  assert.ok(!firstBlock.includes('2 plataformas'), 'la oferta genérica NO ofrece el dúo como primera opción');
  // El dúo queda al final como opción más barata.
  assert.ok(rec.includes('Como opción más barata'), 'el dúo se menciona al final como alternativa barata');
  assert.ok(rec.includes('$90'), 'la alternativa barata trae su precio');
  assert.ok(rec.includes('Puedes elegir uno de los ya armados o armar el tuyo'), 'se dice que puede elegir o armar el suyo');
});

test('v14.1: si ningún combo nombrado trae la plataforma, no se lista ninguno', () => {
  const soloDuos = COMBOS_RTJ.slice(0, 2);
  const rec = buildComboRecommendation(['disney'], PRICES_RTJ, soloDuos);
  assert.ok(rec, 'sí hay recomendación (ármalo tú)');
  assert.ok(!rec.includes('Dúo Netflix Prime'), 'ningún combo sin Disney se lista');
  assert.ok(!rec.includes('Dúo Max ViX'), 'ningún combo sin Disney se lista');
  assert.ok(!rec.includes('Estos son los combos que tengo'), 'no hay lista de combos nombrados');
  assert.ok(rec.includes('$90'), 'la oferta genérica (ármalo tú) sigue con su precio');
});

test('v14.1: si ya hay un dúo con la plataforma, no se duplica como alternativa', () => {
  const conDuo = [
    { name: 'Dúo Disney Netflix', type: 'Dúo', items: ['Disney+', 'Netflix'], price: 150 },
    { name: 'Trío Disney Max Vix', type: 'Trío', items: ['Disney+', 'Max', 'ViX Premium'], price: 200 }
  ];
  const rec = buildComboRecommendation(['disney'], { 2: 120, 3: 170 }, conDuo);
  assert.ok(rec.includes('Dúo Disney Netflix'), 'el dúo con Disney sí se recomienda');
  assert.ok(!rec.includes('Como opción más barata'), 'no se repite el dúo como alternativa');
});

test('v14.1: decideClientReply recomienda solo combos con Disney al preguntar por ella', () => {
  const catalog = {
    stock: 'Disney+ Perfil $65, Completa $150\nNetflix Perfil $100',
    pago: '',
    combos: COMBOS_TXT,
    platforms: { disney: 'Perfil $65, Completa $150' }
  };
  const out = decideClientReply({
    text: 'tienes Disney',
    hasImage: false,
    conv: { state: 'greeted', platforms: [], kind: null, comboOffered: false },
    catalog,
    kbEntries: [],
    now: Date.now()
  });
  const joined = out.replies.join('\n');
  assert.match(joined, /Disney\+.*\$65.*\$150/, 'da el precio individual de Disney');
  assert.ok(joined.includes('Trío Disney Max Vix'), 'recomienda el trío con Disney');
  assert.ok(joined.includes('Cuarteto Disney Netflix Prime Vix'), 'recomienda el cuarteto con Disney');
  assert.ok(!joined.includes('Dúo Netflix Prime'), 'NO recomienda el dúo sin Disney');
  assert.ok(!joined.includes('Dúo Max ViX'), 'NO recomienda el dúo sin Disney');
  assert.ok(joined.includes('Como opción más barata'), 'ofrece el dúo como alternativa barata al final');
});

// ---- buildComboListReply con filtro por plataforma ----

test('v14.1: "tienes combos con Disney" solo lista los combos con Disney', () => {
  const reply = buildComboListReply(COMBOS_TXT, null, ['disney']);
  assert.ok(reply.includes('Trío Disney Max Vix'), 'lista el trío con Disney');
  assert.ok(reply.includes('Cuarteto Disney Netflix Prime Vix'), 'lista el cuarteto con Disney');
  assert.ok(!reply.includes('Dúo Netflix Prime'), 'no lista el dúo sin Disney');
  assert.ok(!reply.includes('Dúo Max ViX'), 'no lista el dúo sin Disney');
});

test('v14.1: "tienes combos" sin plataforma sigue listando todos', () => {
  const reply = buildComboListReply(COMBOS_TXT);
  assert.ok(reply.includes('Dúo Netflix Prime'), 'sin plataforma se listan todos');
  assert.ok(reply.includes('Trío Disney Max Vix'), 'sin plataforma se listan todos');
});

// ---- isSelfChatJid: el auto-chat se detecta por la identidad del socket ----

// v14.2: el LID propio del bot es 84276083171546 (el de su número
// 9931813099). El 58145737052244 es el LID del Business (9934076547), no
// del bot: la fixture vieja probaba el auto-chat contra el LID
// equivocado y nunca verificó la detección con el LID real.
const BOT_USER = { id: '529931813099@s.whatsapp.net', lid: '84276083171546@lid', jid: '529931813099@s.whatsapp.net' };

test('v14.1: el auto-chat se detecta aunque llegue como LID', () => {
  // El auto-chat con el LID propio: antes se perdía porque resolver el
  // LID a número fallaba y el bot lo trataba como chat de cliente.
  assert.equal(isSelfChatJid('84276083171546@lid', BOT_USER, '529931813099'), true);
  assert.equal(isSelfChatJid('529931813099@s.whatsapp.net', BOT_USER, '529931813099'), true);
  assert.equal(isSelfChatJid('9931813099@s.whatsapp.net', BOT_USER, '529931813099'), true, 'el número sin 52 también es el auto-chat');
});

test('v14.1: un chat de cliente NO es el auto-chat', () => {
  assert.equal(isSelfChatJid('521234567890@s.whatsapp.net', BOT_USER, '529931813099'), false);
  assert.equal(isSelfChatJid('99999999999999@lid', BOT_USER, '529931813099'), false);
  assert.equal(isSelfChatJid('', BOT_USER, '529931813099'), false);
});

test('v14.1: sin sock.user el LID propio no se puede confirmar (por eso se usa el socket)', () => {
  // Sin la identidad del socket, un LID no se puede ligar al número del
  // bot: este es el hueco que dejaba .url y .activar en silencio.
  assert.equal(isSelfChatJid('84276083171546@lid', null, '529931813099'), false);
  assert.equal(isSelfChatJid('9931813099@s.whatsapp.net', null, '529931813099'), true, 'por número sí se detecta sin el socket');
});
