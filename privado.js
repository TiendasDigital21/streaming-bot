// Datos del ASISTENTE PRIVADO en archivos locales (privado.js).
// Misma API que pg-privado.js, pero guardando en ./privado_db.json.
// Se usa solo cuando NO hay DATABASE_URL (desarrollo local). En Render se
// usa pg-privado.js con PostgreSQL.
// Todo separado POR RENTERO (número de teléfono registrado): cada admin
// tiene su propio catálogo, sus clientes, sus conversaciones y su base de
// conocimiento. Nada se cruza entre renteros.
import fs from 'fs';
import path from 'path';
import { nextFollowup, buildFollowupText, buildClosingText } from './privado-logica.js';

const DB_PATH = path.resolve('./privado_db.json');
export const TRANSCRIPT_MAX = 50; // líneas guardadas por conversación

function emptyDB() {
  return { owners: {}, catalog: {}, conversations: {}, knowledge: {}, nextKnowledgeId: 1, lidLinks: {} };
}

function loadDB() {
  if (!fs.existsSync(DB_PATH)) {
    fs.writeFileSync(DB_PATH, JSON.stringify(emptyDB(), null, 2), 'utf-8');
  }
  try {
    const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf-8'));
    return { ...emptyDB(), ...db };
  } catch {
    return emptyDB();
  }
}

function saveDB(db) {
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), 'utf-8');
}

export function cleanNumber(n) {
  return String(n || '').replace(/\D/g, '');
}

// ---- Renteros (owners) ----

export function getOwner(ownerNumber) {
  const db = loadDB();
  return db.owners[cleanNumber(ownerNumber)] || null;
}

export function upsertOwner({ ownerNumber, ownerName = '', groupJid = '', botName = '', panelActive } = {}) {
  const db = loadDB();
  const num = cleanNumber(ownerNumber);
  if (!num) return null;
  const existing = db.owners[num];
  // panelActive es el INTERRUPTOR MAESTRO del panel (v3, Rtj 2026-11-27
  // 16:59): sin activación en el panel, .activar del cliente no funciona.
  // Nuevo rentero: apagado hasta que Rtj lo prenda en el sub-panel.
  const owner = existing || { ownerNumber: num, ownerName, groupJid, botName, active: false, paused: false, panelActive: false, createdAt: Date.now() };
  if (ownerName) owner.ownerName = ownerName;
  if (groupJid) owner.groupJid = groupJid;
  if (botName) owner.botName = botName;
  if (typeof panelActive === 'boolean') owner.panelActive = panelActive;
  db.owners[num] = owner;
  saveDB(db);
  return owner;
}

export function listOwners() {
  const db = loadDB();
  return Object.values(db.owners).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

export function getDefaultOwner() {
  // El dueño por defecto también debe estar activado en el panel: el panel
  // manda (v3). Sin panelActive, el bot no responde a nadie de ese rentero.
  const owners = listOwners().filter((o) => o.active && o.panelActive && !o.paused);
  return owners.length ? owners[0] : null;
}

export function setOwnerActive(ownerNumber, active) {
  const db = loadDB();
  const owner = db.owners[cleanNumber(ownerNumber)];
  if (!owner) return null;
  owner.active = Boolean(active);
  db.owners[cleanNumber(ownerNumber)] = owner;
  saveDB(db);
  return owner;
}

export function setOwnerPaused(ownerNumber, paused) {
  const db = loadDB();
  const owner = db.owners[cleanNumber(ownerNumber)];
  if (!owner) return null;
  owner.paused = Boolean(paused);
  db.owners[cleanNumber(ownerNumber)] = owner;
  saveDB(db);
  return owner;
}

// Interruptor maestro del panel (v3): solo se cambia desde el panel web
// (sub-menú Bots de chat privado). Sin panelActive, .activar no funciona
// en el chat (puerta de pago: si el cliente no pagó, no se activa).
export function setOwnerPanelActive(ownerNumber, panelActive) {
  const db = loadDB();
  const owner = db.owners[cleanNumber(ownerNumber)];
  if (!owner) return null;
  owner.panelActive = Boolean(panelActive);
  db.owners[cleanNumber(ownerNumber)] = owner;
  saveDB(db);
  return owner;
}

// ---- Enlaces LID -> número (v12, genérico para cualquier rentero) ----
// Misma API que pg-privado.js, pero guardando en ./privado_db.json.
// Cuando el bot resuelve el teléfono de un LID, el enlace se guarda aquí
// para que la próxima vez se resuelva directo, sin depender de grupos.

export function getLidLink(lid) {
  const db = loadDB();
  const clean = String(lid || '').split('@')[0].replace(/\D/g, '');
  if (!clean) return null;
  return db.lidLinks[clean] || null;
}

export function saveLidLink(lid, phone, ownerNumber = null) {
  const db = loadDB();
  const cleanLid = String(lid || '').split('@')[0].replace(/\D/g, '');
  const cleanPhone = cleanNumber(phone);
  if (!cleanLid || !cleanPhone) return null;
  const link = {
    lid: cleanLid,
    phone: cleanPhone,
    ownerNumber: ownerNumber ? cleanNumber(ownerNumber) : null,
    updatedAt: Date.now()
  };
  db.lidLinks[cleanLid] = link;
  saveDB(db);
  return link;
}

export function listLidLinks() {
  const db = loadDB();
  return Object.values(db.lidLinks || {}).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

// ---- Catálogo por rentero (stock, pago, combos, plataformas) ----

export function getCatalog(ownerNumber) {
  const db = loadDB();
  const cat = db.catalog[cleanNumber(ownerNumber)];
  return cat || { stock: '', pago: '', combos: '', platforms: {} };
}

export function setCatalogText(ownerNumber, key, value) {
  const db = loadDB();
  const num = cleanNumber(ownerNumber);
  const cat = db.catalog[num] || { stock: '', pago: '', combos: '', platforms: {} };
  if (key === 'stock' || key === 'pago' || key === 'combos') cat[key] = value;
  else {
    cat.platforms = cat.platforms || {};
    cat.platforms[key] = value;
  }
  db.catalog[num] = cat;
  saveDB(db);
  return cat;
}

// URL del catálogo del rentero (v14): misma API que pg-privado.js, en
// ./privado_db.json. Se guarda cuando .url carga un catálogo con éxito.
export function getCatalogUrl(ownerNumber) {
  const db = loadDB();
  const cat = db.catalog[cleanNumber(ownerNumber)];
  return cat && cat.catalogUrl ? String(cat.catalogUrl) : '';
}

export function setCatalogUrl(ownerNumber, url) {
  const db = loadDB();
  const num = cleanNumber(ownerNumber);
  const cat = db.catalog[num] || { stock: '', pago: '', combos: '', platforms: {} };
  cat.catalogUrl = String(url || '').trim();
  db.catalog[num] = cat;
  saveDB(db);
  return cat;
}

// ---- Conversaciones con clientes (por rentero) ----

function convKey(ownerNumber, clientNumber) {
  return `${cleanNumber(ownerNumber)}|${cleanNumber(clientNumber)}`;
}

export function defaultConversation(ownerNumber, clientNumber, clientName = '') {
  return {
    ownerNumber: cleanNumber(ownerNumber),
    clientNumber: cleanNumber(clientNumber),
    clientName: clientName || '',
    state: 'greeted',
    platforms: [],
    kind: null,
    comboOffered: false,
    // Encendido por chat (v3, Rtj 2026-11-27 16:59): por defecto el bot
    // contesta al principio; el admin lo apaga en un chat con
    // .apagar <número> y lo vuelve a prender con .activar <número>.
    chatEnabled: true,
    lastMsgAt: Date.now(),
    followupSentAt: null,
    savedAt: null,
    transcript: []
  };
}

// Prende/apaga el bot solo en el chat de un cliente (por rentero).
// Crea la conversación si no existe. Es independiente por rentero: el
// mismo cliente apagado con un rentero sigue activo con otro.
export function setChatEnabled(ownerNumber, clientNumber, enabled) {
  const db = loadDB();
  const key = convKey(ownerNumber, clientNumber);
  const conv = db.conversations[key] || defaultConversation(ownerNumber, clientNumber);
  conv.chatEnabled = Boolean(enabled);
  db.conversations[key] = conv;
  saveDB(db);
  return conv;
}

export function getConversation(ownerNumber, clientNumber) {
  const db = loadDB();
  return db.conversations[convKey(ownerNumber, clientNumber)] || null;
}

export function saveConversation(ownerNumber, conv) {
  const db = loadDB();
  const key = convKey(ownerNumber, conv.clientNumber);
  const existing = db.conversations[key] || defaultConversation(ownerNumber, conv.clientNumber);
  db.conversations[key] = { ...existing, ...conv, ownerNumber: cleanNumber(ownerNumber), clientNumber: cleanNumber(conv.clientNumber) };
  saveDB(db);
  return db.conversations[key];
}

export function listConversations(ownerNumber) {
  const db = loadDB();
  const num = cleanNumber(ownerNumber);
  return Object.values(db.conversations)
    .filter((c) => c.ownerNumber === num)
    .sort((a, b) => (b.lastMsgAt || 0) - (a.lastMsgAt || 0));
}

export function listAllConversations() {
  const db = loadDB();
  return Object.values(db.conversations);
}

// Agrega una línea al transcript (cliente, bot o admin) y actualiza la
// última actividad. El transcript se recorta a TRANSCRIPT_MAX líneas.
export function appendTranscript(ownerNumber, clientNumber, role, text) {
  const db = loadDB();
  const key = convKey(ownerNumber, clientNumber);
  const conv = db.conversations[key] || defaultConversation(ownerNumber, clientNumber);
  conv.transcript = conv.transcript || [];
  conv.transcript.push({ role, text: String(text || '').trim(), at: Date.now() });
  if (conv.transcript.length > TRANSCRIPT_MAX) {
    conv.transcript = conv.transcript.slice(conv.transcript.length - TRANSCRIPT_MAX);
  }
  conv.lastMsgAt = Date.now();
  db.conversations[key] = conv;
  saveDB(db);
  return conv;
}

// Borra una línea (1-based) o un rango ("2-4") del transcript. Devuelve
// true si se borró algo. Es como el admin tacha lo que el bot NO debe aprender.
export function deleteTranscriptLine(ownerNumber, clientNumber, spec) {
  const db = loadDB();
  const key = convKey(ownerNumber, clientNumber);
  const conv = db.conversations[key];
  if (!conv || !conv.transcript) return false;
  const m = String(spec || '').trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
  if (!m) return false;
  const from = Number(m[1]);
  const to = m[2] ? Number(m[2]) : from;
  if (from < 1 || to < from || from > conv.transcript.length) return false;
  conv.transcript.splice(from - 1, to - from + 1);
  db.conversations[key] = conv;
  saveDB(db);
  return true;
}

// ---- Base de conocimiento por rentero ----
// Pares pregunta/respuesta aprobados por el admin con .guardar.
// NO es entrenamiento de un modelo: es recuperación de respuestas aprobadas.

export function listKnowledge(ownerNumber) {
  const db = loadDB();
  return (db.knowledge[cleanNumber(ownerNumber)] || []).slice().sort((a, b) => (a.id || 0) - (b.id || 0));
}

export function addKnowledge(ownerNumber, question, answer) {
  const db = loadDB();
  const num = cleanNumber(ownerNumber);
  const q = String(question || '').trim();
  const a = String(answer || '').trim();
  if (!q || !a) return null;
  const list = db.knowledge[num] || [];
  const normQ = q.toLowerCase();
  const existing = list.find((e) => String(e.question || '').toLowerCase() === normQ);
  if (existing) {
    existing.answer = a;
    existing.updatedAt = Date.now();
    db.knowledge[num] = list;
    saveDB(db);
    return existing;
  }
  const entry = {
    id: db.nextKnowledgeId++,
    ownerNumber: num,
    question: q,
    answer: a,
    useCount: 0,
    createdAt: Date.now()
  };
  list.push(entry);
  db.knowledge[num] = list;
  saveDB(db);
  return entry;
}

export function deleteKnowledge(ownerNumber, id) {
  const db = loadDB();
  const num = cleanNumber(ownerNumber);
  const list = db.knowledge[num] || [];
  const idx = list.findIndex((e) => Number(e.id) === Number(id));
  if (idx === -1) return false;
  list.splice(idx, 1);
  db.knowledge[num] = list;
  saveDB(db);
  return true;
}

export function bumpKnowledgeUse(ownerNumber, id) {
  const db = loadDB();
  const num = cleanNumber(ownerNumber);
  const entry = (db.knowledge[num] || []).find((e) => Number(e.id) === Number(id));
  if (!entry) return;
  entry.useCount = Number(entry.useCount || 0) + 1;
  saveDB(db);
}

// ---- Vigilante de seguimiento (10 min) ----
// Revisa cada minuto las conversaciones activas: si un cliente lleva 10
// minutos sin responder, le manda el seguimiento; 10 minutos después del
// seguimiento, lo despide. No toca conversaciones con comprobante ni cerradas.
let watcherStarted = false;
let currentSock = null;

export function watchPrivateFollowups(sock) {
  currentSock = sock;
  if (watcherStarted) return;
  watcherStarted = true;

  setInterval(async () => {
    try {
      if (!currentSock) return;
      // Solo renteros con el panel prendido (el panel manda, v3) y sin pausa.
      const owners = listOwners().filter((o) => o.active && o.panelActive && !o.paused);
      const now = Date.now();
      for (const owner of owners) {
        for (const conv of listConversations(owner.ownerNumber)) {
          // No se le hace seguimiento a un chat apagado por el admin.
          if (conv.chatEnabled === false) continue;
          const action = nextFollowup(conv, now);
          if (!action) continue;
          const to = `${conv.clientNumber}@s.whatsapp.net`;
          if (action === 'followup') {
            await currentSock.sendMessage(to, { text: buildFollowupText() });
            saveConversation(owner.ownerNumber, { ...conv, followupSentAt: now });
          } else if (action === 'farewell') {
            await currentSock.sendMessage(to, { text: buildClosingText(new Date(now)) });
            saveConversation(owner.ownerNumber, { ...conv, state: 'closed' });
          }
        }
      }
    } catch (err) {
      console.error('Error en seguimiento privado:', err?.message || err);
    }
  }, 60 * 1000);
}
