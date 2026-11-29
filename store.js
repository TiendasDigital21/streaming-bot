import fs from 'fs';
import path from 'path';

const DB_PATH = path.resolve('./groups_db.json');

function loadDB() {
  if (!fs.existsSync(DB_PATH)) {
    fs.writeFileSync(DB_PATH, JSON.stringify({}, null, 2), 'utf-8');
  }
  try {
    return JSON.parse(fs.readFileSync(DB_PATH, 'utf-8'));
  } catch {
    return {};
  }
}

function saveDB(db) {
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), 'utf-8');
}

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

export function getGroupConfig(groupJid) {
  const db = loadDB();
  if (!db[groupJid]) {
    db[groupJid] = defaultGroupConfig(groupJid);
    saveDB(db);
  }
  return db[groupJid];
}

export function authorizeGroupFromPanel(groupJid, { inviteLink = '', clientLabel = '' } = {}) {
  const db = loadDB();
  const cfg = db[groupJid] || defaultGroupConfig(groupJid);
  cfg.authorized = true;
  cfg.active = true;
  cfg.paused = false;
  cfg.inviteLink = inviteLink;
  cfg.clientLabel = clientLabel;
  db[groupJid] = cfg;
  saveDB(db);
  return cfg;
}

export function setGroupAuthorized(groupJid, authorized) {
  const db = loadDB();
  const cfg = db[groupJid] || defaultGroupConfig(groupJid);
  cfg.authorized = Boolean(authorized);
  if (!cfg.authorized) cfg.active = false;
  db[groupJid] = cfg;
  saveDB(db);
  return cfg;
}

// v13 (2026-11-29): guarda el nombre real del grupo (WhatsApp,
// groupMetadata.subject) en su config. Solo lo escribe el bot al
// pedirlo a WhatsApp; el panel nunca lo edita. No toca nada más.
export function setGroupName(groupJid, groupName) {
  const db = loadDB();
  const cfg = db[groupJid] || defaultGroupConfig(groupJid);
  cfg.groupName = String(groupName || '').trim();
  db[groupJid] = cfg;
  saveDB(db);
  return cfg;
}

export function setGroupActive(groupJid, active) {
  const db = loadDB();
  const cfg = db[groupJid] || defaultGroupConfig(groupJid);
  cfg.active = Boolean(active);
  db[groupJid] = cfg;
  saveDB(db);
  return cfg;
}

// Pausar: el bot deja de responder en el grupo hasta que se reactive.
// No se desvincula nada y no hace falta volver a vincular. Sirve si el
// cliente quiere renovar pero se le olvidó y paga hasta una semana después.
export function setGroupPaused(groupJid, paused) {
  const db = loadDB();
  const cfg = db[groupJid] || defaultGroupConfig(groupJid);
  cfg.paused = Boolean(paused);
  db[groupJid] = cfg;
  saveDB(db);
  return cfg;
}

// Desconectar: el bot sale del grupo definitivamente y libera el lugar
// para otro grupo/cliente nuevo.
export function disconnectGroup(groupJid) {
  const db = loadDB();
  const cfg = db[groupJid] || defaultGroupConfig(groupJid);
  cfg.authorized = false;
  cfg.active = false;
  cfg.paused = false;
  db[groupJid] = cfg;
  saveDB(db);
  return cfg;
}

export function listGroups() {
  const db = loadDB();
  return Object.values(db);
}

export function updateGroupInfo(groupJid, key, value) {
  const db = loadDB();
  const cfg = db[groupJid] || defaultGroupConfig(groupJid);
  cfg.info[key] = value;
  db[groupJid] = cfg;
  saveDB(db);
}

export function updateGroupSetting(groupJid, key, value) {
  const db = loadDB();
  const cfg = db[groupJid] || defaultGroupConfig(groupJid);
  cfg.settings[key] = value;
  db[groupJid] = cfg;
  saveDB(db);
}

export function updateGroupMessage(groupJid, key, value) {
  const db = loadDB();
  const cfg = db[groupJid] || defaultGroupConfig(groupJid);
  cfg.messages[key] = value;
  db[groupJid] = cfg;
  saveDB(db);
}

export function startGroupSorteo(groupJid, description) {
  const db = loadDB();
  const cfg = db[groupJid] || defaultGroupConfig(groupJid);
  cfg.sorteo = {
    active: true,
    description: description || 'Sorteo general',
    participants: []
  };
  db[groupJid] = cfg;
  saveDB(db);
}

export function joinGroupSorteo(groupJid, userJid) {
  const db = loadDB();
  const cfg = db[groupJid] || defaultGroupConfig(groupJid);
  if (!cfg.sorteo?.active) return { ok: false, reason: 'inactive' };
  if (cfg.sorteo.participants.includes(userJid)) return { ok: false, reason: 'duplicate' };
  cfg.sorteo.participants.push(userJid);
  db[groupJid] = cfg;
  saveDB(db);
  return { ok: true, total: cfg.sorteo.participants.length };
}

export function pickGroupWinner(groupJid) {
  const db = loadDB();
  const cfg = db[groupJid] || defaultGroupConfig(groupJid);
  const list = cfg.sorteo?.participants || [];
  if (!list.length) return null;
  const winner = list[Math.floor(Math.random() * list.length)];
  const description = cfg.sorteo.description;
  const total = list.length;
  cfg.sorteo.active = false;
  db[groupJid] = cfg;
  saveDB(db);
  return { winner, description, total };
}
