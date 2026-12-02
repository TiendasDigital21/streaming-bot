// Persistencia externa de la sesión de WhatsApp en PostgreSQL.
// Uso: solo para Render, donde el disco es efímero y auth_info se borra
// al reiniciar. La sesión (creds + llaves) vive en la tabla wa_auth.
// No toca comandos, panel, store.js ni timers.js.
// Conexión por process.env.DATABASE_URL (la que da Render al crear la base).
import pg from 'pg';
import { initAuthCreds, BufferJSON, proto } from '@whiskeysockets/baileys';

const { Pool } = pg;

export const WA_AUTH_TABLE_SQL = `CREATE TABLE IF NOT EXISTS wa_auth (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);`;

let pool = null;
let tableReady = null;

function getPool() {
  if (!pool) {
    if (!process.env.DATABASE_URL) {
      throw new Error('DATABASE_URL no está definida. Define DATABASE_URL en Render para usar la sesión en PostgreSQL.');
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
    tableReady = getPool().query(WA_AUTH_TABLE_SQL).catch((err) => {
      tableReady = null;
      throw err;
    });
  }
  return tableReady;
}

// ---- v14.10 (2 dic 2026): latido del bot (igual que la Tienda) ----
// Una sola fila (id = 1) en grupo_heartbeat con la última hora en que
// Baileys estuvo conectado y la última hora en que se procesó un mensaje.
// Se escribe cada 5 minutos mientras el bot está vivo; si el panel sigue
// vivo pero el latido es viejo, Baileys se cayó. Solo diagnóstico: no
// toca comandos, sesiones ni precios.
export const GRUPO_HEARTBEAT_TABLE_SQL = `CREATE TABLE IF NOT EXISTS grupo_heartbeat (
  id INTEGER PRIMARY KEY,
  last_connected_at BIGINT,
  last_message_at BIGINT,
  updated_at BIGINT NOT NULL
);`;

let heartbeatTableReady = null;

function ensureHeartbeatTable() {
  if (!heartbeatTableReady) {
    heartbeatTableReady = getPool().query(GRUPO_HEARTBEAT_TABLE_SQL).catch((err) => {
      heartbeatTableReady = null;
      throw err;
    });
  }
  return heartbeatTableReady;
}

// Escribe el latido (última conexión y último mensaje procesado).
export async function saveHeartbeat(connectedAt, messageAt) {
  await ensureHeartbeatTable();
  await getPool().query(
    `INSERT INTO grupo_heartbeat (id, last_connected_at, last_message_at, updated_at)
     VALUES (1, $1, $2, $3)
     ON CONFLICT (id) DO UPDATE SET last_connected_at = EXCLUDED.last_connected_at, last_message_at = EXCLUDED.last_message_at, updated_at = EXCLUDED.updated_at`,
    [connectedAt || null, messageAt || null, Date.now()]
  );
}

// Leer el último latido guardado (null si el bot nunca escribió uno).
export async function getHeartbeat() {
  await ensureHeartbeatTable();
  const { rows } = await getPool().query('SELECT * FROM grupo_heartbeat WHERE id = 1');
  return rows[0] || null;
}

const fixKeyName = (key) => key?.replace(/\//g, '__')?.replace(/:/g, '-');

async function readData(key) {
  await ensureTable();
  const { rows } = await getPool().query('SELECT value FROM wa_auth WHERE key = $1', [fixKeyName(key)]);
  if (!rows.length) return null;
  return JSON.parse(rows[0].value, BufferJSON.reviver);
}

async function writeData(data, key) {
  await ensureTable();
  const value = JSON.stringify(data, BufferJSON.replacer);
  await getPool().query(
    'INSERT INTO wa_auth (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value',
    [fixKeyName(key), value]
  );
}

async function removeData(key) {
  await ensureTable();
  await getPool().query('DELETE FROM wa_auth WHERE key = $1', [fixKeyName(key)]);
}

// ---- v12 (2026-11-28): reinicio SEGURO de una sesión Signal rota ----
// Baileys guarda cada sesión Signal como una llave 'session-<lid>.<dispositivo>'
// en wa_auth (la dirección es <usuario>.<dispositivo>, por ejemplo
// '58145737052244.0' para el Business). Cuando la sesión se rompe, los
// mensajes de ese remitente llegan como "Decrypted message with closed
// session" y el bot nunca los lee. Borrar SOLO esas llaves hace que
// Baileys restablezca la sesión al siguiente mensaje del remitente.
// NUNCA se tocan 'creds' (la identidad del bot), las pre-keys ni las
// sesiones de otros remitentes. Las funciones puras (qué llave es de qué
// LID y la consulta de borrado) viven en privado-logica.js para poder
// probarlas sin base de datos; aquí se re-exportan.
import { isSignalSessionKeyForLid, buildSignalSessionResetQuery, isSignalSessionKeyForIdentity, buildSignalSessionResetQueryForIdentity } from './privado-logica.js';
export { isSignalSessionKeyForLid, buildSignalSessionResetQuery, isSignalSessionKeyForIdentity, buildSignalSessionResetQueryForIdentity };

// Borra de wa_auth SOLO las sesiones Signal del LID indicado. Devuelve
// cuántas llaves se borraron (0 si no había ninguna). No toca 'creds' ni
// otras sesiones: la sesión del bot y la de los demás remitentes quedan intactas.
export async function resetSignalSessionForLid(lid) {
  const digits = String(lid || '').split('@')[0].replace(/\D/g, '');
  if (!digits) return 0;
  await ensureTable();
  const { text, values } = buildSignalSessionResetQuery(digits);
  const { rowCount } = await getPool().query(text, values);
  return rowCount || 0;
}

// v14.3: reinicio COMPLETO de una identidad Signal (LID + teléfono).
// Borra de wa_auth las sesiones de TODAS las formas de la identidad
// (p. ej. el auto-chat: session-84276083171546.* y session-529931813099.*).
// Devuelve cuántas llaves se borraron. No toca 'creds' ni otras sesiones.
export async function resetSignalSessionForIdentity(lid, phone) {
  const { text, values } = buildSignalSessionResetQueryForIdentity(lid, phone);
  if (!values.length) return 0;
  await ensureTable();
  const { rowCount } = await getPool().query(text, values);
  return rowCount || 0;
}

// Misma interfaz que useMultiFileAuthState de Baileys:
// devuelve { state: { creds, keys }, saveCreds }.
export async function usePgAuthState() {
  const creds = (await readData('creds')) || initAuthCreds();

  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const data = {};
          await Promise.all(
            ids.map(async (id) => {
              let value = await readData(`${type}-${id}`);
              if (type === 'app-state-sync-key' && value) {
                value = proto.Message.AppStateSyncKeyData.fromObject(value);
              }
              data[id] = value;
            })
          );
          return data;
        },
        set: async (data) => {
          const tasks = [];
          for (const category in data) {
            for (const id in data[category]) {
              const value = data[category][id];
              const key = `${category}-${id}`;
              tasks.push(value ? writeData(value, key) : removeData(key));
            }
          }
          await Promise.all(tasks);
        },
        clear: async () => {
          await ensureTable();
          await getPool().query('DELETE FROM wa_auth');
        }
      }
    },
    saveCreds: async () => {
      return writeData(creds, 'creds');
    }
  };
}
