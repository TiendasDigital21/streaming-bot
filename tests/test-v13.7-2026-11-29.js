// v13.7 (29 nov 2026): cuatro cosas del bot privado que pidió Rtj,
// SIN tocar nada de grupos (regla de Rtj 2026-11-29 13:13).
// (A) Comandos de admin desde su propio chat con el 9931813099 (auto-chat),
//   sin depender del Business.
// (B) .ver tolerante: el número con/sin 52 y 521, y buscar en sus renteros.
// (C) La recomendación de combos nombra las plataformas de cada combo,
//   no solo "de 2, 3 o 4 plataformas".
// (D) .guardar CITANDO un mensaje (como el .recargar de la Tienda):
//   Rtj cita su respuesta con .guardar y el bot guarda el par
//   pregunta-respuesta en lo aprendido para responder como él.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getQuotedMessage, numberCandidates, extractQAPairFromQuote,
  buildComboRecommendation, decideClientReply
} from '../privado-logica.js';

// ---- getQuotedMessage: leer el mensaje citado de Baileys ----
const quotedMsg = (quoted, participant) => ({
  message: { extendedTextMessage: { text: '.guardar', contextInfo: { quotedMessage: quoted, participant } } }
});

test('v13.7: cita como conversation', () => {
  const q = getQuotedMessage(quotedMsg({ conversation: 'sí tengo Disney, el perfil cuesta 65 pesos' }, '529931813099@s.whatsapp.net'));
  assert.deepEqual(q, { text: 'sí tengo Disney, el perfil cuesta 65 pesos', participantJid: '529931813099@s.whatsapp.net' });
});

test('v13.7: cita como extendedTextMessage y caption de imagen', () => {
  const q1 = getQuotedMessage(quotedMsg({ extendedTextMessage: { text: '¿qué precio tiene Disney?' } }, '529934076547@s.whatsapp.net'));
  assert.equal(q1.text, '¿qué precio tiene Disney?');
  const q2 = getQuotedMessage(quotedMsg({ imageMessage: { caption: 'comprobante' } }, '529934076547@s.whatsapp.net'));
  assert.equal(q2.text, 'comprobante');
});

test('v13.7: sin cita devuelve null', () => {
  assert.equal(getQuotedMessage({ message: { conversation: 'hola' } }), null);
  assert.equal(getQuotedMessage({ message: {} }), null);
});

// ---- numberCandidates: variantes con/sin 52 y 521 ----
test('v13.7: variantes de número', () => {
  assert.deepEqual(numberCandidates('9931633521'), ['9931633521', '529931633521']);
  assert.deepEqual(numberCandidates('529931633521'), ['529931633521', '9931633521']);
  assert.deepEqual(numberCandidates('5219931813099'), ['5219931813099', '529931813099']);
  assert.deepEqual(numberCandidates(''), []);
  assert.deepEqual(numberCandidates('993-163-3521'), ['9931633521', '529931633521']);
});

// ---- extractQAPairFromQuote: el par pregunta-respuesta ----
const TRANSCRIPT = [
  { role: 'client', text: 'Hola, buenos días! ¿Qué precio tiene el perfil de Disney?' },
  { role: 'bot', text: 'Hola! El perfil de Disney cuesta $65 y la completa $150. 😊' },
  { role: 'client', text: '¿Y HBO?' },
  { role: 'bot', text: 'HBO perfil $70, completa $140.' }
];

test('v13.7: citar SU respuesta guarda la pregunta del cliente', () => {
  const pair = extractQAPairFromQuote({
    quotedText: 'sí tengo Disney, el perfil cuesta 65 pesos y la cuenta completa, 150',
    quotedFromClient: false,
    transcript: TRANSCRIPT
  });
  assert.deepEqual(pair, {
    question: '¿Y HBO?',
    answer: 'sí tengo Disney, el perfil cuesta 65 pesos y la cuenta completa, 150'
  });
});

test('v13.7: citar la PREGUNTA del cliente toma la respuesta del bot', () => {
  const pair = extractQAPairFromQuote({
    quotedText: 'Hola, buenos días! ¿Qué precio tiene el perfil de Disney?',
    quotedFromClient: true,
    transcript: TRANSCRIPT
  });
  assert.deepEqual(pair, {
    question: 'Hola, buenos días! ¿Qué precio tiene el perfil de Disney?',
    answer: 'Hola! El perfil de Disney cuesta $65 y la completa $150. 😊'
  });
});

test('v13.7: citar pregunta sin respuesta después no inventa nada', () => {
  const sinRespuesta = [
    { role: 'client', text: 'Hola, buenos días! ¿Qué precio tiene el perfil de Disney?' },
    { role: 'bot', text: 'Hola! El perfil de Disney cuesta $65 y la completa $150. 😊' },
    { role: 'client', text: '¿Y HBO?' }
  ];
  const pair = extractQAPairFromQuote({
    quotedText: '¿Y HBO?',
    quotedFromClient: true,
    transcript: sinRespuesta
  });
  assert.deepEqual(pair, { question: '¿Y HBO?', answer: null });
});

test('v13.7: sin conversación no hay par', () => {
  assert.equal(extractQAPairFromQuote({ quotedText: 'algo', quotedFromClient: false, transcript: [] }), null);
  assert.equal(extractQAPairFromQuote({ quotedText: '', quotedFromClient: false, transcript: TRANSCRIPT }), null);
  assert.equal(extractQAPairFromQuote({ quotedText: 'respuesta', quotedFromClient: false, transcript: [{ role: 'bot', text: 'hola' }] }), null);
});

// ---- buildComboRecommendation: nombra los combos ----
const NAMED = [
  { name: 'Dúo Disney Netflix', type: 'Dúo', items: ['Disney+', 'Netflix'], price: 150 },
  { name: 'Trío Disney Max Vix', type: 'Trío', items: ['Disney+', 'Max', 'ViX Premium'], price: 200 }
];

test('v13.7: la recomendación nombra las plataformas de cada combo', () => {
  const rec = buildComboRecommendation(['disney'], { 2: 120, 3: 170 }, NAMED);
  assert.match(rec, /Dúo Disney Netflix \(Disney\+ \+ Netflix\): \*\$150\*/);
  assert.match(rec, /Trío Disney Max Vix \(Disney\+ \+ Max \+ ViX Premium\): \*\$200\*/);
  assert.match(rec, /combo de \*2 plataformas\*/);
});

test('v13.7: sin combos nombrados la recomendación queda igual que antes', () => {
  const rec = buildComboRecommendation(['disney'], { 2: 120, 3: 170 });
  assert.match(rec, /Te conviene el combo/);
  assert.doesNotMatch(rec, /Estos son los combos que tengo/);
});

test('v13.7: sin precios de combo no hay recomendación', () => {
  assert.equal(buildComboRecommendation(['disney'], {}, NAMED), null);
});

// ---- decideClientReply: la recomendación en el flujo nombra combos ----
test('v13.7: al preguntar por una plataforma el bot recomienda combos nombrados', () => {
  const catalog = {
    stock: 'Netflix Perfil $100\nDisney+ Perfil $65, Completa $150',
    pago: 'Mercado Pago 722969013574123528',
    combos: '• Dúo Netflix Disney (Netflix + Disney+): $150\n• Trío Disney Max Vix (Disney+ + Max + ViX Premium): $200\nCombo de 2 plataformas: $120\nCombo de 3 plataformas: $170',
    platforms: { disney: 'Perfil $65, Completa $150', netflix: 'Perfil $100' }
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
  assert.match(joined, /Dúo Netflix Disney \(Netflix \+ Disney\+\): \*\$150\*/);
  assert.match(joined, /Trío Disney Max Vix/);
});
