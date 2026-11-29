// Persistencia externa de los temporizadores en PostgreSQL (pg-timers.js).
// Mismas funciones y mismas firmas que timers.js, salvo que las que tocan
// la base son async (devuelven una Promise con el mismo valor que antes):
// parseElapsedMs y formatHourClock son puras y quedan síncronas e idénticas.
// Uso: solo para Render, donde el disco es efímero y timers_db.json se borra
// al reiniciar. Los temporizadores viven en la tabla timers_db, con clave
// (group_jid, action): un solo temporizador por grupo y acción, como antes.
// No toca timers.js ni ningún otro archivo original.
// Conexión por process.env.DATABASE_URL (la que da Render al crear la base).
import pg from 'pg';
// Pie de firma de grupo (v12): los avisos de temporizador también son
// mensajes del bot en el grupo y llevan el pie.
import { withGroupFooter } from './privado-logica.js';

const { Pool } = pg;

export const TIMERS_DB_TABLE_SQL = `CREATE TABLE IF NOT EXISTS timers_db (
  group_jid TEXT NOT NULL,
  action TEXT NOT NULL,
  target_time BIGINT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (group_jid, action)
);`;

let pool = null;
let tableReady = null;
let watcherStarted = false;
let currentSock = null;

function getPool() {
  if (!pool) {
    if (!process.env.DATABASE_URL) {
      throw new Error('DATABASE_URL no está definida. Define DATABASE_URL en Render para usar los temporizadores en PostgreSQL.');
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
    tableReady = getPool().query(TIMERS_DB_TABLE_SQL).catch((err) => {
      tableReady = null;
      throw err;
    });
  }
  return tableReady;
}

async function loadTimers() {
  await ensureTable();
  const { rows } = await getPool().query('SELECT group_jid AS "groupJid", action, target_time AS "targetTime", label FROM timers_db');
  return rows.map((r) => ({
    groupJid: r.groupJid,
    action: r.action,
    targetTime: Number(r.targetTime),
    label: r.label
  }));
}

async function saveTimers(timers) {
  await ensureTable();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM timers_db');
    for (const t of timers) {
      await client.query(
        'INSERT INTO timers_db (group_jid, action, target_time, label) VALUES ($1, $2, $3, $4)',
        [t.groupJid, t.action, t.targetTime, t.label || '']
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Función pura, idéntica a la de timers.js.
export function parseElapsedMs(str) {
  const match = String(str || '').trim().match(/^(\d+)\s*(s|seg|m|min|h|hr|hrs|d)$/i);
  if (!match) return null;
  const val = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (val <= 0) return null;

  if (unit.startsWith('s')) return val * 1000;
  if (unit.startsWith('m')) return val * 60 * 1000;
  if (unit.startsWith('h')) return val * 3600 * 1000;
  if (unit.startsWith('d')) return val * 86400 * 1000;
  return null;
}

// Función pura, idéntica a la de timers.js.
export function formatHourClock(timestamp) {
  return new Date(timestamp).toLocaleTimeString('es-MX', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'America/Mexico_City'
  });
}

export async function scheduleCountdown(groupJid, action, ms, label) {
  await ensureTable();
  const targetTime = Date.now() + ms;
  await getPool().query(
    'INSERT INTO timers_db (group_jid, action, target_time, label) VALUES ($1, $2, $3, $4) ON CONFLICT (group_jid, action) DO UPDATE SET target_time = EXCLUDED.target_time, label = EXCLUDED.label',
    [groupJid, action, targetTime, label || '']
  );
  return targetTime;
}

export function watchCountdowns(sock) {
  // La conexión cambia en cada reconexión: guardar siempre el socket
  // nuevo y usarlo en el intervalo, para que el temporizador sí ejecute.
  currentSock = sock;
  if (watcherStarted) return;
  watcherStarted = true;

  setInterval(async () => {
    const timers = await loadTimers();
    if (!timers.length) return;

    const now = Date.now();
    const remaining = [];

    for (const item of timers) {
      if (now >= item.targetTime) {
        try {
          if (item.action === 'open') {
            await currentSock.groupSettingUpdate(item.groupJid, 'not_announcement');
            await currentSock.sendMessage(item.groupJid, {
              text: withGroupFooter(`🔓 Temporizador cumplido (*${item.label}*): el grupo se ha abierto.`)
            });
          } else if (item.action === 'close') {
            await currentSock.groupSettingUpdate(item.groupJid, 'announcement');
            await currentSock.sendMessage(item.groupJid, {
              text: withGroupFooter(`🔒 Temporizador cumplido (*${item.label}*): el grupo se ha cerrado.`)
            });
          }
        } catch (err) {
          console.error('Error ejecutando temporizador:', err);
        }
      } else {
        remaining.push(item);
      }
    }

    if (remaining.length !== timers.length) {
      await saveTimers(remaining);
    }
  }, 5000);
}
