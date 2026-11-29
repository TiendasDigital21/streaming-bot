// v13.2 (29 nov 2026): /api/session-ping borra la sesión rota ANTES de
// mandar el saludo, para que salga como mensaje prekey nuevo.
// El saludo de v13.1 se mandó (ok:true) pero el Business no lo recibió:
// el bot lo cifró con la sesión rota guardada (la que se cierra y recrea
// con cada mensaje entrante). Sin sesión guardada, Baileys pide las
// prekeys actuales y el saludo sí se puede abrir. Además el envío queda
// registrado en los logs (v13.1 no dejaba rastro).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync('./index-render-full.js', 'utf-8');

test('v13.2: session-ping borra la sesión del LID antes de mandar el saludo', () => {
  const ping = src.slice(src.indexOf("urlPath === '/api/session-ping'"));
  const delPos = ping.indexOf('await resetSignalSession(digits)');
  const sendPos = ping.indexOf("sendMessage(`${digits}@lid`");
  assert.ok(delPos > 0, 'falta el borrado de la sesión del LID');
  assert.ok(sendPos > 0, 'falta el envío del saludo');
  assert.ok(delPos < sendPos, 'el borrado debe ir ANTES del envío');
});

test('v13.2: session-ping borra también la sesión del número del rentero', () => {
  assert.ok(src.includes('await resetSignalSession(link.phone)'));
});

test('v13.2: session-ping registra el borrado y el envío en los logs', () => {
  assert.ok(src.includes("console.log('📤 session-ping: sesiones borradas antes del saludo"));
  assert.ok(src.includes("console.log('📤 session-ping: saludo enviado a LID"));
  assert.ok(src.includes("sent?.key?.id || 'sin id'"));
});

test('v13.2: session-ping devuelve cuántas sesiones borró', () => {
  assert.ok(src.includes('sessionsDeleted: { lid: deletedLid, phone: deletedPhone }'));
});

test('v13.2: el saludo sigue siendo fijo y solo a LIDs enlazados', () => {
  assert.ok(src.includes("sendMessage(`${digits}@lid`, { text: 'Hola, soy tu asistente. Ya estoy conectado y listo.' })"));
  assert.ok(src.includes('const link = await getLidLink(digits);'));
  assert.ok(!src.includes('sendMessage(`${digits}@lid`, { text: body'));
});
