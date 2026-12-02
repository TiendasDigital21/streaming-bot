import fs from 'fs';
import path from 'path';
import http from 'http';
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason
} from '@whiskeysockets/baileys';
import pino from 'pino';
// Persistencia externa total: si hay DATABASE_URL, grupos y temporizadores
// viven en PostgreSQL (pg-store.js / pg-timers.js); si no, se usan los
// archivos locales (store.js / timers.js) como antes. Los imports son
// dinámicos porque en ESM no existe el import estático condicional, y las
// funciones de PostgreSQL son async, por eso cada llamada lleva await.
// parseElapsedMs y formatHourClock son puras y siguen siendo síncronas.
const USE_PG_DB = Boolean(process.env.DATABASE_URL);
const {
  getGroupConfig,
  authorizeGroupFromPanel,
  setGroupAuthorized,
  setGroupActive,
  setGroupPaused,
  disconnectGroup,
  listGroups,
  setGroupName,
  updateGroupInfo,
  updateGroupSetting,
  updateGroupMessage,
  startGroupSorteo,
  joinGroupSorteo,
  pickGroupWinner
} = USE_PG_DB ? await import('./pg-store.js') : await import('./store.js');
const {
  parseElapsedMs,
  formatHourClock,
  scheduleCountdown,
  watchCountdowns
} = USE_PG_DB ? await import('./pg-timers.js') : await import('./timers.js');
// Asistente privado: misma elección de persistencia (PostgreSQL en Render,
// archivo local sin DATABASE_URL). La API es la misma en ambos módulos.
const {
  getOwner,
  upsertOwner,
  listOwners,
  getDefaultOwner,
  setOwnerActive,
  setOwnerPaused,
  setOwnerPanelActive,
  setChatEnabled,
  getCatalog,
  setCatalogText,
  setCatalogUrl,
  defaultConversation,
  getConversation,
  saveConversation,
  listConversations,
  listAllConversations,
  appendTranscript,
  deleteTranscriptLine,
  listKnowledge,
  addKnowledge,
  deleteKnowledge,
  bumpKnowledgeUse,
  getLidLink,
  saveLidLink,
  listLidLinks,
  watchPrivateFollowups
} = USE_PG_DB ? await import('./pg-privado.js') : await import('./privado.js');
import {
  PRIVATE_ADMIN_MENU,
  PRIVATE_ADMIN_HELP,
  parseAdminCommand,
  resolveOwnerForClient,
  resolveSelfToggleCommand,
  resolveSelfMessageAction,
  toggleChangesState,
  buildSelfToggleConfirmText,
  isSelfChatJid,
  getQuotedMessage,
  getQuotedParentMessage,
  numberCandidates,
  extractQAPairFromQuote,
  buildSelfChatKnowledgeEntries,
  decideClientReply,
  detectAccess,
  detectAskStock,
  detectAskPlatform,
  detectAskCombo,
  refreshCatalogFromUrl,
  canPrivateBotReply,
  buildClientActivatedReply,
  buildStockText,
  buildAdminReceiptNotice,
  extractQAPairs,
  formatTranscript,
  buildConversationsList,
  buildKnowledgeList,
  platformLabel,
  classifyUrl,
  extractYouTubeTitle,
  parseCatalogHtml,
  buildCatalogFromParsed,
  formatUrlImportSummary,
  buildYouTubeLinkReply,
  phoneFromJid,
  phoneFromGroupParticipants,
  findGroupWithLid,
  groupNameFromMetadata,
  isBotNotAdminError,
  withGroupFooter,
  resolveLidPhone,
  BrokenSessionTracker,
  SentMessageCache,
  wrapSendMessageForRetryCache,
  sendWithRetry,
  buildHealthStatus
} from './privado-logica.js';
import { usePgAuthState, resetSignalSessionForLid, resetSignalSessionForIdentity, saveHeartbeat, getHeartbeat } from './pg-auth.js';

// Pie de firma en grupos (v12, Rtj 2026-11-28 14:14): TODOS los mensajes
// del bot en grupos llevan el pie "Streaming Bot — no me mandes mensajes,
// soy un bot". NUNCA en privado: ahí los clientes sí le escriben al bot.
// Por eso los envíos de grupo pasan por sendGroupMessage y los de privado
// siguen con sock.sendMessage directo. El helper solo toca textos con
// contenido; un borrado ({ delete }) pasa tal cual.
async function sendGroupMessage(sock, groupJid, content) {
  const out = { ...content };
  if (typeof out.text === 'string' && out.text.trim()) out.text = withGroupFooter(out.text);
  return sock.sendMessage(groupJid, out);
}

// Sesiones Signal rotas (v12): contador de mensajes sin descifrar por LID.
// Cuando un privado @lid llega sin contenido tres veces seguidas, la sesión
// con ese remitente está rota y se reinicia solo ella.
const brokenSessionTracker = new BrokenSessionTracker();

// Caché de mensajes enviados para reintentos (v13.8): cuando el teléfono
// de alguien no puede abrir una respuesta del bot ("Esperando mensaje"),
// pide que se la vuelvan a mandar y Baileys la reenvía con sesión nueva
// y clave de grupo fresca — pero solo si getMessage devuelve el mensaje.
// Se llena envolviendo sock.sendMessage al crear el socket.
const sentMessageCache = new SentMessageCache(256);

// Reinicio de sesión Signal para un LID (v12). En Render (PostgreSQL)
// borra SOLO las llaves 'session-<lid>.*' de wa_auth; sin DATABASE_URL
// (desarrollo local con archivos) no se hace nada.
async function resetSignalSession(lid) {
  if (!process.env.DATABASE_URL) {
    console.log('🔐 Sin DATABASE_URL: reinicio de sesión Signal no disponible en local para', lid);
    return 0;
  }
  return resetSignalSessionForLid(lid);
}

// v14.3: reinicio COMPLETO de una identidad Signal (LID + teléfono).
// Borra las sesiones de TODAS las formas de la identidad; sin
// DATABASE_URL no se hace nada. Es el que hay que usar para el
// auto-chat, cuya sesión puede vivir bajo el LID o bajo el número.
async function resetSignalSessionIdentity(lid, phone) {
  if (!process.env.DATABASE_URL) {
    console.log('🔐 Sin DATABASE_URL: reinicio completo de sesión Signal no disponible en local para', lid, phone);
    return 0;
  }
  return resetSignalSessionForIdentity(lid, phone);
}

const PHONE_NUMBER = process.env.BOT_PHONE || '529931813099';
// LID propio del bot (su número 9931813099; Rtj 2026-11-30): se usa para
// saber cuándo un RESET_SIGNAL_LID pide reiniciar la sesión del propio
// auto-chat, que hay que borrar en sus DOS formas (LID y teléfono, v14.3).
const BOT_LID = process.env.BOT_LID || '84276083171546';
const USE_PAIRING_CODE = true;
const PANEL_PORT = Number(process.env.PANEL_PORT || 3000);

let activeSocket = null;
let pairingRequested = false; // Solo arreglo de conexión: pedir el código una sola vez por intento.
let lastPairingCode = null; // v12.1 (28 nov 2026): último código de vinculación pedido; lo expone /api/pairing-code para que Nena lo lea sin entrar a los logs de Render (el navegador no lo reporta). Se borra al vincularse (creds.update) y solo vale mientras el bot esté sin sesión.

// Latido del bot (v14.10, igual que la Tienda): última hora en que
// Baileys estuvo conectado y última hora en que se procesó un mensaje.
// Se escribe en la base cada 5 minutos mientras el bot está vivo
// (saveHeartbeat) y se expone en GET /health y en el panel. Si el panel
// sigue vivo pero el latido es viejo, Baileys se cayó.
let baileysConnected = false;
let lastConnectedAt = null;
let lastMessageAt = null;
let heartbeatStarted = false;

async function writeHeartbeat() {
  try {
    await saveHeartbeat(lastConnectedAt, lastMessageAt);
  } catch (err) {
    console.error('No se pudo escribir el latido:', err?.message || err);
  }
}

function startHeartbeat() {
  if (heartbeatStarted) return;
  heartbeatStarted = true;
  writeHeartbeat();
  setInterval(writeHeartbeat, 5 * 60 * 1000);
}

const INFO_KEYS = {
  pago: 'pago',
  combos: 'combos',
  combos2: 'combos2',
  combos3: 'combos3',
  combos4: 'combos4',
  combos5: 'combos5',
  stock: 'stock',
  documentos: 'documentos',
  netflix: 'netflix',
  disney: 'disney',
  'prime video': 'prime_video',
  hbo: 'hbo',
  youtube: 'youtube',
  apple: 'apple',
  paramount: 'paramount',
  vix: 'vix',
  spotify: 'spotify',
  canva: 'canva',
  crunchyroll: 'crunchyroll',
  diamantes: 'diamantes',
  ficha: 'ficha',
  maxeo: 'maxeo',
  códigos: 'codigos',
  codigos: 'codigos',
  iptv: 'iptv'
};

// .menú dividido (v6, Rtj 2026-11-27 23:11): igual que la Tienda 2.1.
// .menú = encabezado corto. .1 = comandos de clientes. .2 = comandos de
// administradores (solo admins). .ayuda 1 = ayuda de clientes, .ayuda 2 =
// ayuda de administradores. .ayuda sin número = por rol.
const MENU_TEXT = `⚡ *STREAMING BOT*

Envía .1 si quieres ver los comandos para clientes.
Envía .2 si quieres ver los comandos de administradores.

> _STREAMING BOT ⚡_`;

// Lista de comandos para clientes (.1): con .ayuda 1 al final. El
// encabezado pide leer .ayuda 1 para entender cada comando.
const CLIENT_MENU_TEXT = `⚡ *STREAMING BOT — COMANDOS PARA CLIENTES*

Por favor lee toda la información de .ayuda 1 para que entiendas todos y cada uno de los comandos.

⚡ .pago — Ver método de pago
⚡ .combos — Ver combos disponibles
⚡ .combos2 — Ver combos2 disponibles
⚡ .combos3 — Ver combos3 disponibles
⚡ .combos4 — Ver combos4 disponibles
⚡ .combos5 — Ver combos5 disponibles
⚡ .stock — Ver stock general
⚡ .documentos — Ver documentos
⚡ .netflix — Ver info Netflix
⚡ .disney — Ver info Disney
⚡ .prime video — Ver info Prime Video
⚡ .hbo — Ver info HBO
⚡ .youtube — Ver info YouTube
⚡ .apple — Ver info Apple
⚡ .paramount — Ver info Paramount
⚡ .vix — Ver info Vix
⚡ .spotify — Ver info Spotify
⚡ .canva — Ver info Canva
⚡ .crunchyroll — Ver info Crunchyroll
⚡ .diamantes — Ver info diamantes
⚡ .ficha — Ver info ficha
⚡ .maxeo — Ver info maxeos
⚡ .códigos — Ver info códigos
⚡ .iptv — Ver info IPTV
⚡ .entrar sorteo — Participar en el sorteo activo
⚡ .bot — Info del bot
⚡ .menu — Ver este menú
⚡ .ayuda 1 — Ver cómo funciona cada comando de clientes`;

// Lista de comandos para administradores (.2): solo administradores del
// grupo. Si un cliente envía .2, el bot responde que es exclusivo para
// administradores y no muestra la lista.
const ADMIN_MENU_TEXT = `⚡ *STREAMING BOT — COMANDOS PARA ADMINISTRADORES*

Por favor lee toda la información de .ayuda 2 para que entiendas todos y cada uno de los comandos.

⚡ .abrir — Abrir el grupo ahora
⚡ .abrir en [tiempo] — Abrir al cumplir el tiempo (ej. .abrir en 10h)
⚡ .cerrar — Cerrar el grupo ahora
⚡ .cerrar en [tiempo] — Cerrar al cumplir el tiempo (ej. .cerrar en 1h)
⚡ .kick — Eliminar usuario
⚡ .n [texto] — Notificar a todos con tu mensaje
⚡ .bienvenida on/off — Activar/desactivar bienvenida y despedida
⚡ .bienvenida [texto] — Personalizar bienvenida ({usuario}, {grupo})
⚡ .expulsado [texto] — Personalizar mensaje al expulsar ({usuario}, {grupo})
⚡ .despedida [texto] — Personalizar despedida al salir ({usuario}, {grupo})
⚡ .antilink on/off — Activar/desactivar antilinks
⚡ .kick on/off — Activar/desactivar el comando .kick
⚡ .n on/off — Activar/desactivar el comando .n
⚡ .pago [info] — Personalizar método de pago
⚡ .combos [info] — Personalizar combos (ej. .combos HBO + Prime $90)
⚡ .combos2 [info] — Personalizar combos2
⚡ .combos3 [info] — Personalizar combos3
⚡ .combos4 [info] — Personalizar combos4
⚡ .combos5 [info] — Personalizar combos5
⚡ .stock [info] — Personalizar stock general
⚡ .documentos [info] — Personalizar documentos
⚡ .netflix [info] — Personalizar Netflix
⚡ .disney [info] — Personalizar Disney
⚡ .prime video [info] — Personalizar Prime Video
⚡ .hbo [info] — Personalizar HBO
⚡ .youtube [info] — Personalizar YouTube
⚡ .apple [info] — Personalizar Apple
⚡ .paramount [info] — Personalizar Paramount
⚡ .vix [info] — Personalizar Vix
⚡ .spotify [info] — Personalizar Spotify
⚡ .canva [info] — Personalizar Canva
⚡ .crunchyroll [info] — Personalizar Crunchyroll
⚡ .diamantes [info] — Personalizar diamantes
⚡ .ficha [info] — Personalizar ficha
⚡ .maxeo [info] — Personalizar maxeos
⚡ .códigos [info] — Personalizar códigos
⚡ .iptv [info] — Personalizar IPTV
⚡ .sorteo [descripción] — Abrir sorteo
⚡ .ganador sorteo — Elegir ganador al azar
⚡ .ayuda 2 — Ver cómo funciona cada comando de administradores`;

// Ayuda de clientes (.ayuda 1): explica para qué sirve cada comando y
// cómo enviarlo.
const CLIENT_AYUDA_TEXT = `ℹ️ *AYUDA — COMANDOS PARA CLIENTES*

*¿CÓMO VEO EL MÉTODO DE PAGO?*
Envía .pago en el grupo y te muestra los datos para pagar.

*¿CÓMO VEO LOS COMBOS?*
Envía .combos en el grupo y te muestra los combos disponibles. También hay .combos2, .combos3, .combos4 y .combos5.

*¿CÓMO VEO EL STOCK?*
Envía .stock en el grupo y te muestra las plataformas disponibles y sus precios.

*¿CÓMO VEO LOS DOCUMENTOS?*
Envía .documentos en el grupo y te muestra la lista de precios de los trámites y documentos.

*¿CÓMO VEO LA INFO DE UNA PLATAFORMA?*
Envía el comando de la plataforma, por ejemplo .netflix, .disney, .spotify o .youtube, y te muestra su información y precios.

*¿CÓMO PARTICIPO EN UN SORTEO?*
Envía .entrar sorteo en el grupo para anotarte en el sorteo activo.

*¿CÓMO VEO LA INFO DEL BOT?*
Envía .bot en el grupo.

*¿CÓMO VEO EL MENÚ?*
Envía .menu en el grupo. Envía .1 para ver solo los comandos de clientes y .2 para ver los de administradores (solo administradores).`;

// Ayuda de administradores (.ayuda 2): explica para qué sirve cada
// comando y cómo enviarlo. Solo administradores.
const ADMIN_AYUDA_TEXT = `ℹ️ *AYUDA — COMANDOS PARA ADMINISTRADORES*

*¿CÓMO ABRO O CIERRO EL GRUPO?*
Envía .abrir para abrir el grupo ahora, o .abrir en 10h para abrirlo al cumplir el tiempo. Envía .cerrar para cerrarlo ahora, o .cerrar en 1h para cerrarlo al cumplir el tiempo.

*¿CÓMO ELIMINO A UN USUARIO?*
Envía .kick respondiendo al mensaje del usuario, o menciona al usuario.

*¿CÓMO MANDO UN AVISO A TODOS?*
Envía .n y tu mensaje, por ejemplo .n Recuerden pagar su renta.

*¿CÓMO PERSONALIZO LA BIENVENIDA Y LA DESPEDIDA?*
Envía .bienvenida on para activarlas o .bienvenida off para apagarlas. Envía .bienvenida y tu texto para personalizar el mensaje de bienvenida. Usa {usuario} para el nombre y {grupo} para el nombre del grupo. Igual con .despedida y .expulsado.

*¿CÓMO PRENDO O APAGO EL ANTILINK?*
Envía .antilink on para prenderlo o .antilink off para apagarlo.

*¿CÓMO PRENDO O APAGO EL COMANDO .KICK O .N?*
Envía .kick on o .kick off. Envía .n on o .n off.

*¿CÓMO PONGO EL MÉTODO DE PAGO, LOS COMBOS, EL STOCK Y LOS PRECIOS?*
Envía el comando con la información, por ejemplo .pago y tus datos, .combos HBO + Prime $90, .stock y tu lista, .netflix Perfil 65. Para ver lo que ya pusiste, envía el comando solo, sin nada.

*¿CÓMO ABRO UN SORTEO?*
Envía .sorteo y la descripción. Para elegir al ganador envía .ganador sorteo.`;

function formatTemplate(template, { userNumber, groupName }) {
  return template
    .replace(/\{usuario\}/gi, userNumber)
    .replace(/\{grupo\}/gi, groupName);
}

function extractText(msg) {
  const m = msg.message;
  if (!m) return '';
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    ''
  ).trim();
}

function extractTargetUser(msg) {
  const ctx = msg.message?.extendedTextMessage?.contextInfo;
  if (ctx?.mentionedJid?.length) return ctx.mentionedJid[0];
  if (ctx?.participant) return ctx.participant;
  return null;
}

async function isGroupAdmin(sock, groupJid, senderJid) {
  const metadata = await sock.groupMetadata(groupJid);
  const participant = metadata.participants.find((p) => p.id === senderJid);
  return participant?.admin === 'admin' || participant?.admin === 'superadmin';
}

export async function joinGroupByInvite(sock, inviteLink) {
  const match = String(inviteLink || '').match(/chat\.whatsapp\.com\/([A-Za-z0-9]+)/);
  if (!match) {
    throw new Error('Enlace de invitación de WhatsApp inválido.');
  }
  return await sock.groupAcceptInvite(match[1]);
}

// v13 (2026-11-29): nombre real de un grupo desde WhatsApp. El enlace de
// invitación NO trae el nombre escrito; el bot lo saca del grupo con
// groupMetadata (subject). Devuelve el nombre limpio o '' si no se puede
// obtener (sin socket, error, o timeout de 10 s). Nunca tumba al llamador:
// cualquier fallo es solo un nombre vacío, no un error.
async function fetchGroupName(sock, groupJid) {
  if (!sock || !groupJid) return '';
  try {
    const metadata = await Promise.race([
      sock.groupMetadata(groupJid),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout groupMetadata')), 10000))
    ]);
    return groupNameFromMetadata(metadata);
  } catch (_) {
    return '';
  }
}

// v13: rellena el nombre de cada grupo registrado que aún no lo tiene
// guardado (los ya rentados), pidiéndolo a WhatsApp y guardándolo con
// setGroupName. Solo rellena los que faltan; nunca cambia un nombre ya
// guardado. Se corre al conectar (una sola vez por arranque) y no toca
// nada más: ni comandos, ni menús, ni temporizadores, ni el privado.
async function backfillGroupNames(sock) {
  let groups = [];
  try {
    groups = await listGroups();
  } catch (_) {
    return;
  }
  for (const g of groups) {
    if (g.groupName) continue;
    const name = await fetchGroupName(sock, g.groupJid);
    if (!name) continue;
    try {
      await setGroupName(g.groupJid, name);
    } catch (_) {}
  }
}

function startAdminPanelServer() {
  const server = http.createServer(async (req, res) => {
    const urlPath = (req.url || '/').split('?')[0];

    if (req.method === 'GET' && (urlPath === '/' || urlPath === '/panel')) {
      const panelPath = path.resolve('./panel.html');
      if (!fs.existsSync(panelPath)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('panel.html no encontrado');
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(panelPath, 'utf-8'));
    }

    // GET /health (v14.10, igual que la Tienda): estado de la conexión de
    // Baileys y última actividad. El panel sigue vivo aunque Baileys
    // caiga, así que el monitor de URL no sirve para saber si el bot
    // está caído: esto sí, porque el latido solo se escribe mientras
    // Baileys está conectado y procesando mensajes.
    if (req.method === 'GET' && urlPath === '/health') {
      let dbHeartbeat = null;
      try { dbHeartbeat = await getHeartbeat(); } catch (_) {}
      const status = buildHealthStatus({
        connected: baileysConnected,
        lastConnectedAt,
        lastMessageAt,
        now: Date.now()
      });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ...status, dbHeartbeat }));
    }

    if (req.method === 'GET' && urlPath === '/api/groups') {
      const groups = await listGroups();
      // v13: el panel muestra el nombre del grupo junto a su ID. Si algún
      // grupo registrado aún no tiene el nombre guardado (los ya rentados),
      // se lo pide a WhatsApp aquí mismo y lo guarda, para que la lista
      // ya lo traiga. Mejor esfuerzo: si el bot no está conectado o falla,
      // el grupo sale sin nombre y se intenta de nuevo la próxima vez.
      if (activeSocket) {
        await Promise.all(groups.map(async (g) => {
          if (g.groupName) return;
          try {
            const name = await fetchGroupName(activeSocket, g.groupJid);
            if (!name) return;
            await setGroupName(g.groupJid, name);
            g.groupName = name;
          } catch (_) {}
        }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ groups }));
    }

    if (req.method === 'POST' && urlPath === '/api/groups/join') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', async () => {
        try {
          if (!activeSocket) {
            res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
            return res.end(JSON.stringify({ error: 'El bot aún no está conectado a WhatsApp.' }));
          }
          const { inviteLink, clientLabel, ownerNumber, ownerName, botName } = JSON.parse(body || '{}');
          const groupJid = await joinGroupByInvite(activeSocket, inviteLink);
          const cfg = await authorizeGroupFromPanel(groupJid, { inviteLink, clientLabel });
          // v13: el grupo nuevo queda con su nombre real desde WhatsApp
          // (groupMetadata.subject), para que el panel lo muestre junto
          // al ID desde el primer momento. Mejor esfuerzo: si no se puede
          // sacar el nombre ahora, el panel lo rellena al cargar o al
          // conectar (backfill), sin afectar la unión ni la autorización.
          try {
            const groupName = await fetchGroupName(activeSocket, groupJid);
            if (groupName) {
              await setGroupName(groupJid, groupName);
              cfg.groupName = groupName;
            }
          } catch (_) {}
          // Si el admin registró su número, queda como rentero del asistente
          // privado de este grupo (independiente por rentero).
          let owner = null;
          if (ownerNumber) {
            owner = await upsertOwner({ ownerNumber, ownerName: ownerName || clientLabel || '', groupJid, botName: botName || '' });
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          return res.end(JSON.stringify({ ok: true, groupJid, group: cfg, owner }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          return res.end(JSON.stringify({ error: err.message || 'Error al unir el bot al grupo.' }));
        }
      });
      return;
    }

    const authMatch = urlPath.match(/^\/api\/groups\/([^/]+)\/auth$/);
    if (req.method === 'POST' && authMatch) {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', async () => {
        const groupJid = decodeURIComponent(authMatch[1]);
        const { authorized } = JSON.parse(body || '{}');
        const updated = await setGroupAuthorized(groupJid, authorized);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ ok: true, group: updated }));
      });
      return;
    }

    // Pausar/reactivar un grupo: el bot queda en silencio pero NO se
    // desconecta; al reactivar vuelve sin volver a vincular.
    const pauseMatch = urlPath.match(/^\/api\/groups\/([^/]+)\/pause$/);
    if (req.method === 'POST' && pauseMatch) {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', async () => {
        const groupJid = decodeURIComponent(pauseMatch[1]);
        const { paused } = JSON.parse(body || '{}');
        const updated = await setGroupPaused(groupJid, paused);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ ok: true, group: updated }));
      });
      return;
    }

    // Desconectar definitivamente: el bot sale del grupo y libera el lugar
    // para otro grupo/cliente nuevo.
    // Cascada (v3, Rtj 2026-11-27 16:59): al desconectar el grupo también se
    // desconecta el bot privado de ese rentero (se apaga el panel, el
    // asistente y la pausa). Rtj puede volver a ingresar el número solo en
    // el sub-menú de chat privado y prenderlo: entonces funciona SOLO en el
    // chat privado y ya no en el grupo. La desconexión es en un solo
    // sentido: desconectar el privado NO desconecta el grupo.
    const discMatch = urlPath.match(/^\/api\/groups\/([^/]+)\/disconnect$/);
    if (req.method === 'POST' && discMatch) {
      const groupJid = decodeURIComponent(discMatch[1]);
      try {
        if (activeSocket) {
          await activeSocket.groupParticipantsUpdate(groupJid, [activeSocket.user.id], 'remove');
        }
      } catch (err) {
        console.error('Error al salir del grupo:', err?.message || err);
      }
      const updated = await disconnectGroup(groupJid);
      const linkedOwners = (await listOwners()).filter((o) => o.groupJid === groupJid);
      const disconnectedOwners = [];
      for (const linked of linkedOwners) {
        await setOwnerActive(linked.ownerNumber, false);
        await setOwnerPaused(linked.ownerNumber, false);
        await setOwnerPanelActive(linked.ownerNumber, false);
        disconnectedOwners.push(linked.ownerNumber);
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: true, group: updated, disconnectedOwners }));
    }

    // ---- Asistente privado (renteros) ----

    if (req.method === 'GET' && urlPath === '/api/owners') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ owners: await listOwners() }));
    }

    // Enlaces LID -> número aprendidos (v12): el bot resuelve el LID de un
    // rentero al número registrado en el panel y guarda el enlace para la
    // próxima vez. Solo lectura, para ver en el panel qué LIDs ya quedaron
    // vinculados a qué número.
    if (req.method === 'GET' && urlPath === '/api/lid-links') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ links: await listLidLinks() }));
    }

    // Código de vinculación actual (v12.1, 28 nov 2026): el bot lo pide al
    // arrancar sin sesión y lo guarda en memoria. Solo lectura; sirve para
    // que Nena lo lea y se lo pase a Rtj sin entrar a los logs de Render.
    // Cuando el bot se vincula (creds.update) el código deja de valer.
    if (req.method === 'GET' && urlPath === '/api/pairing-code') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ code: lastPairingCode, phone: PHONE_NUMBER }));
    }

    // Establecer sesión Signal con un LID conocido (v13.1, 29 nov 2026):
    // cuando se borra la sesión de un rentero (RESET_SIGNAL_LID), el bot
    // debe mandarle un mensaje PRIMERO para que el rentero vuelva a
    // cifrar con la sesión nueva; si no, sus mensajes llegan sin
    // contenido y el bot los ignora en silencio. Solo manda un saludo
    // fijo y solo a un LID que ya está enlazado en privado_lid_links
    // (rentero registrado), nunca a un número arbitrario.
    // v13.2 (29 nov 2026): el saludo de v13.1 se mandó (ok:true) pero el
    // Business NO lo recibió: el bot lo cifró con la sesión rota que
    // tenía guardada, la que se va cerrando y recreando con cada mensaje
    // que llega ("Closing open session in favor of incoming prekey
    // bundle"). Por eso ahora se borra PRIMERO la sesión de ese LID (y
    // la de su número, por si Baileys la guarda bajo el teléfono) y
    // luego se manda el saludo: sin sesión guardada Baileys pide las
    // prekeys actuales del servidor y el saludo sale como mensaje prekey
    // nuevo, que el Business sí puede abrir. Además el envío ahora queda
    // registrado en los logs (v13.1 no dejaba rastro).
    if (req.method === 'POST' && urlPath === '/api/session-ping') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', async () => {
        try {
          const { lid } = JSON.parse(body || '{}');
          const digits = String(lid || '').replace(/\D/g, '');
          if (!digits) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            return res.end(JSON.stringify({ error: 'Falta el LID' }));
          }
          const link = await getLidLink(digits);
          if (!link) {
            res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
            return res.end(JSON.stringify({ error: 'Ese LID no está enlazado a ningún rentero' }));
          }
          if (!activeSocket) {
            res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
            return res.end(JSON.stringify({ error: 'El bot no está conectado' }));
          }
          // v13.2: borrar la sesión rota ANTES de mandar el saludo, para
          // que salga como mensaje prekey nuevo y el rentero lo pueda abrir.
          const deletedLid = await resetSignalSession(digits);
          const deletedPhone = link.phone ? await resetSignalSession(link.phone) : 0;
          console.log('📤 session-ping: sesiones borradas antes del saludo | LID', digits, ':', deletedLid, '| teléfono', link.phone || '-', ':', deletedPhone);
          const sent = await activeSocket.sendMessage(`${digits}@lid`, { text: 'Hola, soy tu asistente. Ya estoy conectado y listo.' });
          console.log('📤 session-ping: saludo enviado a LID', digits, '| id:', sent?.key?.id || 'sin id');
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          return res.end(JSON.stringify({ ok: true, sentTo: digits, sessionsDeleted: { lid: deletedLid, phone: deletedPhone } }));
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
          return res.end(JSON.stringify({ error: err?.message || String(err) }));
        }
      });
      return;
    }

    // Registro del asistente privado: el admin pone su nombre y su número
    // de teléfono (con el que se registró) y el enlace del grupo.
    // panelActive (opcional, del checkbox "Activar ahora desde el panel"):
    // si viene true, el bot privado queda prendido desde el panel; si no
    // viene, queda apagado hasta que Rtj lo prenda en el sub-panel.
    if (req.method === 'POST' && urlPath === '/api/owners/register') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', async () => {
        try {
          const { ownerNumber, ownerName, groupJid, botName, panelActive } = JSON.parse(body || '{}');
          const owner = await upsertOwner({ ownerNumber, ownerName, groupJid, botName, panelActive });
          if (!owner) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            return res.end(JSON.stringify({ error: 'Número de teléfono inválido.' }));
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          return res.end(JSON.stringify({ ok: true, owner }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          return res.end(JSON.stringify({ error: err.message || 'Error al registrar el asistente privado.' }));
        }
      });
      return;
    }

    // Interruptor maestro del panel (v3): Prender/Apagar el bot privado de
    // un rentero desde el sub-panel. El panel manda: sin panelActive, el
    // comando .activar no funciona en el chat (puerta de pago).
    const ownerPanelMatch = urlPath.match(/^\/api\/owners\/([^/]+)\/panel$/);
    if (req.method === 'POST' && ownerPanelMatch) {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', async () => {
        const ownerNumber = decodeURIComponent(ownerPanelMatch[1]);
        const { panelActive } = JSON.parse(body || '{}');
        const updated = await setOwnerPanelActive(ownerNumber, panelActive);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ ok: true, owner: updated }));
      });
      return;
    }

    // Pausar/reactivar el asistente privado de un rentero (silencio, sin
    // desconectar; sirve si el cliente paga hasta una semana después).
    const ownerPauseMatch = urlPath.match(/^\/api\/owners\/([^/]+)\/pause$/);
    if (req.method === 'POST' && ownerPauseMatch) {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', async () => {
        const ownerNumber = decodeURIComponent(ownerPauseMatch[1]);
        const { paused } = JSON.parse(body || '{}');
        const updated = await setOwnerPaused(ownerNumber, paused);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ ok: true, owner: updated }));
      });
      return;
    }

    // Desconectar definitivamente el asistente privado de un rentero.
    // Apaga también el interruptor maestro del panel (v3): para volver a
    // usarlo hay que registrarlo de nuevo y prenderlo en el sub-panel.
    // Desconectar el privado NO desconecta el grupo (la cascada es solo
    // grupo -> privado).
    const ownerDiscMatch = urlPath.match(/^\/api\/owners\/([^/]+)\/disconnect$/);
    if (req.method === 'POST' && ownerDiscMatch) {
      const ownerNumber = decodeURIComponent(ownerDiscMatch[1]);
      await setOwnerActive(ownerNumber, false);
      await setOwnerPaused(ownerNumber, false);
      await setOwnerPanelActive(ownerNumber, false);
      const updated = await getOwner(ownerNumber);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: true, owner: updated }));
    }

    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Ruta no encontrada' }));
  });

  server.listen(PANEL_PORT, () => {
    console.log(`🌐 Panel Streaming Bot disponible en: http://localhost:${PANEL_PORT}/panel`);
  });
}

// ---- Asistente privado ----
// El mismo bot, en el mismo número, también contesta en chats privados.
// Todo es independiente POR RENTERO (número de teléfono registrado en el
// panel): cada admin tiene su propio catálogo, sus clientes, sus
// conversaciones y su base de conocimiento. Nada se cruza entre renteros.
// El encendido/apagado en el chat es SOLO por comando de texto (.activar,
// .apagar, .on, .off); no hay botones dentro de WhatsApp.

// Intentar resolver el número de teléfono real de un LID. La cadena vive
// en resolveLidPhone (privado-logica.js): 0) enlace ya guardado en la base
// (v12, genérico para cualquier rentero), 1) mapa interno de Baileys,
// 2) grupos de los renteros, 3) grupo donde está el LID + groupMetadata
// fresco. Sin esto el bot no reconoce al dueño cuando escribe en privado,
// porque remoteJidAlt viene vacío. Cuando se resuelve, el enlace queda
// guardado para la próxima vez.
const lidPhoneCache = new Map();
async function phoneForLid(sock, lidJid) {
  const lid = String(lidJid || '').split('@')[0];
  if (!lid) return null;
  if (lidPhoneCache.has(lid)) return lidPhoneCache.get(lid);
  const phone = await resolveLidPhone(sock, lidJid, { getLidLink, saveLidLink, listOwners });
  if (phone) lidPhoneCache.set(lid, phone);
  return phone;
}

// Busca de qué rentero es un cliente revisando los grupos registrados de
// cada rentero. Solo se llama cuando el cliente no tiene conversación previa.
async function findOwnerByGroupMembership(sock, clientNumber) {
  const owners = await listOwners();
  for (const owner of owners) {
    if (!owner.active || owner.paused || !owner.groupJid) continue;
    try {
      const metadata = await sock.groupMetadata(owner.groupJid);
      const found = metadata.participants.find((p) => {
        const pid = String(p.id || '').split('@')[0].replace(/\D/g, '');
        const ppn = String(p.phoneNumber || '').replace(/\D/g, '');
        return pid === clientNumber || (ppn && ppn === clientNumber);
      });
      if (found) return owner;
    } catch (_) {}
  }
  return null;
}

// Un CLIENTE manda .activar en su chat privado: pide prender el bot solo
// en SU chat (v3, Rtj 2026-11-27 16:59). El panel manda: si el rentero no
// está activado en el panel, no se prende nada (puerta de pago). Si el
// panel está prendido pero el asistente está apagado o en pausa, tampoco.
// Solo cuando todo está prendido, el chat se activa y el bot empieza a
// responderle a ese cliente.
async function handleClientActivation(sock, msg, clientNumber) {
  const chatJid = msg.key.remoteJid;
  const allConvs = await listAllConversations();
  // Para .activar, el dueño por defecto es el primer rentero con el panel
  // prendido (no el primer activo global): el cliente está pidiendo que lo
  // activen, así que se busca entre los que el panel ya activó.
  const panelOwners = (await listOwners()).filter((o) => o.panelActive && !o.paused);
  const defaultPanelOwner = panelOwners.length ? panelOwners[0] : null;
  const groupOwner = await findOwnerByGroupMembership(sock, clientNumber);
  const routed = resolveOwnerForClient({
    clientNumber,
    conversations: allConvs,
    groupMemberships: groupOwner ? [{ ownerNumber: groupOwner.ownerNumber, members: [clientNumber] }] : [],
    defaultOwner: defaultPanelOwner ? defaultPanelOwner.ownerNumber : null
  });
  // Regla de Rtj (2026-11-28 09:35): cuando el bot está apagado NO debe
  // contestarle nada a los clientes, solo a él. Por eso estos casos se
  // quedan en silencio (return sin mensaje) en vez de avisarle al cliente
  // que el asistente está apagado, en pausa o sin panel.
  if (!routed.ownerNumber) {
    return;
  }
  const owner = await getOwner(routed.ownerNumber);
  if (!owner || !owner.panelActive) {
    return;
  }
  if (owner.paused) {
    return;
  }
  if (!owner.active) {
    return;
  }
  await setChatEnabled(owner.ownerNumber, clientNumber, true);
  await sock.sendMessage(chatJid, { text: buildClientActivatedReply() });
}

// Apagado/encendido desde el PROPIO NÚMERO DEL BOT (v13.6, Rtj
// 2026-11-29 12:50): Rtj atiende a un cliente en un chat del 9931813099
// y el bot le contesta al cliente en ese mismo chat. Rtj manda .apagar
// (o .off) en ese chat y el bot deja de contestarle a ese cliente para
// que Rtj lo atienda él; con .activar (o .on) vuelve a contestar.
// Solo se atienden estos comandos de encendido/apagado; cualquier otro
// mensaje del propio número se sigue ignorando (el bot no debe
// contestarse a sí mismo ni tomar las palabras de Rtj como si fueran del
// cliente). Sin número, el objetivo es el cliente del chat donde se
// manda el comando (NO el asistente completo: ese se apaga con .apagar
// desde el Business, como siempre). Prender un chat exige el panel, como
// en .activar <número>; apagarlo no.
// JID del auto-chat (el propio número del bot): el único canal privado
// con Rtj. Las confirmaciones de .activar/.apagar van aquí, NUNCA al
// chat del cliente (v14.4).
function selfChatJid(sock) {
  const id = sock?.user?.id;
  if (id) return String(id);
  return PHONE_NUMBER + '@s.whatsapp.net';
}

async function handleSelfToggle(sock, msg) {
  const chatJid = msg.key.remoteJid;
  if (chatJid.endsWith('@g.us')) return;
  if (!chatJid.endsWith('@s.whatsapp.net') && !chatJid.endsWith('@lid')) return;
  const body = extractText(msg);
  if (!body) return;
  let clientNumber = phoneFromJid(chatJid, msg.key.remoteJidAlt);
  if (chatJid.endsWith('@lid')) {
    const pn = await phoneForLid(sock, chatJid);
    if (pn) clientNumber = pn;
  }
  const toggle = resolveSelfToggleCommand(body, clientNumber);
  if (!toggle) return;
  // El cliente de este chat lo atiende el rentero que le toca (misma
  // regla que en handlePrivateMessage: conversación previa, grupo o
  // rentero por defecto). Si nadie lo atiende, no hay nada que apagar.
  const allConvs = await listAllConversations();
  const defaultOwner = await getDefaultOwner();
  const groupOwner = await findOwnerByGroupMembership(sock, clientNumber);
  const routed = resolveOwnerForClient({
    clientNumber,
    conversations: allConvs,
    groupMemberships: groupOwner ? [{ ownerNumber: groupOwner.ownerNumber, members: [clientNumber] }] : [],
    defaultOwner: defaultOwner ? defaultOwner.ownerNumber : null
  });
  if (!routed.ownerNumber) return;
  const owner = await getOwner(routed.ownerNumber);
  if (!owner) return;
  const target = toggle.target;
  // v14.4 (Rtj 2026-11-30 14:02): la confirmación NUNCA va al chat del
  // cliente. Rtj mandó .apagar en el chat de Karen y el bot le contestó
  // ahí: Karen vio "El bot ya no contestará..." 5-6 veces (el upsert no
  // deduplica re-entregas del mismo comando). Apagado = silencio total
  // con el cliente; la confirmación va solo a Rtj en su auto-chat, y
  // solo si el estado realmente cambia (una re-entrega es no-op).
  const conv = await getConversation(owner.ownerNumber, target);
  if (!toggleChangesState(conv, toggle.action)) return;
  const adminJid = selfChatJid(sock);
  if (toggle.action === 'off') {
    await setChatEnabled(owner.ownerNumber, target, false);
    await sock.sendMessage(adminJid, { text: buildSelfToggleConfirmText('off', target, clientNumber) });
    return;
  }
  if (!owner.panelActive) {
    await sock.sendMessage(adminJid, { text: '⛔ Tu asistente privado no está activado desde el panel. Actívalo en el panel (sub-menú Bots de chat privado) para que .activar funcione.' });
    return;
  }
  await setChatEnabled(owner.ownerNumber, target, true);
  await sock.sendMessage(adminJid, { text: buildSelfToggleConfirmText('on', target, clientNumber) });
}

// .guardar CITANDO un mensaje (v13.7, Rtj 2026-11-29 13:12): Rtj cita
// SU respuesta en el chat del cliente y manda .guardar; el bot guarda
// el par pregunta-respuesta en lo aprendido para responder como él,
// con su tono humano y amable y los precios correctos. Como el
// .recargar de la Tienda (que cita el mensaje del cliente).
// Solo en el chat del cliente desde el propio número.
async function handleSelfGuardar(sock, msg, clientNumber) {
  const chatJid = msg.key.remoteJid;
  const quoted = getQuotedMessage(msg);
  if (!quoted || !quoted.text) {
    await sock.sendMessage(chatJid, { text: '⚠️ Para enseñarme una respuesta, mantén presionado tu mensaje con la respuesta, dale Responder y envía *.guardar*. O usa *.guardar <número>* para guardar toda la conversación.' });
    return;
  }
  // El cliente de este chat lo atiende el rentero que le toca (misma
  // regla que en handlePrivateMessage).
  const allConvs = await listAllConversations();
  const defaultOwner = await getDefaultOwner();
  const groupOwner = await findOwnerByGroupMembership(sock, clientNumber);
  const routed = resolveOwnerForClient({
    clientNumber,
    conversations: allConvs,
    groupMemberships: groupOwner ? [{ ownerNumber: groupOwner.ownerNumber, members: [clientNumber] }] : [],
    defaultOwner: defaultOwner ? defaultOwner.ownerNumber : null
  });
  if (!routed.ownerNumber) return;
  const conv = await getConversation(routed.ownerNumber, clientNumber);
  // ¿El mensaje citado es del cliente (una pregunta) o de Rtj/del bot
  // (una respuesta)? El participante puede venir como LID: resolverlo.
  let quotedDigits = String(quoted.participantJid || '').split('@')[0].replace(/\D/g, '');
  if (quoted.participantJid && String(quoted.participantJid).endsWith('@lid')) {
    const pn = await phoneForLid(sock, quoted.participantJid);
    if (pn) quotedDigits = String(pn).replace(/\D/g, '');
  }
  const clientDigits = String(clientNumber).replace(/\D/g, '');
  const quotedFromClient = Boolean(quotedDigits) && numberCandidates(quotedDigits).includes(clientDigits);
  // v14.7: cita anidada (a qué respondía el mensaje citado). Si Rtj cita
  // su respuesta o la copia del bot y la conversación no trae la pregunta,
  // la cita anidada es la pregunta del cliente. Se resuelve igual que la
  // cita (el participante puede venir como LID).
  const parent = getQuotedParentMessage(msg);
  let parentFromClient = false;
  if (parent && parent.participantJid) {
    let parentDigits = String(parent.participantJid).split('@')[0].replace(/\D/g, '');
    if (String(parent.participantJid).endsWith('@lid')) {
      const pn = await phoneForLid(sock, parent.participantJid);
      if (pn) parentDigits = String(pn).replace(/\D/g, '');
    }
    parentFromClient = Boolean(parentDigits) && numberCandidates(parentDigits).includes(clientDigits);
  }
  let pair = extractQAPairFromQuote({ quotedText: quoted.text, quotedFromClient, transcript: conv?.transcript || [], quotedParentText: parent?.text || '', quotedParentFromClient: parentFromClient });
  if (!pair || !pair.question || !pair.answer) {
    // Respaldo (v14.7): la conversación de este cliente puede vivir bajo
    // otro rentero (el número es dueño y cliente a la vez). Buscarla en
    // todas las conversaciones y probar con su transcript.
    for (const c of allConvs) {
      if (!c || !Array.isArray(c.transcript) || c === conv) continue;
      const cDigits = String(c.clientNumber || '').replace(/\D/g, '');
      if (!cDigits || !numberCandidates(cDigits).includes(clientDigits)) continue;
      const p2 = extractQAPairFromQuote({ quotedText: quoted.text, quotedFromClient, transcript: c.transcript, quotedParentText: parent?.text || '', quotedParentFromClient: parentFromClient });
      if (p2 && p2.question && p2.answer) { pair = p2; break; }
    }
  }
  if (!pair || !pair.question || !pair.answer) {
    await sock.sendMessage(chatJid, { text: '⚠️ No encontré la pregunta y la respuesta para guardar. Cita TU respuesta con *.guardar* (la que le mandaste al cliente) y la guardo con su pregunta.' });
    return;
  }
  const entry = await addKnowledge(routed.ownerNumber, pair.question, pair.answer);
  await sock.sendMessage(chatJid, {
    text: entry
      ? `✅ Guardado. Ya respondo así cuando me pregunten eso:\n"${pair.question}"\n→ "${pair.answer}"`
      : '⚠️ No se pudo guardar esa respuesta.'
  });
}

// .guardar CITANDO en el auto-chat (v14.2, Rtj 2026-11-30): Rtj cita SU
// mensaje con precios o saludos en su chat privado y manda .guardar para
// que el bot lo aprenda. En el auto-chat no hay conversación de cliente
// que guardar por número (el caso 'guardar' de
// handlePrivateAdminCommand exige <número> y nunca mira la cita), así
// que el texto citado se guarda como dato suelto con
// buildSelfChatKnowledgeEntries: una entrada por plataforma mencionada
// ("¿cuánto cuesta X?" -> el texto citado) o el propio texto si no
// menciona ninguna. Lo usa handleSelfMessage antes de caer al comando
// normal.
async function handleSelfGuardarQuote(sock, msg, ownerNumber, quotedText) {
  const chatJid = msg.key.remoteJid;
  const entries = buildSelfChatKnowledgeEntries(quotedText);
  if (!entries.length) {
    await sock.sendMessage(chatJid, { text: '⚠️ No encontré texto para guardar en ese mensaje citado.' });
    return;
  }
  let saved = 0;
  for (const e of entries) {
    const entry = await addKnowledge(ownerNumber, e.question, e.answer);
    if (entry) saved++;
  }
  await sock.sendMessage(chatJid, {
    text: saved
      ? `✅ Guardado. Ya respondo así cuando me pregunten eso:\n"${entries[0].question}"\n→ "${entries[0].answer}"`
      : '⚠️ No se pudo guardar esa respuesta.'
  });
}

// Comandos del dueño desde su PROPIO NÚMERO (v13.6+v13.7): Rtj atiende
// a un cliente en un chat del 9931813099 y el bot le contesta ahí. Desde
// ese número, el bot sí atiende comandos del dueño, aunque el resto de
// los mensajes del propio número se sigue ignorando (el bot no debe
// contestarse a sí mismo ni tomar las palabras de Rtj como si fueran
// del cliente).
// - En el chat CONSIGO MISMO (el auto-chat con el 9931813099): TODOS los
//   comandos de admin (.stock, .pago, .guardar, .ver, .conversaciones,
//   .url...) operan sobre el dueño por defecto (el Business), que es el
//   asistente que ven los clientes. Así Rtj ya no depende del Business.
// - En el chat de un CLIENTE: solo .apagar/.activar (v13.6, para que el
//   bot deje de contestarle y Rtj lo atienda) y .guardar citando un
//   mensaje (v13.7, para enseñarle al bot cómo responde Rtj).
// En grupos no se atiende nada del propio número (la lógica de grupos
// queda TAL CUAL, como pidió Rtj).
// El enrutado (qué acción toca) vive en resolveSelfMessageAction
// (privado-logica.js, Rtj 2026-12-01) para poder probarlo sin Baileys:
// solo chat privado y solo comandos con punto, para no crear bucles.
async function handleSelfMessage(sock, msg) {
  const chatJid = msg.key.remoteJid;
  if (chatJid.endsWith('@g.us')) return;
  if (!chatJid.endsWith('@s.whatsapp.net') && !chatJid.endsWith('@lid')) return;
  const body = extractText(msg);
  if (!body) return;
  const botDigits = String(PHONE_NUMBER).replace(/\D/g, '');
  let clientNumber = phoneFromJid(chatJid, msg.key.remoteJidAlt);
  if (chatJid.endsWith('@lid')) {
    const pn = await phoneForLid(sock, chatJid);
    if (pn) clientNumber = pn;
  }
  const clientDigits = String(clientNumber).replace(/\D/g, '');
  // Auto-chat: el remoteJid es la propia identidad del bot. Se compara
  // con sock.user (id/lid/jid) porque resolver el LID a número es frágil:
  // si el mapa LID no trae el LID propio, el auto-chat se confunde con un
  // chat de cliente y .url, .stock, etc. se pierden en silencio
  // (Rtj 2026-11-30). El respaldo por dígitos se mantiene.
  const isSelfChat = isSelfChatJid(chatJid, sock.user, PHONE_NUMBER) ||
    numberCandidates(clientDigits).includes(botDigits) ||
    numberCandidates(botDigits).includes(clientDigits);
  // Enrutado de mensajes del propio número (Rtj 2026-12-01): solo en
  // chat privado y solo comandos con punto (.pago, .stock, .guardar...),
  // para no crear bucles (las respuestas del bot nunca empiezan con
  // punto). En grupos no se atiende nada del propio número.
  const { action, parsed } = resolveSelfMessageAction({ isGroup: false, isSelfChat, body });
  if (action === 'ignore') return;
  if (action === 'test') {
    // En el auto-chat el bot NUNCA se queda callado: quien escribe es
    // Rtj, el admin, probando o configurando el bot. Las preguntas en
    // texto plano se contestan como a un cliente (para que Rtj vea lo
    // mismo que vería un cliente).
    await handleSelfChatTest(sock, msg, clientNumber);
    return;
  }
  if (action === 'toggle') {
    await handleSelfToggle(sock, msg);
    return;
  }
  if (action === 'guardar') {
    await handleSelfGuardar(sock, msg, clientNumber);
    return;
  }
  // action === 'admin': auto-chat. TODOS los comandos de admin van al
  // dueño por defecto (.stock, .pago, .guardar, .ver, .conversaciones,
  // .url...). Así Rtj ya no depende del Business.
  {
    // El dueño para los comandos: el dueño por defecto, o el primer
    // rentero si el asistente está apagado. getDefaultOwner exige
    // activo+panel, y .activar sirve justo para prenderlo: si se exige
    // que ya esté prendido, .activar nunca llega y queda en silencio
    // (el bot no contestaba .activar ni .url en el auto-chat).
    const def = await getDefaultOwner();
    const owner = def || (await listOwners())[0];
    if (!owner) {
      await sock.sendMessage(chatJid, { text: '⚠️ No hay ningún rentero registrado todavía. Regístralo en el panel para que el asistente privado funcione.' });
      return;
    }
    // v14.2: .guardar citando en el auto-chat. Rtj cita su propio
    // mensaje (precios, saludos) y manda .guardar para que el bot lo
    // aprenda. El caso 'guardar' de handlePrivateAdminCommand exige
    // <número> y nunca mira la cita, así que la cita se atiende
    // primero aquí. Sin cita, cae al comportamiento normal
    // (.guardar <número>).
    if (parsed.cmd === 'guardar') {
      const quoted = getQuotedMessage(msg);
      if (quoted && quoted.text) {
        await handleSelfGuardarQuote(sock, msg, owner.ownerNumber, quoted.text);
        return;
      }
    }
    await handlePrivateAdminCommand(sock, msg, owner.ownerNumber, parsed);
    return;
  }
}

// Pregunta en texto plano en el auto-chat (v14.1, Rtj 2026-11-30): Rtj
// prueba el bot como si fuera un cliente ("¿cuánto cuesta Netflix?").
// Antes el bot ignoraba estos mensajes (solo atendía comandos con '.')
// y Rtj no recibía respuesta. Ahora se contesta como a un cliente, con
// los mismos precios y combos, usando el catálogo del dueño por defecto.
// Si el asistente está apagado o sin panel, se le dice a Rtj por qué (no
// se queda callado): en el auto-chat quien escribe es el admin.
// Un comprobante de prueba no avisa al admin (es el propio Rtj probando).
async function handleSelfChatTest(sock, msg, clientNumber) {
  const chatJid = msg.key.remoteJid;
  const body = extractText(msg);
  if (!body) return;
  const def = await getDefaultOwner();
  const ownerRec = def || (await listOwners())[0];
  if (!ownerRec) {
    await sock.sendMessage(chatJid, { text: '⚠️ No hay ningún rentero registrado todavía. Regístralo en el panel para que el asistente privado funcione.' });
    return;
  }
  const owner = await getOwner(ownerRec.ownerNumber);
  const conv = (await getConversation(owner.ownerNumber, clientNumber)) || defaultConversation(owner.ownerNumber, clientNumber, msg.pushName || '');
  const gate = canPrivateBotReply({ owner, conv });
  if (!gate.ok) {
    const why = gate.reason === 'panel'
      ? '⛔ Tu asistente privado no está activado desde el panel. Actívalo en el panel (sub-menú Bots de chat privado) para que responda.'
      : gate.reason === 'off'
        ? '⏸️ Tu asistente privado está apagado. Mándame *.activar* para prenderlo.'
        : gate.reason === 'paused'
          ? '⏸️ Tu asistente está en pausa. Quítale la pausa en el panel para que responda.'
          : '⏸️ El bot está apagado en este chat. Mándame *.activar* para prenderlo.';
    await sock.sendMessage(chatJid, { text: why });
    return;
  }
  let catalog = await getCatalog(owner.ownerNumber);
  const kbEntries = await listKnowledge(owner.ownerNumber);
  await appendTranscript(owner.ownerNumber, clientNumber, 'client', body);
  // Precios en tiempo real (v14): igual que a un cliente.
  if (!detectAccess(body) && catalog.catalogUrl && (detectAskStock(body) || detectAskPlatform(body) || detectAskCombo(body))) {
    const fresh = await refreshCatalogFromUrl(fetch, catalog.catalogUrl, catalog);
    if (fresh) catalog = fresh;
  }
  const result = decideClientReply({ text: body, hasImage: false, conv, catalog, kbEntries, now: Date.now() });
  for (const reply of result.replies) {
    await sock.sendMessage(chatJid, { text: reply });
    await appendTranscript(owner.ownerNumber, clientNumber, 'bot', reply);
  }
  if (result.kbUsed && result.kbId != null) await bumpKnowledgeUse(owner.ownerNumber, result.kbId);
  await saveConversation(owner.ownerNumber, {
    ...conv,
    state: result.nextState,
    platforms: result.platforms,
    kind: result.kind,
    comboOffered: result.comboOffered,
    clientName: conv.clientName || msg.pushName || ''
  });
}

async function handlePrivateMessage(sock, msg) {
  const chatJid = msg.key.remoteJid;
  // El privado puede llegar como @lid (WhatsApp ya no siempre usa el
  // número): resolver el teléfono real con remoteJidAlt y, si no lo
  // trae, con el mapa LID de Baileys.
  let clientNumber = phoneFromJid(chatJid, msg.key.remoteJidAlt);
  if (chatJid.endsWith('@lid')) {
    const pn = await phoneForLid(sock, chatJid);
    if (pn) clientNumber = pn;
  }
  const body = extractText(msg);
  const hasImage = Boolean(msg.message?.imageMessage);
  if (!body && !hasImage) return;

  // El admin (rentero registrado) usa comandos de texto en privado.
  const ownerRec = await getOwner(clientNumber);
  const isOwner = Boolean(ownerRec);
  const parsed = body.startsWith('.') ? parseAdminCommand(body) : null;

  if (isOwner && parsed) {
    await handlePrivateAdminCommand(sock, msg, clientNumber, parsed);
    return;
  }

  // Un CLIENTE (no rentero) manda .activar en su chat: pide prender el bot
  // en SU chat. Solo funciona si Rtj ya activó ese rentero en el panel
  // (el panel manda, v3): si no, no se prende nada.
  if (!isOwner && parsed && parsed.cmd === 'activar') {
    await handleClientActivation(sock, msg, clientNumber);
    return;
  }

  if (!isOwner && parsed && ['apagar', 'ayuda'].includes(parsed.cmd)) {
    await sock.sendMessage(chatJid, {
      text: '⛔ Este comando es solo para el administrador del bot. Si eres cliente, escríbeme tu pregunta y te ayudo con mucho gusto. 😊'
    });
    return;
  }

  // ---- Flujo del cliente ----
  const allConvs = await listAllConversations();
  const defaultOwner = await getDefaultOwner();
  const groupOwner = await findOwnerByGroupMembership(sock, clientNumber);
  const routed = resolveOwnerForClient({
    clientNumber,
    conversations: allConvs,
    groupMemberships: groupOwner ? [{ ownerNumber: groupOwner.ownerNumber, members: [clientNumber] }] : [],
    defaultOwner: defaultOwner ? defaultOwner.ownerNumber : null
  });
  if (!routed.ownerNumber) {
    // Regla de Rtj (2026-11-28 09:35): sin rentero, el bot no le contesta
    // nada al cliente (silencio), solo responde cuando está activado.
    return;
  }
  const owner = await getOwner(routed.ownerNumber);
  const conv = (await getConversation(owner?.ownerNumber || routed.ownerNumber, clientNumber)) || defaultConversation(routed.ownerNumber, clientNumber, msg.pushName || '');
  // El panel manda (v3): sin panelActive, sin asistente prendido, en pausa
  // o con el chat apagado por el admin, el bot no responde (en silencio).
  const gate = canPrivateBotReply({ owner, conv });
  if (!gate.ok) return;

  let catalog = await getCatalog(owner.ownerNumber);
  const kbEntries = await listKnowledge(owner.ownerNumber);

  if (body) await appendTranscript(owner.ownerNumber, clientNumber, 'client', body);
  else if (hasImage) await appendTranscript(owner.ownerNumber, clientNumber, 'client', '[imagen]');

  // v14 (Rtj 2026-11-30 02:39): precios en tiempo real. Si el cliente
  // pregunta precios y el rentero guardó la URL de su catálogo con .url,
  // descargar el catálogo en vivo y usar los precios frescos SOLO para
  // esta respuesta (sin tocar lo guardado). Si la descarga o el parseo
  // fallan, usar el catálogo guardado en silencio. Solo se descarga en
  // preguntas de precios, nunca en cada mensaje; y nunca si el mensaje
  // es un acceso (credenciales).
  if (body && !detectAccess(body) && catalog.catalogUrl && (detectAskStock(body) || detectAskPlatform(body) || detectAskCombo(body))) {
    const fresh = await refreshCatalogFromUrl(fetch, catalog.catalogUrl, catalog);
    if (fresh) catalog = fresh;
  }

  const result = decideClientReply({ text: body, hasImage, conv, catalog, kbEntries, now: Date.now() });
  for (const reply of result.replies) {
    await sock.sendMessage(chatJid, { text: reply });
    await appendTranscript(owner.ownerNumber, clientNumber, 'bot', reply);
  }
  if (result.kbUsed && result.kbId != null) await bumpKnowledgeUse(owner.ownerNumber, result.kbId);
  if (result.notifyAdmin) {
    const notice = result.notifyAdmin.kind === 'receipt'
      ? buildAdminReceiptNotice(conv.clientName || '', clientNumber, result.platforms, result.kind)
      : `⚠️ Un cliente (${clientNumber}) quiere comprar ${result.platforms.map(platformLabel).join(', ') || 'una cuenta'} pero no tienes datos de pago configurados. Configúralos con *.pago [info]* en este chat.`;
    await sock.sendMessage(`${owner.ownerNumber}@s.whatsapp.net`, { text: notice });
  }
  await saveConversation(owner.ownerNumber, {
    ...conv,
    state: result.nextState,
    platforms: result.platforms,
    kind: result.kind,
    comboOffered: result.comboOffered,
    clientName: conv.clientName || msg.pushName || ''
  });
}

// Búsqueda tolerante de una conversación para el admin (v13.7): prueba
// el número como viene, con/sin 52 y 521 (Rtj escribe 9931633521 pero la
// base guarda 529931633521) y, si quien pregunta es el dueño por defecto
// (Rtj, que tiene varios números registrados), busca también bajo sus
// otros renteros. Un rentero normal solo ve lo suyo.
// Devuelve { conv, ownerNumber } o null.
async function findConversationForAdmin(ownerNumber, target) {
  const candidates = numberCandidates(target);
  for (const c of candidates) {
    const conv = await getConversation(ownerNumber, c);
    if (conv) return { conv, ownerNumber };
  }
  const def = await getDefaultOwner();
  const digits = (n) => String(n || '').replace(/\D/g, '');
  if (def && digits(ownerNumber) === digits(def.ownerNumber)) {
    const all = await listAllConversations();
    for (const conv of all) {
      if (conv && candidates.includes(digits(conv.clientNumber))) {
        return { conv, ownerNumber: conv.ownerNumber };
      }
    }
  }
  return null;
}

// Comandos del admin en privado: .activar/.apagar (.on/.off), .stock,
// .pago, .combos, .<plataforma>, .menu, .info y los de aprendizaje
// (.conversaciones, .ver, .borrar, .responder, .guardar, .saber, .olvidar).
async function handlePrivateAdminCommand(sock, msg, ownerNumber, parsed) {
  const chatJid = msg.key.remoteJid;
  const { cmd, arg, platformKey } = parsed;
  const owner = await getOwner(ownerNumber);

  // .activar / .apagar (v3, Rtj 2026-11-27 16:59):
  //  - Sin número: prender/apagar el asistente completo. El panel manda:
  //    sin panelActive, .activar NO funciona (puerta de pago).
  //  - Con número (.activar <número> / .apagar <número>): prender/apagar
  //    el bot SOLO en el chat de ese cliente (por ejemplo, si no va a
  //    comprar). Apagar un chat no necesita el panel; prenderlo sí.
  if (cmd === 'activar') {
    const target = String(arg || '').split(/\s+/)[0].replace(/\D/g, '');
    if (target) {
      if (!owner.panelActive) {
        await sock.sendMessage(chatJid, { text: '⛔ Tu asistente privado no está activado desde el panel. Actívalo en el panel (sub-menú Bots de chat privado) para que .activar funcione.' });
        return;
      }
      await setChatEnabled(ownerNumber, target, true);
      const warn = owner.active ? '' : '\n\n⚠️ Ojo: tu asistente está apagado en general. Mándame *.activar* (sin número) para prenderlo.';
      await sock.sendMessage(chatJid, { text: `✅ El bot vuelve a contestar en el chat de ${target}.${warn}` });
      return;
    }
    if (!owner.panelActive) {
      await sock.sendMessage(chatJid, { text: '⛔ Tu asistente privado no está activado desde el panel. Actívalo en el panel (sub-menú Bots de chat privado) para que .activar funcione.' });
      return;
    }
    await setOwnerActive(ownerNumber, true);
    await setOwnerPaused(ownerNumber, false);
    await sock.sendMessage(chatJid, { text: '✅ Tu asistente privado está *activo*. Ya puede atender a tus clientes en privado.' });
    return;
  }
  if (cmd === 'apagar') {
    const target = String(arg || '').split(/\s+/)[0].replace(/\D/g, '');
    if (target) {
      await setChatEnabled(ownerNumber, target, false);
      await sock.sendMessage(chatJid, { text: `⏸️ El bot ya no contestará en el chat de ${target} hasta que lo vuelvas a activar con *.activar ${target}*.` });
      return;
    }
    await setOwnerActive(ownerNumber, false);
    await sock.sendMessage(chatJid, { text: '⏸️ Tu asistente privado está *apagado*. No contestará en privado hasta que lo prendas con *.activar*.' });
    return;
  }
  // .resetsesion — comando OCULTO, solo para el admin: NO aparece en
  // ningún menú ni ayuda. Reinicia COMPLETO la sesión Signal del
  // auto-chat (v14.3, 2026-11-30): borra las sesiones del LID propio Y
  // del número, para que Baileys establezca una sesión nueva al siguiente
  // envío y el teléfono de Rtj pueda descifrar las respuestas. Es el
  // arreglo del "Esperando mensaje" que persistió tras v14.2: el bot SÍ
  // recibe los comandos (el .apagar apagó el bot en el chat de Karen),
  // pero sus respuestas no se descifran en el teléfono de Rtj porque la
  // sesión saliente está desincronizada y el reinicio anterior solo
  // borraba la forma LID. El bot recibe este comando aunque el auto-chat
  // muestre "Esperando mensaje", así que Rtj lo puede usar para
  // arreglarlo sin redesplegar. La confirmación se manda DESPUÉS del
  // reinicio, así que ya usa la sesión nueva y debería verse.
  if (cmd === 'resetsesion') {
    const ownLid = String(sock.user?.lid || '').split('@')[0].replace(/\D/g, '') || String(BOT_LID).split('@')[0].replace(/\D/g, '');
    let n = 0;
    try {
      n = await resetSignalSessionIdentity(ownLid, PHONE_NUMBER);
    } catch (err) {
      await sock.sendMessage(chatJid, { text: '⚠️ No pude reiniciar la sesión: ' + (err?.message || err) });
      return;
    }
    await sock.sendMessage(chatJid, { text: `🔐 Sesión del auto-chat reiniciada (${n} llave${n === 1 ? '' : 's'} borrada${n === 1 ? '' : 's'}). Mándame un mensaje para probar que ya te contesto.` });
    return;
  }
  if (cmd === 'menu') {
    await sock.sendMessage(chatJid, { text: PRIVATE_ADMIN_MENU });
    return;
  }
  // .ayuda — ayuda corta del admin (Rtj 2026-11-27 17:04): explica cómo
  // funciona cada comando (.stock, .combos, .guardar, .url, .activar,
  // .apagar) y cómo usarlo. Solo para el admin: el cliente nunca ve un
  // menú de comandos y .ayuda no se le muestra.
  if (cmd === 'ayuda') {
    await sock.sendMessage(chatJid, { text: PRIVATE_ADMIN_HELP });
    return;
  }
  if (cmd === 'info') {
    const catalog = await getCatalog(ownerNumber);
    const convs = await listConversations(ownerNumber);
    const kb = await listKnowledge(ownerNumber);
    const disabledChats = convs.filter((c) => c.chatEnabled === false).length;
    await sock.sendMessage(chatJid, {
      text: `🤖 *Tu asistente privado*\n\nPanel: ${owner.panelActive ? '✅ Activado' : '⛔ No activado desde el panel'}\nEstado: ${owner.active ? '✅ Activo' : '⏸️ Apagado'}${owner.paused ? ' (en pausa)' : ''}\nClientes en conversación: ${convs.length}${disabledChats ? ` (${disabledChats} chat${disabledChats === 1 ? '' : 's'} apagado${disabledChats === 1 ? '' : 's'})` : ''}\nRespuestas aprendidas: ${kb.length}\nStock: ${catalog.stock ? 'configurado' : 'sin configurar'}\nDatos de pago: ${catalog.pago ? 'configurados' : 'sin configurar'}`
    });
    return;
  }
  if (cmd === 'stock' || cmd === 'pago' || cmd === 'combos') {
    if (!arg) {
      const catalog = await getCatalog(ownerNumber);
      const val = catalog[cmd];
      await sock.sendMessage(chatJid, { text: val && String(val).trim() ? `⚡ *${cmd.toUpperCase()}*\n\n${val}` : `⚠️ Todavía no tienes *${cmd}* configurado. Mándame *.${cmd} [info]* para guardarlo.` });
      return;
    }
    await setCatalogText(ownerNumber, cmd, arg);
    await sock.sendMessage(chatJid, { text: `✅ Guardado *${cmd}* para tu asistente privado.` });
    return;
  }
  if (cmd === 'platform') {
    if (!arg) {
      const catalog = await getCatalog(ownerNumber);
      const val = catalog.platforms?.[platformKey];
      await sock.sendMessage(chatJid, { text: val && String(val).trim() ? `⚡ *${platformLabel(platformKey).toUpperCase()}*\n\n${val}` : `⚠️ Todavía no tienes precio para *${platformLabel(platformKey)}*. Mándame *.${platformKey} [info]* para guardarlo.` });
      return;
    }
    await setCatalogText(ownerNumber, platformKey, arg);
    await sock.sendMessage(chatJid, { text: `✅ Guardado *${platformLabel(platformKey)}* para tu asistente privado.` });
    return;
  }
  // .url [espacio] [URL] — comando OCULTO, solo para el admin: NO aparece
  // en ningún menú ni ayuda. Lee la URL y carga la información en el
  // catálogo de ESTE rentero (nada se cruza con otros renteros):
  // catálogo de Neocities -> actualiza stock, combos y precios por
  // plataforma; enlace de YouTube -> lo reconoce como video y responde con
  // el enlace. Solo LEE la URL: no modifica Neocities ni ninguna página.
  if (cmd === 'url') {
    const target = String(arg || '').trim().split(/\s+/)[0];
    if (!target) {
      await sock.sendMessage(chatJid, { text: '⚠️ Usa *.url [enlace]*. Ejemplo: *.url https://streaming824.neocities.org* para cargar los precios de tu catálogo.' });
      return;
    }
    const cls = classifyUrl(target);
    if (cls.kind === 'invalid') {
      await sock.sendMessage(chatJid, { text: '⚠️ Esa no es una URL válida. Mándame el enlace completo, empezando con https://' });
      return;
    }
    if (cls.kind === 'youtube') {
      // Solo reconoce el video y pasa el enlace: en WhatsApp el bot no
      // puede poner un reproductor dentro del chat.
      let title = null;
      try {
        const res = await fetch(target, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36' } });
        if (res.ok) title = extractYouTubeTitle(await res.text());
      } catch (_) {}
      await sock.sendMessage(chatJid, { text: buildYouTubeLinkReply(target, title) });
      return;
    }
    try {
      const res = await fetch(target, { signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const parsed = parseCatalogHtml(await res.text());
      if (!parsed.profiles.length && !parsed.accounts.length && !parsed.combos.length && !parsed.procedures.length && !parsed.genericLines.length) {
        await sock.sendMessage(chatJid, { text: formatUrlImportSummary(parsed, target) });
        return;
      }
      const built = buildCatalogFromParsed(parsed);
      await setCatalogText(ownerNumber, 'stock', built.stock);
      if (built.combos) await setCatalogText(ownerNumber, 'combos', built.combos);
      for (const [key, val] of Object.entries(built.platforms)) {
        await setCatalogText(ownerNumber, key, val);
      }
      // v14: guardar la URL del catálogo para buscar precios en tiempo
      // real en preguntas de precios. Solo cuando cargó con éxito (si el
      // parseo salió vacío, arriba ya se avisó y se salió sin guardar).
      await setCatalogUrl(ownerNumber, target);
      await sock.sendMessage(chatJid, { text: formatUrlImportSummary(parsed, target) });
    } catch (err) {
      await sock.sendMessage(chatJid, { text: `❌ No pude leer esa URL (${err?.message || 'error de conexión'}). Revisa el enlace e inténtalo de nuevo.` });
    }
    return;
  }
  if (cmd === 'conversaciones') {
    const convs = await listConversations(ownerNumber);
    await sock.sendMessage(chatJid, { text: buildConversationsList(convs) });
    return;
  }
  if (cmd === 'ver') {
    const target = String(arg || '').split(/\s+/)[0].replace(/\D/g, '');
    const found = target ? await findConversationForAdmin(ownerNumber, target) : null;
    const conv = found?.conv || null;
    if (!conv) {
      await sock.sendMessage(chatJid, { text: '❌ No encontré una conversación con ese número. Usa *.conversaciones* para ver la lista.' });
      return;
    }
    await sock.sendMessage(chatJid, { text: formatTranscript(conv) });
    return;
  }
  if (cmd === 'borrar') {
    const parts = String(arg || '').split(/\s+/);
    const target = (parts[0] || '').replace(/\D/g, '');
    const spec = parts.slice(1).join(' ');
    const found = target ? await findConversationForAdmin(ownerNumber, target) : null;
    const ok = found && spec ? await deleteTranscriptLine(found.ownerNumber, target, spec) : false;
    await sock.sendMessage(chatJid, { text: ok ? `✅ Borré la línea ${spec} de la conversación con ${target}. Eso ya no lo aprenderá el bot.` : '⚠️ Usa *.borrar <número> <línea>* o *.borrar <número> <desde>-<hasta>*. Ejemplo: *.borrar 521234567890 3* o *.borrar 521234567890 2-4*.' });
    return;
  }
  if (cmd === 'responder') {
    const parts = String(arg || '').split(/\s+/);
    const target = (parts[0] || '').replace(/\D/g, '');
    const text = parts.slice(1).join(' ').trim();
    if (!target || !text) {
      await sock.sendMessage(chatJid, { text: '⚠️ Usa *.responder <número> <mensaje>*. Ejemplo: *.responder 521234567890 Claro, te lo mando en unos minutos.*' });
      return;
    }
    await sock.sendMessage(`${target}@s.whatsapp.net`, { text });
    await appendTranscript(ownerNumber, target, 'admin', text);
    await sock.sendMessage(chatJid, { text: `✅ Le mandé tu mensaje a ${target}.` });
    return;
  }
  if (cmd === 'guardar') {
    const target = String(arg || '').split(/\s+/)[0].replace(/\D/g, '');
    const found = target ? await findConversationForAdmin(ownerNumber, target) : null;
    const conv = found?.conv || null;
    if (!conv) {
      await sock.sendMessage(chatJid, { text: '❌ No encontré una conversación con ese número. Usa *.conversaciones* para ver la lista.' });
      return;
    }
    const pairs = extractQAPairs(conv.transcript || []);
    let saved = 0;
    for (const p of pairs) {
      const entry = await addKnowledge(found.ownerNumber, p.question, p.answer);
      if (entry) saved++;
    }
    await saveConversation(found.ownerNumber, { ...conv, savedAt: Date.now() });
    await sock.sendMessage(chatJid, {
      text: saved
        ? `✅ Guardé ${saved} respuesta${saved === 1 ? '' : 's'} de la conversación con ${target}. Tu asistente ya responde así a los siguientes clientes.`
        : '⚠️ No encontré pares de pregunta y respuesta para guardar en esa conversación.'
    });
    return;
  }
  if (cmd === 'saber') {
    const kb = await listKnowledge(ownerNumber);
    await sock.sendMessage(chatJid, { text: buildKnowledgeList(kb) });
    return;
  }
  if (cmd === 'olvidar') {
    const id = String(arg || '').split(/\s+/)[0];
    const ok = id ? await deleteKnowledge(ownerNumber, id) : false;
    await sock.sendMessage(chatJid, { text: ok ? `✅ Olvidé la respuesta #${id}.` : '⚠️ Usa *.olvidar <id>*. El id lo ves con *.saber*.' });
    return;
  }
  await sock.sendMessage(chatJid, { text: '⚠️ Comando no reconocido. Escribe *.menu* para ver los comandos de tu asistente privado.' });
}

async function startBot() {
  // Persistencia externa: si hay DATABASE_URL la sesión vive en PostgreSQL
  // (tabla wa_auth, pg-auth.js); si no, se usa ./auth_info como antes.
  const { state, saveCreds } = process.env.DATABASE_URL
    ? await usePgAuthState()
    : await useMultiFileAuthState('./auth_info');

  // v12: reinicio de sesión Signal rota por variable de entorno (una sola
  // vez, en el despliegue): RESET_SIGNAL_LID=84276083171546 borra SOLO las
  // sesiones de ese LID de wa_auth (nunca 'creds' ni otras sesiones);
  // Baileys la restablece al siguiente mensaje de ese remitente. Quitar
  // la variable de Render después del despliegue. Ojo: 84276083171546 es
  // el LID propio del bot (su número 9931813099); 58145737052244 es el
  // LID del Business y NO es el del bot.
  // v14.3: cuando el LID es el PROPIO del bot, se borran las DOS formas
  // de la identidad (LID y teléfono): la sesión del auto-chat puede vivir
  // bajo cualquiera de las dos, y borrar solo el LID dejó la sesión rota
  // intacta (el "Esperando mensaje" siguió tras v14.2). Para otros LIDs
  // (clientes) se borra solo su LID, como antes.
  if (process.env.DATABASE_URL && process.env.RESET_SIGNAL_LID) {
    for (const lid of process.env.RESET_SIGNAL_LID.split(',').map((s) => s.trim()).filter(Boolean)) {
      try {
        const entryDigits = String(lid).split('@')[0].replace(/\D/g, '');
        const ownDigits = String(BOT_LID).split('@')[0].replace(/\D/g, '');
        const n = entryDigits && entryDigits === ownDigits
          ? await resetSignalSessionIdentity(lid, PHONE_NUMBER)
          : await resetSignalSessionForLid(lid);
        console.log('🔐 RESET_SIGNAL_LID: sesiones Signal borradas para', lid, ':', n);
      } catch (err) {
        console.error('RESET_SIGNAL_LID falló para', lid, err?.message || err);
      }
    }
  }
  // v14.6 (2026-11-30): la versión web se fija directamente.
  // WhatsApp bloquea con 429 la consulta de la versión en vivo
  // (web.whatsapp.com/sw.js) por los reintentos desde la IP de Render,
  // y la versión de Baileys (2.3000.1043857760) ya está obsoleta y
  // WhatsApp la rechaza con 405. Se usa la versión en vivo conocida
  // [2,3000,1056633114]. Si WhatsApp la vuelve obsoleta, hay que
  // actualizar este número.
  const version = [2, 3000, 1056633114];
  console.log('Versión de WhatsApp Web en uso:', JSON.stringify(version));

  const sock = makeWASocket({
    version,
    logger: pino({ level: 'silent' }),
    auth: state,
    browser: ['Ubuntu', 'Chrome', '120.0.0'],
    // v13.8: sin getMessage, Baileys no puede reenviar un mensaje cuando
    // el teléfono del otro pide reintento ("Esperando mensaje") y el
    // reintento falla en silencio. El caché guarda los últimos 256 envíos.
    getMessage: (key) => sentMessageCache.getMessage(key)
  });

  activeSocket = sock;

  // v13.8: guardar cada mensaje enviado en el caché de reintentos.
  wrapSendMessageForRetryCache(sock, sentMessageCache);

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;
    // Solo arreglo de conexión: pedir el código cuando WhatsApp ya abrió el socket
    // (llega el qr) y solo una vez por intento, no con un temporizador fijo.
    if (qr && USE_PAIRING_CODE && !sock.authState.creds.registered && !pairingRequested) {
      pairingRequested = true;
      try {
        const code = await sock.requestPairingCode(PHONE_NUMBER);
        lastPairingCode = code;
        console.log(`\n🔑 Código de vinculación para ${PHONE_NUMBER}: ${code}\n`);
      } catch (err) {
        pairingRequested = false;
        console.error('Error al solicitar código de vinculación:', err?.message || err);
      }
    }
    if (connection === 'open') {
      lastPairingCode = null; // v12.1: ya vinculado, el código deja de valer.
      console.log('✅ STREAMING BOT conectado y listo.');
      // v14.10: latido (igual que la Tienda): marcar la conexión y
      // arrancar la escritura del latido cada 5 minutos.
      baileysConnected = true;
      lastConnectedAt = Date.now();
      startHeartbeat();
      watchCountdowns(sock);
      watchPrivateFollowups(sock);
      // v13: rellenar los nombres de los grupos ya rentados que aún no lo
      // tienen guardado, para que el panel los muestre junto al ID. En
      // segundo plano: no bloquea nada y si falla no pasa nada (el panel
      // lo reintenta al cargar).
      backfillGroupNames(sock).catch((err) => console.error('No se pudieron rellenar los nombres de los grupos:', err?.message || err));
    } else if (connection === 'close') {
      // v14.10: latido (igual que la Tienda): Baileys ya no está
      // conectado; /health lo refleja hasta la próxima conexión.
      baileysConnected = false;
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      // Fix (v5, 2026-11-27, igual que la Tienda): NO reconectar en 440
      // (conflicto: otra instancia tomó la sesión) ni en 401, porque
      // reconectar ahí crea un socket duplicado e invalida la sesión.
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut && statusCode !== 440 && statusCode !== 401;
      console.log('Conexión cerrada. Motivo:', lastDisconnect?.error?.message || 'sin detalle', '| Código:', statusCode, '| Reconectar:', shouldReconnect);
      if (shouldReconnect) {
        // Solo arreglo de conexión: esperar 5 segundos antes de reintentar, para no entrar en ciclo inmediato.
        setTimeout(() => startBot(), 5000);
      }
    }
  });

  // Bienvenida/despedida/expulsión (v12): con reintento y manejo de error.
  // WhatsApp a veces muestra "Esperando este mensaje" tras varios
  // despliegues seguidos; si el envío falla se reintenta 3 veces con 1 s
  // entre intentos y, si sigue fallando, solo se registra el error: el
  // proceso NO se tumba. El envío va por sendGroupMessage (con pie).
  sock.ev.on('group-participants.update', async (event) => {
    try {
      const groupJid = event.id;
      const cfg = await getGroupConfig(groupJid);
      if (!cfg.authorized || !cfg.active || cfg.paused || !cfg.settings.bienvenida) return;

      let groupName = 'este grupo';
      try {
        const metadata = await sock.groupMetadata(groupJid);
        groupName = metadata.subject || groupName;
      } catch (_) {}

      for (const userJid of event.participants) {
        const userNumber = userJid.split('@')[0];
        let text = null;
        if (event.action === 'add') {
          text = formatTemplate(cfg.messages.welcomeMsg, { userNumber, groupName });
        } else if (event.action === 'remove') {
          const wasKicked = event.author && event.author !== userJid;
          const template = wasKicked ? cfg.messages.kickMsg : cfg.messages.leaveMsg;
          text = formatTemplate(template, { userNumber, groupName });
        }
        if (text == null) continue;
        const ok = await sendWithRetry(
          (jid, content) => sendGroupMessage(sock, jid, content),
          groupJid,
          { text, mentions: [userJid] },
          { attempts: 3, delayMs: 1000 }
        );
        if (!ok) console.error('Bienvenida no se pudo enviar tras reintentos:', groupJid, userJid);
      }
    } catch (err) {
      console.error('Error en bienvenida:', err?.message || err);
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    // v14.10: latido (igual que la Tienda): marcar el último mensaje
    // procesado; /health lo expone con sus segundos desde entonces.
    lastMessageAt = Date.now();
    // Diagnóstico (v5, 2026-11-27): registrar cada mensaje entrante para
    // saber si WhatsApp los está entregando al bot o no llegan.
    console.log('📩 Mensaje entrante: tipo', type, '| cantidad', messages.length, '| chat', messages[0]?.key?.remoteJid || 'sin chat', '| alt', messages[0]?.key?.remoteJidAlt || '');

    for (const msg of messages) {
      // v12: un privado @lid sin contenido es casi siempre una sesión Signal
      // rota ("Decrypted message with closed session"): Baileys entrega el
      // sobre sin msg.message. Se cuenta; al tercer mensaje seguido sin
      // descifrar del mismo LID se borra SOLO su sesión para que Baileys la
      // restablezca al siguiente mensaje. Los grupos no se tocan aquí.
      // v14.2: lo mismo vale para los mensajes PROPIOS sin descifrar (casi
      // siempre en el auto-chat): antes solo se contaban los de clientes,
      // así que el auto-chat roto se perdía en silencio para siempre y Rtj
      // no recibía respuesta en su chat privado (2026-11-30).
      if (!msg.message) {
        if (!msg.key.fromMe && String(msg.key.remoteJid || '').endsWith('@lid')) {
          const lid = String(msg.key.remoteJid).split('@')[0];
          if (brokenSessionTracker.noteUndecryptable(lid) === 'reset') {
            try {
              const n = await resetSignalSession(lid);
              console.log('🔐 Sesión Signal reiniciada para LID', lid, '| sesiones borradas:', n);
            } catch (err) {
              console.error('No se pudo reiniciar la sesión Signal de', lid, err?.message || err);
            }
          }
        } else if (msg.key.fromMe && !String(msg.key.remoteJid || '').endsWith('@g.us')) {
          // La sesión consigo mismo vive bajo el LID propio del socket,
          // aunque el mensaje llegue con el número: la clave del contador
          // es ese LID para no partir el conteo en dos. Al reiniciar se
          // borran las dos formas si son distintas.
          const remoteId = String(msg.key.remoteJid || '').split('@')[0];
          const ownLid = String(sock.user?.lid || '').split('@')[0].replace(/\D/g, '');
          const isSelf = isSelfChatJid(msg.key.remoteJid, sock.user, PHONE_NUMBER);
          const key = isSelf && ownLid ? ownLid : remoteId;
          if (key && brokenSessionTracker.noteUndecryptable(key) === 'reset') {
            try {
              // v14.3: reinicio COMPLETO en una sola llamada (LID + número).
              // La sesión del auto-chat puede vivir bajo cualquiera de las
              // dos formas; borrar solo una dejaba la rota intacta.
              const other = isSelf && ownLid && String(remoteId).replace(/\D/g, '') !== ownLid
                ? String(remoteId).replace(/\D/g, '') : '';
              const n = await resetSignalSessionIdentity(key, other);
              console.log('🔐 Sesión Signal reiniciada para el propio número', key, '| sesiones borradas:', n);
            } catch (err) {
              console.error('No se pudo reiniciar la sesión Signal del propio número', key, err?.message || err);
            }
          }
        }
        continue;
      }
      // v13.6+v13.7: el dueño manda comandos desde el propio número
      // del bot (9931813099): .apagar/.activar en el chat de un cliente,
      // .guardar citando una respuesta, y todos los comandos de admin
      // en su chat consigo mismo. El resto de los mensajes del propio
      // número se sigue ignorando.
      if (msg.key.fromMe) {
        // v14.2: un mensaje propio legible en el auto-chat marca la sesión
        // consigo mismo como sana (limpia el contador del auto-reset de
        // arriba, con la misma clave normalizada al LID propio); sin esto,
        // tras un reinicio el contador ya no se podría volver a reiniciar
        // en este proceso.
        if (isSelfChatJid(msg.key.remoteJid, sock.user, PHONE_NUMBER)) {
          const ownLid = String(sock.user?.lid || '').split('@')[0].replace(/\D/g, '');
          brokenSessionTracker.noteDecrypted(ownLid || String(msg.key.remoteJid || '').split('@')[0]);
        }
        try {
          await handleSelfMessage(sock, msg);
        } catch (err) {
          console.error('Error en comando desde el propio número:', err?.message || err);
        }
        continue;
      }
      // Un mensaje legible de un LID: su sesión está sana.
      if (String(msg.key.remoteJid || '').endsWith('@lid')) {
        brokenSessionTracker.noteDecrypted(String(msg.key.remoteJid).split('@')[0]);
      }

      const chatJid = msg.key.remoteJid;
      // Chats privados: los atiende el asistente privado (antes se ignoraban).
      // Un privado puede llegar como @s.whatsapp.net o como @lid.
      if (!chatJid.endsWith('@g.us')) {
        if (chatJid.endsWith('@s.whatsapp.net') || chatJid.endsWith('@lid')) {
          try {
            await handlePrivateMessage(sock, msg);
          } catch (err) {
            console.error('Error en mensaje privado:', chatJid, err?.message || err);
          }
        }
        continue;
      }

      const senderJid = msg.key.participant || chatJid;
      const body = extractText(msg);
      if (!body || !body.startsWith('.')) continue;

      const cfg = await getGroupConfig(chatJid);
      const lowerBody = body.toLowerCase();

      if (lowerBody === '.activar') {
        if (!cfg.authorized) {
          await sendGroupMessage(sock, chatJid, {
            text: '⛔ Este grupo no tiene licencia registrada en el panel. Para activarlo debes contratar el servicio y registrar el enlace de este grupo.'
          });
          continue;
        }
        await setGroupActive(chatJid, true);
        await sendGroupMessage(sock, chatJid, {
          text: '✅ *STREAMING BOT* activado en este grupo. Escribe *.menu* para ver los comandos disponibles.'
        });
        continue;
      }

      if (!cfg.authorized || !cfg.active || cfg.paused) {
        continue;
      }

      if (
        cfg.settings.antilink &&
        /(https?:\/\/|chat\.whatsapp\.com\/|t\.me\/|discord\.gg\/)/i.test(body)
      ) {
        const admin = await isGroupAdmin(sock, chatJid, senderJid);
        if (!admin) {
          await sock.sendMessage(chatJid, { delete: msg.key });
          await sendGroupMessage(sock, chatJid, {
            text: `🚫 @${senderJid.split('@')[0]}, los enlaces no están permitidos en este grupo.`,
            mentions: [senderJid]
          });
          continue;
        }
      }

      const withoutDot = body.slice(1).trim();
      const firstWord = withoutDot.split(/\s+/)[0].toLowerCase();
      const restText = withoutDot.slice(firstWord.length).trim();

      if (lowerBody === '.menu' || lowerBody === '.menú') {
        await sendGroupMessage(sock, chatJid, { text: MENU_TEXT });
        continue;
      }

      // .1 = comandos de clientes, .2 = comandos de administradores (solo
      // admins, igual que la Tienda 2.1). .ayuda 1 = ayuda de clientes,
      // .ayuda 2 = ayuda de administradores; .ayuda sin número = por rol.
      if (lowerBody === '.1') {
        await sendGroupMessage(sock, chatJid, { text: CLIENT_MENU_TEXT });
        continue;
      }

      if (lowerBody === '.2') {
        const admin = await isGroupAdmin(sock, chatJid, senderJid);
        if (!admin) {
          await sendGroupMessage(sock, chatJid, { text: '⛔ Los comandos de administrador solo los pueden ver los administradores del grupo. Envía .1 para ver los comandos de clientes.' });
          continue;
        }
        await sendGroupMessage(sock, chatJid, { text: ADMIN_MENU_TEXT });
        continue;
      }

      if (firstWord === 'ayuda') {
        const admin = await isGroupAdmin(sock, chatJid, senderJid);
        if (restText === '1') {
          await sendGroupMessage(sock, chatJid, { text: CLIENT_AYUDA_TEXT });
          continue;
        }
        if (restText === '2') {
          if (!admin) {
            await sendGroupMessage(sock, chatJid, { text: '⛔ Los comandos de administrador solo los pueden ver los administradores del grupo. Envía .ayuda 1 para ver la ayuda de clientes.' });
            continue;
          }
          await sendGroupMessage(sock, chatJid, { text: ADMIN_AYUDA_TEXT });
          continue;
        }
        // .ayuda sin número: por rol (el admin ve la de admins, el cliente la de clientes).
        await sendGroupMessage(sock, chatJid, { text: admin ? ADMIN_AYUDA_TEXT : CLIENT_AYUDA_TEXT });
        continue;
      }

      if (lowerBody === '.bot') {
        await sendGroupMessage(sock, chatJid, {
          text: '⚡ *STREAMING BOT* activo y operando de forma independiente en este grupo.'
        });
        continue;
      }

      if (lowerBody === '.entrar sorteo') {
        const res = await joinGroupSorteo(chatJid, senderJid);
        if (!res.ok && res.reason === 'inactive') {
          await sendGroupMessage(sock, chatJid, { text: '❌ No hay ningún sorteo activo en este grupo.' });
        } else if (!res.ok && res.reason === 'duplicate') {
          await sendGroupMessage(sock, chatJid, {
            text: `⚠️ @${senderJid.split('@')[0]}, ya estás participando en el sorteo.`,
            mentions: [senderJid]
          });
        } else {
          await sendGroupMessage(sock, chatJid, {
            text: `🎉 @${senderJid.split('@')[0]} entró al sorteo (Participantes: ${res.total}).`,
            mentions: [senderJid]
          });
        }
        continue;
      }

      const matchedInfoKey = Object.keys(INFO_KEYS)
        .sort((a, b) => b.length - a.length)
        .find((cmd) => withoutDot.toLowerCase() === cmd || withoutDot.toLowerCase().startsWith(cmd + ' '));

      if (matchedInfoKey) {
        const storeKey = INFO_KEYS[matchedInfoKey];
        const argText = withoutDot.slice(matchedInfoKey.length).trim();

        if (argText) {
          if (!(await isGroupAdmin(sock, chatJid, senderJid))) {
            await sendGroupMessage(sock, chatJid, { text: '⛔ Solo los administradores pueden personalizar esta información.' });
            continue;
          }
          await updateGroupInfo(chatJid, storeKey, argText);
          await sendGroupMessage(sock, chatJid, {
            text: `✅ Personalizado *${matchedInfoKey}* para este grupo.`
          });
        } else {
          await sendGroupMessage(sock, chatJid, {
            text: `⚡ *${matchedInfoKey.toUpperCase()}*\n\n${cfg.info[storeKey]}`
          });
        }
        continue;
      }

      if (
        [
          'abrir',
          'cerrar',
          'kick',
          'n',
          'bienvenida',
          'expulsado',
          'despedida',
          'antilink',
          'sorteo',
          'ganador'
        ].includes(firstWord)
      ) {
        if (!(await isGroupAdmin(sock, chatJid, senderJid))) {
          await sendGroupMessage(sock, chatJid, { text: '⛔ Este comando es exclusivo para administradores del grupo.' });
          continue;
        }

        // Protección (v8, 2026-11-28): si un comando de grupo falla (por
        // ejemplo, el bot no es administrador y groupSettingUpdate da 403),
        // el bot contesta el error en vez de tumbarse el proceso.
        try {
          if (firstWord === 'abrir') {
            if (!restText) {
              await sock.groupSettingUpdate(chatJid, 'not_announcement');
              await sendGroupMessage(sock, chatJid, { text: '🔓 El grupo se abrió ahora mismo.' });
            } else {
              const matchEn = restText.match(/^en\s+(.+)$/i);
              const ms = matchEn ? parseElapsedMs(matchEn[1]) : null;
              if (!ms) {
                await sendGroupMessage(sock, chatJid, {
                  text: '⚠️ Usa *.abrir* para abrir ya, o *.abrir en 10h* / *.abrir en 5m* para iniciar el temporizador.'
                });
                continue;
              }
              const label = matchEn[1].trim();
              const targetTime = await scheduleCountdown(chatJid, 'open', ms, label);
              await sendGroupMessage(sock, chatJid, {
                text: `⏳ Temporizador iniciado: el grupo se abrirá en *${label}* (a las *${formatHourClock(targetTime)}*).`
              });
            }
          } else if (firstWord === 'cerrar') {
            if (!restText) {
              await sock.groupSettingUpdate(chatJid, 'announcement');
              await sendGroupMessage(sock, chatJid, { text: '🔒 El grupo se cerró ahora mismo.' });
            } else {
              const matchEn = restText.match(/^en\s+(.+)$/i);
              const ms = matchEn ? parseElapsedMs(matchEn[1]) : null;
              if (!ms) {
                await sendGroupMessage(sock, chatJid, {
                  text: '⚠️ Usa *.cerrar* para cerrar ya, o *.cerrar en 1h* / *.cerrar en 1m* para iniciar el temporizador.'
                });
                continue;
              }
              const label = matchEn[1].trim();
              const targetTime = await scheduleCountdown(chatJid, 'close', ms, label);
              await sendGroupMessage(sock, chatJid, {
                text: `⏳ Temporizador iniciado: el grupo se cerrará en *${label}* (a las *${formatHourClock(targetTime)}*).`
              });
            }
          } else if (firstWord === 'kick') {
            const modeArg = restText.toLowerCase();
            if (modeArg === 'on' || modeArg === 'off') {
              await updateGroupSetting(chatJid, 'kickEnabled', modeArg === 'on');
              await sendGroupMessage(sock, chatJid, { text: `⚙️ Comando *.kick* ahora está *${modeArg.toUpperCase()}*.` });
              continue;
            }
            if (!cfg.settings.kickEnabled) {
              await sendGroupMessage(sock, chatJid, { text: '⚠️ El comando *.kick* está desactivado en este grupo.' });
              continue;
            }
            const target = extractTargetUser(msg);
            if (!target) {
              await sendGroupMessage(sock, chatJid, { text: '⚠️ Menciona o responde al mensaje del usuario que deseas eliminar.' });
              continue;
            }
            await sock.groupParticipantsUpdate(chatJid, [target], 'remove');
          } else if (firstWord === 'n') {
            const modeArg = restText.toLowerCase();
            if (modeArg === 'on' || modeArg === 'off') {
              await updateGroupSetting(chatJid, 'nEnabled', modeArg === 'on');
              await sendGroupMessage(sock, chatJid, { text: `⚙️ Comando *.n* ahora está *${modeArg.toUpperCase()}*.` });
              continue;
            }
            if (!cfg.settings.nEnabled) {
              await sendGroupMessage(sock, chatJid, { text: '⚠️ El comando *.n* está desactivado en este grupo.' });
              continue;
            }
            if (!restText) {
              await sendGroupMessage(sock, chatJid, { text: '⚠️ Escribe el mensaje a notificar. Ejemplo: *.n Ofertas disponibles*' });
              continue;
            }
            const metadata = await sock.groupMetadata(chatJid);
            const mentions = metadata.participants.map((p) => p.id);
            // v13.3 (Rtj 2026-11-29): el .n cita un mensaje falso de Estado
            // para que arriba salga el recuadro verificado "StreaminBot /
            // No mandar mensajes, soy un bot" y debajo el aviso con las
            // menciones ocultas. Solo afecta al .n.
            // v13.4 (29 nov 2026): el key LLEVA id. Baileys pone el id en
            // stanzaId y sin él WhatsApp no muestra la cita (la v13.3 se
            // probó en vivo 29 nov 09:16 y el recuadro NO salió; el .n sí
            // funcionó: menciones + texto). Solo afecta al .n.
            const mensajeFalso = {
              key: {
                remoteJid: 'status@broadcast',
                fromMe: false,
                id: '3EB0F1A2B3C4D5E6F7A8B',
                participant: '0@s.whatsapp.net'
              },
              message: {
                conversation: 'StreaminBot\nNo mandar mensajes, soy un bot'
              }
            };
            await sendGroupMessage(sock, chatJid, {
              text: `📢 *AVISO GENERAL*\n\n${restText}`,
              mentions,
              quoted: mensajeFalso
            });
          } else if (firstWord === 'bienvenida') {
            if (!restText) {
              await sendGroupMessage(sock, chatJid, {
                text: '⚠️ Usa *.bienvenida on/off* o *.bienvenida [texto]*.\nEjemplo: *.bienvenida Bienvenido a {grupo}, @{usuario}!*'
              });
              continue;
            }
            const lowerArg = restText.toLowerCase();
            if (lowerArg === 'on' || lowerArg === 'off') {
              await updateGroupSetting(chatJid, 'bienvenida', lowerArg === 'on');
              await sendGroupMessage(sock, chatJid, {
                text: `⚡ Bienvenida/despedida/expulsión: *${lowerArg.toUpperCase()}*.`
              });
            } else {
              await updateGroupMessage(chatJid, 'welcomeMsg', restText);
              await sendGroupMessage(sock, chatJid, {
                text: `✅ Mensaje de bienvenida personalizado para este grupo:\n\n${restText}`
              });
            }
          } else if (firstWord === 'expulsado') {
            if (!restText) {
              await sendGroupMessage(sock, chatJid, {
                text: '⚠️ Escribe el mensaje cuando expulsan a alguien. Ejemplo: *.expulsado @{usuario} fue eliminado de {grupo}.*'
              });
              continue;
            }
            await updateGroupMessage(chatJid, 'kickMsg', restText);
            await sendGroupMessage(sock, chatJid, {
              text: `✅ Mensaje de expulsión personalizado para este grupo:\n\n${restText}`
            });
          } else if (firstWord === 'despedida') {
            if (!restText) {
              await sendGroupMessage(sock, chatJid, {
                text: '⚠️ Escribe el mensaje cuando alguien sale por su cuenta. Ejemplo: *.despedida @{usuario} salió de {grupo}, que tenga mejor suerte.*'
              });
              continue;
            }
            await updateGroupMessage(chatJid, 'leaveMsg', restText);
            await sendGroupMessage(sock, chatJid, {
              text: `✅ Mensaje de despedida personalizado para este grupo:\n\n${restText}`
            });
          } else if (firstWord === 'antilink') {
            const stateArg = restText.toLowerCase();
            if (stateArg !== 'on' && stateArg !== 'off') {
              await sendGroupMessage(sock, chatJid, { text: '⚠️ Usa *.antilink on* o *.antilink off*.' });
              continue;
            }
            await updateGroupSetting(chatJid, 'antilink', stateArg === 'on');
            await sendGroupMessage(sock, chatJid, {
              text: `🛡️ Antilink en este grupo: *${stateArg.toUpperCase()}*.`
            });
          } else if (firstWord === 'sorteo') {
            await startGroupSorteo(chatJid, restText);
            await sendGroupMessage(sock, chatJid, {
              text: `🎁 *¡SORTEO ABIERTO!*\n${restText || 'Participa ahora'}\n\nEscribe *.entrar sorteo* para anotarte.`
            });
          } else if (firstWord === 'ganador' && restText.toLowerCase().startsWith('sorteo')) {
            const result = await pickGroupWinner(chatJid);
            if (!result) {
              await sendGroupMessage(sock, chatJid, { text: '❌ No hay participantes registrados en el sorteo.' });
            } else {
              await sendGroupMessage(sock, chatJid, {
                text: `🏆 *¡GANADOR DEL SORTEO!*\n\n🎉 @${result.winner.split('@')[0]}\n📋 Sorteo: ${result.description}\n👥 Total de participantes: ${result.total}`,
                mentions: [result.winner]
              });
            }
          }
        } catch (err) {
          console.error('Error en comando de grupo:', firstWord, err?.message || err);
          const text = isBotNotAdminError(err)
            ? '⚠️ Para usar este comando primero tienes que agregarme como administrador del grupo. Solo así puedo usar funciones como .cerrar o .abrir.'
            : '⚠️ No pude ejecutar ese comando, inténtalo de nuevo en un momento.';
          try {
            await sendGroupMessage(sock, chatJid, { text });
          } catch (_) {}
        }
      }
    }
  });
}

startAdminPanelServer();
startBot();
