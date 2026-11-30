// Tests v14.2 (2026-11-30): auto-chat que se cura solo, LID real del bot,
// recomendación de combos sin precio genérico engañoso, .guardar citando
// en el auto-chat, "me interesa" pregunta perfil/completa antes de los
// datos de pago, y todas las variantes de perfil del catálogo (Netflix
// compartido $100, privado $140, completa $300).
// Lógica pura (privado-logica.js) + fixture del auto-chat. Se corren con:
// node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BrokenSessionTracker,
  buildComboRecommendation,
  buildSelfChatKnowledgeEntries,
  buildCatalogFromParsed,
  decideClientReply,
  findKnowledgeAnswer,
  isSelfChatJid,
  parseCatalogHtml,
  profileVariantLabel
} from '../privado-logica.js';

// ---- Fixture: trozo del catálogo real con dos variantes de Netflix ----

const CATALOG_HTML_V142 = `<html><head><title>STREAMING DIGITAL | Catálogo</title></head><body>
<script>
const profiles = [
  ["Netflix Premium compartido","NETFLIX","netflix","Perfil individual 4K · 1 pantalla",100],
  ["Netflix Privado","NETFLIX","netflix","Perfil individual · 1 pantalla",140],
  ["Disney+","DISNEY+","disney","Perfil individual",65]
];
const accounts = [
  ["Netflix Premium","NETFLIX","netflix","Cuenta completa · 1 mes",300],
  ["Disney+","DISNEY+","disney","Cuenta completa",150]
];
const combos = [
  {name:"Combo Especial",type:"Cuarteto",items:["Netflix Premium compartido","Fox One","Spotify Premium","YouTube Premium"],price:250},
  {name:"Cuarteto Netflix",type:"Cuarteto",items:["Netflix Premium compartido","YouTube Premium","Fox One","Apple TV"],price:250}
];
const procedures = [];
</script></body></html>`;

// ---- Fix 1: el auto-chat roto se reinicia solo (mismo umbral que clientes) ----

test('v14.2: el contador de sesiones rotas llega a reset al tercer mensaje sin descifrar del LID propio', () => {
  // El auto-chat (LID propio 84276083171546) usa el mismo BrokenSessionTracker
  // que los clientes: al tercer mensaje seguido sin descifrar toca reinicio.
  const tracker = new BrokenSessionTracker();
  assert.equal(tracker.noteUndecryptable('84276083171546'), 'wait');
  assert.equal(tracker.noteUndecryptable('84276083171546'), 'wait');
  assert.equal(tracker.noteUndecryptable('84276083171546'), 'reset');
  assert.equal(tracker.noteUndecryptable('84276083171546'), 'already', 'no se reinicia dos veces seguidas');
});

test('v14.2: un mensaje legible del auto-chat limpia el contador y permite reiniciar de nuevo', () => {
  const tracker = new BrokenSessionTracker();
  tracker.noteUndecryptable('84276083171546');
  tracker.noteUndecryptable('84276083171546');
  tracker.noteUndecryptable('84276083171546');
  tracker.noteDecrypted('84276083171546');
  assert.equal(tracker.noteUndecryptable('84276083171546'), 'wait');
  assert.equal(tracker.noteUndecryptable('84276083171546'), 'wait');
  assert.equal(tracker.noteUndecryptable('84276083171546'), 'reset', 'se puede volver a reiniciar tras sanar');
});

// ---- Fix 2: el LID propio del bot es 84276083171546 ----

const BOT_USER_REAL = { id: '529931813099@s.whatsapp.net', lid: '84276083171546@lid', jid: '529931813099@s.whatsapp.net' };

test('v14.2: el auto-chat se detecta con el LID real del bot (84276083171546)', () => {
  assert.equal(isSelfChatJid('84276083171546@lid', BOT_USER_REAL, '529931813099'), true);
  assert.equal(isSelfChatJid('529931813099@s.whatsapp.net', BOT_USER_REAL, '529931813099'), true);
});

test('v14.2: el LID del Business (58145737052244) NO es el auto-chat del bot', () => {
  // El 58145737052244 es el LID del número Business (9934076547), no del
  // bot: la fixture vieja lo usaba como LID propio y era un error.
  assert.equal(isSelfChatJid('58145737052244@lid', BOT_USER_REAL, '529931813099'), false);
  assert.equal(isSelfChatJid('58145737052244@lid', { id: '529931813099@s.whatsapp.net', lid: '58145737052244@lid', jid: '529931813099@s.whatsapp.net' }, '529931813099'), true, 'con ese LID como identidad del socket sí lo sería: por eso importa usar el LID real');
});

// ---- Fix 3: el precio genérico no engaña cuando el combo con la plataforma cuesta más ----

test('v14.2: al preguntar por Spotify el cuarteto se ofrece a $250 (Combo Especial), no a $180', () => {
  // El único cuarteto con Spotify es el Combo Especial ($250); el cuarteto
  // más barato en general es $180. Antes el bot encabezaba con $180 y el
  // cliente veía un precio que no existe para un cuarteto con Spotify.
  const named = [
    { name: 'Combo Especial', type: 'Cuarteto', items: ['Netflix Premium compartido', 'Fox One', 'Spotify Premium', 'YouTube Premium'], price: 250 },
    { name: 'Cuarteto Netflix', type: 'Cuarteto', items: ['Netflix Premium compartido', 'YouTube Premium', 'Fox One', 'Apple TV'], price: 250 }
  ];
  const rec = buildComboRecommendation(['spotify'], { 2: 90, 3: 150, 4: 180 }, named);
  const firstBlock = rec.split('\n\n')[0];
  assert.ok(firstBlock.includes('4 plataformas'), 'la oferta genérica incluye el cuarteto');
  assert.ok(firstBlock.includes('$250'), 'el cuarteto con Spotify se ofrece a $250, no a $180');
  assert.ok(!firstBlock.includes('$180'), 'el genérico de $180 NO se ofrece para un cuarteto con Spotify');
  assert.ok(rec.includes('Combo Especial'), 'se lista el Combo Especial con Spotify');
  assert.ok(!rec.includes('Cuarteto Netflix'), 'el cuarteto sin Spotify NO se lista');
  assert.ok(rec.includes('Como opción más barata'), 'el dúo queda al final como alternativa barata');
});

test('v14.2: si el combo nombrado con la plataforma es más barato que el genérico, se usa ese', () => {
  const named = [
    { name: 'Trío Disney Max Vix', type: 'Trío', items: ['Disney+', 'Max', 'ViX Premium'], price: 140 }
  ];
  const rec = buildComboRecommendation(['disney'], { 2: 90, 3: 150, 4: 180 }, named);
  const firstBlock = rec.split('\n\n')[0];
  assert.ok(firstBlock.includes('$140'), 'el trío con Disney se ofrece a $140 (el nombrado más barato)');
  assert.ok(!firstBlock.includes('$150'), 'no se usa el genérico de $150 cuando el nombrado es más barato');
});

test('v14.2: sin combos nombrados con la plataforma, la oferta genérica sigue con su precio', () => {
  const rec = buildComboRecommendation(['disney'], { 2: 90, 3: 150, 4: 180 }, []);
  assert.ok(rec.includes('$90'), 'sin nombrados, el genérico sigue valiendo');
  assert.ok(rec.includes('$150'));
  assert.ok(rec.includes('$180'));
});

// ---- Fix 4: .guardar citando en el auto-chat guarda el texto como dato ----

test('v14.2: citar una lista de precios en el auto-chat guarda una entrada por plataforma', () => {
  const entries = buildSelfChatKnowledgeEntries('Netflix compartido $100, privado $140, cuenta completa $300');
  assert.equal(entries.length, 1, 'una entrada para Netflix');
  assert.equal(entries[0].question, '¿cuánto cuesta Netflix?');
  assert.equal(entries[0].answer, 'Netflix compartido $100, privado $140, cuenta completa $300');
  // El cliente que pregunte por el precio la encuentra.
  const hit = findKnowledgeAnswer('¿cuánto cuesta Netflix?', entries);
  assert.ok(hit, 'la entrada guardada responde la pregunta del cliente');
  assert.ok(hit.entry.answer.includes('$100'));
});

test('v14.2: citar un saludo en el auto-chat lo guarda como dato suelto', () => {
  const entries = buildSelfChatKnowledgeEntries('Hola, buenos días, ¿en qué te puedo ayudar?');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].question, 'Hola, buenos días, ¿en qué te puedo ayudar?');
  assert.equal(entries[0].answer, 'Hola, buenos días, ¿en qué te puedo ayudar?');
});

test('v14.2: citar un texto vacío no guarda nada', () => {
  assert.deepEqual(buildSelfChatKnowledgeEntries(''), []);
  assert.deepEqual(buildSelfChatKnowledgeEntries('   '), []);
  assert.deepEqual(buildSelfChatKnowledgeEntries(null), []);
});

// ---- Fix 5: "me interesa" pregunta perfil/completa antes de los datos de pago ----

const CATALOG_PAGO = {
  stock: 'Netflix Perfil $100\nDisney+ Perfil $65, Completa $150',
  pago: 'Mercado Pago 722969013574123528',
  combos: '• Combo Especial (Netflix + Fox One + Spotify Premium + YouTube Premium): $250\nCombo de 4 plataformas: $250',
  platforms: { netflix: 'Compartido $100, Privado $140, Completa $300', disney: 'Perfil $65, Completa $150' }
};

test('v14.2: "me interesa Netflix" muestra precios y pregunta perfil/completa, sin datos de pago', () => {
  const r = decideClientReply({
    text: 'me interesa Netflix', hasImage: false,
    conv: { state: 'greeted', platforms: [], kind: null, comboOffered: false },
    catalog: CATALOG_PAGO, kbEntries: [], now: Date.now()
  });
  const joined = r.replies.join('\n');
  assert.ok(joined.includes('$100'), 'muestra el compartido');
  assert.ok(joined.includes('$140'), 'muestra el privado');
  assert.ok(joined.includes('$300'), 'muestra la cuenta completa');
  assert.ok(joined.includes('perfil'), 'pregunta perfil o cuenta completa');
  assert.ok(!joined.includes('Mercado Pago'), 'NO manda los datos de pago todavía');
  assert.ok(!joined.includes('DATOS PARA TRANSFERIR'), 'NO manda los datos de pago todavía');
  assert.equal(r.nextState, 'asked-kind');
  assert.deepEqual(r.platforms, ['netflix']);
});

test('v14.2: "me interesa Netflix perfil" sí manda los datos de pago', () => {
  const r = decideClientReply({
    text: 'me interesa Netflix perfil', hasImage: false,
    conv: { state: 'greeted', platforms: [], kind: null, comboOffered: false },
    catalog: CATALOG_PAGO, kbEntries: [], now: Date.now()
  });
  const joined = r.replies.join('\n');
  assert.ok(joined.includes('Mercado Pago'), 'con el tipo ya elegido sí manda los datos');
  assert.equal(r.nextState, 'wants');
  assert.equal(r.kind, 'perfil');
});

test('v14.2: "quiero" con el tipo ya elegido sigue mandando los datos (sin regresión)', () => {
  const r = decideClientReply({
    text: 'quiero', hasImage: false,
    conv: { state: 'asked-kind', platforms: ['netflix'], kind: 'perfil', comboOffered: true },
    catalog: CATALOG_PAGO, kbEntries: [], now: Date.now()
  });
  assert.ok(r.replies.join(' ').includes('Mercado Pago'));
  assert.equal(r.nextState, 'wants');
});

// ---- Fix 6: todas las variantes de perfil del catálogo ----

test('v14.2: profileVariantLabel saca la variante del nombre del catálogo', () => {
  assert.equal(profileVariantLabel({ name: 'Netflix Premium compartido', brand: 'NETFLIX' }), 'Compartido');
  assert.equal(profileVariantLabel({ name: 'Netflix Privado', brand: 'NETFLIX' }), 'Privado');
  assert.equal(profileVariantLabel({ name: 'Disney+', brand: 'DISNEY+' }), 'Perfil', 'nombre igual a la marca -> Perfil');
  assert.equal(profileVariantLabel({ name: 'ViX Premium', brand: 'ViX' }), 'Perfil', 'solo queda Premium -> Perfil');
  assert.equal(profileVariantLabel({}), 'Perfil');
});

test('v14.2: buildCatalogFromParsed guarda las dos variantes de Netflix (compartido $100 y privado $140)', () => {
  const built = buildCatalogFromParsed(parseCatalogHtml(CATALOG_HTML_V142));
  assert.ok(built.stock.includes('Netflix Premium compartido — Perfil: $100'), built.stock);
  assert.ok(built.stock.includes('Netflix Privado — Perfil: $140'), built.stock);
  assert.ok(built.stock.includes('Netflix Premium — Cuenta completa: $300'), built.stock);
  assert.equal(built.platforms.netflix, 'Compartido $100, Privado $140, Completa $300');
  assert.equal(built.platforms.disney, 'Perfil $65, Completa $150', 'con una sola variante el texto queda igual que antes');
  assert.ok(built.combos.includes('Combo Especial (Netflix Premium compartido + Fox One + Spotify Premium + YouTube Premium): $250'), built.combos);
});

test('v14.2: "¿cuánto cuesta Netflix?" muestra las tres variantes del catálogo', () => {
  const built = buildCatalogFromParsed(parseCatalogHtml(CATALOG_HTML_V142));
  const catalog = { stock: built.stock, pago: '', combos: built.combos, platforms: built.platforms };
  const r = decideClientReply({
    text: '¿cuánto cuesta Netflix?', hasImage: false,
    conv: { state: 'greeted', platforms: [], kind: null, comboOffered: false },
    catalog, kbEntries: [], now: Date.now()
  });
  const joined = r.replies.join('\n');
  assert.ok(joined.includes('$100'), 'muestra el compartido de $100');
  assert.ok(joined.includes('$140'), 'muestra el privado de $140');
  assert.ok(joined.includes('$300'), 'muestra la cuenta completa de $300');
  assert.ok(joined.includes('perfil'), 'pregunta perfil o cuenta completa');
});
