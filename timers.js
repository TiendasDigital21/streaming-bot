import fs from 'fs';
import path from 'path';
// Pie de firma de grupo (v12): los avisos de temporizador también son
// mensajes del bot en el grupo y llevan el pie.
import { withGroupFooter } from './privado-logica.js';

const TIMERS_PATH = path.resolve('./timers_db.json');
let watcherStarted = false;
let currentSock = null;

function loadTimers() {
  if (!fs.existsSync(TIMERS_PATH)) {
    fs.writeFileSync(TIMERS_PATH, JSON.stringify([], null, 2), 'utf-8');
  }
  try {
    return JSON.parse(fs.readFileSync(TIMERS_PATH, 'utf-8'));
  } catch {
    return [];
  }
}

function saveTimers(timers) {
  fs.writeFileSync(TIMERS_PATH, JSON.stringify(timers, null, 2), 'utf-8');
}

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

export function formatHourClock(timestamp) {
  return new Date(timestamp).toLocaleTimeString('es-MX', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'America/Mexico_City'
  });
}

export function scheduleCountdown(groupJid, action, ms, label) {
  const timers = loadTimers().filter((t) => !(t.groupJid === groupJid && t.action === action));
  const targetTime = Date.now() + ms;
  timers.push({ groupJid, action, targetTime, label });
  saveTimers(timers);
  return targetTime;
}

export function watchCountdowns(sock) {
  // La conexión cambia en cada reconexión: guardar siempre el socket
  // nuevo y usarlo en el intervalo, para que el temporizador sí ejecute.
  currentSock = sock;
  if (watcherStarted) return;
  watcherStarted = true;

  setInterval(async () => {
    const timers = loadTimers();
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
      saveTimers(remaining);
    }
  }, 5000);
}
