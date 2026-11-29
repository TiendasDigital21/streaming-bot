// Tests v13 (2026-11-29): nombre del grupo en el panel (junto al ID).
// El bot saca el nombre real del grupo desde WhatsApp con Baileys
// groupMetadata (subject) — el enlace de invitación NO lo trae escrito —
// lo guarda en la config del grupo (setGroupName) y el panel lo muestra
// junto al JID, sin cambiar nada más visual ni ningún comportamiento del
// bot en los grupos. Estilo de las versiones anteriores: node:test + assert.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { groupNameFromMetadata } from '../privado-logica.js';

const copyDir = path.dirname(fileURLToPath(import.meta.url)) + '/..';
const indexSrc = fs.readFileSync(path.join(copyDir, 'index-render-full.js'), 'utf-8');
const panelSrc = fs.readFileSync(path.join(copyDir, 'panel.html'), 'utf-8');
const pgStoreSrc = fs.readFileSync(path.join(copyDir, 'pg-store.js'), 'utf-8');
const storeSrc = fs.readFileSync(path.join(copyDir, 'store.js'), 'utf-8');

// Store local en directorio temporal (como test-privado-store.js) para no
// ensuciar la copia de trabajo. La API de pg-store.js es la misma, solo async.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'grupos-nombre-test-'));
process.chdir(tmp);
const store = await import('../store.js');

// ---- 1) groupNameFromMetadata: extrae y limpia el subject ----

test('nombre: subject normal se devuelve tal cual', () => {
  assert.equal(groupNameFromMetadata({ subject: 'streaming referencia' }), 'streaming referencia');
  assert.equal(groupNameFromMetadata({ subject: 'Karen Basilio' }), 'Karen Basilio');
});

test('nombre: subject con espacios se recorta', () => {
  assert.equal(groupNameFromMetadata({ subject: '  ventas de plataformas  ' }), 'ventas de plataformas');
});

test('nombre: sin metadata o sin subject devuelve vacío', () => {
  assert.equal(groupNameFromMetadata(null), '');
  assert.equal(groupNameFromMetadata(undefined), '');
  assert.equal(groupNameFromMetadata({}), '');
  assert.equal(groupNameFromMetadata({ subject: undefined }), '');
});

test('nombre: subject que no es texto devuelve vacío', () => {
  assert.equal(groupNameFromMetadata({ subject: 123 }), '');
  assert.equal(groupNameFromMetadata({ subject: { a: 1 } }), '');
  assert.equal(groupNameFromMetadata({ subject: null }), '');
});

test('nombre: subject solo con espacios devuelve vacío', () => {
  assert.equal(groupNameFromMetadata({ subject: '   ' }), '');
});

test('nombre: caracteres especiales se conservan (solo se recorta)', () => {
  assert.equal(groupNameFromMetadata({ subject: 'Grupo "Karen" & Co. <vip>' }), 'Grupo "Karen" & Co. <vip>');
  assert.equal(groupNameFromMetadata({ subject: '  ventas 🎬 2026 ' }), 'ventas 🎬 2026');
});

// ---- 2) store local: setGroupName guarda el nombre en la config ----

test('store: la config nueva trae groupName vacío', () => {
  const cfg = store.getGroupConfig('111@g.us');
  assert.equal(cfg.groupName, '', 'nace sin nombre hasta que el bot lo pida a WhatsApp');
  assert.equal(cfg.groupJid, '111@g.us');
});

test('store: setGroupName guarda y devuelve la config con el nombre', () => {
  const cfg = store.setGroupName('111@g.us', 'streaming referencia');
  assert.equal(cfg.groupName, 'streaming referencia');
  assert.equal(store.getGroupConfig('111@g.us').groupName, 'streaming referencia');
});

test('store: setGroupName recorta espacios', () => {
  store.setGroupName('111@g.us', '  Karen Basilio  ');
  assert.equal(store.getGroupConfig('111@g.us').groupName, 'Karen Basilio');
});

test('store: setGroupName con vacío lo borra', () => {
  store.setGroupName('111@g.us', 'streaming referencia');
  store.setGroupName('111@g.us', '');
  assert.equal(store.getGroupConfig('111@g.us').groupName, '');
});

test('store: el nombre de un grupo no se cruza con otro', () => {
  store.setGroupName('111@g.us', 'streaming referencia');
  store.setGroupName('222@g.us', 'Karen Basilio');
  assert.equal(store.getGroupConfig('111@g.us').groupName, 'streaming referencia');
  assert.equal(store.getGroupConfig('222@g.us').groupName, 'Karen Basilio');
});

test('store: authorizeGroupFromPanel conserva el nombre ya guardado', () => {
  store.setGroupName('333@g.us', 'ventas de plataformas');
  const cfg = store.authorizeGroupFromPanel('333@g.us', { inviteLink: 'https://chat.whatsapp.com/abc', clientLabel: 'Rtj' });
  assert.equal(cfg.groupName, 'ventas de plataformas', 'autorizar no borra el nombre');
  assert.equal(cfg.authorized, true);
  assert.equal(cfg.clientLabel, 'Rtj');
});

test('store: listGroups trae el nombre guardado', () => {
  const all = store.listGroups();
  const g111 = all.find((g) => g.groupJid === '111@g.us');
  const g222 = all.find((g) => g.groupJid === '222@g.us');
  assert.equal(g111.groupName, 'streaming referencia');
  assert.equal(g222.groupName, 'Karen Basilio');
});

// ---- 3) pg-store.js: mismo campo y misma función (async) ----

test('pg-store: la config por defecto trae groupName vacío', () => {
  assert.ok(pgStoreSrc.includes("groupName: ''"), 'defaultGroupConfig incluye groupName');
});

test('pg-store: setGroupName exportada y guarda con saveGroupConfig', () => {
  assert.ok(pgStoreSrc.includes('export async function setGroupName(groupJid, groupName)'), 'setGroupName existe y es async');
  assert.ok(pgStoreSrc.includes("cfg.groupName = String(groupName || '').trim()"), 'guarda el nombre limpio');
  assert.ok(pgStoreSrc.includes('await saveGroupConfig(cfg)'), 'persiste la config');
});

test('store.js: setGroupName exportada y guarda con saveDB', () => {
  assert.ok(storeSrc.includes('export function setGroupName(groupJid, groupName)'), 'setGroupName existe en el store local');
  assert.ok(storeSrc.includes("groupName: ''"), 'la config por defecto local también trae groupName');
});

// ---- 4) index: obtención del nombre en los tres puntos ----

test('index: importa setGroupName y groupNameFromMetadata', () => {
  assert.ok(indexSrc.includes('setGroupName,'), 'importa setGroupName del store (pg o local)');
  assert.ok(indexSrc.includes('groupNameFromMetadata,'), 'importa groupNameFromMetadata de privado-logica.js');
});

test('index: fetchGroupName usa groupMetadata con timeout y nunca tumba', () => {
  assert.ok(indexSrc.includes('async function fetchGroupName(sock, groupJid)'), 'existe fetchGroupName');
  assert.ok(indexSrc.includes('sock.groupMetadata(groupJid)'), 'pide el nombre con groupMetadata');
  assert.ok(indexSrc.includes('groupNameFromMetadata(metadata)'), 'limpia el subject con el helper');
  assert.ok(indexSrc.includes('10000'), 'tiene timeout de 10 s para no colgar el panel');
  assert.ok(indexSrc.includes("return '';"), 'ante cualquier fallo devuelve vacío');
});

test('index: backfillGroupNames solo rellena los que faltan', () => {
  assert.ok(indexSrc.includes('async function backfillGroupNames(sock)'), 'existe backfillGroupNames');
  assert.ok(indexSrc.includes('if (g.groupName) continue;'), 'nunca cambia un nombre ya guardado');
  assert.ok(indexSrc.includes('await setGroupName(g.groupJid, name)'), 'guarda el nombre que saca de WhatsApp');
});

test('index: GET /api/groups rellena los nombres que faltan al cargar el panel', () => {
  const start = indexSrc.indexOf("urlPath === '/api/groups'");
  const end = indexSrc.indexOf("urlPath === '/api/groups/join'", start);
  const block = indexSrc.slice(start, end);
  assert.ok(block.includes('fetchGroupName'), 'el handler pide el nombre a WhatsApp');
  assert.ok(block.includes('setGroupName'), 'el handler guarda el nombre');
  assert.ok(block.includes('if (g.groupName) return;'), 'solo rellena los que no tienen nombre');
  assert.ok(block.includes('JSON.stringify({ groups })'), 'sigue devolviendo la lista de grupos');
});

test('index: al unirse a un grupo nuevo guarda su nombre desde WhatsApp', () => {
  const start = indexSrc.indexOf("urlPath === '/api/groups/join'");
  const end = indexSrc.indexOf("urlPath.match(/^\\/api\\/groups\\/", start);
  const block = indexSrc.slice(start, end);
  assert.ok(block.includes('authorizeGroupFromPanel'), 'primero autoriza el grupo');
  assert.ok(block.includes('fetchGroupName(activeSocket, groupJid)'), 'luego pide el nombre a WhatsApp');
  assert.ok(block.includes('cfg.groupName = groupName'), 'la respuesta ya trae el nombre');
});

test('index: al conectar se rellenan los nombres de los grupos ya rentados', () => {
  const start = indexSrc.indexOf("if (connection === 'open')");
  const block = indexSrc.slice(start, start + 800);
  assert.ok(block.includes('backfillGroupNames(sock)'), 'al abrir la conexión se rellenan los nombres');
  assert.ok(block.includes("lastPairingCode = null"), 'sigue borrando el código al vincularse');
});

test('index: el endpoint /api/pairing-code (v12.1) no se toca', () => {
  const start = indexSrc.indexOf("urlPath === '/api/pairing-code'");
  const block = indexSrc.slice(start, start + 500);
  assert.ok(block.includes('JSON.stringify({ code: lastPairingCode, phone: PHONE_NUMBER })'), 'sigue devolviendo solo code y phone');
  assert.ok(!block.includes('groupName'), 'el endpoint no toca nombres de grupo');
  assert.ok(!block.includes('fetchGroupName'), 'el endpoint no pide nada a WhatsApp');
});

test('index: los comandos de grupo siguen intactos', () => {
  for (const cmd of ["lowerBody === '.menu'", "lowerBody === '.1'", "lowerBody === '.2'", "firstWord === 'ayuda'", "lowerBody === '.bot'"]) {
    assert.ok(indexSrc.includes(cmd), `sigue el comando ${cmd}`);
  }
  assert.ok(indexSrc.includes("sock.ev.on('messages.upsert'"), 'el manejador de mensajes sigue igual');
});

// ---- 5) panel: el nombre aparece junto al ID, nada más cambia ----

test('panel: la lista muestra el nombre del grupo junto al ID', () => {
  assert.ok(panelSrc.includes('g.groupName'), 'el panel usa el nombre del grupo');
  assert.ok(panelSrc.includes("${g.groupJid}${g.groupName ? ' — ' + escapeHtml(g.groupName) : ''}"), 'el nombre va junto al ID, en la misma línea');
});

test('panel: el nombre se escapa (viene de WhatsApp, lo pone cualquier admin)', () => {
  assert.ok(panelSrc.includes('function escapeHtml'), 'existe el helper de escape');
  assert.ok(panelSrc.includes('escapeHtml(g.groupName)'), 'el nombre se escapa antes de mostrarlo');
});

test('panel: botones, etiquetas y accesibilidad sin cambios', () => {
  assert.ok(panelSrc.includes('Desconectar definitivamente'), 'botón Desconectar sigue igual');
  assert.ok(panelSrc.includes("g.paused ? 'Activar' : 'Pausa'"), 'botón Pausa/Activar sigue igual');
  assert.ok(panelSrc.includes('aria-label="Desconectar definitivamente el bot del grupo ${label}"'), 'aria-label de Desconectar sin cambios');
  assert.ok(panelSrc.includes('class="group-row"'), 'la estructura de la fila no cambia');
  assert.ok(panelSrc.includes('class="group-info"'), 'la columna de info no cambia');
  assert.ok(panelSrc.includes('class="group-side"'), 'la columna de botones no cambia');
  assert.ok(panelSrc.includes("fetch('/api/groups')"), 'la lista sigue cargando de /api/groups');
});

test('panel: la etiqueta del cliente sigue siendo la que Rtj escribe', () => {
  assert.ok(panelSrc.includes("const label = g.clientLabel || 'Sin etiqueta'"), 'la etiqueta no se reemplaza por el nombre de WhatsApp');
});
