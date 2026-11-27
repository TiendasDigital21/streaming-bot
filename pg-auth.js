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
