// Tests v12 (2026-11-28, noche): pie de firma solo en grupos, reintento
// de bienvenida, vinculación LID -> número genérica y guardada, y reinicio
// seguro de la sesión Signal rota (solo ese LID, nunca 'creds' ni otras
// sesiones). Estilo de las versiones anteriores: node:test + assert.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  GROUP_FOOTER,
  withGroupFooter,
  sendWithRetry,
  BrokenSessionTracker,
  UNDECRYPTABLE_RESET_THRESHOLD,
  resolveLidPhone,
  isSignalSessionKeyForLid,
  buildSignalSessionResetQuery
} from '../privado-logica.js';

const copyDir = path.dirname(fileURLToPath(import.meta.url)) + '/..';
const indexSrc = fs.readFileSync(path.join(copyDir, 'index-render-full.js'), 'utf-8');
const panelSrc = fs.readFileSync(path.join(copyDir, 'panel.html'), 'utf-8');
const pgAuthSrc = fs.readFileSync(path.join(copyDir, 'pg-auth.js'), 'utf-8');
const pgPrivadoSrc = fs.readFileSync(path.join(copyDir, 'pg-privado.js'), 'utf-8');
const pgTimersSrc = fs.readFileSync(path.join(copyDir, 'pg-timers.js'), 'utf-8');
const timersSrc = fs.readFileSync(path.join(copyDir, 'timers.js'), 'utf-8');

// ---- 1) Pie de firma (solo grupos, nunca privado, sin duplicados) ----

test('pie: texto exacto confirmado por Rtj', () => {
  assert.equal(GROUP_FOOTER, 'Streaming Bot — no me mandes mensajes, soy un bot');
});

test('pie: se agrega al final del texto de grupo, separado por línea en blanco', () => {
  assert.equal(withGroupFooter('Hola grupo'), 'Hola grupo\n\nStreaming Bot — no me mandes mensajes, soy un bot');
  assert.equal(
    withGroupFooter('⚡ *STREAMING BOT*\n\nEnvía .1 para clientes.'),
    '⚡ *STREAMING BOT*\n\nEnvía .1 para clientes.\n\nStreaming Bot — no me mandes mensajes, soy un bot'
  );
});

test('pie: no se duplica si el texto ya lo trae', () => {
  const once = withGroupFooter('Aviso importante');
  assert.equal(withGroupFooter(once), once, 'segunda aplicación no agrega nada');
  assert.equal(withGroupFooter('Ya lo trae\n\nStreaming Bot — no me mandes mensajes, soy un bot'), 'Ya lo trae\n\nStreaming Bot — no me mandes mensajes, soy un bot');
  const count = (once.match(/Streaming Bot — no me mandes mensajes, soy un bot/g) || []).length;
  assert.equal(count, 1, 'el pie aparece una sola vez');
});

test('pie: textos vacíos o en blanco quedan igual', () => {
  assert.equal(withGroupFooter(''), '');
  assert.equal(withGroupFooter('   '), '   ');
  assert.equal(withGroupFooter(null), '');
  assert.equal(withGroupFooter(undefined), '');
});

test('pie: los textos de los comandos NO llevan el pie dentro (se agrega al enviar)', () => {
  for (const name of ['MENU_TEXT', 'CLIENT_MENU_TEXT', 'ADMIN_MENU_TEXT', 'CLIENT_AYUDA_TEXT', 'ADMIN_AYUDA_TEXT']) {
    const m = indexSrc.match(new RegExp(`const ${name} = \`([\\s\\S]*?)\`;`));
    assert.ok(m, `${name} no encontrado`);
    assert.ok(!m[1].includes('no me mandes mensajes'), `${name} no debe traer el pie dentro`);
  }
});

test('pie: la rama de grupos envía por sendGroupMessage, no directo', () => {
  const start = indexSrc.indexOf('const senderJid = msg.key.participant || chatJid;');
  const end = indexSrc.indexOf('startAdminPanelServer();');
  assert.ok(start > 0 && end > start, 'rama de grupos localizada');
  const branch = indexSrc.slice(start, end);
  assert.ok(branch.includes('await sendGroupMessage(sock, chatJid, { text: MENU_TEXT })'), 'el .menu va por el wrapper');
  assert.ok(branch.includes('await sendGroupMessage(sock, chatJid, { text: CLIENT_MENU_TEXT })'), 'el .1 va por el wrapper');
  assert.ok(branch.includes('await sendGroupMessage(sock, chatJid, { text: ADMIN_MENU_TEXT })'), 'el .2 va por el wrapper');
  assert.ok(!branch.includes('sock.sendMessage(chatJid, { text'), 'ningún texto de grupo sale directo');
  assert.ok(branch.includes('await sock.sendMessage(chatJid, { delete: msg.key })'), 'el borrado del antilink sigue directo, sin texto ni pie');
});

test('pie: los envíos privados siguen directos, sin pie', () => {
  assert.ok(indexSrc.includes('await sock.sendMessage(chatJid, { text: buildClientActivatedReply() })'), '.activar del cliente no lleva pie');
  assert.ok(indexSrc.includes('await sock.sendMessage(chatJid, { text: PRIVATE_ADMIN_MENU })'), 'el menú privado no lleva pie');
  assert.ok(indexSrc.includes('await sock.sendMessage(chatJid, { text: reply })'), 'las respuestas a clientes no llevan pie');
  assert.ok(indexSrc.includes('await sock.sendMessage(`${owner.ownerNumber}@s.whatsapp.net`, { text: notice })'), 'el aviso al dueño no lleva pie');
  assert.ok(indexSrc.includes('await sock.sendMessage(`${target}@s.whatsapp.net`, { text })'), '.responder no lleva pie');
  assert.ok(!indexSrc.includes('sendGroupMessage(sock, chatJid, { text: buildClientActivatedReply() })'), 'el privado no pasa por el wrapper');
});

test('pie: los avisos de temporizador también llevan pie (pg-timers y timers)', () => {
  assert.ok(pgTimersSrc.includes("withGroupFooter(`🔓 Temporizador cumplido"), 'pg-timers: apertura con pie');
  assert.ok(pgTimersSrc.includes("withGroupFooter(`🔒 Temporizador cumplido"), 'pg-timers: cierre con pie');
  assert.ok(timersSrc.includes("withGroupFooter(`🔓 Temporizador cumplido"), 'timers: apertura con pie');
  assert.ok(timersSrc.includes("withGroupFooter(`🔒 Temporizador cumplido"), 'timers: cierre con pie');
});

// ---- 2) Reintento de envío (bienvenida) ----

test('reintento: éxito al primer intento, una sola llamada', async () => {
  let calls = 0;
  const ok = await sendWithRetry(async () => { calls++; }, '111@g.us', { text: 'hola' }, { sleep: async () => {} });
  assert.equal(ok, true);
  assert.equal(calls, 1);
});

test('reintento: falla dos veces y entra a la tercera', async () => {
  let calls = 0;
  const sleeps = [];
  const ok = await sendWithRetry(async () => {
    calls++;
    if (calls < 3) throw new Error('boom');
  }, '111@g.us', { text: 'hola' }, { sleep: async (ms) => { sleeps.push(ms); } });
  assert.equal(ok, true);
  assert.equal(calls, 3);
  assert.deepEqual(sleeps, [1000, 1000], 'espera 1 s entre intentos');
});

test('reintento: si falla siempre, devuelve false y NO lanza', async () => {
  let calls = 0;
  const ok = await sendWithRetry(async () => { calls++; throw new Error('boom'); }, '111@g.us', { text: 'hola' }, { sleep: async () => {} });
  assert.equal(ok, false);
  assert.equal(calls, 3, 'intenta 3 veces por defecto');
});

test('reintento: attempts=1 solo intenta una vez; attempts=5 llega a la quinta', async () => {
  let calls = 0;
  const one = await sendWithRetry(async () => { calls++; throw new Error('x'); }, '111@g.us', { text: 'hola' }, { attempts: 1, sleep: async () => {} });
  assert.equal(one, false);
  assert.equal(calls, 1);
  calls = 0;
  const five = await sendWithRetry(async () => { calls++; if (calls < 5) throw new Error('x'); }, '111@g.us', { text: 'hola' }, { attempts: 5, sleep: async () => {} });
  assert.equal(five, true);
  assert.equal(calls, 5);
});

test('reintento: la bienvenida usa sendWithRetry con el envío de grupo y no tumba el proceso', () => {
  const i = indexSrc.indexOf("sock.ev.on('group-participants.update'");
  const j = indexSrc.indexOf("sock.ev.on('messages.upsert'");
  assert.ok(i > 0 && j > i, 'handler de bienvenida localizado');
  const h = indexSrc.slice(i, j);
  assert.ok(h.includes('sendWithRetry('), 'la bienvenida reintenta');
  assert.ok(h.includes('sendGroupMessage(sock, jid, content)'), 'el reintento usa el envío de grupo (con pie)');
  assert.ok(h.includes('{ attempts: 3, delayMs: 1000 }'), '3 intentos con 1 s');
  assert.ok(h.includes("console.error('Bienvenida no se pudo enviar tras reintentos:'"), 'si falla todo, solo registra el error');
  assert.ok(h.includes("console.error('Error en bienvenida:'"), 'el handler tiene try/catch general');
});

// ---- 3) Contador de sesiones rotas ----

test('sesión rota: 1 y 2 mensajes sin descifrar esperan; el 3 pide reinicio', () => {
  const t = new BrokenSessionTracker();
  assert.equal(t.noteUndecryptable('58145737052244@lid'), 'wait');
  assert.equal(t.noteUndecryptable('58145737052244@lid'), 'wait');
  assert.equal(t.noteUndecryptable('58145737052244@lid'), 'reset');
});

test('sesión rota: después del reinicio no se vuelve a pedir hasta que se lea algo', () => {
  const t = new BrokenSessionTracker();
  t.noteUndecryptable('58145737052244@lid');
  t.noteUndecryptable('58145737052244@lid');
  assert.equal(t.noteUndecryptable('58145737052244@lid'), 'reset');
  assert.equal(t.noteUndecryptable('58145737052244@lid'), 'already');
  assert.equal(t.noteUndecryptable('58145737052244@lid'), 'already');
});

test('sesión rota: un mensaje legible resetea el contador y permite reiniciar de nuevo si se rompe', () => {
  const t = new BrokenSessionTracker();
  t.noteUndecryptable('58145737052244@lid');
  t.noteUndecryptable('58145737052244@lid');
  t.noteDecrypted('58145737052244@lid');
  assert.equal(t.noteUndecryptable('58145737052244@lid'), 'wait');
  assert.equal(t.noteUndecryptable('58145737052244@lid'), 'wait');
  assert.equal(t.noteUndecryptable('58145737052244@lid'), 'reset');
});

test('sesión rota: cada LID lleva su propio contador; el umbral es 3', () => {
  assert.equal(UNDECRYPTABLE_RESET_THRESHOLD, 3);
  const t = new BrokenSessionTracker();
  t.noteUndecryptable('58145737052244@lid');
  t.noteUndecryptable('58145737052244@lid');
  assert.equal(t.noteUndecryptable('84276083171546@lid'), 'wait', 'otro LID no hereda el contador');
  assert.equal(t.noteUndecryptable('58145737052244@lid'), 'reset', 'el primero llega a 3 por su cuenta');
  assert.equal(t.noteUndecryptable(''), 'wait', 'LID vacío no cuenta');
  assert.equal(t.noteUndecryptable(null), 'wait');
});

test('sesión rota: el cableado en messages.upsert cuenta y reinicia solo ese LID', () => {
  const i = indexSrc.indexOf("sock.ev.on('messages.upsert'");
  const j = indexSrc.indexOf('startAdminPanelServer();');
  const h = indexSrc.slice(i, j);
  assert.ok(h.includes('brokenSessionTracker.noteUndecryptable(lid)'), 'cuenta los mensajes sin descifrar');
  assert.ok(h.includes("await resetSignalSession(lid)"), 'reinicia la sesión de ese LID');
  assert.ok(h.includes('brokenSessionTracker.noteDecrypted('), 'un mensaje legible limpia el contador');
  assert.ok(h.includes("endsWith('@lid')"), 'solo privados @lid, no grupos');
});

// ---- 4) Llaves de sesión Signal: solo ese LID, nunca creds ni otras ----

test('llave de sesión: la sesión del LID con sus dispositivos sí es de él', () => {
  assert.equal(isSignalSessionKeyForLid('session-58145737052244.0', '58145737052244'), true);
  assert.equal(isSignalSessionKeyForLid('session-58145737052244.1', '58145737052244'), true, 'otro dispositivo del mismo LID');
  assert.equal(isSignalSessionKeyForLid('session-58145737052244', '58145737052244'), true);
  assert.equal(isSignalSessionKeyForLid('session-58145737052244.0', '58145737052244@lid'), true, 'acepta el LID con @lid');
});

test('llave de sesión: nada de otro remitente ni de las credenciales del bot', () => {
  assert.equal(isSignalSessionKeyForLid('session-84276083171546.0', '58145737052244'), false, 'sesión de otro LID');
  assert.equal(isSignalSessionKeyForLid('session-581457370522445.0', '58145737052244'), false, 'un LID más largo que empieza igual NO es el mismo');
  assert.equal(isSignalSessionKeyForLid('creds', '58145737052244'), false, 'las credenciales del bot nunca se tocan');
  assert.equal(isSignalSessionKeyForLid('pre-key-1', '58145737052244'), false);
  assert.equal(isSignalSessionKeyForLid('signed-pre-key-1', '58145737052244'), false);
  assert.equal(isSignalSessionKeyForLid('app-state-sync-key-123', '58145737052244'), false);
  assert.equal(isSignalSessionKeyForLid('sender-key-120363@g.us--58145737052244.0', '58145737052244'), false, 'las sender keys de grupo no son sesiones 1:1');
  assert.equal(isSignalSessionKeyForLid(null, '58145737052244'), false);
  assert.equal(isSignalSessionKeyForLid('session-58145737052244.0', ''), false);
});

test('consulta de borrado: borra solo las sesiones de ese LID', () => {
  const q = buildSignalSessionResetQuery('58145737052244@lid');
  assert.equal(q.text, 'DELETE FROM wa_auth WHERE key = $1 OR key LIKE $2');
  assert.deepEqual(q.values, ['session-58145737052244', 'session-58145737052244.%']);
  assert.ok(pgAuthSrc.includes('export async function resetSignalSessionForLid'), 'la función de borrado existe en pg-auth');
  assert.ok(pgAuthSrc.includes('buildSignalSessionResetQuery(digits)'), 'pg-auth usa la consulta pura para borrar');
  const logicaSrc = fs.readFileSync(path.join(copyDir, 'privado-logica.js'), 'utf-8');
  assert.ok(logicaSrc.includes('DELETE FROM wa_auth WHERE key = $1 OR key LIKE $2'), 'el borrado es por llave exacta o prefijo con punto');
});

test('reinicio por entorno: en el arranque, RESET_SIGNAL_LID borra solo ese LID', () => {
  assert.ok(indexSrc.includes('RESET_SIGNAL_LID'), 'la variable de entorno existe');
  assert.ok(indexSrc.includes('await resetSignalSessionForLid(lid)'), 'llama al borrado seguro');
  assert.ok(indexSrc.includes("console.log('🔐 RESET_SIGNAL_LID: sesiones Signal borradas para'"), 'registra cuántas sesiones borró');
});

// ---- 5) Enlaces LID -> número (store local, misma API que pg-privado) ----

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v12-lid-'));
process.chdir(tmp);
const store = await import('../privado.js');

test('enlace LID: se guarda y se lee (Business de Rtj)', () => {
  const link = store.saveLidLink('58145737052244@lid', '529934076547', '529934076547');
  assert.equal(link.lid, '58145737052244');
  assert.equal(link.phone, '529934076547');
  assert.equal(link.ownerNumber, '529934076547');
  const back = store.getLidLink('58145737052244@lid');
  assert.equal(back.phone, '529934076547');
  assert.equal(store.getLidLink('58145737052244').phone, '529934076547', 'se busca por dígitos, con o sin @lid');
});

test('enlace LID: genérico para cualquier rentero, no solo Rtj', () => {
  store.saveLidLink('99988877766655@lid', '521234567890', '521234567890');
  assert.equal(store.getLidLink('99988877766655').phone, '521234567890');
  assert.equal(store.getLidLink('99988877766655').ownerNumber, '521234567890');
  assert.equal(store.listLidLinks().length, 2, 'los dos enlaces conviven, cada uno con su rentero');
});

test('enlace LID: guardar de nuevo actualiza, no duplica', () => {
  store.saveLidLink('58145737052244', '529934076547', '529934076547');
  assert.equal(store.listLidLinks().filter((l) => l.lid === '58145737052244').length, 1);
  store.saveLidLink('58145737052244', '529934076547', null);
  assert.equal(store.listLidLinks().filter((l) => l.lid === '58145737052244').length, 1, 'sigue habiendo un solo enlace por LID');
});

test('enlace LID: entradas inválidas no se guardan ni se leen', () => {
  assert.equal(store.saveLidLink('', '529934076547'), null);
  assert.equal(store.saveLidLink('58145737052244', ''), null);
  assert.equal(store.saveLidLink(null, null), null);
  assert.equal(store.getLidLink(''), null);
  assert.equal(store.getLidLink('00000000000000'), null, 'LID desconocido no tiene enlace');
});

test('enlace LID: la lista muestra los más recientes primero', () => {
  const links = store.listLidLinks();
  assert.ok(links.length >= 2);
  assert.ok((links[0].updatedAt || 0) >= (links[1].updatedAt || 0), 'orden por updatedAt descendente');
});

test('enlace LID: la tabla y las funciones existen en pg-privado', () => {
  assert.ok(pgPrivadoSrc.includes('privado_lid_links'), 'tabla privado_lid_links en pg-privado');
  assert.ok(pgPrivadoSrc.includes('export async function getLidLink'), 'getLidLink en pg-privado');
  assert.ok(pgPrivadoSrc.includes('export async function saveLidLink'), 'saveLidLink en pg-privado');
  assert.ok(pgPrivadoSrc.includes('export async function listLidLinks'), 'listLidLinks en pg-privado');
  assert.ok(pgPrivadoSrc.includes('ON CONFLICT (lid) DO UPDATE'), 'upsert por LID, un solo enlace por LID');
});

// ---- 6) resolveLidPhone: cadena de resolución + guardado del enlace ----

function fakeLidStore() {
  const links = {};
  return {
    links,
    async getLidLink(lid) { return links[String(lid).split('@')[0]] || null; },
    async saveLidLink(lid, phone, ownerNumber = null) {
      links[String(lid).split('@')[0]] = { lid: String(lid).split('@')[0], phone, ownerNumber };
      return links[String(lid).split('@')[0]];
    }
  };
}

test('resolver LID: el enlace guardado responde directo sin tocar el sock', async () => {
  const s = fakeLidStore();
  s.links['58145737052244'] = { lid: '58145737052244', phone: '529934076547', ownerNumber: '529934076547' };
  const sock = { signalRepository: { lidMapping: { async getPNForLID() { throw new Error('no debería llamarse'); } } } };
  assert.equal(await resolveLidPhone(sock, '58145737052244@lid', { getLidLink: s.getLidLink.bind(s), saveLidLink: s.saveLidLink.bind(s), listOwners: async () => [] }), '529934076547');
});

test('resolver LID: el mapa de Baileys resuelve y guarda el enlace', async () => {
  const s = fakeLidStore();
  const sock = {
    signalRepository: { lidMapping: { async getPNForLID(lidJid) { return lidJid === '58145737052244@lid' ? '529934076547@s.whatsapp.net' : null; } } }
  };
  const phone = await resolveLidPhone(sock, '58145737052244@lid', { getLidLink: s.getLidLink.bind(s), saveLidLink: s.saveLidLink.bind(s), listOwners: async () => [] });
  assert.equal(phone, '529934076547');
  assert.equal(s.links['58145737052244'].phone, '529934076547', 'el enlace queda guardado para la próxima vez');
});

test('resolver LID: grupo de un rentero resuelve y anota el dueño', async () => {
  const s = fakeLidStore();
  const sock = {
    signalRepository: {},
    async groupMetadata() {
      return { participants: [{ id: '58145737052244@lid', phoneNumber: '529934076547' }] };
    }
  };
  const owners = [{ ownerNumber: '529934076547', groupJid: '111@g.us' }];
  const phone = await resolveLidPhone(sock, '58145737052244@lid', { getLidLink: s.getLidLink.bind(s), saveLidLink: s.saveLidLink.bind(s), listOwners: async () => owners });
  assert.equal(phone, '529934076547');
  assert.equal(s.links['58145737052244'].ownerNumber, '529934076547', 'el enlace sabe de qué rentero es');
});

test('resolver LID: sin groupJid en el rentero, busca en todos los grupos del bot', async () => {
  const s = fakeLidStore();
  const sock = {
    signalRepository: {},
    async groupFetchAllParticipating() {
      return { '222@g.us': { id: '222@g.us', participants: [{ id: '58145737052244@lid' }] } };
    },
    async groupMetadata() {
      return { participants: [{ id: '58145737052244@lid', phoneNumber: '529934076547' }] };
    }
  };
  const owners = [{ ownerNumber: '529934076547', groupJid: '' }];
  const phone = await resolveLidPhone(sock, '58145737052244@lid', { getLidLink: s.getLidLink.bind(s), saveLidLink: s.saveLidLink.bind(s), listOwners: async () => owners });
  assert.equal(phone, '529934076547');
  assert.equal(s.links['58145737052244'].phone, '529934076547');
});

test('resolver LID: si nada resuelve, devuelve null y no guarda nada', async () => {
  const s = fakeLidStore();
  const sock = { signalRepository: {}, async groupFetchAllParticipating() { return {}; } };
  const phone = await resolveLidPhone(sock, '58145737052244@lid', { getLidLink: s.getLidLink.bind(s), saveLidLink: s.saveLidLink.bind(s), listOwners: async () => [] });
  assert.equal(phone, null);
  assert.equal(Object.keys(s.links).length, 0);
  assert.equal(await resolveLidPhone(sock, '', { getLidLink: s.getLidLink.bind(s) }), null, 'LID vacío no resuelve');
});

// ---- 7) Cableado: panel y endpoints ----

test('panel: endpoint /api/lid-links y lista de LIDs vinculados', () => {
  assert.ok(indexSrc.includes("urlPath === '/api/lid-links'"), 'el endpoint existe en el servidor del panel');
  assert.ok(indexSrc.includes('listLidLinks()'), 'el endpoint usa listLidLinks');
  assert.ok(panelSrc.includes('lidLinksList'), 'el panel tiene la sección de LIDs vinculados');
  assert.ok(panelSrc.includes("fetch('/api/lid-links')"), 'el panel carga los enlaces del endpoint');
  assert.ok(panelSrc.includes('LIDs vinculados a números registrados'), 'la sección tiene título legible por lector de pantalla');
  assert.ok(panelSrc.includes('aria-live="polite"'), 'la lista avisa por lector de pantalla');
});

test('v12: el index importa las funciones nuevas y el store trae los enlaces', () => {
  assert.ok(indexSrc.includes('withGroupFooter,'), 'importa withGroupFooter');
  assert.ok(indexSrc.includes('resolveLidPhone,'), 'importa resolveLidPhone');
  assert.ok(indexSrc.includes('BrokenSessionTracker,'), 'importa BrokenSessionTracker');
  assert.ok(indexSrc.includes('sendWithRetry'), 'importa sendWithRetry');
  assert.ok(indexSrc.includes('resetSignalSessionForLid'), 'importa resetSignalSessionForLid');
  assert.ok(indexSrc.includes('getLidLink,'), 'importa getLidLink del store');
  assert.ok(indexSrc.includes('saveLidLink,'), 'importa saveLidLink del store');
  assert.ok(indexSrc.includes('listLidLinks,'), 'importa listLidLinks del store');
});
