// Persistencia externa de los grupos en PostgreSQL (pg-store.js).
// Mismas funciones y mismas firmas que store.js, pero async: cada función
// devuelve una Promise con el mismo valor que devolvía la versión de archivo.
// Uso: solo para Render, donde el disco es efímero y groups_db.json se borra
// al reiniciar. Los grupos viven en la tabla groups_db (una fila por grupo).
// No toca store.js ni ningún otro archivo original.
// Conexión por process.env.DATABASE_URL (la que da Render al crear la base).
import pg from 'pg';

const { Pool } = pg;

export const GROUPS_DB_TABLE_SQL = `CREATE TABLE IF NOT EXISTS groups_db (
  group_jid TEXT PRIMARY KEY,
  data JSONB NOT NULL
);`;

let pool = null;
let tableReady = null;

function getPool() {
  if (!pool) {
    if (!process.env.DATABASE_URL) {
      throw new Error('DATABASE_URL no está definida. Define DATABASE_URL en Render para usar los grupos en PostgreSQL.');
    }
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      // Render PostgreSQL exige SSL; se puede desactivar con DATABASE_SSL=false en local.
      ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false }
    });
  }
  return pool;
}

function ensureTable() {
  if (!tableReady) {
    tableReady = getPool().query(GROUPS_DB_TABLE_SQL).catch((err) => {
      tableReady = null;
      throw err;
    });
  }
  return tableReady;
}

// Config por defecto, idéntica a la de store.js.
function defaultGroupConfig(groupJid) {
  return {
    groupJid,
    authorized: false,
    active: false,
    paused: false,
    clientLabel: '',
    // v13 (2026-11-29): nombre real del grupo desde WhatsApp
    // (groupMetadata.subject). Se muestra en el panel junto al ID para
    // saber qué grupo es cuál al pausar/desconectar. Vacío hasta que el
    // bot lo pida a WhatsApp (al unirse, al conectar o al cargar el panel).
    groupName: '',
    inviteLink: '',
    settings: {
      bienvenida: true,
      antilink: false,
      kickEnabled: true,
      nEnabled: true
    },
    messages: {
      welcomeMsg: '👋 ¡Bienvenido/a @{usuario} a *{grupo}*!',
      kickMsg: '🚫 @{usuario} fue eliminado de *{grupo}*.',
      leaveMsg: '👋 @{usuario} salió de *{grupo}*.'
    },
    info: {
      pago: 'Sin información configurada. Usa *.pago [info]* para configurar.',
      combos: 'Sin información configurada.',
      combos2: 'Sin información configurada.',
      combos3: 'Sin información configurada.',
      combos4: 'Sin información configurada.',
      combos5: 'Sin información configurada.',
      stock: 'Sin información configurada.',
      documentos: 'Sin información configurada.',
      netflix: 'Sin información configurada.',
      disney: 'Sin información configurada.',
      prime_video: 'Sin información configurada.',
      hbo: 'Sin información configurada.',
      youtube: 'Sin información configurada.',
      apple: 'Sin información configurada.',
      paramount: 'Sin información configurada.',
      vix: 'Sin información configurada.',
      spotify: 'Sin información configurada.',
      canva: 'Sin información configurada.',
      crunchyroll: 'Sin información configurada.',
      diamantes: 'Sin información configurada.',
      ficha: 'Sin información configurada.',
      maxeo: 'Sin información configurada.',
      codigos: 'Sin información configurada.',
      iptv: 'Sin información configurada.'
    },
    sorteo: {
      active: false,
      description: '',
      participants: []
    }
  };
}

async function loadGroupConfig(groupJid) {
  await ensureTable();
  const { rows } = await getPool().query('SELECT data FROM groups_db WHERE group_jid = $1', [groupJid]);
  if (!rows.length) return null;
  return rows[0].data;
}

async function saveGroupConfig(cfg) {
  await ensureTable();
  await getPool().query(
    'INSERT INTO groups_db (group_jid, data) VALUES ($1, $2) ON CONFLICT (group_jid) DO UPDATE SET data = EXCLUDED.data',
    [cfg.groupJid, cfg]
  );
}

async function getOrCreateConfig(groupJid) {
  const existing = await loadGroupConfig(groupJid);
  if (existing) return existing;
  return defaultGroupConfig(groupJid);
}

export async function getGroupConfig(groupJid) {
  const cfg = await getOrCreateConfig(groupJid);
  if (!(await loadGroupConfig(groupJid))) {
    await saveGroupConfig(cfg);
  }
  return cfg;
}

export async function authorizeGroupFromPanel(groupJid, { inviteLink = '', clientLabel = '' } = {}) {
  const cfg = await getOrCreateConfig(groupJid);
  cfg.authorized = true;
  cfg.active = true;
  cfg.paused = false;
  cfg.inviteLink = inviteLink;
  cfg.clientLabel = clientLabel;
  await saveGroupConfig(cfg);
  return cfg;
}

export async function setGroupAuthorized(groupJid, authorized) {
  const cfg = await getOrCreateConfig(groupJid);
  cfg.authorized = Boolean(authorized);
  if (!cfg.authorized) cfg.active = false;
  await saveGroupConfig(cfg);
  return cfg;
}

// v13 (2026-11-29): guarda el nombre real del grupo (WhatsApp,
// groupMetadata.subject) en su config. Solo lo escribe el bot al
// pedirlo a WhatsApp; el panel nunca lo edita. No toca nada más.
export async function setGroupName(groupJid, groupName) {
  const cfg = await getOrCreateConfig(groupJid);
  cfg.groupName = String(groupName || '').trim();
  await saveGroupConfig(cfg);
  return cfg;
}

export async function setGroupActive(groupJid, active) {
  const cfg = await getOrCreateConfig(groupJid);
  cfg.active = Boolean(active);
  await saveGroupConfig(cfg);
  return cfg;
}

// Pausar: el bot deja de responder en el grupo hasta que se reactive.
// No se desvincula nada y no hace falta volver a vincular.
export async function setGroupPaused(groupJid, paused) {
  const cfg = await getOrCreateConfig(groupJid);
  cfg.paused = Boolean(paused);
  await saveGroupConfig(cfg);
  return cfg;
}

// Desconectar: el bot sale del grupo definitivamente y libera el lugar
// para otro grupo/cliente nuevo.
export async function disconnectGroup(groupJid) {
  const cfg = await getOrCreateConfig(groupJid);
  cfg.authorized = false;
  cfg.active = false;
  cfg.paused = false;
  await saveGroupConfig(cfg);
  return cfg;
}

export async function listGroups() {
  await ensureTable();
  const { rows } = await getPool().query('SELECT data FROM groups_db');
  return rows.map((r) => r.data);
}

export async function updateGroupInfo(groupJid, key, value) {
  const cfg = await getOrCreateConfig(groupJid);
  cfg.info[key] = value;
  await saveGroupConfig(cfg);
}

export async function updateGroupSetting(groupJid, key, value) {
  const cfg = await getOrCreateConfig(groupJid);
  cfg.settings[key] = value;
  await saveGroupConfig(cfg);
}

export async function updateGroupMessage(groupJid, key, value) {
  const cfg = await getOrCreateConfig(groupJid);
  cfg.messages[key] = value;
  await saveGroupConfig(cfg);
}

export async function startGroupSorteo(groupJid, description) {
  const cfg = await getOrCreateConfig(groupJid);
  cfg.sorteo = {
    active: true,
    description: description || 'Sorteo general',
    participants: []
  };
  await saveGroupConfig(cfg);
}

export async function joinGroupSorteo(groupJid, userJid) {
  const cfg = await getOrCreateConfig(groupJid);
  if (!cfg.sorteo?.active) return { ok: false, reason: 'inactive' };
  if (cfg.sorteo.participants.includes(userJid)) return { ok: false, reason: 'duplicate' };
  cfg.sorteo.participants.push(userJid);
  await saveGroupConfig(cfg);
  return { ok: true, total: cfg.sorteo.participants.length };
}

export async function pickGroupWinner(groupJid) {
  const cfg = await getOrCreateConfig(groupJid);
  const list = cfg.sorteo?.participants || [];
  if (!list.length) return null;
  const winner = list[Math.floor(Math.random() * list.length)];
  const description = cfg.sorteo.description;
  const total = list.length;
  cfg.sorteo.active = false;
  await saveGroupConfig(cfg);
  return { winner, description, total };
}
