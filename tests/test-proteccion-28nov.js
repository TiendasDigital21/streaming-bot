// Tests de la protección v8 del 28 nov 2026: si un comando de grupo falla
// (por ejemplo, el bot no es administrador y groupSettingUpdate da 403),
// el bot contesta el aviso en vez de tumbarse el proceso.
import test from 'node:test';
import assert from 'node:assert/strict';
import { isBotNotAdminError, phoneFromGroupParticipants, findGroupWithLid } from '../privado-logica.js';

test('findGroupWithLid: encuentra el grupo donde está el LID (v11)', () => {
  const groups = [
    { id: '120363421354899707@g.us', participants: [{ id: '11111111111111@lid' }] },
    { id: '120363403979514085@g.us', participants: [{ id: '58145737052244@lid' }, { id: '22222222222222@lid' }] },
  ];
  assert.equal(findGroupWithLid(groups, '58145737052244@lid'), '120363403979514085@g.us');
});

test('findGroupWithLid: LID que no está en ningún grupo devuelve null', () => {
  const groups = [{ id: '120363421354899707@g.us', participants: [{ id: '11111111111111@lid' }] }];
  assert.equal(findGroupWithLid(groups, '99999999999999@lid'), null);
  assert.equal(findGroupWithLid([], '58145737052244@lid'), null);
});

test('phoneFromGroupParticipants: encuentra el teléfono por el LID', () => {
  const participants = [
    { id: '58145737052244@lid', phoneNumber: '529934076547' },
    { id: '84276083171546@lid', phoneNumber: '9931813099' },
    { id: '529931633521@s.whatsapp.net', phoneNumber: '529931633521' },
  ];
  assert.equal(phoneFromGroupParticipants(participants, '58145737052244@lid'), '529934076547');
  assert.equal(phoneFromGroupParticipants(participants, '84276083171546@lid'), '9931813099');
});

test('phoneFromGroupParticipants: LID que no está devuelve null', () => {
  const participants = [{ id: '58145737052244@lid', phoneNumber: '529934076547' }];
  assert.equal(phoneFromGroupParticipants(participants, '11111111111111@lid'), null);
  assert.equal(phoneFromGroupParticipants([], '58145737052244@lid'), null);
  assert.equal(phoneFromGroupParticipants(null, '58145737052244@lid'), null);
});

test('phoneFromGroupParticipants: busca en varios grupos hasta encontrarlo (v10)', () => {
  // Simula lo que trae groupFetchAllParticipating: varios grupos, el LID
  // del Business está en el segundo grupo, no en el primero.
  const groups = {
    '120363411939443774@g.us': { participants: [{ id: '11111111111111@lid', phoneNumber: '5211111111111' }] },
    '120363415297277943@g.us': { participants: [{ id: '58145737052244@lid', phoneNumber: '529934076547' }] },
  };
  let found = null;
  for (const g of Object.values(groups)) {
    found = phoneFromGroupParticipants(g?.participants || [], '58145737052244@lid');
    if (found) break;
  }
  assert.equal(found, '529934076547');
});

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
