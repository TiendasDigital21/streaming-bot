// v13.6 (29 nov 2026): apagar/prender el bot desde el PROPIO NÚMERO
// DEL BOT (Rtj 2026-11-29 12:50). Rtj atiende a un cliente en un chat del
// 9931813099 y el bot le contesta al cliente en ese mismo chat. Rtj
// quiere mandar .apagar en ese chat para que el bot se apague y él lo
// atienda. Antes no funcionaba: el bot ignoraba TODOS los mensajes de su
// propio número (fromMe), así que el .apagar de Rtj nunca llegaba.
// Ahora el bot sí atiende .apagar/.activar (.off/.on) cuando vienen del
// propio número. Sin número, el objetivo es el cliente del chat donde se
// manda (NO el asistente completo: ese se apaga con .apagar desde el
// Business, como siempre); con número, ese cliente. El resto de los
// mensajes del propio número se sigue ignorando.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveSelfToggleCommand } from '../privado-logica.js';

const CLIENT = '529934076547';

test('v13.6: .apagar sin número apaga el chat donde se manda', () => {
  assert.deepEqual(resolveSelfToggleCommand('.apagar', CLIENT), { action: 'off', target: CLIENT });
});

test('v13.6: .off es lo mismo que .apagar', () => {
  assert.deepEqual(resolveSelfToggleCommand('.off', CLIENT), { action: 'off', target: CLIENT });
});

test('v13.6: .apagar con número apaga ese cliente', () => {
  assert.deepEqual(resolveSelfToggleCommand('.apagar 529934076547', '9931813099'), { action: 'off', target: '529934076547' });
});

test('v13.6: .activar sin número prende el chat donde se manda', () => {
  assert.deepEqual(resolveSelfToggleCommand('.activar', CLIENT), { action: 'on', target: CLIENT });
});

test('v13.6: .on es lo mismo que .activar', () => {
  assert.deepEqual(resolveSelfToggleCommand('.on', CLIENT), { action: 'on', target: CLIENT });
});

test('v13.6: .activar con número prende ese cliente', () => {
  assert.deepEqual(resolveSelfToggleCommand('.activar 9931813099', CLIENT), { action: 'on', target: '9931813099' });
});

test('v13.6: otros comandos no son apagado/encendido', () => {
  assert.equal(resolveSelfToggleCommand('.stock', CLIENT), null);
  assert.equal(resolveSelfToggleCommand('.menu', CLIENT), null);
  assert.equal(resolveSelfToggleCommand('.ayuda', CLIENT), null);
});

test('v13.6: un mensaje normal no es comando', () => {
  assert.equal(resolveSelfToggleCommand('hola, quiero un perfil', CLIENT), null);
  assert.equal(resolveSelfToggleCommand('apagar el bot por favor', CLIENT), null);
});

test('v13.6: sin cliente no hay objetivo', () => {
  assert.equal(resolveSelfToggleCommand('.apagar', ''), null);
  assert.equal(resolveSelfToggleCommand('.apagar', null), null);
});

test('v13.6: mayúsculas y número con guiones se limpian', () => {
  assert.deepEqual(resolveSelfToggleCommand('.APAGAR', CLIENT), { action: 'off', target: CLIENT });
  assert.deepEqual(resolveSelfToggleCommand('.apagar 993-181-3099', CLIENT), { action: 'off', target: '9931813099' });
});
