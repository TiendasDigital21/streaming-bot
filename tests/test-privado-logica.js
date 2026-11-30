// Tests de la lógica pura del asistente privado (privado-logica.js).
// No necesitan Baileys ni base de datos. Se corren con: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  norm, timeGreeting, detectGreeting, greetingReply, extractPlatforms,
  parseComboPrices, buildComboRecommendation,
  buildComboOffer, detectWant, detectNo, detectAskStock, detectKind,
  findInStock, buildStockText, buildBankDetailsText, buildReceiptAck,
  buildAdminReceiptNotice, nextFollowup, decideClientReply,
  FOLLOWUP_MS, FAREWELL_AFTER_FOLLOWUP_MS
} from '../privado-logica.js';

const CATALOG = {
  stock: 'Netflix Perfil $100\nDisney+ Perfil $65, Completa $150\nParamount+ Perfil $65',
  pago: 'Mercado Pago 722969013574123528\nBeneficiario: Rosario Torres Jerónimo',
  combos: 'Combo 3 plataformas $150, Combo 4 plataformas $170',
  platforms: {
    disney: 'Perfil $65, Completa $150',
    paramount: 'Perfil $65',
    netflix: 'Perfil $100, Completa $300'
  }
};

test('norm quita acentos y mayúsculas', () => {
  assert.equal(norm('Buenos Días, ¿tienen Disney+?'), 'buenos dias tienen disney+');
  assert.equal(norm('  ViX   Premium  '), 'vix premium');
});

test('detectGreeting reconoce los tres saludos', () => {
  assert.equal(detectGreeting('buenos días'), 'buenos días');
  assert.equal(detectGreeting('Buenas tardes'), 'buenas tardes');
  assert.equal(detectGreeting('buenas noches'), 'buenas noches');
  assert.equal(detectGreeting('hola'), null);
  assert.equal(detectGreeting('¿tienen disney?'), null);
});

test('greetingReply usa el saludo del cliente', () => {
  assert.ok(greetingReply('buenas tardes').startsWith('Buenas tardes, ¿le puedo ayudar en algo?'));
  assert.ok(greetingReply('buenos días').startsWith('Buenos días, ¿le puedo ayudar en algo?'));
});

test('timeGreeting por hora de Villahermosa', () => {
  const morning = new Date('2026-11-27T09:00:00-06:00');
  const afternoon = new Date('2026-11-27T15:00:00-06:00');
  const night = new Date('2026-11-27T21:00:00-06:00');
  assert.equal(timeGreeting(morning), 'buenos días');
  assert.equal(timeGreeting(afternoon), 'buenas tardes');
  assert.equal(timeGreeting(night), 'buenas noches');
});

test('extractPlatforms detecta plataformas y alias', () => {
  assert.deepEqual(extractPlatforms('¿tienen Disney?'), ['disney']);
  assert.deepEqual(extractPlatforms('deme Paramount, Disney y Claro Video'), ['paramount', 'disney', 'claro']);
  assert.deepEqual(extractPlatforms('quiero HBO Max'), ['hbo']);
  assert.deepEqual(extractPlatforms('hola'), []);
  assert.deepEqual(extractPlatforms('¿tienen Netflix y Prime Video?'), ['netflix', 'prime video']);
});

test('parseComboPrices lee los combos del admin; sin combos subidos no hay precios (Rtj 16:44)', () => {
  assert.deepEqual(parseComboPrices(''), {}, 'sin combos no hay valores por defecto');
  assert.deepEqual(parseComboPrices('Combo 2 plataformas $90, combo 3 $140'), { 2: 90, 3: 140 });
  assert.equal(parseComboPrices('combo de 4 plataformas $200')['4'], 200);
  assert.deepEqual(parseComboPrices('Dúo Violeta $90, Trío Esmeralda $150, Cuarteto Titanio $180'), { 2: 90, 3: 150, 4: 180 });
  assert.deepEqual(parseComboPrices('Disney perfil $65, completa $150'), {}, 'los precios de perfil no son combos');
});

test('buildComboRecommendation recomienda solo los tamaños subidos; sin combos devuelve null', () => {
  assert.equal(buildComboRecommendation(['paramount'], {}), null, 'sin combos no recomienda');
  const txt = buildComboRecommendation(['paramount'], parseComboPrices(CATALOG.combos));
  assert.ok(txt.includes('$150'));
  assert.ok(txt.includes('$170'));
  assert.ok(txt.includes('Paramount'));
  assert.ok(txt.includes('Disney, Netflix, Prime Video, Crunchyroll, ViX Premium, YouTube Premium, Apple TV, Claro Video y Universal+'));
  const duo = buildComboRecommendation(['disney'], parseComboPrices('Dúo $90'));
  assert.ok(duo.includes('$90'));
  assert.ok(!duo.includes('$150'), 'no menciona tamaños que no subió el admin');
});

test('buildComboOffer cobra 3 plataformas $150', () => {
  const txt = buildComboOffer(['paramount', 'disney', 'claro'], parseComboPrices(CATALOG.combos));
  assert.ok(txt.includes('$150'));
  assert.ok(txt.includes('Paramount+, Disney+ y Claro Video'));
  assert.equal(buildComboOffer(['netflix'], parseComboPrices('')), null);
});

test('detectWant / detectNo / detectAskStock', () => {
  assert.equal(detectWant('quiero Disney'), true);
  assert.equal(detectWant('deme Paramount'), false, '"deme" pide la oferta de combo, no cobra directo');
  assert.equal(detectWant('hola'), false);
  assert.equal(detectNo('no gracias'), true);
  assert.equal(detectNo('no me interesa'), true);
  assert.equal(detectNo('quiero'), false);
  assert.equal(detectAskStock('¿qué cuentas tienen?'), true);
  assert.equal(detectAskStock('mándame la lista de precios'), true);
  assert.equal(detectAskStock('quiero Disney'), false);
});

test('detectKind distingue perfil y completa', () => {
  assert.equal(detectKind('perfil'), 'perfil');
  assert.equal(detectKind('cuenta completa'), 'completa');
  assert.equal(detectKind('privada'), 'completa');
  assert.equal(detectKind('hola'), null);
});

test('findInStock encuentra la línea de la plataforma', () => {
  assert.equal(findInStock(CATALOG.stock, 'disney'), 'Disney+ Perfil $65, Completa $150');
  assert.equal(findInStock(CATALOG.stock, 'spotify'), null);
});

test('buildStockText usa el stock y los combos del admin', () => {
  const txt = buildStockText(CATALOG);
  assert.ok(txt.includes('Netflix Perfil $100'));
  assert.ok(txt.includes('COMBOS'));
  assert.equal(buildStockText({ stock: '', pago: '', combos: '', platforms: {} }), null);
});

test('nextFollowup: seguimiento a los 10 min, despedida 10 min después', () => {
  const now = Date.now();
  const conv = { state: 'browsing', lastMsgAt: now - FOLLOWUP_MS - 1000, followupSentAt: null };
  assert.equal(nextFollowup(conv, now), 'followup');
  const early = { state: 'browsing', lastMsgAt: now - 60 * 1000, followupSentAt: null };
  assert.equal(nextFollowup(early, now), null);
  const after = { state: 'browsing', lastMsgAt: now - 30 * 60 * 1000, followupSentAt: now - FAREWELL_AFTER_FOLLOWUP_MS - 1000 };
  assert.equal(nextFollowup(after, now), 'farewell');
  const receipt = { state: 'receipt', lastMsgAt: now - 60 * 60 * 1000, followupSentAt: null };
  assert.equal(nextFollowup(receipt, now), null, 'con comprobante no se persigue al cliente');
  const closed = { state: 'closed', lastMsgAt: now - 60 * 60 * 1000, followupSentAt: null };
  assert.equal(nextFollowup(closed, now), null);
});

// ---- Flujo completo del cliente (decideClientReply) ----

test('flujo: saludo -> plataforma -> perfil/completa -> quiero -> comprobante', () => {
  const now = Date.now();
  let r = decideClientReply({ text: 'buenos días', hasImage: false, conv: null, catalog: CATALOG, now });
  assert.ok(r.replies[0].startsWith('Buenos días, ¿le puedo ayudar en algo?'));
  assert.equal(r.nextState, 'greeted');

  r = decideClientReply({ text: '¿tienen Disney?', hasImage: false, conv: { state: 'greeted', platforms: [], kind: null, comboOffered: false }, catalog: CATALOG, now });
  assert.ok(r.replies.join(' ').includes('Perfil $65'));
  assert.ok(r.replies.join(' ').includes('perfil'));
  assert.ok(r.replies.join(' ').includes('$150'), 'recomienda el combo');
  assert.equal(r.nextState, 'asked-kind');
  assert.deepEqual(r.platforms, ['disney']);

  r = decideClientReply({ text: 'perfil', hasImage: false, conv: { state: 'asked-kind', platforms: ['disney'], kind: null, comboOffered: true }, catalog: CATALOG, now });
  assert.ok(r.replies[0].includes('perfil'));
  assert.ok(r.replies[0].includes('quiero'));

  r = decideClientReply({ text: 'quiero Disney perfil', hasImage: false, conv: { state: 'browsing', platforms: ['disney'], kind: 'perfil', comboOffered: true }, catalog: CATALOG, now });
  assert.ok(r.replies.join(' ').includes('Mercado Pago'));
  assert.ok(r.replies.join(' ').includes('comprobante'));
  assert.equal(r.nextState, 'wants');

  r = decideClientReply({ text: '', hasImage: true, conv: { state: 'wants', platforms: ['disney'], kind: 'perfil', comboOffered: true }, catalog: CATALOG, now });
  assert.ok(r.replies[0].includes('Ok, unos minutos por favor'));
  assert.ok(r.replies[0].includes('entregamos su acceso'));
  assert.equal(r.nextState, 'receipt');
  assert.equal(r.notifyAdmin.kind, 'receipt');
});

test('flujo: cliente pide combo de 3 y el bot cobra $150', () => {
  const r = decideClientReply({
    text: 'deme Paramount, Disney y Claro Video', hasImage: false,
    conv: { state: 'greeted', platforms: [], kind: null, comboOffered: false },
    catalog: CATALOG, now: Date.now()
  });
  assert.ok(r.replies.join(' ').includes('$150'));
  assert.deepEqual(r.platforms, ['paramount', 'disney', 'claro']);
});

test('flujo: cliente dice que no -> despedida y cierre', () => {
  const r = decideClientReply({
    text: 'no gracias', hasImage: false,
    conv: { state: 'browsing', platforms: ['disney'], kind: null, comboOffered: true },
    catalog: CATALOG, now: Date.now()
  });
  assert.ok(r.replies[0].includes('Que tenga'));
  assert.equal(r.nextState, 'closed');
});

test('flujo: "¿qué cuentas tienen?" manda el stock del admin', () => {
  const r = decideClientReply({
    text: '¿qué cuentas tienen?', hasImage: false,
    conv: null, catalog: CATALOG, now: Date.now()
  });
  assert.ok(r.replies.join(' ').includes('Netflix Perfil $100'));
  assert.equal(r.nextState, 'browsing');
});

test('flujo: sin .pago configurado avisa al admin en lugar de inventar datos', () => {
  const noPago = { ...CATALOG, pago: '' };
  // v14.2: "quiero Netflix" sin tipo elegido pregunta primero perfil o
  // cuenta completa (todavía no se avisa al admin: el cliente aún no
  // eligió qué quiere comprar).
  const r = decideClientReply({
    text: 'quiero Netflix', hasImage: false,
    conv: { state: 'browsing', platforms: ['netflix'], kind: null, comboOffered: true },
    catalog: noPago, now: Date.now()
  });
  assert.ok(!r.replies.join(' ').includes('Mercado Pago'));
  assert.ok(r.replies.join(' ').includes('perfil'), 'primero pregunta perfil o cuenta completa');
  assert.equal(r.notifyAdmin, null, 'sin tipo elegido todavía no se avisa al admin');
  assert.equal(r.nextState, 'asked-kind');
  // Con el tipo ya elegido y sin .pago, avisa al admin en lugar de
  // inventar datos bancarios.
  const r2 = decideClientReply({
    text: 'quiero Netflix perfil', hasImage: false,
    conv: { state: 'asked-kind', platforms: ['netflix'], kind: null, comboOffered: true },
    catalog: noPago, now: Date.now()
  });
  assert.ok(!r2.replies.join(' ').includes('Mercado Pago'));
  assert.equal(r2.notifyAdmin.kind, 'no-pago');
  assert.equal(r2.nextState, 'wants');
});

test('buildAdminReceiptNotice lleva cliente, plataformas y aviso manual', () => {
  const txt = buildAdminReceiptNotice('Juan', '529991112233', ['disney'], 'perfil');
  assert.ok(txt.includes('Juan (529991112233)'));
  assert.ok(txt.includes('Disney+'));
  assert.ok(txt.includes('manualmente'));
});

test('buildReceiptAck es el texto de Rtj: "ok, unos minutos por favor"', () => {
  assert.ok(buildReceiptAck().includes('Ok, unos minutos por favor, en un momento le entregamos su acceso.'));
});

test('buildBankDetailsText pide el comprobante tras la transferencia', () => {
  const txt = buildBankDetailsText('CLABE 123');
  assert.ok(txt.includes('CLABE 123'));
  assert.ok(txt.includes('mándame tu comprobante'));
});
