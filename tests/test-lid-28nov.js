// Tests del arreglo LID del 28 nov 2026: WhatsApp ya manda los privados
// como @lid (no @s.whatsapp.net) y el bot los ignoraba. El router ahora
// atiende @lid y el número se resuelve con remoteJidAlt o el mapa de Baileys.
import test from 'node:test';
import assert from 'node:assert/strict';
import { phoneFromJid } from '../privado-logica.js';

// Misma lógica que handlePrivateMessage para resolver el número del cliente.
async function resolveClientNumber(sock, msg) {
  const chatJid = msg.key.remoteJid;
  let n = phoneFromJid(chatJid, msg.key.remoteJidAlt);
  if (chatJid.endsWith('@lid')) {
    const fn = sock?.signalRepository?.lidMapping?.getPNForLID;
    if (typeof fn === 'function') {
      const pn = await fn.call(sock.signalRepository.lidMapping, chatJid);
      if (pn) n = String(pn).split('@')[0].replace(/\D/g, '');
    }
  }
  return n;
}

test('phoneFromJid: LID con alt de teléfono devuelve el teléfono', () => {
  assert.equal(phoneFromJid('58145737052244@lid', '529934076547@s.whatsapp.net'), '529934076547');
  assert.equal(phoneFromJid('84276083171546@lid', '529931813099@s.whatsapp.net'), '529931813099');
});

test('phoneFromJid: JID de teléfono directo devuelve el teléfono', () => {
  assert.equal(phoneFromJid('529934076547@s.whatsapp.net', ''), '529934076547');
  assert.equal(phoneFromJid('529934076547@s.whatsapp.net', null), '529934076547');
});

test('phoneFromJid: LID sin alt devuelve los dígitos del LID', () => {
  assert.equal(phoneFromJid('58145737052244@lid', ''), '58145737052244');
  assert.equal(phoneFromJid('58145737052244@lid', null), '58145737052244');
});

test('phoneFromJid: sin JID devuelve vacío', () => {
  assert.equal(phoneFromJid('', ''), '');
  assert.equal(phoneFromJid(null, null), '');
});

test('resolver número: privado @lid con alt llega al número del dueño (Business)', async () => {
  const sock = {};
  const msg = { key: { remoteJid: '58145737052244@lid', remoteJidAlt: '529934076547@s.whatsapp.net' } };
  assert.equal(await resolveClientNumber(sock, msg), '529934076547');
});

test('resolver número: privado @lid sin alt usa el mapa de Baileys', async () => {
  const sock = {
    signalRepository: {
      lidMapping: {
        async getPNForLID(lidJid) {
          if (lidJid === '58145737052244@lid') return '529934076547@s.whatsapp.net';
          return null;
        }
      }
    }
  };
  const msg = { key: { remoteJid: '58145737052244@lid', remoteJidAlt: '' } };
  assert.equal(await resolveClientNumber(sock, msg), '529934076547');
});

test('resolver número: privado @lid sin alt ni mapa se queda con el LID', async () => {
  const sock = {};
  const msg = { key: { remoteJid: '58145737052244@lid', remoteJidAlt: '' } };
  assert.equal(await resolveClientNumber(sock, msg), '58145737052244');
});

test('router: un privado es @s.whatsapp.net o @lid (los dos van al asistente)', () => {
  const isPrivate = (chatJid) => !chatJid.endsWith('@g.us') && (chatJid.endsWith('@s.whatsapp.net') || chatJid.endsWith('@lid'));
  assert.equal(isPrivate('529934076547@s.whatsapp.net'), true);
  assert.equal(isPrivate('58145737052244@lid'), true);
  assert.equal(isPrivate('120363411939443774@g.us'), false);
  assert.equal(isPrivate('120363411939443774@g.us'), false);
});
