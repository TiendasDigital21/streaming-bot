// Lógica pura del ASISTENTE PRIVADO del bot de grupos (privado-logica.js).
// Sin Baileys, sin base de datos, sin efectos: solo funciones puras que se
// pueden probar con `node --test` sin conectar nada.
// Flujo de Rtj (2026-11-27): el mismo bot, en el mismo número, también
// contesta en chats privados. El admin sube en privado stock/plataformas/
// precios y el bot los lee; saluda, pregunta perfil o completa, manda el
// stock, con "quiero" manda los datos bancarios y pide el comprobante,
// detecta la imagen del comprobante y avisa al admin para que él mande
// los accesos manualmente (el bot NO entrega accesos). Los combos solo se
// muestran si el cliente los pide (.combos o "tienes combos"): el bot ya
// NO los ofrece por su cuenta (Rtj 2026-12-01).
// Seguimiento a los 10 minutos si el cliente tarda; despedida si no contesta.

// LID del WhatsApp Business de Rtj (9934076547) y su teléfono.
// (v14.10, 2026-12-02): atajo igual que el del LID propio (v14.9). El
// Business a veces llega como @lid y ni el mapa de Baileys ni los enlaces
// guardados ni los grupos lo resuelven, así que el bot no reconocía a
// Rtj como dueño en privado y .url/.guardar/.stock/.pago se perdían en
// silencio (el bot los trataba como mensaje de cliente). Con este atajo
// el LID del Business siempre resuelve a su número, sin depender de la
// base ni de los grupos. El LID es la identidad estable de esa cuenta
// de WhatsApp y no cambia.
export const BUSINESS_LID = '58145737052244';
export const BUSINESS_PHONE = '529934076547';

export const FOLLOWUP_MS = 10 * 60 * 1000; // 10 minutos sin respuesta -> seguimiento
export const FAREWELL_AFTER_FOLLOWUP_MS = 10 * 60 * 1000; // 10 min más sin respuesta -> despedida

// Plataformas que se pueden elegir dentro de un combo (según Rtj).
export const COMBO_PLATFORMS = [
  'disney', 'netflix', 'prime video', 'crunchyroll', 'vix',
  'youtube', 'apple', 'claro', 'universal'
];

// Precios de combos: NO van hardcodeados (Rtj 2026-11-27 16:44). Salen
// SOLO de lo que el administrador sube (.combos, .stock o .url con su
// catálogo). Sin combos subidos, el bot no recomienda combos y no inventa
// precios (antes había un default de $100 para 2 plataformas: eliminado).
export const COMBO_SIZE_WORDS = { duo: 2, trio: 3, cuarteto: 4 };

// Precios de combos desde el texto que subió el admin (.combos o .stock).
// Busca "2 plataformas $100", "combo 3 $150", "combo de 4 plataformas
// $170", "Dúo $90", "Trío $150", "Cuarteto $180", etc. Lo que no
// encuentra, no existe: no hay valores por defecto.
export function parseComboPrices(combosText) {
  const prices = {};
  const t = norm(combosText || '');
  for (const n of [2, 3, 4]) {
    // El número del combo debe ser un token completo (no un dígito dentro
    // de un precio como el "4" de "$140"): ni dígito antes ni después.
    const m = t.match(new RegExp(`(?:combo(?: de)?\\s*)?(?<![0-9])${n}(?![0-9])\\s*(?:plataformas?)?\\s*\\$?\\s*(\\d+)`));
    if (m) prices[n] = Number(m[1]);
  }
  // Nombres de tipo del catálogo: Dúo = 2, Trío = 3, Cuarteto = 4.
  for (const [word, n] of Object.entries(COMBO_SIZE_WORDS)) {
    if (prices[n] != null) continue;
    const m = t.match(new RegExp(`\\b${word}\\b[^0-9]{0,80}?\\$?\\s*(\\d{2,4})`));
    if (m) prices[n] = Number(m[1]);
  }
  return prices;
}

// Catálogo de plataformas: clave interna -> etiqueta y alias para detectar
// lo que escribe el cliente. Las claves coinciden con las del bot de grupos
// (INFO_KEYS) para que el admin copie y pegue los mismos textos.
export const PLATFORMS = [
  { key: 'netflix', label: 'Netflix', aliases: ['netflix'] },
  { key: 'disney', label: 'Disney+', aliases: ['disney', 'disney+', 'disney plus'] },
  { key: 'prime video', label: 'Prime Video', aliases: ['prime video', 'prime', 'amazon prime'] },
  { key: 'hbo', label: 'Max (HBO)', aliases: ['max', 'hbo', 'hbo max'] },
  { key: 'crunchyroll', label: 'Crunchyroll', aliases: ['crunchyroll', 'crunchy'] },
  { key: 'paramount', label: 'Paramount+', aliases: ['paramount', 'paramount+'] },
  { key: 'vix', label: 'ViX Premium', aliases: ['vix', 'vix premium'] },
  { key: 'youtube', label: 'YouTube Premium', aliases: ['youtube', 'youtube premium', 'yt premium'] },
  { key: 'spotify', label: 'Spotify', aliases: ['spotify'] },
  { key: 'apple', label: 'Apple TV', aliases: ['apple tv', 'apple'] },
  { key: 'claro', label: 'Claro Video', aliases: ['claro video', 'claro'] },
  { key: 'fox', label: 'Fox One', aliases: ['fox one', 'fox'] },
  { key: 'universal', label: 'Universal+', aliases: ['universal+', 'universal'] },
  { key: 'viki', label: 'Rakuten Viki', aliases: ['rakuten viki', 'viki'] },
  { key: 'kocowa', label: 'KOCOWA+', aliases: ['kocowa', 'kocowa+'] },
  { key: 'canva', label: 'Canva', aliases: ['canva'] },
  { key: 'chatgpt', label: 'ChatGPT', aliases: ['chatgpt', 'chat gpt'] },
  { key: 'gemini', label: 'Gemini', aliases: ['gemini'] },
  { key: 'office', label: 'Office 365', aliases: ['office 365', 'office'] },
  { key: 'capcut', label: 'CapCut Pro', aliases: ['capcut', 'capcut pro'] },
  { key: 'iptv', label: 'IPTV', aliases: ['iptv'] }
];

export function platformLabel(key) {
  const p = PLATFORMS.find((x) => x.key === key);
  return p ? p.label : key;
}

// Normaliza texto: minúsculas, sin acentos, espacios simples.
// Sacar el teléfono de un JID, prefiriendo el alternativo cuando el
// principal es un LID (WhatsApp ya manda los privados como @lid y el
// número real viene en remoteJidAlt). Puro, sin Baileys.
export function phoneFromJid(jid, altJid) {
  const pick = (j) => String(j || '').split('@')[0].replace(/\D/g, '');
  if (altJid && String(altJid).endsWith('@s.whatsapp.net')) return pick(altJid);
  if (jid && String(jid).endsWith('@s.whatsapp.net')) return pick(jid);
  if (altJid) return pick(altJid);
  return pick(jid);
}

// Variantes de un número de teléfono para búsquedas tolerantes (v13.7):
// la base guarda el número con 52 (529931633521) pero Rtj escribe sin
// 52 (9931633521), y el respaldo viejo trae 521. Devuelve los dígitos
// únicos en todas sus formas para probarlas al buscar una conversación.
export function numberCandidates(n) {
  const digits = String(n || '').replace(/\D/g, '');
  if (!digits) return [];
  const out = [digits];
  if (digits.startsWith('521') && digits.length === 13) out.push(`52${digits.slice(3)}`);
  if (digits.startsWith('52') && digits.length === 12) out.push(digits.slice(2));
  if (digits.length === 10) out.push(`52${digits}`);
  return [...new Set(out)];
}

// ¿Este chat es el auto-chat del bot (el bot hablando consigo mismo)?
// Puro y testeable. chatJid es el remoteJid del mensaje; botUser es
// sock.user ({ id, lid, jid }); botPhone es el número del bot (BOT_PHONE).
// Comparar con la identidad del propio socket es más fiable que resolver
// el LID a número: el mapa LID puede no traer el LID propio y entonces
// el auto-chat se confunde con un chat de cliente y los comandos de admin
// (.url, .stock...) se pierden en silencio (Rtj 2026-11-30). Como
// respaldo, compara también los dígitos con numberCandidates.
export function isSelfChatJid(chatJid, botUser = null, botPhone = '') {
  const chat = String(chatJid || '').split('@')[0].replace(/\D/g, '');
  if (!chat) return false;
  const meIds = [botUser?.id, botUser?.lid, botUser?.jid]
    .filter(Boolean)
    .map((j) => String(j).split('@')[0].replace(/\D/g, ''));
  if (meIds.includes(chat)) return true;
  const botDigits = String(botPhone || '').replace(/\D/g, '');
  if (!botDigits) return false;
  return numberCandidates(chat).includes(botDigits) || numberCandidates(botDigits).includes(chat);
}

// Mensaje citado (responder a un mensaje) en Baileys (v13.7): el admin
// cita un mensaje y manda .guardar, como el .recargar de la Tienda
// (que cita el mensaje del cliente). Devuelve { text, participantJid }
// o null si el mensaje no cita a nadie. El texto citado puede venir
// como conversation, extendedTextMessage, o caption de imagen/video/
// documento.
export function getQuotedMessage(msg) {
  const ctx = msg?.message?.extendedTextMessage?.contextInfo;
  if (!ctx?.quotedMessage) return null;
  const q = ctx.quotedMessage;
  const text =
    (typeof q.conversation === 'string' ? q.conversation : '') ||
    (typeof q.extendedTextMessage?.text === 'string' ? q.extendedTextMessage.text : '') ||
    (typeof q.imageMessage?.caption === 'string' ? q.imageMessage.caption : '') ||
    (typeof q.videoMessage?.caption === 'string' ? q.videoMessage.caption : '') ||
    (typeof q.documentMessage?.caption === 'string' ? q.documentMessage.caption : '');
  return { text: String(text || '').trim(), participantJid: ctx.participant || null };
}

// Mensaje al que respondía el mensaje citado (la "cita anidada", v14.7,
// Rtj 2026-12-01): cuando Rtj responde a la pregunta del cliente con su
// respuesta y luego cita esa respuesta (o la copia que el bot repite) con
// .guardar, la cita anidada ES la pregunta del cliente. Sirve de respaldo
// cuando la conversación guardada no trae el par (transcript vacío o bajo
// otro rentero). Devuelve { text, participantJid } o null si el mensaje
// citado no respondía a nada.
export function getQuotedParentMessage(msg) {
  const ctx = msg?.message?.extendedTextMessage?.contextInfo;
  const q = ctx?.quotedMessage;
  if (!q) return null;
  const parentCtx = q?.extendedTextMessage?.contextInfo;
  const pq = parentCtx?.quotedMessage;
  if (!pq) return null;
  const text =
    (typeof pq.conversation === 'string' ? pq.conversation : '') ||
    (typeof pq.extendedTextMessage?.text === 'string' ? pq.extendedTextMessage.text : '') ||
    (typeof pq.imageMessage?.caption === 'string' ? pq.imageMessage.caption : '') ||
    (typeof pq.videoMessage?.caption === 'string' ? pq.videoMessage.caption : '') ||
    (typeof pq.documentMessage?.caption === 'string' ? pq.documentMessage.caption : '');
  return { text: String(text || '').trim(), participantJid: parentCtx.participant || null };
}

// ¿El error es porque el bot no es administrador del grupo? WhatsApp
// devuelve 403 / not-authorized cuando groupSettingUpdate o
// groupParticipantsUpdate los pide alguien que no es admin del grupo.
// Puro, sin Baileys.
export function phoneFromGroupParticipants(participants, lidJid) {
  if (!Array.isArray(participants) || !lidJid) return null;
  const lid = String(lidJid).split('@')[0];
  const p = participants.find(x => x && String(x.id || '').split('@')[0] === lid && x.phoneNumber);
  return p ? String(p.phoneNumber).replace(/[^0-9]/g, '') : null;
}

// Devuelve el id del grupo donde aparece el LID entre sus participantes
// (por el id, aunque todavía no traiga el número). v11: así se sabe a
// qué grupo pedirle groupMetadata para sacar el teléfono fresco.
export function findGroupWithLid(groups, lidJid) {
  if (!Array.isArray(groups) || !lidJid) return null;
  const lid = String(lidJid).split('@')[0];
  for (const g of groups) {
    const parts = g?.participants || [];
    if (parts.some((p) => String(p?.id || '').split('@')[0] === lid)) return g.id || null;
  }
  return null;
}

// v13 (2026-11-29): nombre real de un grupo desde WhatsApp. Baileys
// groupMetadata trae el nombre en `subject`; el enlace de invitación NO
// lo trae escrito. Puro, sin Baileys: solo limpia el subject (o '' si no
// viene / no es texto) para guardarlo en la config del grupo y mostrarlo
// en el panel junto al ID.
export function groupNameFromMetadata(metadata) {
  const subject = metadata?.subject;
  return typeof subject === 'string' ? subject.trim() : '';
}

export function isBotNotAdminError(err) {
  if (!err) return false;
  const code = err?.output?.statusCode || err?.statusCode || err?.code;
  if (code === 403 || code === '403') return true;
  const msg = String(err?.message || err || '').toLowerCase();
  return msg.includes('not-authorized') || msg.includes('not authorized') || msg.includes('403') || msg.includes('forbidden');
}

// ---- v12 (2026-11-28, noche) ----

// Pie de firma en CADA mensaje del bot EN LOS GRUPOS (Rtj 2026-11-28
// 14:14, texto confirmado 14:16): para que la gente no le escriba a los
// chats privados de Rtj pensando que él tiene que ver con el grupo.
// NUNCA en el chat privado: ahí el asistente sí necesita que los clientes
// le escriban para comprar. Se agrega al enviar, no en los textos de los
// comandos, para no tocar los menús, las ayudas ni ningún comando.
export const GROUP_FOOTER = 'Streaming Bot — no me mandes mensajes, soy un bot';

// Agrega el pie a un texto de grupo. Idempotente: si el texto ya lo trae,
// no lo duplica. Textos vacíos quedan igual.
export function withGroupFooter(text) {
  const t = String(text || '');
  if (!t.trim()) return t;
  if (t.includes(GROUP_FOOTER)) return t;
  return `${t}\n\n${GROUP_FOOTER}`;
}

// Envía con reintentos (v12): si el envío falla (por ejemplo, la
// bienvenida tras varios despliegues, cuando WhatsApp muestra "Esperando
// este mensaje"), reintenta hasta `attempts` veces con una pequeña espera.
// Devuelve true si se envió, false si falló todas las veces; NUNCA lanza,
// para no tumbar el proceso. `sendFn` es (jid, content) => Promise: así se
// puede probar con un sock falso y se puede usar el envío de grupo (con
// pie) o el directo.
export async function sendWithRetry(sendFn, jid, content, { attempts = 3, delayMs = 1000, sleep = null } = {}) {
  const wait = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  let lastErr = null;
  const total = Math.max(1, attempts);
  for (let i = 1; i <= total; i++) {
    try {
      await sendFn(jid, content);
      return true;
    } catch (err) {
      lastErr = err;
      console.error(`Envío fallido (intento ${i}/${total}) a ${jid}:`, err?.message || err);
      if (i < total) await wait(delayMs);
    }
  }
  console.error(`Envío no se pudo completar tras ${total} intentos a ${jid}:`, lastErr?.message || lastErr);
  return false;
}

// Contador de mensajes que llegan sin descifrar de un mismo LID (v12):
// Baileys entrega en messages.upsert los mensajes que no pudo descifrar
// ("Decrypted message with closed session") como sobres sin contenido.
// Uno solo puede ser un reintento normal; tres seguidos del mismo LID
// significan sesión rota. Solo entonces se pide el reinicio, y solo una
// vez por LID hasta que vuelva a llegar un mensaje legible de él.
export const UNDECRYPTABLE_RESET_THRESHOLD = 3;

// v14.9: cada cuántos mensajes más sin descifrar se vuelve a reiniciar
// una sesión que SIGUE rota. Antes el reinicio era solo una vez por LID
// en todo el proceso: si el primer reinicio no bastaba (la sesión se
// volvió a desincronizar, como el Bad MAC que volvió a las 08:56 del
// 1 dic tras revincular a las 08:04), el LID quedaba roto para siempre
// hasta reiniciar el servicio. Ahora, si los mensajes sin descifrar
// siguen llegando, se reinicia de nuevo cada 50 más. Un mensaje legible
// sigue limpiando el contador (noteDecrypted), así que una sesión sana
// nunca se reinicia de más.
// v14.10 (2 dic 2026): se calmó de 10 a 50. La ráfaga de Bad MAC del
// 1 dic a las 22:19 (443 mensajes sin descifrar en 5 segundos) disparó
// ~44 reinicios seguidos, borrando llaves y obligando a Baileys a
// renegociar sin parar; la Tienda, que ante lo mismo no toca nada, se
// mantuvo estable. Con 50, esa misma ráfaga dispara ~9. El primer
// reinicio (al tercer mensaje) no cambia.
export const UNDECRYPTABLE_RESET_REPEAT = 50;

export class BrokenSessionTracker {
  constructor() {
    this.counts = new Map();
    this.resetDone = new Set();
    this.lastResetAt = new Map();
  }

  // Un mensaje sin descifrar de este LID. Devuelve 'reset' cuando toca
  // reiniciar su sesión, 'already' si ya se reinició en este proceso, o
  // 'wait' mientras no se llega al umbral.
  noteUndecryptable(lid) {
    const key = String(lid || '').split('@')[0].replace(/\D/g, '');
    if (!key) return 'wait';
    const n = (this.counts.get(key) || 0) + 1;
    this.counts.set(key, n);
    if (n < UNDECRYPTABLE_RESET_THRESHOLD) return 'wait';
    const last = this.lastResetAt.get(key);
    if (last == null) {
      this.lastResetAt.set(key, n);
      this.resetDone.add(key);
      return 'reset';
    }
    // v14.9: la sesión sigue rota (siguen llegando mensajes sin
    // descifrar): se reinicia de nuevo cada UNDECRYPTABLE_RESET_REPEAT
    // más, en vez de quedarse en 'already' para siempre.
    if (n - last >= UNDECRYPTABLE_RESET_REPEAT) {
      this.lastResetAt.set(key, n);
      return 'reset';
    }
    return 'already';
  }

  // Un mensaje legible de este LID: la sesión está sana, el contador
  // vuelve a cero y se puede volver a reiniciar si se rompe de nuevo.
  noteDecrypted(lid) {
    const key = String(lid || '').split('@')[0].replace(/\D/g, '');
    if (!key) return;
    this.counts.delete(key);
    this.resetDone.delete(key);
    this.lastResetAt.delete(key);
  }
}

// ---- v14.10 (2 dic 2026): estado de salud para GET /health (puro) ----
// Igual que la Tienda: si Baileys está conectado, cuándo se conectó por
// última vez y cuándo se procesó el último mensaje, con sus segundos
// desde entonces. El panel sigue vivo aunque Baileys caiga, así que el
// monitor de URL no sirve para saber si el bot está caído: esto sí,
// porque el latido solo se escribe mientras Baileys está conectado y
// procesando mensajes. Puro para poder probarlo sin Baileys ni base.
export function buildHealthStatus({ connected, lastConnectedAt: connectedAt, lastMessageAt: messageAt, now }) {
  const t = Number(now || Date.now());
  const iso = (v) => (v ? new Date(Number(v)).toISOString() : null);
  const secs = (v) => (v ? Math.max(0, Math.floor((t - Number(v)) / 1000)) : null);
  return {
    connected: Boolean(connected),
    lastConnectedAt: connectedAt || null,
    lastMessageAt: messageAt || null,
    lastConnectedAtISO: iso(connectedAt),
    lastMessageAtISO: iso(messageAt),
    secondsSinceConnected: secs(connectedAt),
    secondsSinceMessage: secs(messageAt)
  };
}

// Caché de mensajes enviados para que Baileys pueda reenviarlos cuando un
// teléfono pide reintento (v13.8, 29 nov 2026): cuando un miembro de un
// grupo no puede descifrar la respuesta del bot ("Esperando mensaje"), su
// teléfono manda un recibo de reintento y Baileys vuelve a mandar el
// mensaje con una sesión nueva y una clave de grupo fresca — PERO solo si
// getMessage devuelve el mensaje original. Baileys trae getMessage =
// async () => undefined por defecto y el bot no lo configuraba, así que
// el reintento fallaba en silencio ("message not available") y el
// "Esperando mensaje" nunca se arreglaba solo. Este caché guarda los
// últimos 256 mensajes enviados (lo que el propio Baileys sugiere) y se
// le pasa al socket como getMessage; cada envío se guarda envolviendo
// sock.sendMessage (ver wrapSendMessageForRetryCache).
export class SentMessageCache {
  constructor(maxSize = 256) {
    this.maxSize = Math.max(1, maxSize);
    this.byId = new Map();
  }

  // Guarda un mensaje enviado (tal como lo devuelve sock.sendMessage).
  // Solo guarda si trae id y contenido; si el id ya estaba, lo refresca.
  // Devuelve true si quedó guardado.
  add(sent) {
    const id = sent?.key?.id;
    const message = sent?.message;
    if (!id || !message) return false;
    if (this.byId.has(id)) this.byId.delete(id);
    this.byId.set(id, message);
    while (this.byId.size > this.maxSize) {
      const oldest = this.byId.keys().next().value;
      this.byId.delete(oldest);
    }
    return true;
  }

  // El mensaje enviado con ese id (key es un proto.IMessageKey de Baileys
  // o un string con el id), o undefined si ya no está en el caché.
  get(key) {
    const id = typeof key === 'string' ? key : key?.id;
    if (!id) return undefined;
    return this.byId.get(id);
  }

  // Función para Baileys (getMessage): devuelve el mensaje enviado con
  // ese id para que Baileys lo vuelva a mandar en un reintento.
  async getMessage(key) {
    return this.get(key);
  }

  get size() {
    return this.byId.size;
  }
}

// Envuelve sock.sendMessage para guardar cada mensaje enviado en el caché
// de reintentos (v13.8). El envío sigue igual (si falla, el error se
// propaga tal cual, para que sendWithRetry lo reintente); solo se guarda
// cuando el envío salió bien. Devuelve el sendMessage envuelto.
export function wrapSendMessageForRetryCache(sock, cache) {
  const orig = sock.sendMessage.bind(sock);
  sock.sendMessage = async (jid, content, options) => {
    const sent = await orig(jid, content, options);
    cache.add(sent);
    return sent;
  };
  return sock.sendMessage;
}

// ¿Esta llave de wa_auth es una sesión Signal de este LID? Puro, testeable.
export function isSignalSessionKeyForLid(key, lid) {
  const digits = String(lid || '').split('@')[0].replace(/\D/g, '');
  if (!digits || typeof key !== 'string') return false;
  return key === `session-${digits}` || key.startsWith(`session-${digits}.`);
}

// Consulta de borrado (pura, testeable): borra solo las sesiones de ese
// LID, ni una más.
export function buildSignalSessionResetQuery(lid) {
  const digits = String(lid || '').split('@')[0].replace(/\D/g, '');
  return {
    text: 'DELETE FROM wa_auth WHERE key = $1 OR key LIKE $2',
    values: [`session-${digits}`, `session-${digits}.%`]
  };
}

// ---- v14.3 (2026-11-30): reinicio COMPLETO de una identidad Signal ----
// Causa raíz del "Esperando mensaje" en el auto-chat: el bot SÍ recibe
// los comandos de Rtj (el .apagar apagó el bot en el chat de Karen), pero
// las RESPUESTAS del bot no se pueden descifrar en el teléfono de Rtj.
// La sesión Signal del auto-chat está desincronizada en la dirección
// SALIENTE (bot -> teléfono). Baileys guarda la sesión bajo la dirección
// Signal <usuario>.<dispositivo> (llave `session-<usuario>.<dispositivo>`),
// donde <usuario> sale del JID al que el bot responde. El auto-chat
// puede llegar como LID (84276083171546@lid) o como teléfono
// (529931813099@s.whatsapp.net), así que la sesión puede vivir bajo
// CUALQUIER forma. El RESET_SIGNAL_LID de v14.2 solo borraba la forma
// LID; si la respuesta se cifra con la forma teléfono, la sesión rota
// quedaba intacta y el "Esperando mensaje" persistía. Además el
// auto-reset de v14.2 solo cuenta mensajes ENTRANTES sin descifrar, y
// como la entrada funciona, nunca se dispara. Por eso el reinicio tiene
// que borrar LAS DOS FORMAS a la vez.

// Formas (dígitos) de una identidad Signal: el LID y el teléfono, sin
// duplicar si son la misma cadena. Puro, testeable.
export function signalResetDigitForms(lid, phone) {
  const forms = [];
  for (const v of [lid, phone]) {
    const d = String(v || '').split('@')[0].replace(/\D/g, '');
    if (d && !forms.includes(d)) forms.push(d);
  }
  return forms;
}

// ¿Esta llave de wa_auth es una sesión Signal de esta identidad (LID o
// teléfono)? Puro, testeable.
export function isSignalSessionKeyForIdentity(key, lid, phone) {
  if (typeof key !== 'string') return false;
  return signalResetDigitForms(lid, phone).some(
    (d) => key === `session-${d}` || key.startsWith(`session-${d}.`)
  );
}

// Consulta de borrado COMPLETA (pura, testeable): borra las sesiones
// Signal de la identidad en TODAS sus formas (LID y teléfono), ni una
// más. Si solo hay una forma, equivale a buildSignalSessionResetQuery.
export function buildSignalSessionResetQueryForIdentity(lid, phone) {
  const forms = signalResetDigitForms(lid, phone);
  const conditions = [];
  const values = [];
  for (const d of forms) {
    values.push(`session-${d}`, `session-${d}.%`);
    conditions.push(`key = $${values.length - 1} OR key LIKE $${values.length}`);
  }
  return {
    text: `DELETE FROM wa_auth WHERE ${conditions.join(' OR ')}`,
    values
  };
}

// Resolver el teléfono de un LID y GUARDAR el enlace (v12, genérico para
// CUALQUIER rentero, igual que la Tienda con tienda_identity_map): el
// número sale del registro del panel, no de una lista fija. Pasos:
// 0) enlace ya guardado; 1) mapa interno de Baileys; 2) participantes de
// los grupos de los renteros; 3) grupo donde está el LID + groupMetadata
// fresco. Cuando se resuelve, se guarda el enlace para la próxima vez.
// `deps` es { getLidLink, saveLidLink, listOwners }. Devuelve el teléfono
// (solo dígitos) o null.
export async function resolveLidPhone(sock, lidJid, deps = {}) {
  const lid = String(lidJid || '').split('@')[0].replace(/\D/g, '');
  if (!lid) return null;
  // v14.9: atajo para el LID propio del bot. El mapa de Baileys y los
  // grupos nunca resuelven el LID propio (84276083171546), por eso salía
  // "LID sin resolver" y los comandos de admin en el chat privado
  // (.guardar, .resetsesion, .url) no se reconocían como del dueño.
  // Si el LID que llega es el del propio socket, es el teléfono del bot
  // (sock.user.id, p. ej. 529931813099@s.whatsapp.net). Funciona también
  // cuando el LID llega como JID completo (84276083171546@lid): los
  // dígitos se comparan sin el dominio. No se guarda enlace: la identidad
  // propia siempre es la misma, no hace falta persistirla.
  const ownLid = String(sock?.user?.lid || '').split('@')[0].replace(/\D/g, '');
  const ownPhone = String(sock?.user?.id || '').split('@')[0].replace(/\D/g, '');
  if (lid && ownLid && lid === ownLid && ownPhone) {
    console.log('📱 LID propio del bot resuelto directo:', lid, '->', ownPhone);
    return ownPhone;
  }
  // v14.10: atajo para el LID del Business de Rtj. Igual que el LID
  // propio (v14.9): si el LID que llega es el del Business, es el
  // teléfono del dueño. Sin esto, cuando WhatsApp manda el privado como
  // @lid y el mapa/enlace/grupos no lo resuelven, el bot no reconoce a
  // Rtj como dueño y .url/.guardar/.stock/.pago se pierden en silencio.
  // No se guarda enlace: el Business siempre es el mismo dueño.
  if (lid === BUSINESS_LID) {
    console.log('📱 LID del Business resuelto directo:', lid, '->', BUSINESS_PHONE);
    return BUSINESS_PHONE;
  }
  const { getLidLink, saveLidLink, listOwners } = deps;
  let owners = [];
  try { owners = (await listOwners?.()) || []; } catch (_) {}
  const ownerNumberFor = (phone) => {
    const found = owners.find((o) => String(o.ownerNumber || '').replace(/\D/g, '') === phone);
    return found ? found.ownerNumber : null;
  };
  const save = async (phone) => {
    const clean = String(phone || '').replace(/\D/g, '');
    if (!clean) return null;
    try { await saveLidLink?.(lid, clean, ownerNumberFor(clean)); } catch (_) {}
    return clean;
  };
  // 0) Enlace ya aprendido y guardado (directo, sin depender de grupos).
  try {
    const saved = await getLidLink?.(lid);
    const phone = saved && typeof saved === 'object' ? saved.phone : saved;
    const clean = String(phone || '').replace(/\D/g, '');
    if (clean) {
      console.log('📱 LID resuelto por enlace guardado:', lid, '->', clean);
      return clean;
    }
  } catch (_) {}
  // 1) Mapa interno de Baileys.
  try {
    const fn = sock.signalRepository?.lidMapping?.getPNForLID;
    if (typeof fn === 'function') {
      const pn = await fn.call(sock.signalRepository.lidMapping, lidJid);
      const phone = pn ? String(pn).split('@')[0].replace(/\D/g, '') : '';
      if (phone) return save(phone);
    }
  } catch (_) {}
  // 2) Participantes de los grupos de los renteros registrados.
  try {
    for (const owner of owners) {
      if (!owner.groupJid) continue;
      const meta = await sock.groupMetadata(owner.groupJid);
      const phone = phoneFromGroupParticipants(meta?.participants || [], lidJid);
      if (phone) {
        console.log('📱 LID resuelto por grupo de rentero:', lid, '->', phone);
        return save(phone);
      }
    }
  } catch (_) {}
  // 3) Todos los grupos donde está el bot: si un grupo tiene al LID entre
  // sus participantes, se pide groupMetadata de ESE grupo para sacar el
  // número fresco (v11).
  try {
    const all = await sock.groupFetchAllParticipating?.();
    const groups = all ? Object.values(all) : [];
    const groupId = findGroupWithLid(groups, lidJid);
    if (groupId) {
      const meta = await sock.groupMetadata(groupId);
      const phone = phoneFromGroupParticipants(meta?.participants || [], lidJid);
      if (phone) {
        console.log('📱 LID resuelto por grupo:', lid, '->', phone);
        return save(phone);
      }
    }
  } catch (_) {}
  console.log('📱 LID sin resolver:', lid);
  return null;
}

export function norm(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9+ ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Hora (0-23) en Villahermosa para saludos y despedidas.
export function hourVillahermosa(date = new Date()) {
  const parts = new Intl.DateTimeFormat('es-MX', {
    hour: 'numeric', hour12: false, timeZone: 'America/Mexico_City'
  }).formatToParts(date);
  const h = parts.find((p) => p.type === 'hour');
  return Number(h ? h.value : 12) % 24;
}

export function timeGreeting(date = new Date()) {
  const h = hourVillahermosa(date);
  if (h >= 5 && h < 12) return 'buenos días';
  if (h >= 12 && h < 19) return 'buenas tardes';
  return 'buenas noches';
}

export function timeFarewell(date = new Date()) {
  const h = hourVillahermosa(date);
  if (h >= 5 && h < 12) return 'bonito día';
  if (h >= 12 && h < 19) return 'bonita tarde';
  return 'bonita noche';
}

function capFirst(s) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

// Detecta el saludo que usó el cliente ("buenos días", "buenas tardes",
// "buenas noches", "buen dia", "hola" no es saludo de hora).
export function detectGreeting(text) {
  const t = norm(text);
  if (/\bbuenos dias\b/.test(t) || /\bbuen dia\b/.test(t)) return 'buenos días';
  if (/\bbuenas tardes\b/.test(t)) return 'buenas tardes';
  if (/\bbuenas noches\b/.test(t)) return 'buenas noches';
  return null;
}

export function greetingReply(text, now = new Date()) {
  const g = detectGreeting(text) || timeGreeting(now);
  return `${capFirst(g)}, ¿le puedo ayudar en algo? 😊`;
}

// Plataformas mencionadas en el texto del cliente (sin duplicar, en el
// orden en que aparecen). Alias largos primero para no confundir
// "prime video" con "prime" ni "apple tv" con "apple".
export function extractPlatforms(text) {
  const t = ` ${norm(text)} `;
  const found = [];
  const sorted = [...PLATFORMS].sort((a, b) => {
    const la = Math.max(...a.aliases.map((x) => x.length));
    const lb = Math.max(...b.aliases.map((x) => x.length));
    return lb - la;
  });
  for (const p of sorted) {
    for (const alias of [...p.aliases].sort((a, b) => b.length - a.length)) {
      const idx = t.indexOf(` ${alias} `);
      if (idx !== -1) {
        if (!found.find((f) => f.key === p.key)) found.push({ key: p.key, idx });
        break;
      }
      // Alias al inicio o al final del texto (sin espacio a un lado).
      if (t.startsWith(`${alias} `) || t.endsWith(` ${alias}`) || t.trim() === alias) {
        if (!found.find((f) => f.key === p.key)) found.push({ key: p.key, idx: t.indexOf(alias) });
        break;
      }
    }
  }
  return found.sort((a, b) => a.idx - b.idx).map((f) => f.key);
}

export function comboPlatformsLabel() {
  return 'Disney, Netflix, Prime Video, Crunchyroll, ViX Premium, YouTube Premium, Apple TV, Claro Video y Universal+';
}

// ¿Un ítem de un combo nombrado es una plataforma? Compara normalizado
// contra la etiqueta y los alias (Disney+ / disney, Max / hbo, ViX
// Premium / vix...). Acepta el nombre con palabras extra ("Disney+
// Perfil") porque el ítem puede traer el tipo de cuenta.
export function comboItemMatchesPlatform(item, platformKey) {
  const p = PLATFORMS.find((x) => x.key === platformKey);
  if (!p) return false;
  const t = norm(item);
  if (!t) return false;
  const names = [p.label, ...(p.aliases || [])].map((n) => norm(n)).filter(Boolean);
  return names.some((n) => t === n || t.includes(n) || n.includes(t));
}

// ¿Este combo nombrado trae alguna de las plataformas mencionadas?
// Es la verificación que pedía Rtj (2026-11-30): antes de recomendar un
// combo, el bot revisa si la plataforma preguntada está en él.
export function comboContainsPlatform(combo, platformKeys) {
  const items = combo?.items || [];
  if (!items.length) return false;
  return (platformKeys || []).some((k) => items.some((it) => comboItemMatchesPlatform(it, k)));
}

// Recomendación de combo cuando el cliente mencionó 1 plataforma.
// Solo menciona los tamaños que el admin sí subió; si no subió combos,
// devuelve null y el bot no recomienda nada (no inventa precios).
// REGLA (Rtj 2026-11-30): solo se recomiendan los combos que SÍ traen la
// plataforma preguntada. Los combos nombrados que no la traen NO se
// listan (antes se listaban todos y el cliente veía dúos sin Disney
// cuando preguntaba por Disney). La oferta genérica ("ármalo tú") solo
// cubre los tamaños que tienen un combo con esa plataforma; si el admin
// no subió combos nombrados, todos los tamaños son "ármalo tú" y el
// cliente elige las plataformas, incluida la que preguntó. El dúo queda
// al final como opción más barata cuando ningún combo con la plataforma
// es dúo.
// NOTA (Rtj 2026-12-01): decideClientReply ya NO llama a esta función
// por su cuenta. Los combos solo se muestran si el cliente los pide
// (.combos o "tienes combos", paso 4b). La función se conserva porque
// es la que arma la recomendación cuando sí se piden y los tests la
// cubren; no borrarla.
export function buildComboRecommendation(mentionedKeys, prices, namedCombos = []) {
  const sizes = [2, 3, 4].filter((n) => prices[n] != null);
  if (!sizes.length) return null;
  const labels = mentionedKeys.map(platformLabel).join(', ');
  const inCombo = mentionedKeys.filter((k) => COMBO_PLATFORMS.includes(k));
  const base = inCombo.length ? inCombo.map(platformLabel).join(', ') : labels;
  const named = (namedCombos || []).filter((c) => c && c.items?.length && c.price != null);
  // Solo los combos nombrados que traen la plataforma preguntada.
  const matching = named.filter((c) => comboContainsPlatform(c, mentionedKeys));
  // Tamaños de la oferta genérica: si hay combos nombrados, solo los
  // tamaños que tienen un combo con la plataforma; si no hay nombrados,
  // todos los tamaños subidos (el cliente arma el combo y elige).
  const matchingSizes = [...new Set(matching.map((c) => c.items.length))].filter((n) => prices[n] != null);
  const offerSizes = matching.length ? matchingSizes : sizes;
  // v14.2: el precio genérico por tamaño es el más barato GLOBAL de ese
  // tamaño; si el combo nombrado más barato CON la plataforma cuesta más
  // (p. ej. el único cuarteto con Spotify es el Combo Especial $250 y el
  // cuarteto más barato es $180), el genérico engaña: el cliente ve $180
  // para un combo con Spotify que en realidad cuesta $250 (Rtj
  // 2026-11-30). Cuando hay combos nombrados con la plataforma, el precio
  // genérico de cada tamaño es el del combo nombrado más barato CON la
  // plataforma de ese tamaño. Sin combos nombrados con ella, se queda el
  // genérico (el cliente arma el combo y elige las plataformas).
  const matchingPriceBySize = {};
  for (const c of matching) {
    const n = c.items.length;
    if (matchingPriceBySize[n] == null || c.price < matchingPriceBySize[n]) matchingPriceBySize[n] = c.price;
  }
  const priceForSize = (n) => (matching.length && matchingPriceBySize[n] != null ? matchingPriceBySize[n] : prices[n]);
  const blocks = [];
  if (offerSizes.length) {
    const offers = offerSizes.map((n) => `el combo de *${n} plataformas* te sale en *$${priceForSize(n)}*`).join(' y ');
    blocks.push(`💡 *Te conviene el combo:* ${offers}.\n` +
      `El combo incluye ${base} y las demás a elegir entre ${comboPlatformsLabel()}.\n` +
      `¿Te armo un combo o prefieres solo ${labels}?`);
  }
  if (matching.length) {
    const lines = matching.map((c) => `• ${c.name} (${c.items.join(' + ')}): *$${c.price}*`);
    blocks.push(`🎁 *Estos son los combos que tengo con ${labels}:*\n${lines.join('\n')}\nPuedes elegir uno de los ya armados o armar el tuyo.`);
    // Dúo como opción más barata al final, solo si ningún combo con la
    // plataforma es dúo (si ya hay un dúo con ella, ya está arriba).
    if (prices[2] != null && !matchingSizes.includes(2)) {
      blocks.push(`Como opción más barata, el combo de *2 plataformas* te sale en *$${prices[2]}*: tú eliges las 2 plataformas.`);
    }
  }
  if (!blocks.length) return null;
  return blocks.join('\n\n');
}

// Oferta de combo cuando el cliente ya dijo 2, 3 o 4 plataformas.
export function buildComboOffer(platformKeys, prices) {
  const n = platformKeys.length;
  const labels = platformKeys.map(platformLabel);
  const last = labels.pop();
  const joined = labels.length ? `${labels.join(', ')} y ${last}` : last;
  if (!prices[n]) return null;
  return `🎁 El combo de *${n} plataformas* (${joined}) te sale en *$${prices[n]}*.\n` +
    `Si te animas, mándame *"quiero"* y te paso los datos para transferir.`;
}

// ¿El cliente quiere comprar? ("quiero", "lo compro", "me interesa").
// "deme"/"dame" NO es comprar: es pedir la oferta (ej. "deme Paramount,
// Disney y Claro Video" -> el bot cobra el combo, paso 5 del flujo).
export function detectWant(text) {
  const t = norm(text);
  return /\bquiero\b/.test(t) ||
    /\blo compro\b/.test(t) || /\blo quiero\b/.test(t) || /\bme lo llevo\b/.test(t) ||
    /\bme interesa\b/.test(t);
}

// ¿El cliente dice que no?
export function detectNo(text) {
  const t = norm(text);
  return /^(no|no gracias|no me interesa|no quiero|ahorita no|por ahora no|luego|mejor no)\b/.test(t) ||
    /\bno gracias\b/.test(t) || /\bno me interesa\b/.test(t);
}

// ¿El cliente pide la lista de cuentas / precios?
export function detectAskStock(text) {
  const t = norm(text);
  return /que cuentas tienen/.test(t) || /que plataformas/.test(t) || /que tienen/.test(t) ||
    /lista de precios/.test(t) || /\bprecios\b/.test(t) || /catalogo/.test(t) ||
    /que venden/.test(t) || /que ofrecen/.test(t) || /cuentas disponibles/.test(t);
}

// ¿El cliente PREGUNTA si hay una plataforma / cuánto cuesta? (Rtj
// 2026-11-29 11:27): solo entonces se muestran precios. Una mención
// suelta ("te mando el acceso de Disney", "Disney") NO es preguntar: el
// bot solo escucha y no suelta precios sin que se los pidan. La palabra
// clave es "tienes/tiene/hay/cuánto/precio" o una pregunta con "?".
export function detectAskPlatform(text) {
  const t = norm(text);
  if (String(text || '').includes('?')) return true;
  return /\btienes\b/.test(t) || /\btiene\b/.test(t) || /\btienen\b/.test(t) || /\bhay\b/.test(t) ||
    /cuanto/.test(t) || /precio/.test(t) || /costo/.test(t) || /cuesta/.test(t) ||
    /vendes/.test(t) || /manejas/.test(t) || /disponible/.test(t) ||
    /me pasas/.test(t) || /me das/.test(t) || /quiero saber/.test(t) ||
    /\bdeme\b/.test(t) || /\bdame\b/.test(t);
}

// ¿El cliente pregunta por combos? ("tienes combos", "combo de 2
// plataformas", "un combo de tres"). Antes no había un paso para esto y
// caía en "No te entendí" (Rtj 2026-11-29 11:27).
export function detectAskCombo(text) {
  return /\bcombos?\b/.test(norm(text));
}

// ¿El cliente pregunta CÓMO pagar / transferir? (Rtj 2026-12-01): cuando
// preguntan cómo pagan, el bot les da los datos para transferir (.pago).
// Antes caía en "No te entendí" porque ningún paso lo detectaba: solo se
// mandaban los datos con "quiero" y el tipo ya elegido. "Ya pagué" no es
// preguntar (es avisar que pagó) y no entra aquí.
export function detectAskPayment(text) {
  const t = norm(text);
  if (/como (pagar|pago|le pago|te pago|le hago para pagar)/.test(t)) return true;
  if (/como (transfiero|te transfiero|le transfiero)/.test(t)) return true;
  if (/donde (pago|te pago|le pago)/.test(t)) return true;
  if (/metodo(s)? de pago/.test(t) || /forma(s)? de pago/.test(t)) return true;
  if (/datos (bancarios|para transferir|para pagar)/.test(t)) return true;
  if (/a que cuenta/.test(t)) return true;
  return false;
}

// ¿El mensaje trae un ACCESO (credenciales) en lugar de una pregunta?
// (v14, Rtj 2026-11-30 02:42): el proveedor le manda a Rtj un acceso en
// privado (perfil de Netflix, ChatGPT, Disney...) y el bot NO debe
// responder nada: ni precios ni "Te escucho". Un acceso trae credenciales:
// una dirección de correo JUNTO con palabras de credenciales
// (contraseña, clave, password, usuario, pin), o "correo" +
// "contraseña/clave", o "acceso" + credenciales. Una pregunta ("¿cuánto
// cuesta Netflix?", "¿tienes Disney?") NO es un acceso: no trae correo
// ni palabras de credenciales.
// El correo se busca en el texto crudo (norm() rompe @ y .); las palabras
// en el texto normalizado (sin acentos, en minúsculas).
const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
export function detectAccess(text) {
  const raw = String(text || '');
  if (!raw.trim()) return false;
  const t = norm(raw);
  const hasEmail = EMAIL_RE.test(raw);
  const hasCredWord = /contrasena|clave|password|usuario|\bpin\b/.test(t);
  // Correo + palabra de credenciales ("correo: ana@gmail.com contraseña: x").
  if (hasEmail && hasCredWord) return true;
  // "correo" + "contraseña/clave" (sin correo visible, pero es un acceso).
  if (/\bcorreo\b/.test(t) && /contrasena|clave|password/.test(t)) return true;
  // "acceso" + credenciales (correo o palabra de credenciales).
  if (/\bacceso\b/.test(t) && (hasEmail || hasCredWord)) return true;
  return false;
}

// Tamaño del combo que pide el cliente (2, 3 o 4), o null si no dice.
// "Dúo" = 2, "Trío" = 3, "Cuarteto" = 4; también "dos", "tres" y
// "cuatro". El número solo cuenta si la palabra "combo" está en el
// mensaje.
export function comboSizeFromText(text) {
  const t = norm(text);
  for (const [word, n] of Object.entries(COMBO_SIZE_WORDS)) {
    if (new RegExp(`\\b${word}\\b`).test(t)) return n;
  }
  for (const [word, n] of Object.entries({ dos: 2, tres: 3, cuatro: 4 })) {
    if (new RegExp(`\\b${word}\\b`).test(t)) return n;
  }
  if (/\bcombos?\b/.test(t)) {
    const m = t.match(/\b([234])\b/);
    if (m) return Number(m[1]);
  }
  return null;
}

// Combos del catálogo del admin: nombrados ("• Dúo Netflix Disney
// (Netflix + Disney+): $150") y genéricos por tamaño ("Combo de 2
// plataformas: $120"). Todo sale de lo que el admin subió; si no hay
// nada, no se inventa.
export function parseComboList(combosText) {
  const named = [];
  const sizePrice = {};
  for (const line of String(combosText || '').split('\n')) {
    const t = line.trim();
    if (!t) continue;
    const gm = t.match(/combo de\s+([234])\s+plataformas?\s*:?\s*\$?\s*(\d+)/i);
    if (gm) { sizePrice[Number(gm[1])] = Number(gm[2]); continue; }
    const nm = t.match(/^[•\-*]?\s*(.+?)\s*\((.+?)\)\s*:?\s*\$?\s*(\d+)/);
    if (nm) {
      // Los ítems van unidos con " + " (con espacios): partir solo ahí
      // para no romper nombres con "+" como Disney+ o Paramount+.
      const items = nm[2].split(' + ').map((s) => s.trim()).filter(Boolean);
      named.push({ name: nm[1].trim(), items, price: Number(nm[3]) });
    }
  }
  return { named, sizePrice };
}

// Respuesta con los combos del admin. Si size es 2, 3 o 4, solo los de
// ese tamaño; si no, todos. Devuelve null si el admin no subió combos.
// platformKeys (opcional): si el cliente preguntó por unas plataformas,
// solo los combos nombrados que las traen (misma regla que
// buildComboRecommendation: nunca se recomienda un combo armado que no
// traiga la plataforma). Las líneas genéricas por tamaño son "ármalo tú"
// (el cliente elige las plataformas) y se quedan.
export function buildComboListReply(combosText, size = null, platformKeys = null) {
  const { named, sizePrice } = parseComboList(combosText);
  const sizes = [2, 3, 4].filter((n) => sizePrice[n] != null);
  const list0 = size ? named.filter((c) => c.items.length === size) : named;
  const list = platformKeys?.length ? list0.filter((c) => comboContainsPlatform(c, platformKeys)) : list0;
  if (!list.length && !sizes.length) return null;
  const lines = [];
  if (size) {
    if (list.length) {
      lines.push(`🎁 *Combos de ${size} plataformas:*`);
      for (const c of list) lines.push(`• ${c.name} (${c.items.join(' + ')}): *$${c.price}*`);
    }
    if (sizePrice[size] != null) lines.push(`El combo de ${size} plataformas te sale en *$${sizePrice[size]}*.`);
    if (!lines.length) return null;
    lines.push('¿Te armo uno? Dime cuáles quieres o mándame *"quiero"*.');
    return lines.join('\n');
  }
  lines.push('🎁 *Combos:*');
  for (const c of list) lines.push(`• ${c.name} (${c.items.join(' + ')}): *$${c.price}*`);
  for (const n of sizes) lines.push(`• Combo de ${n} plataformas: *$${sizePrice[n]}*`);
  lines.push('¿De cuántas plataformas lo quieres? Dime 2, 3 o 4.');
  return lines.join('\n');
}

// Duración en meses que pide el cliente ("Spotify 1 mes", "Canva 3 meses",
// "ViX 1 año", "spotify 12m", "un mes"). Devuelve el número de meses o
// null si no pide duración. Se usa en v14.9 para que al preguntar por una
// duración el bot devuelva el precio DE ESA duración y no otro.
// OJO: el texto ya viene normalizado con norm() (sin acentos), así que
// "año" se busca como "ano".
export function detectDurationMonths(text) {
  const t = norm(text);
  if (!t) return null;
  if (/\bun\s+mes\b/.test(t)) return 1;
  if (/\bun\s+ano\b/.test(t)) return 12;
  let m = t.match(/(\d+)\s*(ano|anos)\b/);
  if (m) return Number(m[1]) * 12;
  m = t.match(/(\d+)\s*(mes|meses)\b/);
  if (m) return Number(m[1]);
  m = t.match(/(\d+)\s*m\b/);
  if (m) return Number(m[1]);
  return null;
}

// Filtra el texto de precios de una plataforma a la duración pedida
// (v14.9). Si el texto trae variantes con duración ("Perfil 1 mes $90,
// Perfil 3 meses $220") y el cliente pidió una duración, devuelve solo
// la variante de esa duración. Si no hay coincidencia, devuelve el texto
// completo (nunca se esconden precios).
export function filterPriceTextByDuration(priceText, months) {
  if (months == null) return String(priceText || '');
  const text = String(priceText || '');
  const parts = text.split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length <= 1) return text;
  const kept = parts.filter((part) => detectDurationMonths(part) === months);
  if (!kept.length) return text;
  return kept.join(', ');
}

// Líneas de precio de unas plataformas desde el catálogo del admin.
// durationMonths (v14.9): si el cliente pidió una duración (p. ej. 1 mes),
// solo se muestra la variante de esa duración; si no hay coincidencia se
// muestra el texto completo (nunca se esconden precios).
function platformPriceLines(keys, catalog, durationMonths = null) {
  const lines = [];
  for (const key of keys) {
    const saved = catalog.platforms?.[key];
    const inStock = findInStock(catalog.stock || '', key);
    if (saved && String(saved).trim()) {
      const text = durationMonths != null ? filterPriceTextByDuration(String(saved).trim(), durationMonths) : String(saved).trim();
      lines.push(`• *${platformLabel(key)}:* ${text}`);
    }
    else if (inStock) lines.push(`• ${inStock}`);
    else lines.push(`• *${platformLabel(key)}*`);
  }
  return lines;
}

// ¿Perfil o cuenta completa?
export function detectKind(text) {
  const t = norm(text);
  if (/\bperfil\b/.test(t)) return 'perfil';
  if (/completa|cuenta completa|privada|cuenta privada/.test(t)) return 'completa';
  return null;
}

// Busca la línea del stock del admin que menciona una plataforma.
export function findInStock(stockText, platformKey) {
  const label = platformLabel(platformKey);
  const lines = String(stockText || '').split('\n');
  const needle = norm(label).split(' ')[0];
  for (const line of lines) {
    if (norm(line).includes(needle)) return line.trim();
  }
  return null;
}

// Texto del stock/precios para el cliente, con lo que subió el admin.
export function buildStockText(catalog) {
  const parts = [];
  if (catalog.stock && String(catalog.stock).trim()) parts.push(`📦 *CUENTAS DISPONIBLES*\n\n${String(catalog.stock).trim()}`);
  const saved = Object.keys(catalog.platforms || {}).filter((k) => String(catalog.platforms[k] || '').trim());
  if (saved.length && !parts.length) {
    parts.push('📦 *CUENTAS DISPONIBLES*\n\n' + saved.map((k) => `• *${platformLabel(k)}:* ${String(catalog.platforms[k]).trim()}`).join('\n'));
  }
  if (catalog.combos && String(catalog.combos).trim()) parts.push(`🎁 *COMBOS*\n\n${String(catalog.combos).trim()}`);
  return parts.length ? parts.join('\n\n') : null;
}

export function buildBankDetailsText(pagoText) {
  return `💳 *DATOS PARA TRANSFERIR*\n\n${String(pagoText).trim()}\n\n` +
    `Después de realizar tu transferencia, mándame tu comprobante por favor para que se te puedan entregar tus accesos. 🙏`;
}

export function buildReceiptAck() {
  // Palabras de Rtj (2026-11-27 16:44): el bot le dice al cliente "ok, unos
  // minutos por favor" como una persona, para que Rtj le entregue el acceso.
  return `Ok, unos minutos por favor, en un momento le entregamos su acceso. 🙏`;
}

export function buildAdminReceiptNotice(clientName, clientNumber, platforms, kind) {
  const who = clientName ? `${clientName} (${clientNumber})` : clientNumber;
  const what = platforms.length ? platforms.map(platformLabel).join(', ') : 'sin especificar';
  return `🔔 *COMPROBANTE RECIBIDO*\n\n👤 Cliente: *${who}*\n📺 Plataformas: *${what}*${kind ? ` (${kind})` : ''}\n\n` +
    `El cliente mandó su comprobante de transferencia. Mándale los accesos manualmente por este chat.`;
}

export function buildFollowupText() {
  return `👋 Hola, ¿sigues ahí? Quedo al pendiente por si te interesa alguna cuenta. Si quieres, te mando la lista de precios. 😊`;
}

export function buildClosingText(now = new Date()) {
  return `Que tenga ${timeFarewell(now)}. ¡Gracias por escribirnos! 🙏`;
}

// Máquina de seguimiento: ¿qué toca mandar a este cliente ahora?
// conv: { state, lastMsgAt, followupSentAt }. Devuelve 'followup', 'farewell' o null.
export function nextFollowup(conv, now = Date.now()) {
  if (!conv) return null;
  const activeStates = ['greeted', 'browsing', 'asked-kind', 'wants'];
  if (!activeStates.includes(conv.state)) return null;
  if (!conv.followupSentAt) {
    if (now - Number(conv.lastMsgAt || 0) >= FOLLOWUP_MS) return 'followup';
    return null;
  }
  if (now - Number(conv.followupSentAt) >= FAREWELL_AFTER_FOLLOWUP_MS) return 'farewell';
  return null;
}

// Texto de ayuda del admin en privado. Encendido/apagado SOLO por comando
// de texto (.activar / .apagar): en WhatsApp NO hay botones para esto
// (aclaración de Rtj 2026-11-27). Los botones Pausar/Desconectar existen
// solo en el panel web.
// Encendido/apagado POR CHAT (Rtj 2026-11-27 16:59): .activar <número> y
// .apagar <número> prenden y apagan el bot solo en el chat de ese cliente
// (por ejemplo, si no va a comprar). Sin número es el asistente completo.
export const PRIVATE_ADMIN_MENU = `🤖 *ASISTENTE PRIVADO*

⚡ *.activar* (o *.on*) — Prender mi asistente privado
⚡ *.apagar* (o *.off*) — Apagar mi asistente privado
⚡ *.activar <número>* — Volver a prender el bot en el chat de ese cliente
⚡ *.apagar <número>* — Apagar el bot en el chat de ese cliente (ya no le contesta hasta que lo prendas)

*CARGAR INFORMACIÓN (solo tú, en privado)*
⚡ *.stock* [info] — Guardar mi lista de stock y precios
⚡ *.pago* [info] — Guardar mis datos bancarios
⚡ *.guardar* [número] — Guardar una conversación para que el bot aprenda

Para revisar tus conversaciones con clientes escribe *.conversaciones*.

⚡ *.ayuda* — Cómo usar cada comando

> El panel manda: si tu asistente no está prendido desde el panel (sub-menú Bots de chat privado), .activar no funciona en el chat.
> El bot conversa con tus clientes con lo que tú subas aquí.
> Los accesos los mandas tú manualmente.`;

// Ayuda del admin en privado (.ayuda): explica cómo funciona cada
// comando del administrador y cómo usarlo para mayor eficiencia.
// Es SOLO para quien administra el bot: el cliente nunca ve un menú de
// comandos y .ayuda no se le muestra (Rtj 2026-11-27 17:04).
export const PRIVATE_ADMIN_HELP = `📖 *AYUDA DEL ADMINISTRADOR*

*PRENDER Y APAGAR*
⚡ *.activar* — Prende tu asistente privado (también .on).
⚡ *.apagar* — Lo apaga (también .off).
⚡ *.activar <número>* / *.apagar <número>* — Prende o apaga el bot solo en el chat de ese cliente (por ejemplo, si no va a comprar). El bot no le contesta hasta que lo vuelvas a prender.
> El panel manda: si tu asistente no está prendido desde el panel (sub-menú Bots de chat privado), .activar no funciona.

*CARGAR INFORMACIÓN (así el bot responde mejor)*
⚡ *.stock [info]* — Guarda tu lista de stock y precios. Cuando un cliente pregunte un precio, el bot lo busca aquí y responde. Ejemplo: *.stock Disney perfil $65, completa $150*.
⚡ *.combos [info]* — Guarda tus combos. El bot los recomienda cuando el cliente menciona plataformas. Los combos salen solo de lo que tú subas: si no subes nada, no recomienda combos ni inventa precios.
⚡ *.pago [info]* — Guarda tus datos bancarios. Cuando el cliente diga "quiero", el bot le muestra estos datos y le pide el comprobante.
⚡ *.url [enlace]* — Comando oculto (no aparece en ningún menú): el bot lee la URL y carga la información. Con tu catálogo de Neocities actualiza stock, combos y precios de una vez. Con un enlace de YouTube lo reconoce como video y pasa el enlace.

*QUE EL BOT APRENDA COMO TÚ*
⚡ *.conversaciones* — Ve tus conversaciones con clientes.
⚡ *.ver <número>* — Lee una conversación.
⚡ *.borrar <número> <línea>* — Borra lo que el bot NO debe aprender.
⚡ *.guardar <número>* — Guarda la conversación curada: el bot aprende a responder como tú.
⚡ *.saber* — Ve lo que tu asistente ya aprendió. *.olvidar <id>* borra algo mal aprendido.

*OTROS*
⚡ *.responder <número> <mensaje>* — Mándale un mensaje tú mismo a un cliente.
⚡ *.menu* — Menú corto de comandos. *.info* — Estado de tu asistente.`;

// ---- Interruptor maestro del panel + encendido por chat (v3, 2026-11-27) ----
// El bot privado solo responde en un chat si se cumplen las 4 condiciones:
//   1) el rentero está activado en el panel (panelActive, interruptor
//      maestro: sin activación en el panel, .activar del cliente no
//      funciona — es la puerta de pago);
//   2) el asistente está prendido (.activar, active);
//   3) no está en pausa (paused);
//   4) el chat está activado (chatEnabled, por defecto true; el admin lo
//      apaga con .apagar <número> para un cliente que no va a comprar).
// Devuelve { ok: true } o { ok: false, reason: 'panel' | 'off' | 'paused' | 'chat' }.
export function canPrivateBotReply({ owner, conv } = {}) {
  if (!owner) return { ok: false, reason: 'panel' };
  if (!owner.panelActive) return { ok: false, reason: 'panel' };
  if (!owner.active) return { ok: false, reason: 'off' };
  if (owner.paused) return { ok: false, reason: 'paused' };
  if (conv && conv.chatEnabled === false) return { ok: false, reason: 'chat' };
  return { ok: true, reason: null };
}

// Respuestas del bot cuando un cliente manda .activar en su chat privado.
export function buildClientActivatedReply() {
  return `✅ Listo, ya estoy activo para atenderte. ¿Qué cuenta te interesa? Puedo mandarte la lista de precios si quieres. 😊`;
}

export function buildClientNotPanelActiveReply() {
  return `⛔ Este asistente privado no está activado. Pídele a tu administrador que lo active desde el panel para que pueda atenderte.`;
}

export function buildClientPausedReply() {
  return `⏸️ El asistente está en pausa por el momento. Inténtalo más tarde.`;
}

export function buildClientOffReply() {
  return `⏸️ El asistente está apagado por el momento. Pídele al administrador que lo prenda con .activar.`;
}

// ---- Enrutado por rentero (independencia total) ----
// Si 10 personas rentan, las 10 tienen su bot privado independiente: cada
// cliente queda ligado a UN rentero (su número registrado) y solo ve el
// catálogo, el stock y las respuestas de ese rentero. Nada se cruza.
// Regla de enrutado en el primer contacto (luego queda fijo en la
// conversación guardada):
//   1) conversación previa con un rentero -> ese rentero (fijo);
//   2) el cliente es miembro del grupo de UN solo rentero -> ese rentero;
//   3) si no hay forma de saberlo -> el rentero por defecto (el dueño
//      del bot, primer rentero activo registrado).
// PENDIENTE de confirmar con Rtj: si un cliente está en grupos de varios
// renteros, hoy gana el primer rentero registrado (se avisa con via='group'
// y ambiguous=true). Otra opción sería preguntarle al cliente de qué
// tienda es, o que cada rentero tenga su propio número de bot.
export function resolveOwnerForClient({ clientNumber, conversations = [], groupMemberships = [], defaultOwner = null }) {
  const clean = String(clientNumber || '').replace(/\D/g, '');
  if (!clean) return { ownerNumber: defaultOwner, via: 'default', ambiguous: false };
  const prior = conversations.find((c) => String(c.clientNumber || '').replace(/\D/g, '') === clean && c.ownerNumber);
  if (prior) return { ownerNumber: prior.ownerNumber, via: 'conversation', ambiguous: false };
  const owners = groupMemberships
    .filter((g) => (g.members || []).some((m) => String(m).replace(/\D/g, '') === clean))
    .map((g) => g.ownerNumber)
    .filter((o, i, arr) => o && arr.indexOf(o) === i);
  if (owners.length === 1) return { ownerNumber: owners[0], via: 'group', ambiguous: false };
  if (owners.length > 1) return { ownerNumber: owners[0], via: 'group', ambiguous: true };
  return { ownerNumber: defaultOwner, via: 'default', ambiguous: false };
}

// ---- Base de conocimiento (aprendizaje del bot privado) ----
// NO es entrenamiento de un modelo: es recuperación de respuestas que el
// administrador ya aprobó con .guardar. El bot busca en lo guardado la
// respuesta a una pregunta parecida y responde como si fuera el admin.
// Todo es por rentero: cada admin tiene su propia base, nada se cruza.
const STOPWORDS = new Set(('que de la el en y a los las un una para con por su al lo como mas pero sus le ya o este si porque esta entre cuando cuanto cuanta cuantos cuantas cual cuales muy sin sobre tambien me hasta hay donde quien desde todo nos durante todos uno les ni contra eso ante ellos e esto mi antes algunos yo otro otras otra el tanto esa estos mucho quienes nada muchos poco ella estar estas algunas algo nosotros mis tu te ti tus ellas nosotras vosotros vosotras os mio mia mios mias tuyo tuya tuyos tuyas suyo suya suyos suyas nuestro nuestra nuestros nuestras vuestro vuestra vuestros vuestras esos esas estoy estas esta estamos estais estan este estes estemos esteis esten estare estaras estara estaremos estareis estaran estaria estarias estariamos estariais estarian estaba estabas estabamos estabais estaban estuve estuviste estuvo estuvimos estuvisteis estuvieron estuviera estuvieras estuvieramos estuvierais estuvieran estuviese estuvieses estuviesemos estuvieseis estuviesen estando estado estada estados estadas estad he has ha hemos habeis han haya hayas hayamos hayais hayan habre habras habra habremos habreis habran habria habrias habriamos habriais habrian habia habias habiamos habiais habian hube hubiste hubo hubimos hubisteis hubieron hubiera hubieras hubieramos hubierais hubieran hubiese hubieses hubiesemos hubieseis hubiesen habiendo habido habida habidos habidas soy eres es somos sois son sea seas seamos seais sean sere seras sera seremos sereis seran seria serias seriamos seriais serian era eras eramos erais eran fui fuiste fue fuimos fuisteis fueron fuera fueras fueramos fuerais fueran fuese fueses fuesemos fueseis fuesen siendo sido sed tengo tienes tiene tenemos teneis tienen tenga tengas tengamos tengais tengan tendre tendras tendra tendremos tendreis tendran tendria tendrias tendriamos tendriais tendrian tenia tenias teniamos teniais tenian tuve tuviste tuvo tuvimos tuvisteis tuvieron tuviera tuvieras tuvieramos tuvierais tuvieran tuviese tuvieses tuviesemos tuvieseis tuviesen teniendo tenido tenida tenidos tenidas tened hola buenos dias tardes noches gracias favor porfa porfavor').split(' '));

// Palabras con contenido de un texto (sin palabras vacías, sin duplicar).
export function contentWords(text) {
  return [...new Set(norm(text).split(' ').filter((w) => w.length > 2 && !STOPWORDS.has(w)))];
}

// Puntuación 0..1 entre una pregunta nueva y una pregunta guardada:
// palabras con contenido compartidas / palabras de la pregunta nueva.
// +1 si la pregunta guardada contiene la frase completa de la nueva.
export function scoreKnowledge(question, entryQuestion) {
  const q = contentWords(question);
  if (!q.length) return 0;
  const e = new Set(contentWords(entryQuestion));
  const shared = q.filter((w) => e.has(w)).length;
  let score = shared / q.length;
  const nq = norm(question);
  const ne = norm(entryQuestion);
  if (ne && nq && (ne.includes(nq) || nq.includes(ne))) score = Math.max(score, 0.9);
  return Math.min(1, score);
}

export const KNOWLEDGE_THRESHOLD = 0.5;

// Busca en la base de conocimiento del rentero la mejor respuesta.
// Devuelve { entry, score } o null si nada se parece lo suficiente.
export function findKnowledgeAnswer(text, entries, threshold = KNOWLEDGE_THRESHOLD) {
  let best = null;
  for (const entry of entries || []) {
    const score = scoreKnowledge(text, entry.question || '');
    if (score >= threshold && (!best || score > best.score)) best = { entry, score };
  }
  return best;
}

// Textos del bot que NUNCA se aprenden (respuestas genéricas, no del admin).
const NON_LEARNABLE = ['no te entendí', 'te comparto la lista de precios en un momento'];

// Extrae pares pregunta/respuesta de una conversación curada (transcript:
// [{ role: 'client'|'bot'|'admin', text }]). Cada mensaje del cliente con
// la respuesta siguiente (del bot o del admin) forma un par. Se saltan las
// respuestas genéricas del bot y los mensajes vacíos.
export function extractQAPairs(transcript) {
  const pairs = [];
  const msgs = (transcript || []).filter((m) => m && String(m.text || '').trim());
  for (let i = 0; i < msgs.length; i++) {
    if (msgs[i].role !== 'client') continue;
    const reply = msgs[i + 1];
    if (!reply || (reply.role !== 'bot' && reply.role !== 'admin')) continue;
    const answer = String(reply.text || '').trim();
    if (!answer) continue;
    if (NON_LEARNABLE.some((x) => norm(answer).includes(norm(x)))) continue;
    pairs.push({ question: String(msgs[i].text).trim(), answer });
  }
  return pairs;
}

// Par pregunta-respuesta a partir de un mensaje CITADO (v13.7, .guardar
// citando, Rtj 2026-11-29 13:12): Rtj cita SU respuesta y manda .guardar.
// La respuesta es el texto citado y la pregunta es el último mensaje del
// cliente en la conversación. Si cita la PREGUNTA del cliente, la
// respuesta es el siguiente mensaje del bot/admin después de ella en la
// conversación; si no hay (porque Rtj la contestó a mano y eso no queda
// en la conversación), answer es null y hay que citar la respuesta.
// transcript: [{ role: 'client'|'bot'|'admin', text }].
// Respaldo v14.7 (Rtj 2026-12-01): si la conversación no trae la pregunta
// del cliente (transcript vacío o sin mensaje del cliente), se usa la cita
// anidada — el mensaje al que respondía el mensaje citado — como pregunta,
// cuando esa cita anidada es del cliente (quotedParentText +
// quotedParentFromClient). Así .guardar funciona cite Rtj su respuesta o
// la copia que el bot repite, que tienen el mismo texto.
// Devuelve { question, answer } o null si no hay con qué armar el par.
export function extractQAPairFromQuote({ quotedText, quotedFromClient, transcript, quotedParentText, quotedParentFromClient }) {
  const q = String(quotedText || '').trim();
  const msgs = (transcript || []).filter((m) => m && String(m.text || '').trim());
  const parentQ = String(quotedParentText || '').trim();
  if (!q) return null;
  if (quotedFromClient) {
    if (!msgs.length) return null;
    const idx = msgs.findIndex((m) => m.role === 'client' && norm(m.text) === norm(q));
    if (idx < 0) return { question: q, answer: null };
    for (let i = idx + 1; i < msgs.length; i++) {
      if (msgs[i].role === 'bot' || msgs[i].role === 'admin') {
        return { question: q, answer: String(msgs[i].text).trim() };
      }
    }
    return { question: q, answer: null };
  }
  const answer = q;
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].role === 'client') return { question: String(msgs[i].text).trim(), answer };
  }
  // Respaldo v14.7: la cita anidada (a qué respondía el mensaje citado)
  // es la pregunta del cliente.
  if (parentQ && quotedParentFromClient) {
    return { question: parentQ, answer };
  }
  return null;
}

// Entradas de conocimiento desde un mensaje citado en el auto-chat
// (v14.2, Rtj 2026-11-30): en el auto-chat no hay pregunta de cliente
// que emparejar, así que el texto citado se guarda como dato suelto. Si
// menciona plataformas, la pregunta es "¿cuánto cuesta X?" por
// plataforma (así el cliente que pregunte por ese precio la encuentra);
// si no menciona ninguna, la pregunta es el propio texto (saludo o dato).
// Puro y testeable; lo usa handleSelfGuardarQuote en index-render-full.js.
export function buildSelfChatKnowledgeEntries(quotedText) {
  const text = String(quotedText || '').trim();
  if (!text) return [];
  const keys = extractPlatforms(text);
  if (keys.length) {
    return keys.map((k) => ({ question: `¿cuánto cuesta ${platformLabel(k)}?`, answer: text }));
  }
  return [{ question: text, answer: text }];
}

// ---- .url (comando OCULTO, solo para el administrador) ----
// .url [espacio] [URL]: el admin le manda una URL al bot y el bot la lee
// para cargar información. NO aparece en ningún menú ni ayuda del cliente:
// solo lo conoce el admin.
//  - Catálogo de Neocities (https://streaming824.neocities.org): saca los
//    precios de perfiles, cuentas completas, combos y trámites y actualiza
//    el stock/combos del admin. La página se ve con JavaScript en el
//    navegador, pero los datos vienen DENTRO del HTML (arreglos en el
//    <script>), así que una descarga normal del HTML sí los trae.
//  - Enlace de YouTube: lo reconoce como video y responde con el enlace.
//  - Otra página: intenta sacar líneas de precios; si no hay nada, avisa.
// NO modifica la página ni el código de Neocities: solo LEE la URL. La
// idea de actualizar Neocities desde el chat queda aplazada para después,
// con Telegram (decisión de Rtj 2026-11-27 16:48).

export function extractYouTubeVideoId(rawUrl) {
  const url = String(rawUrl || '').trim();
  let m = url.match(/[?&]v=([A-Za-z0-9_-]{6,})/);
  if (m) return m[1];
  m = url.match(/youtu\.be\/([A-Za-z0-9_-]{6,})/);
  if (m) return m[1];
  m = url.match(/youtube\.com\/shorts\/([A-Za-z0-9_-]{6,})/);
  if (m) return m[1];
  m = url.match(/youtube\.com\/embed\/([A-Za-z0-9_-]{6,})/);
  if (m) return m[1];
  return null;
}

// ¿Qué tipo de URL es? kind: 'youtube' | 'neocities' | 'web' | 'invalid'.
export function classifyUrl(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!/^https?:\/\/\S+$/i.test(url)) return { kind: 'invalid', url };
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return { kind: 'invalid', url };
  }
  const videoId = extractYouTubeVideoId(url);
  if (videoId) return { kind: 'youtube', url, videoId };
  if (host === 'neocities.org' || host.endsWith('.neocities.org')) return { kind: 'neocities', url };
  return { kind: 'web', url };
}

// Título de un video de YouTube desde el HTML descargado (og:title o
// <title>). YouTube a veces bloquea la descarga: si no hay título, null.
export function extractYouTubeTitle(html) {
  const src = String(html || '');
  const m = src.match(/<meta property="og:title" content="([^"]+)"/i) ||
    src.match(/<title>([^<]+)<\/title>/i);
  if (!m) return null;
  return m[1].trim().replace(/\s*-\s*YouTube\s*$/i, '');
}

// Extrae el literal de un arreglo `const <name> = [...]` del HTML, con
// balance de corchetes/llaves y respetando comillas. Devuelve el texto del
// arreglo o null si no está.
function extractArrayLiteral(src, varName) {
  const start = src.search(new RegExp(`const\\s+${varName}\\s*=\\s*\\[`));
  if (start === -1) return null;
  const open = src.indexOf('[', start);
  if (open === -1) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '[' || ch === '{') depth++;
    else if (ch === ']' || ch === '}') {
      depth--;
      if (depth === 0) return src.slice(open, i + 1);
    }
  }
  return null;
}

function parseProfileEntries(arrayText) {
  const out = [];
  if (!arrayText) return out;
  const re = /\[\s*"([^"]*)"\s*,\s*"([^"]*)"\s*,\s*"([^"]*)"\s*,\s*"([^"]*)"\s*,\s*(\d+)\s*\]/g;
  let m;
  while ((m = re.exec(arrayText))) {
    out.push({ name: m[1], brand: m[2], key: m[3], desc: m[4], price: Number(m[5]) });
  }
  return out;
}

function parseComboEntries(arrayText) {
  const out = [];
  if (!arrayText) return out;
  const re = /\{\s*name\s*:\s*"([^"]*)"\s*,\s*type\s*:\s*"([^"]*)"\s*,\s*items\s*:\s*\[([^\]]*)\]\s*,\s*price\s*:\s*(\d+)\s*\}/g;
  let m;
  while ((m = re.exec(arrayText))) {
    const items = [...m[3].matchAll(/"([^"]*)"/g)].map((x) => x[1]);
    out.push({ name: m[1], type: m[2], items, price: Number(m[4]) });
  }
  return out;
}

function parseProcedureEntries(arrayText) {
  const out = [];
  if (!arrayText) return out;
  const re = /\[\s*"([^"]*)"\s*,\s*"([^"]*)"\s*,\s*(\d+)\s*\]/g;
  let m;
  while ((m = re.exec(arrayText))) {
    out.push({ name: m[1], desc: m[2], price: Number(m[3]) });
  }
  return out;
}

// Lee el HTML de una página y saca la información del catálogo:
// perfiles, cuentas completas, combos y trámites. Si la página no trae
// los arreglos del catálogo, intenta un genérico: líneas con nombre de
// plataforma y precio ($). Devuelve { profiles, accounts, combos,
// procedures, genericLines }.
export function parseCatalogHtml(html) {
  const src = String(html || '');
  const result = { profiles: [], accounts: [], combos: [], procedures: [], genericLines: [] };
  result.profiles = parseProfileEntries(extractArrayLiteral(src, 'profiles'));
  result.accounts = parseProfileEntries(extractArrayLiteral(src, 'accounts'));
  result.combos = parseComboEntries(extractArrayLiteral(src, 'combos'));
  result.procedures = parseProcedureEntries(extractArrayLiteral(src, 'procedures'));
  if (!result.profiles.length && !result.accounts.length && !result.combos.length && !result.procedures.length) {
    // Genérico: texto visible con nombre de plataforma y precio.
    const text = src.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, '\n');
    for (const line of text.split('\n')) {
      const t = line.trim();
      if (!t || t.length > 160) continue;
      if (/\$\s?\d+/.test(t) && extractPlatforms(t).length) result.genericLines.push(t);
    }
  }
  return result;
}

// Etiqueta de una variante de perfil (v14.2): cuando una plataforma tiene
// varias variantes de perfil (p. ej. Netflix compartido y Netflix
// privado), cada una se muestra con su nombre del catálogo sin la marca,
// para que ninguna se pierda. Si el nombre es solo la marca, es "Perfil".
// Un "Premium" inicial se quita solo si deja algo ("Premium compartido"
// -> "Compartido"), que es como Rtj nombra las variantes.
export function profileVariantLabel(p) {
  const name = String(p?.name || '').trim();
  const brand = String(p?.brand || '').trim();
  let label = name;
  if (brand) {
    const esc = brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    label = label.replace(new RegExp(`^${esc}\\s*`, 'i'), '').trim();
  }
  // Un "Premium" inicial se quita: es parte del nombre del catálogo, no
  // de la variante ("Premium compartido" -> "Compartido"). Si solo queda
  // "Premium", no es una variante: es "Perfil".
  label = label.replace(/^premium(\s+|$)/i, '').trim();
  // La variante se muestra con mayúscula inicial ("Compartido"): el
  // nombre del catálogo la trae en minúscula ("Premium compartido").
  if (label) label = label.charAt(0).toUpperCase() + label.slice(1);
  return label || 'Perfil';
}

// Duración de una descripción del catálogo ("1 mes", "3 meses",
// "1 año (12 meses)", "Perfil individual · 1 mes"). Devuelve la duración
// normalizada ("1 mes", "3 meses", "1 año") o null si no hay duración.
// Se usa en v14.9 para distinguir variantes del mismo nombre con
// distinta duración (Spotify 1 mes $90 y 3 meses $220 eran los dos
// "Perfil" y el bot no sabía cuál era cuál).
export function durationLabel(desc) {
  const s = String(desc || '');
  const m = s.match(/(\d+)\s*(mes|meses|año|años)/i);
  if (!m) return null;
  const n = Number(m[1]);
  if (/año/i.test(m[2])) return n === 1 ? '1 año' : `${n} años`;
  return n === 1 ? '1 mes' : `${n} meses`;
}

// Convierte lo parseado del catálogo en lo que guarda el bot:
// stock (perfiles, cuentas completas y trámites), combos (nombrados y
// genéricos por tamaño) y precios por plataforma (perfil/completa).
// v14.2: una plataforma puede tener VARIAS variantes de perfil (Netflix
// compartido $100 y Netflix privado $140). Antes byKey guardaba un solo
// precio de perfil por plataforma y el último pisaba a los demás: el
// compartido de $100 se perdía y el bot solo mostraba $140 y $300 (Rtj
// 2026-11-30). Ahora se guardan todas las variantes; con una sola
// variante el texto queda igual que antes ("Perfil $X").
export function buildCatalogFromParsed(parsed) {
  const stockLines = [];
  const platforms = {};
  const byKey = {};
  for (const p of parsed.profiles || []) {
    stockLines.push(`• ${p.name} — Perfil: $${p.price}`);
    byKey[p.key] = byKey[p.key] || { perfiles: [] };
    byKey[p.key].perfiles.push(p);
  }
  for (const a of parsed.accounts || []) {
    stockLines.push(`• ${a.name} — Cuenta completa: $${a.price}`);
    byKey[a.key] = byKey[a.key] || {};
    byKey[a.key].completa = a.price;
  }
  for (const [key, v] of Object.entries(byKey)) {
    const parts = [];
    const perfiles = v.perfiles || [];
    if (perfiles.length === 1) {
      parts.push(`Perfil $${perfiles[0].price}`);
    } else {
      // v14.9: si varias variantes comparten la misma etiqueta (p. ej.
      // Spotify "1 mes" y "3 meses" son los dos "Perfil"), se les agrega
      // la duración para distinguirlas ("Perfil 1 mes $90, Perfil 3
      // meses $220"). Sin esto el cliente no sabe cuál precio es de qué
      // duración y el bot tampoco puede filtrar por duración.
      const labels = perfiles.map((p) => profileVariantLabel(p));
      const labelCount = {};
      for (const l of labels) labelCount[l] = (labelCount[l] || 0) + 1;
      for (let i = 0; i < perfiles.length; i++) {
        let label = labels[i];
        if (labelCount[label] > 1) {
          const dur = durationLabel(perfiles[i].desc);
          if (dur && !label.toLowerCase().includes(dur.toLowerCase())) label = `${label} ${dur}`;
        }
        parts.push(`${label} $${perfiles[i].price}`);
      }
    }
    if (v.completa != null) parts.push(`Completa $${v.completa}`);
    if (parts.length) platforms[key] = parts.join(', ');
  }
  if ((parsed.procedures || []).length) {
    stockLines.push('', '📄 TRÁMITES');
    for (const pr of parsed.procedures) stockLines.push(`• ${pr.name}: $${pr.price}`);
  }
  if ((parsed.genericLines || []).length) {
    for (const line of parsed.genericLines) stockLines.push(`• ${line}`);
  }

  const comboLines = [];
  const sizePrice = {};
  const sizeOfType = { 'Dúo': 2, 'Trío': 3, 'Cuarteto': 4 };
  for (const c of parsed.combos || []) {
    comboLines.push(`• ${c.name} (${c.items.join(' + ')}): $${c.price}`);
    const n = sizeOfType[c.type];
    if (n && (sizePrice[n] == null || c.price < sizePrice[n])) sizePrice[n] = c.price;
  }
  for (const n of [2, 3, 4]) {
    if (sizePrice[n] != null) comboLines.push(`Combo de ${n} plataformas: $${sizePrice[n]}`);
  }

  return {
    stock: stockLines.join('\n').trim(),
    combos: comboLines.join('\n').trim(),
    platforms
  };
}

// v14 (Rtj 2026-11-30 02:39): precios en tiempo real desde el catálogo.
// Descarga el catálogo del rentero en vivo y devuelve el catálogo FRESCO
// para usarlo SOLO en esta respuesta (NO sobrescribe lo guardado). Si la
// descarga o el parseo fallan, o el parseo sale vacío, devuelve null y el
// que llama usa el catálogo guardado en silencio. fetchFn se pasa como
// parámetro para que los tests puedan usar un fetch falso.
// El pago guardado no se toca (el catálogo no trae datos bancarios) y la
// URL guardada se conserva. Si el catálogo fresco no trae combos ni
// plataformas, se conservan los guardados (como hace .url al importar).
export async function refreshCatalogFromUrl(fetchFn, url, storedCatalog = {}) {
  const target = String(url || '').trim();
  if (!target || typeof fetchFn !== 'function') return null;
  try {
    const res = await fetchFn(target, {
      signal: AbortSignal.timeout(10000),
      headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36' }
    });
    if (!res.ok) return null;
    const parsed = parseCatalogHtml(await res.text());
    if (!parsed.profiles.length && !parsed.accounts.length && !parsed.combos.length && !parsed.procedures.length && !parsed.genericLines.length) return null;
    const built = buildCatalogFromParsed(parsed);
    return {
      ...storedCatalog,
      stock: built.stock || storedCatalog.stock || '',
      combos: built.combos || storedCatalog.combos || '',
      platforms: Object.keys(built.platforms || {}).length ? built.platforms : (storedCatalog.platforms || {})
    };
  } catch (_) {
    return null;
  }
}

// Resumen que le manda el bot al admin después de leer una URL.
export function formatUrlImportSummary(parsed, url) {
  const counts = [];
  if (parsed.profiles.length) counts.push(`${parsed.profiles.length} perfiles`);
  if (parsed.accounts.length) counts.push(`${parsed.accounts.length} cuentas completas`);
  if (parsed.combos.length) counts.push(`${parsed.combos.length} combos`);
  if (parsed.procedures.length) counts.push(`${parsed.procedures.length} trámites`);
  if (parsed.genericLines.length) counts.push(`${parsed.genericLines.length} precios`);
  const host = (() => { try { return new URL(url).hostname; } catch { return url; } })();
  if (!counts.length) return `⚠️ Leí ${host} pero no encontré precios de perfiles, combos ni trámites ahí. Revisa que la URL sea la de tu catálogo.`;
  return `✅ Leí tu catálogo de ${host}:\n• ${counts.join('\n• ')}\n\nYa actualicé tus precios y combos: el bot responde a tus clientes con estos datos.`;
}

// Respuesta para un enlace de YouTube (.url con video). En WhatsApp el bot
// NO puede poner un reproductor dentro del chat: solo pasa el enlace y el
// cliente lo toca para abrirlo y verlo.
export function buildYouTubeLinkReply(url, title = null) {
  const id = extractYouTubeVideoId(url);
  const watch = id ? `https://www.youtube.com/watch?v=${id}` : String(url || '').trim();
  return `🎬 *Video de YouTube*${title ? `\n${title}` : ''}\n\n${watch}\n\nTócalo para abrirlo y verlo.\n\n> En WhatsApp el bot no puede poner un reproductor dentro del chat: solo te pasa el enlace y lo abres tú.`;
}

// Parsea un comando del admin en privado. Devuelve { cmd, arg, platformKey }
// o null si no es un comando de admin. Los comandos son solo de texto.
export function parseAdminCommand(body) {
  const text = String(body || '').trim();
  if (!text.startsWith('.')) return null;
  const withoutDot = text.slice(1).trim();
  const firstWord = withoutDot.split(/\s+/)[0].toLowerCase();
  const rest = withoutDot.slice(firstWord.length).trim();
  const simple = ['activar', 'apagar', 'menu', 'ayuda', 'info', 'conversaciones', 'saber'];
  if (simple.includes(firstWord)) return { cmd: firstWord, arg: rest, platformKey: null };
  // Alias de encendido/apagado (Rtj 2026-11-27): .on = .activar, .off = .apagar.
  if (firstWord === 'on') return { cmd: 'activar', arg: rest, platformKey: null };
  if (firstWord === 'off') return { cmd: 'apagar', arg: rest, platformKey: null };
  if (['stock', 'pago', 'combos', 'ver', 'borrar', 'responder', 'guardar', 'olvidar', 'url', 'resetsesion'].includes(firstWord)) {
    return { cmd: firstWord, arg: rest, platformKey: null };
  }
  const platform = PLATFORMS.find((p) => p.key === firstWord || p.aliases.includes(firstWord));
  if (platform) return { cmd: 'platform', arg: rest, platformKey: platform.key };
  return null;
}

// Qué hacer con un mensaje enviado desde el PROPIO NÚMERO del bot
// (fromMe), en un chat privado. (Rtj 2026-12-01): Rtj usa el teléfono
// del bot (9931813099) para mandarle comandos en su chat privado con el
// bot (wa.me/529931813099), como cargar los datos bancarios con .pago,
// igual que los admins en los grupos. Las respuestas del bot nunca
// empiezan con punto, así que procesar solo comandos con punto no crea
// bucles: el bot nunca se contesta a sí mismo.
// - En grupos: siempre se ignora (el bot no se contesta a sí mismo).
// - En el auto-chat (chat consigo mismo): TODOS los comandos de admin
//   (.pago, .stock, .combos, .url, .guardar, .ver...) van al dueño por
//   defecto; el texto plano se contesta como a un cliente (prueba).
// - En el chat de un cliente: solo .activar/.apagar y .guardar; el resto
//   se ignora (las palabras de Rtj al cliente no son comandos y la
//   confirmación de un comando de admin nunca debe llegarle al cliente).
// Solo el dueño puede usarlo: los mensajes fromMe solo pueden venir de
// la propia cuenta del bot, que es del dueño.
// Devuelve { action: 'ignore'|'admin'|'test'|'toggle'|'guardar', parsed }.
export function resolveSelfMessageAction({ isGroup = false, isSelfChat = false, body = '' } = {}) {
  if (isGroup) return { action: 'ignore', parsed: null };
  const text = String(body || '');
  if (!text.trim().startsWith('.')) {
    return { action: isSelfChat ? 'test' : 'ignore', parsed: null };
  }
  const parsed = parseAdminCommand(text);
  if (!parsed) return { action: 'ignore', parsed: null };
  if (isSelfChat) return { action: 'admin', parsed };
  if (parsed.cmd === 'activar' || parsed.cmd === 'apagar') return { action: 'toggle', parsed };
  if (parsed.cmd === 'guardar') return { action: 'guardar', parsed };
  return { action: 'ignore', parsed };
}

// Apagado/encendido del bot DESDE EL PROPIO NÚMERO DEL BOT (v13.6,
// Rtj 2026-11-29 12:50): Rtj atiende a un cliente en un chat del
// 9931813099 y el bot le contesta al cliente en ese mismo chat. Para que
// Rtj lo apague desde ahí, el bot sí atiende .apagar/.activar (.off/.on)
// cuando vienen del propio número (fromMe), aunque el resto de los
// mensajes fromMe se ignoran. Sin número, el objetivo es el cliente del
// chat donde se manda (no el asistente completo); con número, ese cliente.
// Devuelve { action: 'on'|'off', target } o null si no es un comando de
// encendido/apagado.
export function resolveSelfToggleCommand(body, clientNumber) {
  const parsed = parseAdminCommand(body);
  if (!parsed || (parsed.cmd !== 'activar' && parsed.cmd !== 'apagar')) return null;
  const argNumber = String(parsed.arg || '').split(/\s+/)[0].replace(/\D/g, '');
  const target = argNumber || String(clientNumber || '').replace(/\D/g, '');
  if (!target) return null;
  return { action: parsed.cmd === 'activar' ? 'on' : 'off', target };
}

// ---- v14.4 (2026-11-30): .apagar sin spam al cliente ----
// Causa del spam (Rtj 2026-11-30 14:02): mandó .apagar en el chat de
// Karen y el bot le mandó a KAREN "⏸️ El bot ya no contestará en este
// chat..." 5-6 veces, una tras otra. Dos fallos juntos:
//   1) handleSelfToggle mandaba la confirmación a chatJid, que es el
//      CHAT DEL CLIENTE (Rtj manda .apagar en el chat de Karen). La
//      regla de Rtj es: apagado = silencio total con el cliente; la
//      frase de apagado NUNCA va a un cliente, solo a Rtj.
//   2) El upsert no deduplica re-entregas del mismo comando: si Baileys
//      entrega el mismo .apagar varias veces, el handler corría cada vez
//      y mandaba la confirmación otra vez.
// Por eso:
//  - toggleChangesState: solo se confirma si el estado REALMENTE cambia.
//    Una conversación sin registro está prendida por defecto
//    (defaultConversation), así que .apagar en un chat nuevo sí cambia y
//    .activar en un chat nuevo es no-op. Una re-entrega del mismo comando
//    es no-op, sin mensaje.
//  - buildSelfToggleConfirmText: el texto de confirmación (igual que
//    antes) para mandárselo solo a Rtj en su auto-chat, nunca al cliente.
export function toggleChangesState(conv, action) {
  const enabled = conv ? conv.chatEnabled !== false : true;
  if (action === 'off') return enabled === true;
  if (action === 'on') return enabled === false;
  return false;
}

export function buildSelfToggleConfirmText(action, target, clientNumber) {
  const same = String(target || '').replace(/\D/g, '') === String(clientNumber || '').replace(/\D/g, '');
  if (action === 'off') {
    return same
      ? '⏸️ El bot ya no contestará en este chat hasta que lo prendas con .activar.'
      : `⏸️ El bot ya no contestará en el chat de ${target} hasta que lo vuelvas a activar con .activar ${target}.`;
  }
  return same
    ? '✅ El bot vuelve a contestar en este chat.'
    : `✅ El bot vuelve a contestar en el chat de ${target}.`;
}

// Decide qué responderle a un cliente en privado.
// Entrada: { text, hasImage, conv, catalog, kbEntries, now }
// conv: conversación guardada o null. catalog: { stock, pago, combos, platforms }.
// kbEntries: base de conocimiento del rentero (pares aprobados con .guardar).
// Si el flujo de ventas no sabe qué responder, busca en lo aprendido antes
// de decir "no te entendí": el bot responde como si fuera el admin.
// Devuelve { replies, nextState, platforms, kind, comboOffered, kbUsed, notifyAdmin }.
export function decideClientReply({ text = '', hasImage = false, conv = null, catalog = {}, kbEntries = [], now = Date.now() }) {
  const state = conv?.state || null;
  const savedPlatforms = conv?.platforms || [];
  const savedKind = conv?.kind || null;
  const comboOffered = Boolean(conv?.comboOffered);
  // Los combos van en .combos Y en .stock (Rtj 2026-11-27 16:44): se leen
  // de los dos textos juntos. Sin combos subidos no hay precios de combo.
  const prices = parseComboPrices(`${catalog.combos || ''}\n${catalog.stock || ''}`);
  const stockText = buildStockText(catalog);
  const out = { replies: [], nextState: state || 'greeted', platforms: savedPlatforms, kind: savedKind, comboOffered, kbUsed: false, kbId: null, notifyAdmin: null, isAccess: false };

  // 1) Imagen = comprobante (en cualquier momento de la conversación).
  if (hasImage) {
    out.replies.push(buildReceiptAck());
    out.nextState = 'receipt';
    out.notifyAdmin = { kind: 'receipt', platforms: savedPlatforms, platformKind: savedKind };
    return out;
  }

  // 1b) Acceso (v14, Rtj 2026-11-30 02:42): el proveedor (o un cliente)
  // manda credenciales (correo + contraseña) en privado. El bot se queda
  // COMPLETAMENTE callado: no responde nada, no avisa al admin, no
  // aprende de ese mensaje. Va ANTES que detectAskPlatform, porque un
  // acceso con "¿ya te llegó?" se tomaba como pregunta y soltaba precios,
  // y sin "?" el paso 5 contestaba "Te escucho. ¿Qué necesitas de X?".
  if (detectAccess(text)) {
    out.isAccess = true;
    return out;
  }

  const t = norm(text);
  if (!t) return out;
  // v14.9: duración que pide el cliente (p. ej. "Spotify 1 mes" -> 1).
  // Se pasa a platformPriceLines para devolver solo el precio de esa
  // duración; si no pide duración, se muestran todos los precios.
  const durationMonths = detectDurationMonths(text);

  // 2) El cliente dice que no.
  if (detectNo(text)) {
    out.replies.push(buildClosingText(new Date(now)));
    out.nextState = 'closed';
    return out;
  }

  // 3) El cliente quiere comprar.
  if (detectWant(text)) {
    const mentioned = extractPlatforms(text);
    const platforms = mentioned.length ? mentioned : savedPlatforms;
    out.platforms = platforms;
    if (!platforms.length) {
      out.replies.push('Claro que sí, ¿qué plataforma quieres? Puedes decirme el nombre o pedirme la lista de precios.');
      out.nextState = 'browsing';
      return out;
    }
    // v14.2 (Rtj 2026-11-30): si todavía no se eligió perfil o cuenta
    // completa, NO se mandan los datos de pago todavía: primero se
    // muestran los precios de la plataforma y se pregunta perfil o
    // cuenta completa (igual que el paso 5). Antes el bot se iba directo
    // a los datos y el cliente nunca elegía. Si el mensaje ya trae el
    // tipo ("me interesa Netflix perfil") o ya se eligió antes, sí se
    // mandan los datos.
    const kind = detectKind(text) || savedKind;
    if (!kind) {
      const lines = platformPriceLines(platforms, catalog, durationMonths);
      lines.push(`\n¿Te interesa *perfil* o *cuenta completa*?`);
      out.replies.push(lines.join('\n'));
      // Rtj 2026-12-01: el bot ya NO ofrece combos por su cuenta. Solo
      // muestra los precios de la plataforma preguntada; los combos solo
      // salen si el cliente los pide (.combos o "tienes combos", paso 4b).
      out.nextState = 'asked-kind';
      return out;
    }
    out.kind = kind;
    if (catalog.pago && String(catalog.pago).trim()) {
      out.replies.push(buildBankDetailsText(catalog.pago));
    } else {
      out.replies.push('Claro que sí. Te mando los datos para transferir en un momento, el administrador te los compartirá por aquí.');
      out.notifyAdmin = { kind: 'no-pago', platforms, platformKind: kind };
    }
    out.nextState = 'wants';
    return out;
  }

  // 4) El cliente pide la lista / precios.
  if (detectAskStock(text)) {
    if (stockText) {
      out.replies.push(stockText);
      out.replies.push('¿Te interesa alguna? Dime cuál y te digo si es perfil o cuenta completa. 😊');
    } else {
      out.replies.push('Claro, te comparto la lista de precios en un momento. ¿Qué plataforma te interesa?');
    }
    out.nextState = 'browsing';
    return out;
  }

  // 4b) El cliente pregunta por combos (con o sin tamaño). Antes caía
  // en "No te entendí" (Rtj 2026-11-29 11:27): ahora el bot lee cada
  // sección del catálogo y muestra los combos que sí tiene el admin.
  if (detectAskCombo(text)) {
    const size = comboSizeFromText(text);
    const mentionedCombo = extractPlatforms(text);
    if (mentionedCombo.length >= 2 && !size) {
      const offer = buildComboOffer(mentionedCombo, prices);
      if (offer) {
        out.replies.push(offer);
        out.platforms = mentionedCombo;
        out.nextState = 'browsing';
        return out;
      }
    }
    const reply = buildComboListReply(`${catalog.combos || ''}\n${catalog.stock || ''}`, size, mentionedCombo);
    if (reply) {
      out.replies.push(reply);
      out.platforms = mentionedCombo;
      out.nextState = 'browsing';
      return out;
    }
    out.replies.push('Por el momento no tengo combos cargados, pero dime qué plataformas quieres y te armo una. 😊');
    out.nextState = 'browsing';
    return out;
  }

  // 4c) El cliente pregunta CÓMO pagar / transferir (Rtj 2026-12-01):
  // el bot le da los datos para transferir (.pago). Antes caía en
  // "No te entendí" porque ningún paso lo detectaba. Va antes del paso 5
  // para que "¿cómo pago Netflix?" se conteste con los datos y no con
  // los precios. Si el admin no guardó .pago, se avisa al admin (como en
  // el paso 3) en vez de inventar datos.
  if (detectAskPayment(text)) {
    if (catalog.pago && String(catalog.pago).trim()) {
      out.replies.push(buildBankDetailsText(catalog.pago));
    } else {
      out.replies.push('Claro que sí. Te mando los datos para transferir en un momento, el administrador te los compartirá por aquí.');
      const payPlatforms = extractPlatforms(text).length ? extractPlatforms(text) : savedPlatforms;
      out.notifyAdmin = { kind: 'no-pago', platforms: payPlatforms, platformKind: savedKind };
    }
    return out;
  }

  // 5) El cliente menciona plataformas. Precios SOLO si PREGUNTA por
  // ellas (Rtj 2026-11-29 11:27): "tienes Disney", "tiene perfil de
  // Disney", "cuánto cuesta". Si solo la menciona (p. ej. manda un
  // acceso), el bot escucha y no suelta precios sin que se los pidan.
  const mentioned = extractPlatforms(text);
  if (mentioned.length) {
    out.platforms = mentioned;
    if (!detectAskPlatform(text)) {
      out.replies.push(`Te escucho. ¿Qué necesitas de ${mentioned.map(platformLabel).join(', ')}?`);
      out.nextState = 'browsing';
      return out;
    }
    const lines = platformPriceLines(mentioned, catalog, durationMonths);
    const kind = detectKind(text);
    if (kind) {
      out.kind = kind;
      lines.push(`\nPerfecto, ${mentioned.map(platformLabel).join(', ')} en *${kind}*.`);
      lines.push(`¿Te lo aparto? Mándame *"quiero"* y te paso los datos para transferir.`);
      out.replies.push(lines.join('\n'));
      out.nextState = 'browsing';
      return out;
    }
    lines.push(`\n¿Te interesa *perfil* o *cuenta completa*?`);
    out.replies.push(lines.join('\n'));
    // Rtj 2026-12-01: el bot ya NO ofrece combos por su cuenta. Solo
    // muestra los precios de la plataforma preguntada; los combos solo
    // salen si el cliente los pide (.combos o "tienes combos", paso 4b).
    out.nextState = 'asked-kind';
    return out;
  }

  // 6) El cliente responde perfil/completa a la pregunta anterior.
  const kind = detectKind(text);
  if (kind && savedPlatforms.length) {
    out.kind = kind;
    const lines = platformPriceLines(savedPlatforms, catalog, durationMonths);
    lines.push(`\nPerfecto, ${savedPlatforms.map(platformLabel).join(', ')} en *${kind}*. ¿Te lo aparto? Mándame *"quiero"* y te paso los datos para transferir.`);
    out.replies.push(lines.join('\n'));
    out.nextState = 'browsing';
    return out;
  }

  // 7) Saludo.
  if (detectGreeting(text) || /\bhola\b/.test(t) || !state) {
    out.replies.push(greetingReply(text, new Date(now)));
    out.replies.push('¿Qué cuenta te interesa? Puedo mandarte la lista de precios si quieres. 😊');
    out.nextState = 'greeted';
    return out;
  }

  // 8) No se entendió: primero buscar en lo aprendido (responde como el
  // admin); solo si nada se parece, QUEDARSE CALLADO (Rtj 2026-12-01):
  // el bot es discreto e inteligente y solo habla cuando sabe la respuesta
  // (plataforma, precio, cómo pagar). El silencio le deja espacio a Rtj
  // para responderle él mismo al cliente; el bot es un complemento de lo
  // que Rtj responde, no un reemplazo. Nada de "No te entendí".
  const learned = findKnowledgeAnswer(text, kbEntries);
  if (learned) {
    out.replies.push(learned.entry.answer);
    out.kbUsed = true;
    out.kbId = learned.entry.id != null ? learned.entry.id : null;
    return out;
  }
  return out;
}

// Formatea el transcript de una conversación con líneas numeradas (1-based)
// para que el admin pueda borrar líneas con .borrar <número> <línea>.
export function formatTranscript(conv) {
  const lines = (conv?.transcript || []).map((m, i) => {
    const who = m.role === 'client' ? 'Cliente' : m.role === 'admin' ? 'Tú' : 'Bot';
    return `${i + 1}. ${who}: ${String(m.text || '').trim()}`;
  });
  if (!lines.length) return 'Sin mensajes todavía.';
  return `💬 Conversación con ${conv.clientNumber || ''}${conv.clientName ? ` (${conv.clientName})` : ''}\n\n${lines.join('\n')}`;
}

// Lista de conversaciones del rentero para .conversaciones. El <número> que
// se ve es el número del cliente, que es el que piden .ver y .guardar.
export function buildConversationsList(convs) {
  if (!convs || !convs.length) return 'No tienes conversaciones con clientes todavía.';
  const lines = convs.map((c) => {
    const when = c.lastMsgAt
      ? new Date(c.lastMsgAt).toLocaleString('es-MX', { timeZone: 'America/Mexico_City', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
      : '';
    const stateLabel = c.state === 'receipt' ? 'comprobante recibido' : c.state === 'closed' ? 'cerrada' : c.state || '';
    return `• ${c.clientNumber}${c.clientName ? ` (${c.clientName})` : ''} — ${stateLabel}${when ? ` — ${when}` : ''}${c.savedAt ? ' — guardada' : ''}`;
  });
  return `💬 *Tus conversaciones*\n\n${lines.join('\n')}\n\nUsa *.ver <número>* para leer una y *.guardar <número>* para que el bot aprenda de ella.`;
}

// Lista de lo aprendido para .saber.
export function buildKnowledgeList(entries) {
  if (!entries || !entries.length) return 'Tu asistente todavía no ha guardado respuestas. Revisa una conversación con *.ver <número>*, borra lo que no debe aprender con *.borrar <número> <línea>* y guarda con *.guardar <número>*.';
  const lines = entries.map((e) => {
    const q = String(e.question || '');
    const a = String(e.answer || '');
    return `#${e.id} · ${q.slice(0, 80)}${q.length > 80 ? '…' : ''}\n   → ${a.slice(0, 120)}${a.length > 120 ? '…' : ''} (usada ${Number(e.useCount || 0)} veces)`;
  });
  return `🧠 *Lo que tu asistente ha aprendido*\n\n${lines.join('\n\n')}\n\nPara borrar algo mal aprendido usa *.olvidar <id>*.`;
}
