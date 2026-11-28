// Tests de la protección v8 del 28 nov 2026: si un comando de grupo falla
// (por ejemplo, el bot no es administrador y groupSettingUpdate da 403),
// el bot contesta el aviso en vez de tumbarse el proceso.
import test from 'node:test';
import assert from 'node:assert/strict';
import { isBotNotAdminError } from '../privado-logica.js';

// El mensaje que el bot manda cuando el error es por no ser administrador.
function adminRequiredReply(err) {
  return isBotNotAdminError(err)
    ? '⚠️ Para usar este comando primero tienes que agregarme como administrador del grupo. Solo así puedo usar funciones como .cerrar o .abrir.'
    : '⚠️ No pude ejecutar ese comando, inténtalo de nuevo en un momento.';
}

test('isBotNotAdminError: 403 por código lo detecta', () => {
  assert.equal(isBotNotAdminError({ output: { statusCode: 403 }, message: 'Forbidden' }), true);
  assert.equal(isBotNotAdminError({ statusCode: 403 }), true);
  assert.equal(isBotNotAdminError({ code: 403 }), true);
  assert.equal(isBotNotAdminError({ code: '403' }), true);
});

test('isBotNotAdminError: not-authorized en el mensaje lo detecta', () => {
  assert.equal(isBotNotAdminError(new Error('not-authorized')), true);
  assert.equal(isBotNotAdminError(new Error('Not Authorized')), true);
  assert.equal(isBotNotAdminError({ message: 'Error: not-authorized' }), true);
});

test('isBotNotAdminError: otros errores no son de administrador', () => {
  assert.equal(isBotNotAdminError(new Error('timeout')), false);
  assert.equal(isBotNotAdminError(new Error('Stream Errored')), false);
  assert.equal(isBotNotAdminError({ output: { statusCode: 500 }, message: 'Internal Server Error' }), false);
  assert.equal(isBotNotAdminError(null), false);
  assert.equal(isBotNotAdminError(undefined), false);
});

test('aviso: error de no-admin pide agregarlo como administrador', () => {
  const reply = adminRequiredReply({ output: { statusCode: 403 }, message: 'Forbidden' });
  assert.ok(reply.includes('agregarme como administrador'), reply);
  assert.ok(reply.includes('.cerrar'), reply);
  assert.ok(reply.includes('.abrir'), reply);
});

test('aviso: otro error pide intentarlo de nuevo', () => {
  const reply = adminRequiredReply(new Error('timeout'));
  assert.ok(reply.includes('inténtalo de nuevo'), reply);
  assert.ok(!reply.includes('administrador'), reply);
});
