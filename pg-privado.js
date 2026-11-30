// Persistencia externa del ASISTENTE PRIVADO en PostgreSQL (pg-privado.js).
// Misma API que privado.js, pero async: cada función devuelve una Promise
// con el mismo valor que devolvía la versión de archivo.
// Uso: solo para Render, donde el disco es efímero y privado_db.json se
// borra al reiniciar. Tablas: privado_owners, privado_catalog,
// privado_conversations y privado_knowledge (una fila por rentero/cliente).
// Conexión por process.env.DATABASE_URL. No toca privado.js.
// Todo separado POR RENTERO (número de teléfono registrado).
import pg from 'pg';
import { nextFollowup, buildFollowupText, buildClosingText } from './privado-logica.js';

const { Pool } = pg;

export const PRIVADO_TABLES_SQL = `CREATE TABLE IF NOT EXISTS privado_owners (
  owner_number TEXT PRIMARY KEY,
  data JSONB NOT NULL
);
CREATE TABLE IF NOT EXISTS privado_catalog (
  owner_number TEXT PRIMARY KEY,
  data JSONB NOT NULL
);
CREATE TABLE IF NOT EXISTS privado_conversations (
  owner_number TEXT NOT NULL,
  client_number TEXT NOT NULL,
  data JSONB NOT NULL,
  PRIMARY KEY (owner_number, client_number)
);
CREATE TABLE IF NOT EXISTS privado_knowledge (
  id SERIAL PRIMARY KEY,
  owner_number TEXT NOT NULL,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  use_count INT NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL DEFAULT 0,
  UNIQUE (owner_number, question)
);
CREATE TABLE IF NOT EXISTS privado_lid_links (
  lid TEXT PRIMARY KEY,
  phone TEXT NOT NULL,
  owner_number TEXT,
  updated_at BIGINT NOT NULL DEFAULT 0
);`;

export const TRANSCRIPT_MAX = 50;

let pool = null;
let tableReady = null;
let watcherStarted = false;
let currentSock = null;

function getPool() {
  if (!pool) {
    if (!process.env.DATABASE_URL) {
      throw new Error('DATABASE_URL no está definida. Define DATABASE_URL en Render para usar el asistente privado en PostgreSQL.');
    }
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false }
    });
  }
  return pool;
}

function ensureTables() {
  if (!tableReady) {
    tableReady = getPool().query(PRIVADO_TABLES_SQL).catch((err) => {
      tableReady = null;
      throw err;
    });
  }
  return tableReady;
}

export function cleanNumber(n) {
  return String(n || '').replace(/\D/g, '');
}

// ---- Renteros (owners) ----

export async function getOwner(ownerNumber) {
  await ensureTables();
  const { rows } = await getPool().query('SELECT data FROM privado_owners WHERE owner_number = $1', [cleanNumber(ownerNumber)]);
  return rows.length ? rows[0].data : null;
}

export async function upsertOwner({ ownerNumber, ownerName = '', groupJid = '', botName = '', panelActive } = {}) {
  await ensureTables();
  const num = cleanNumber(ownerNumber);
  if (!num) return null;
  const existing = await getOwner(num);
  // panelActive es el INTERRUPTOR MAESTRO del panel (v3, Rtj 2026-11-27
  // 16:59): sin activación en el panel, .activar del cliente no funciona.
  // Nuevo rentero: apagado hasta que Rtj lo prenda en el sub-panel.
  const owner = existing || { ownerNumber: num, ownerName, groupJid, botName, active: false, paused: false, panelActive: false, createdAt: Date.now() };
  if (ownerName) owner.ownerName = ownerName;
  if (groupJid) owner.groupJid = groupJid;
  if (botName) owner.botName = botName;
  if (typeof panelActive === 'boolean') owner.panelActive = panelActive;
  await getPool().query(
    'INSERT INTO privado_owners (owner_number, data) VALUES ($1, $2) ON CONFLICT (owner_number) DO UPDATE SET data = EXCLUDED.data',
    [num, owner]
  );
  return owner;
}

export async function listOwners() {
  await ensureTables();
  const { rows } = await getPool().query('SELECT data FROM privado_owners');
  return rows.map((r) => r.data).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

export async function getDefaultOwner() {
  // El dueño por defecto también debe estar activado en el panel: el panel
  // manda (v3). Sin panelActive, el bot no responde a nadie de ese rentero.
  const owners = (await listOwners()).filter((o) => o.active && o.panelActive && !o.paused);
  return owners.length ? owners[0] : null;
}

export async function setOwnerActive(ownerNumber, active) {
  const owner = await getOwner(ownerNumber);
  if (!owner) return null;
  owner.active = Boolean(active);
  await getPool().query('UPDATE privado_owners SET data = $2 WHERE owner_number = $1', [cleanNumber(ownerNumber), owner]);
  return owner;
}

export async function setOwnerPaused(ownerNumber, paused) {
  const owner = await getOwner(ownerNumber);
  if (!owner) return null;
  owner.paused = Boolean(paused);
  await getPool().query('UPDATE privado_owners SET data = $2 WHERE owner_number = $1', [cleanNumber(ownerNumber), owner]);
  return owner;
}

// Interruptor maestro del panel (v3): solo se cambia desde el panel web
// (sub-menú Bots de chat privado). Sin panelActive, .activar no funciona
// en el chat (puerta de pago: si el cliente no pagó, no se activa).
export async function setOwnerPanelActive(ownerNumber, panelActive) {
  const owner = await getOwner(ownerNumber);
  if (!owner) return null;
  owner.panelActive = Boolean(panelActive);
  await getPool().query('UPDATE privado_owners SET data = $2 WHERE owner_number = $1', [cleanNumber(ownerNumber), owner]);
  return owner;
}

// ---- Enlaces LID -> número (v12, genérico para cualquier rentero) ----
// Cuando llega un privado de un LID y el bot resuelve su teléfono (mapa de
// Baileys o participantes de un grupo), el enlace se GUARDA aquí para que
// la próxima vez se resuelva directo, sin depender de grupos ni de una
// lista fija. El número es el registrado en el panel (privado_owners);
// owner_number se guarda cuando el teléfono es de un rentero registrado.
// Un LID es de una sola persona, así que la llave es el LID.

export async function getLidLink(lid) {
  await ensureTables();
  const clean = String(lid || '').split('@')[0].replace(/\D/g, '');
  if (!clean) return null;
  const { rows } = await getPool().query(
    'SELECT lid, phone, owner_number AS "ownerNumber", updated_at AS "updatedAt" FROM privado_lid_links WHERE lid = $1',
    [clean]
  );
  return rows.length ? rows[0] : null;
}

export async function saveLidLink(lid, phone, ownerNumber = null) {
  await ensureTables();
  const cleanLid = String(lid || '').split('@')[0].replace(/\D/g, '');
  const cleanPhone = cleanNumber(phone);
  if (!cleanLid || !cleanPhone) return null;
  const ownerNum = ownerNumber ? cleanNumber(ownerNumber) : null;
  const { rows } = await getPool().query(
    `INSERT INTO privado_lid_links (lid, phone, owner_number, updated_at) VALUES ($1, $2, $3, $4)
     ON CONFLICT (lid) DO UPDATE SET phone = EXCLUDED.phone, owner_number = EXCLUDED.owner_number, updated_at = EXCLUDED.updated_at
     RETURNING lid, phone, owner_number AS "ownerNumber", updated_at AS "updatedAt"`,
    [cleanLid, cleanPhone, ownerNum, Date.now()]
  );
  return rows[0];
}

export async function listLidLinks() {
  await ensureTables();
  const { rows } = await getPool().query(
    'SELECT lid, phone, owner_number AS "ownerNumber", updated_at AS "updatedAt" FROM privado_lid_links ORDER BY updated_at DESC'
  );
  return rows;
}

// ---- Catálogo por rentero ----

export async function getCatalog(ownerNumber) {
  await ensureTables();
  const { rows } = await getPool().query('SELECT data FROM privado_catalog WHERE owner_number = $1', [cleanNumber(ownerNumber)]);
  return rows.length ? rows[0].data : { stock: '', pago: '', combos: '', platforms: {} };
}

export async function setCatalogText(ownerNumber, key, value) {
  const cat = await getCatalog(ownerNumber);
  if (key === 'stock' || key === 'pago' || key === 'combos') cat[key] = value;
  else {
    cat.platforms = cat.platforms || {};
    cat.platforms[key] = value;
  }
  await getPool().query(
    'INSERT INTO privado_catalog (owner_number, data) VALUES ($1, $2) ON CONFLICT (owner_number) DO UPDATE SET data = EXCLUDED.data',
    [cleanNumber(ownerNumber), cat]
  );
  return cat;
}

// URL del catálogo del rentero (v14, Rtj 2026-11-30 02:39): se guarda
// cuando .url carga con éxito un catálogo Neocities/web, para que el bot
// pueda buscar los precios en tiempo real en preguntas de precios. Vive
// en el mismo objeto del catálogo (privado_catalog.data), como el stock.
// Rtj tiene que reenviar .url una vez tras el despliegue para que quede
// guardada (las filas viejas no traen catalogUrl).
export async function getCatalogUrl(ownerNumber) {
  const cat = await getCatalog(ownerNumber);
  return cat.catalogUrl ? String(cat.catalogUrl) : '';
}

export async function setCatalogUrl(ownerNumber, url) {
  const cat = await getCatalog(ownerNumber);
  cat.catalogUrl = String(url || '').trim();
  await getPool().query(
    'INSERT INTO privado_catalog (owner_number, data) VALUES ($1, $2) ON CONFLICT (owner_number) DO UPDATE SET data = EXCLUDED.data',
    [cleanNumber(ownerNumber), cat]
  );
  return cat;
}

// ---- Conversaciones con clientes (por rentero) ----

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
export async function setChatEnabled(ownerNumber, clientNumber, enabled) {
  const conv = (await getConversation(ownerNumber, clientNumber)) || defaultConversation(ownerNumber, clientNumber);
  conv.chatEnabled = Boolean(enabled);
  return saveConversation(ownerNumber, conv);
}

export async function getConversation(ownerNumber, clientNumber) {
  await ensureTables();
  const { rows } = await getPool().query(
    'SELECT data FROM privado_conversations WHERE owner_number = $1 AND client_number = $2',
    [cleanNumber(ownerNumber), cleanNumber(clientNumber)]
  );
  return rows.length ? rows[0].data : null;
}

export async function saveConversation(ownerNumber, conv) {
  const existing = (await getConversation(ownerNumber, conv.clientNumber)) || defaultConversation(ownerNumber, conv.clientNumber);
  const merged = { ...existing, ...conv, ownerNumber: cleanNumber(ownerNumber), clientNumber: cleanNumber(conv.clientNumber) };
  await getPool().query(
    'INSERT INTO privado_conversations (owner_number, client_number, data) VALUES ($1, $2, $3) ON CONFLICT (owner_number, client_number) DO UPDATE SET data = EXCLUDED.data',
    [cleanNumber(ownerNumber), cleanNumber(conv.clientNumber), merged]
  );
  return merged;
}

export async function listConversations(ownerNumber) {
  await ensureTables();
  const { rows } = await getPool().query('SELECT data FROM privado_conversations WHERE owner_number = $1', [cleanNumber(ownerNumber)]);
  return rows.map((r) => r.data).sort((a, b) => (b.lastMsgAt || 0) - (a.lastMsgAt || 0));
}

export async function listAllConversations() {
  await ensureTables();
  const { rows } = await getPool().query('SELECT data FROM privado_conversations');
  return rows.map((r) => r.data);
}

export async function appendTranscript(ownerNumber, clientNumber, role, text) {
  const conv = (await getConversation(ownerNumber, clientNumber)) || defaultConversation(ownerNumber, clientNumber);
  conv.transcript = conv.transcript || [];
  conv.transcript.push({ role, text: String(text || '').trim(), at: Date.now() });
  if (conv.transcript.length > TRANSCRIPT_MAX) {
    conv.transcript = conv.transcript.slice(conv.transcript.length - TRANSCRIPT_MAX);
  }
  conv.lastMsgAt = Date.now();
  return saveConversation(ownerNumber, conv);
}

export async function deleteTranscriptLine(ownerNumber, clientNumber, spec) {
  const conv = await getConversation(ownerNumber, clientNumber);
  if (!conv || !conv.transcript) return false;
  const m = String(spec || '').trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
  if (!m) return false;
  const from = Number(m[1]);
  const to = m[2] ? Number(m[2]) : from;
  if (from < 1 || to < from || from > conv.transcript.length) return false;
  conv.transcript.splice(from - 1, to - from + 1);
  await saveConversation(ownerNumber, conv);
  return true;
}

// ---- Base de conocimiento por rentero ----

export async function listKnowledge(ownerNumber) {
  await ensureTables();
  const { rows } = await getPool().query(
    'SELECT id, owner_number AS "ownerNumber", question, answer, use_count AS "useCount", created_at AS "createdAt" FROM privado_knowledge WHERE owner_number = $1 ORDER BY id',
    [cleanNumber(ownerNumber)]
  );
  return rows;
}

export async function addKnowledge(ownerNumber, question, answer) {
  const q = String(question || '').trim();
  const a = String(answer || '').trim();
  if (!q || !a) return null;
  const num = cleanNumber(ownerNumber);
  const existing = (await listKnowledge(num)).find((e) => String(e.question || '').toLowerCase() === q.toLowerCase());
  if (existing) {
    await getPool().query('UPDATE privado_knowledge SET answer = $3 WHERE id = $1 AND owner_number = $2', [existing.id, num, a]);
    existing.answer = a;
    return existing;
  }
  const { rows } = await getPool().query(
    'INSERT INTO privado_knowledge (owner_number, question, answer, use_count, created_at) VALUES ($1, $2, $3, 0, $4) RETURNING id, owner_number AS "ownerNumber", question, answer, use_count AS "useCount", created_at AS "createdAt"',
    [num, q, a, Date.now()]
  );
  return rows[0];
}

export async function deleteKnowledge(ownerNumber, id) {
  const { rowCount } = await getPool().query('DELETE FROM privado_knowledge WHERE owner_number = $1 AND id = $2', [cleanNumber(ownerNumber), Number(id)]);
  return rowCount > 0;
}

export async function bumpKnowledgeUse(ownerNumber, id) {
  await getPool().query('UPDATE privado_knowledge SET use_count = use_count + 1 WHERE owner_number = $1 AND id = $2', [cleanNumber(ownerNumber), Number(id)]);
}

// ---- Vigilante de seguimiento (10 min) ----
export function watchPrivateFollowups(sock) {
  currentSock = sock;
  if (watcherStarted) return;
  watcherStarted = true;

  setInterval(async () => {
    try {
      if (!currentSock) return;
      // Solo renteros con el panel prendido (el panel manda, v3) y sin pausa.
      const owners = (await listOwners()).filter((o) => o.active && o.panelActive && !o.paused);
      const now = Date.now();
      for (const owner of owners) {
        for (const conv of await listConversations(owner.ownerNumber)) {
          // No se le hace seguimiento a un chat apagado por el admin.
          if (conv.chatEnabled === false) continue;
          const action = nextFollowup(conv, now);
          if (!action) continue;
          const to = `${conv.clientNumber}@s.whatsapp.net`;
          if (action === 'followup') {
            await currentSock.sendMessage(to, { text: buildFollowupText() });
            await saveConversation(owner.ownerNumber, { ...conv, followupSentAt: now });
          } else if (action === 'farewell') {
            await currentSock.sendMessage(to, { text: buildClosingText(new Date(now)) });
            await saveConversation(owner.ownerNumber, { ...conv, state: 'closed' });
          }
        }
      }
    } catch (err) {
      console.error('Error en seguimiento privado:', err?.message || err);
    }
  }, 60 * 1000);
}
