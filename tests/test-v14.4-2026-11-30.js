// Tests v14.4 (2026-11-30): .apagar sin spam al cliente.
//
// Bug (Rtj 2026-11-30 14:02): mandó .apagar en el chat de Karen y el bot
// le mandó a KAREN "⏸️ El bot ya no contestará en este chat..." 5-6
// veces, una tras otra. Dos fallos juntos:
//   1) handleSelfToggle mandaba la confirmación a chatJid, que es el
//      CHAT DEL CLIENTE. La regla de Rtj es: apagado = silencio total
//      con el cliente; la frase de apagado NUNCA va a un cliente, solo
//      a Rtj (en su auto-chat).
//   2) El upsert no deduplica re-entregas del mismo comando: si Baileys
//      entrega el mismo .apagar varias veces, el handler corría cada vez
//      y mandaba la confirmación otra vez.
// La corrección: la confirmación va solo al auto-chat de Rtj y solo si
// el estado REALMENTE cambia (toggleChangesState); una re-entrega del
// mismo comando es no-op, sin mensaje. El texto de confirmación no
// cambia, solo a quién se le manda.
// Lógica pura (privado-logica.js). Se corren con: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  toggleChangesState,
  buildSelfToggleConfirmText
} from '../privado-logica.js';

const KAREN = '529931234567';

// ---- toggleChangesState: solo se confirma si el estado cambia ----

test('v14.4: .apagar cambia el estado solo si el chat está prendido', () => {
  assert.equal(toggleChangesState({ chatEnabled: true }, 'off'), true);
  assert.equal(toggleChangesState({ chatEnabled: false }, 'off'), false, 'ya apagado: re-entrega es no-op');
  assert.equal(toggleChangesState(null, 'off'), true, 'sin conversación: prendido por defecto, sí cambia');
  assert.equal(toggleChangesState({}, 'off'), true, 'sin chatEnabled: prendido por defecto');
  assert.equal(toggleChangesState({ chatEnabled: undefined }, 'off'), true);
});

test('v14.4: .activar cambia el estado solo si el chat está apagado', () => {
  assert.equal(toggleChangesState({ chatEnabled: false }, 'on'), true);
  assert.equal(toggleChangesState({ chatEnabled: true }, 'on'), false, 'ya prendido: re-entrega es no-op');
  assert.equal(toggleChangesState(null, 'on'), false, 'sin conversación: prendido por defecto, no cambia');
  assert.equal(toggleChangesState({}, 'on'), false);
});

test('v14.4: acción inválida nunca cambia el estado', () => {
  assert.equal(toggleChangesState({ chatEnabled: true }, 'otro'), false);
  assert.equal(toggleChangesState({ chatEnabled: false }, null), false);
});

// ---- El spam de 5-6 veces: 6 entregas del mismo .apagar, 1 solo cambio ----

test('v14.4: 6 entregas del mismo .apagar solo cambian el estado una vez', () => {
  let conv = { chatEnabled: true };
  let confirmations = 0;
  for (let i = 0; i < 6; i++) {
    if (toggleChangesState(conv, 'off')) {
      confirmations++;
      conv = { ...conv, chatEnabled: false };
    }
  }
  assert.equal(confirmations, 1, 'solo la primera entrega confirma; las 5 re-entregas son no-op');
});

// ---- buildSelfToggleConfirmText: mismo texto que antes, solo para Rtj ----

test('v14.4: texto de .apagar en el mismo chat (igual que antes)', () => {
  assert.equal(
    buildSelfToggleConfirmText('off', KAREN, KAREN),
    '⏸️ El bot ya no contestará en este chat hasta que lo prendas con .activar.'
  );
});

test('v14.4: texto de .apagar con número distinto', () => {
  assert.equal(
    buildSelfToggleConfirmText('off', '529931234567', '529939998877'),
    '⏸️ El bot ya no contestará en el chat de 529931234567 hasta que lo vuelvas a activar con .activar 529931234567.'
  );
});

test('v14.4: texto de .activar en el mismo chat y con número distinto', () => {
  assert.equal(
    buildSelfToggleConfirmText('on', KAREN, KAREN),
    '✅ El bot vuelve a contestar en este chat.'
  );
  assert.equal(
    buildSelfToggleConfirmText('on', '529931234567', '529939998877'),
    '✅ El bot vuelve a contestar en el chat de 529931234567.'
  );
});

test('v14.4: el texto de confirmación no se dirige al cliente', () => {
  // La confirmación le habla a Rtj ("lo prendas", "lo vuelvas a
  // activar"), nunca le pide nada al cliente. Si este texto llegara al
  // chat de Karen, ella leería que debe prenderlo con .activar: por eso
  // va solo al auto-chat de Rtj, nunca a chatJid.
  const off = buildSelfToggleConfirmText('off', KAREN, KAREN);
  assert.ok(!off.includes('Pídele al administrador'), 'no es el texto para clientes');
  assert.ok(off.includes('lo prendas con .activar'), 'le habla a Rtj, no al cliente');
});
