// v13.8 (29 nov 2026): que el "Esperando mensaje" se arregle solo.
// Causa raíz (confirmada en el código de Baileys 6.7.24): cuando el
// teléfono de alguien no puede descifrar una respuesta del bot, pide un
// reintento y Baileys vuelve a mandar el mensaje con una sesión nueva y
// una clave de grupo fresca — PERO solo si getMessage devuelve el mensaje
// original. Baileys trae getMessage = async () => undefined por defecto
// y el bot no lo configuraba, así que el reintento fallaba en silencio
// ("message not available") y el "Esperando mensaje" nunca se arreglaba.
// El arreglo: un caché con los últimos 256 mensajes enviados, que se le
// pasa al socket como getMessage, y cada envío se guarda envolviendo
// sock.sendMessage. Solo toca el envío; la lógica de grupos queda igual.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SentMessageCache, wrapSendMessageForRetryCache
} from '../privado-logica.js';

// ---- SentMessageCache: guardar y recuperar por id ----
const sentMsg = (id, text) => ({
  key: { remoteJid: '120363415297277943@g.us', id, fromMe: true },
  message: { conversation: text }
});

test('v13.8: guarda un mensaje enviado y lo devuelve por id', () => {
  const cache = new SentMessageCache();
  assert.equal(cache.add(sentMsg('ABC123', 'hola')), true);
  assert.equal(cache.size, 1);
  assert.deepEqual(cache.get({ id: 'ABC123' }), { conversation: 'hola' });
  assert.deepEqual(cache.get('ABC123'), { conversation: 'hola' });
});

test('v13.8: id desconocido o sin id devuelve undefined', () => {
  const cache = new SentMessageCache();
  cache.add(sentMsg('ABC123', 'hola'));
  assert.equal(cache.get({ id: 'NOEXISTE' }), undefined);
  assert.equal(cache.get({}), undefined);
  assert.equal(cache.get(null), undefined);
  assert.equal(cache.get(undefined), undefined);
});

test('v13.8: ignora mensajes sin id o sin contenido', () => {
  const cache = new SentMessageCache();
  assert.equal(cache.add({ key: {}, message: { conversation: 'x' } }), false);
  assert.equal(cache.add({ key: { id: 'A1' } }), false);
  assert.equal(cache.add(null), false);
  assert.equal(cache.add(undefined), false);
  assert.equal(cache.size, 0);
});

test('v13.8: al llenarse saca el más viejo y no pasa del máximo', () => {
  const cache = new SentMessageCache(3);
  cache.add(sentMsg('M1', 'uno'));
  cache.add(sentMsg('M2', 'dos'));
  cache.add(sentMsg('M3', 'tres'));
  assert.equal(cache.size, 3);
  cache.add(sentMsg('M4', 'cuatro'));
  assert.equal(cache.size, 3);
  assert.equal(cache.get('M1'), undefined);
  assert.deepEqual(cache.get('M4'), { conversation: 'cuatro' });
});

test('v13.8: volver a guardar el mismo id lo refresca sin duplicar', () => {
  const cache = new SentMessageCache(3);
  cache.add(sentMsg('M1', 'uno'));
  cache.add(sentMsg('M2', 'dos'));
  cache.add(sentMsg('M1', 'uno nuevo'));
  assert.equal(cache.size, 2);
  assert.deepEqual(cache.get('M1'), { conversation: 'uno nuevo' });
});

// ---- getMessage: la función que le pasa el bot a Baileys ----
test('v13.8: getMessage devuelve el mensaje para el reintento de Baileys', async () => {
  const cache = new SentMessageCache();
  cache.add(sentMsg('3EB0F1A2B3C4', '⚡ *STOCK*\n\nNetflix 1M $75'));
  // Así lo llama Baileys en sendMessagesAgain: getMessage({ ...key, id })
  const found = await cache.getMessage({ remoteJid: '120363415297277943@g.us', id: '3EB0F1A2B3C4', fromMe: true, participant: '123456@lid' });
  assert.deepEqual(found, { conversation: '⚡ *STOCK*\n\nNetflix 1M $75' });
  const missing = await cache.getMessage({ remoteJid: '120363415297277943@g.us', id: 'OTRO', fromMe: true });
  assert.equal(missing, undefined);
});

// ---- wrapSendMessageForRetryCache: cada envío queda guardado ----
test('v13.8: envolver sendMessage guarda cada envío en el caché', async () => {
  const cache = new SentMessageCache();
  const fakeSent = sentMsg('W1', 'respuesta del bot');
  const sock = {
    sendMessage: async (jid, content) => {
      assert.equal(jid, '120363415297277943@g.us');
      return fakeSent;
    }
  };
  wrapSendMessageForRetryCache(sock, cache);
  const out = await sock.sendMessage('120363415297277943@g.us', { text: 'hola' });
  assert.equal(out, fakeSent);
  assert.deepEqual(cache.get('W1'), { conversation: 'respuesta del bot' });
});

test('v13.8: si el envío falla no se guarda nada y el error se propaga', async () => {
  const cache = new SentMessageCache();
  const sock = {
    sendMessage: async () => { throw new Error('sesión caída'); }
  };
  wrapSendMessageForRetryCache(sock, cache);
  await assert.rejects(sock.sendMessage('120363415297277943@g.us', { text: 'hola' }), /sesión caída/);
  assert.equal(cache.size, 0);
});

// ---- Flujo completo: el reintento de Baileys ya encuentra el mensaje ----
test('v13.8: el mensaje del .stock queda disponible para el reintento', async () => {
  const cache = new SentMessageCache();
  const sock = {
    sendMessage: async () => sentMsg('STOCK1', '⚡ *STOCK*\n\nNetflix 1M $75')
  };
  wrapSendMessageForRetryCache(sock, cache);
  // El bot contesta el .stock en el grupo (como sendGroupMessage).
  await sock.sendMessage('120363415297277943@g.us', { text: '⚡ *STOCK*\n\nNetflix 1M $75' });
  // El teléfono de Karen no lo pudo abrir y pide reintento: Baileys busca
  // el mensaje original con getMessage. Antes devolvía undefined y el
  // reintento fallaba; ahora lo encuentra y lo puede volver a mandar.
  const again = await cache.getMessage({ remoteJid: '120363415297277943@g.us', id: 'STOCK1', fromMe: true, participant: '999999@lid' });
  assert.deepEqual(again, { conversation: '⚡ *STOCK*\n\nNetflix 1M $75' });
});
