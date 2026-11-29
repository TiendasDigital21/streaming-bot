// v13.1 (29 nov 2026): endpoint POST /api/session-ping.
// El bot le manda un saludo fijo a un LID ya enlazado para establecer la
// sesión Signal nueva tras un RESET_SIGNAL_LID. Solo a LIDs enlazados,
// nunca a un número arbitrario, y solo un texto fijo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync('./index-render-full.js', 'utf-8');

test('v13.1: existe la ruta POST /api/session-ping', () => {
  assert.ok(src.includes("req.method === 'POST' && urlPath === '/api/session-ping'"));
});

test('v13.1: solo manda a LIDs ya enlazados (getLidLink) y rechaza los demás', () => {
  assert.ok(src.includes('const link = await getLidLink(digits);'));
  assert.ok(src.includes("Ese LID no está enlazado a ningún rentero"));
});

test('v13.1: el texto es fijo, no viene del body', () => {
  assert.ok(src.includes("sendMessage(`${digits}@lid`, { text: 'Hola, soy tu asistente. Ya estoy conectado y listo.' })"));
  assert.ok(!src.includes('sendMessage(`${digits}@lid`, { text: body'));
});

test('v13.1: responde 503 si el bot no está conectado', () => {
  assert.ok(src.includes("El bot no está conectado"));
});
