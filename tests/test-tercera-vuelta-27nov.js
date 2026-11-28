// Tests de la tercera vuelta (2026-11-27 16:59 y 17:04): encendido/
// apagado por chat, panel como interruptor maestro, sub-panel de bots
// privados, desconexión en cascada (grupo -> privado) con reactivación
// solo-privado, layout del panel por grupo con modal, .ayuda del admin,
// y re-verificación del aislamiento total.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  canPrivateBotReply,
  buildClientActivatedReply,
  buildClientNotPanelActiveReply,
  buildClientPausedReply,
  buildClientOffReply,
  parseAdminCommand,
  PRIVATE_ADMIN_MENU,
  PRIVATE_ADMIN_HELP,
  decideClientReply,
  buildCatalogFromParsed,
  parseCatalogHtml
} from '../privado-logica.js';

// ---- Puerta del panel (canPrivateBotReply) ----

test('puerta del panel: el bot solo responde si panel + asistente + chat están prendidos', () => {
  const full = { panelActive: true, active: true, paused: false };
  assert.deepEqual(canPrivateBotReply({ owner: full, conv: { chatEnabled: true } }), { ok: true, reason: null });
  assert.deepEqual(canPrivateBotReply({ owner: full, conv: null }), { ok: true, reason: null }, 'sin conversación, el chat está prendido por defecto');
  assert.deepEqual(canPrivateBotReply({ owner: full, conv: {} }), { ok: true, reason: null }, 'chatEnabled sin definir es prendido');
  assert.deepEqual(canPrivateBotReply({ owner: null, conv: null }), { ok: false, reason: 'panel' });
  assert.deepEqual(canPrivateBotReply({ owner: { panelActive: false, active: true, paused: false }, conv: null }), { ok: false, reason: 'panel' }, 'sin panel no responde aunque el asistente esté prendido');
  assert.deepEqual(canPrivateBotReply({ owner: { panelActive: true, active: false, paused: false }, conv: null }), { ok: false, reason: 'off' });
  assert.deepEqual(canPrivateBotReply({ owner: { panelActive: true, active: true, paused: true }, conv: null }), { ok: false, reason: 'paused' });
  assert.deepEqual(canPrivateBotReply({ owner: full, conv: { chatEnabled: false } }), { ok: false, reason: 'chat' }, 'chat apagado por el admin');
  // Un rentero viejo sin panelActive (sin el campo) queda apagado: hay que
  // prenderlo en el sub-panel (v1/v2 nunca se desplegaron, no hay renteros
  // viejos en producción).
  assert.deepEqual(canPrivateBotReply({ owner: { active: true, paused: false }, conv: null }), { ok: false, reason: 'panel' });
});

test('respuestas de .activar del cliente: según qué esté apagado', () => {
  assert.ok(buildClientActivatedReply().includes('Listo'), 'confirmación al prender el chat');
  assert.ok(!buildClientActivatedReply().includes('.activar'), 'la confirmación no enseña comandos');
  const noPanel = buildClientNotPanelActiveReply();
  assert.ok(noPanel.includes('no está activado'));
  assert.ok(noPanel.includes('panel'));
  assert.ok(buildClientPausedReply().includes('pausa'));
  assert.ok(buildClientOffReply().includes('apagado'));
});

// ---- .ayuda del admin ----

test('.ayuda: existe, explica cada comando y es solo para el admin', () => {
  assert.deepEqual(parseAdminCommand('.ayuda'), { cmd: 'ayuda', arg: '', platformKey: null });
  for (const cmd of ['.stock', '.combos', '.guardar', '.url', '.activar', '.apagar']) {
    assert.ok(PRIVATE_ADMIN_HELP.includes(cmd), `la ayuda explica ${cmd}`);
  }
  assert.ok(PRIVATE_ADMIN_HELP.includes('AYUDA DEL ADMINISTRADOR'));
  assert.ok(PRIVATE_ADMIN_HELP.includes('panel manda'), 'la ayuda avisa que el panel manda');
  assert.ok(PRIVATE_ADMIN_HELP.includes('.pago'), 'la ayuda también explica .pago');
  // El menú corto sigue siendo corto pero anuncia .ayuda.
  assert.ok(PRIVATE_ADMIN_MENU.includes('.ayuda'), 'el menú anuncia .ayuda');
  assert.ok(PRIVATE_ADMIN_MENU.includes('.activar <número>'), 'el menú anuncia el encendido por chat');
  assert.ok(PRIVATE_ADMIN_MENU.includes('.apagar <número>'), 'el menú anuncia el apagado por chat');
  assert.ok(!PRIVATE_ADMIN_MENU.includes('.url'), 'el menú sigue sin anunciar .url');
});

test('el cliente nunca ve la ayuda del admin: ".ayuda" no le muestra nada de admin', () => {
  const r = decideClientReply({
    text: '.ayuda', hasImage: false,
    conv: { state: null, platforms: [], kind: null, comboOffered: false },
    catalog: { stock: 'Disney perfil $65', pago: '', combos: '', platforms: {} },
    kbEntries: [], now: Date.now()
  });
  const joined = r.replies.join(' ');
  assert.ok(!joined.includes('AYUDA DEL ADMINISTRADOR'), 'la ayuda del admin no se filtra al cliente');
  for (const cmd of ['.stock', '.pago', '.guardar', '.url', '.activar', '.apagar', '.combos']) {
    assert.ok(!joined.includes(cmd), `el cliente no debe ver ${cmd}`);
  }
});

test('parseAdminCommand: .activar/.apagar con número es el encendido por chat', () => {
  assert.deepEqual(parseAdminCommand('.activar 529991112233'), { cmd: 'activar', arg: '529991112233', platformKey: null });
  assert.deepEqual(parseAdminCommand('.apagar 529991112233'), { cmd: 'apagar', arg: '529991112233', platformKey: null });
  assert.deepEqual(parseAdminCommand('.on 529991112233'), { cmd: 'activar', arg: '529991112233', platformKey: null });
  assert.deepEqual(parseAdminCommand('.off 529991112233'), { cmd: 'apagar', arg: '529991112233', platformKey: null });
});

// ---- Stores en directorio temporal (no ensucian la copia) ----

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tercera-vuelta-'));
process.chdir(tmp);
const privado = await import('../privado.js');
const groups = await import('../store.js');

// ---- Interruptor maestro del panel ----

test('panel maestro (store): nuevo rentero nace apagado; Prender/Apagar solo en el panel', () => {
  const o = privado.upsertOwner({ ownerNumber: '529934076547', ownerName: 'Rtj', groupJid: '111@g.us' });
  assert.equal(o.panelActive, false, 'nuevo rentero: panel apagado hasta que Rtj lo prenda');
  assert.equal(privado.getDefaultOwner(), null, 'sin panel no hay dueño por defecto aunque .activar lo prenda');
  privado.setOwnerActive('529934076547', true);
  assert.equal(privado.getDefaultOwner(), null, 'con .activar pero sin panel sigue sin ser dueño por defecto');
  privado.setOwnerPanelActive('529934076547', true);
  assert.equal(privado.getOwner('529934076547').panelActive, true);
  assert.equal(privado.getDefaultOwner().ownerNumber, '529934076547');
  // Re-registrar sin panelActive no lo resetea.
  privado.upsertOwner({ ownerNumber: '529934076547', ownerName: 'Rosario' });
  assert.equal(privado.getOwner('529934076547').panelActive, true, 're-registrar no apaga el panel');
  assert.equal(privado.getOwner('529934076547').ownerName, 'Rosario');
  // Registrar con panelActive explícito sí lo pone.
  privado.upsertOwner({ ownerNumber: '521234567890', ownerName: 'Ana', groupJid: '222@g.us', panelActive: true });
  assert.equal(privado.getOwner('521234567890').panelActive, true);
  assert.equal(privado.setOwnerPanelActive('529900000000', true), null, 'número sin registro no se prende');
  // Apagar el panel saca al rentero del enrutado.
  privado.setOwnerPanelActive('529934076547', false);
  assert.equal(privado.getDefaultOwner(), null, 'con el panel apagado nadie es dueño por defecto');
  privado.setOwnerPanelActive('529934076547', true);
});

// ---- Encendido/apagado por chat ----

test('encendido por chat (store): por defecto prendido; .apagar <número> solo apaga ese chat', () => {
  const conv = privado.defaultConversation('529934076547', '529991112233', 'Juan');
  assert.equal(conv.chatEnabled, true, 'al principio el bot contesta');
  // Apagar el chat de Juan con Rtj.
  const off = privado.setChatEnabled('529934076547', '529991112233', false);
  assert.equal(off.chatEnabled, false);
  assert.equal(privado.getConversation('529934076547', '529991112233').chatEnabled, false);
  // El mismo cliente con Ana sigue prendido: independencia por rentero.
  const other = privado.setChatEnabled('521234567890', '529991112233', true);
  assert.equal(other.chatEnabled, true);
  assert.equal(privado.getConversation('529934076547', '529991112233').chatEnabled, false, 'apagar con Rtj no apaga con Ana');
  // Volver a prenderlo con Rtj.
  privado.setChatEnabled('529934076547', '529991112233', true);
  assert.equal(privado.getConversation('529934076547', '529991112233').chatEnabled, true);
  // setChatEnabled crea la conversación si no existe.
  const created = privado.setChatEnabled('529934076547', '529998887777', false);
  assert.equal(created.clientNumber, '529998887777');
  assert.equal(created.chatEnabled, false);
});

test('puerta del panel a nivel de store: chat apagado no deja responder aunque todo esté prendido', () => {
  const owner = privado.getOwner('529934076547');
  assert.equal(owner.panelActive, true);
  assert.equal(owner.active, true);
  privado.setChatEnabled('529934076547', '529991112233', false);
  const convOff = privado.getConversation('529934076547', '529991112233');
  assert.deepEqual(canPrivateBotReply({ owner, conv: convOff }), { ok: false, reason: 'chat' });
  const convOn = privado.getConversation('521234567890', '529991112233');
  privado.setOwnerActive('521234567890', true);
  const ownerAna = privado.getOwner('521234567890');
  assert.deepEqual(canPrivateBotReply({ owner: ownerAna, conv: convOn }), { ok: true, reason: null }, 'el mismo cliente con Ana sí recibe respuesta');
  privado.setChatEnabled('529934076547', '529991112233', true);
});

// ---- Desconexión en cascada grupo -> privado ----

test('cascada: desconectar el grupo desconecta el privado de ESE rentero y no el de otros', () => {
  groups.authorizeGroupFromPanel('111@g.us', { inviteLink: 'https://chat.whatsapp.com/aaa', clientLabel: 'Grupo A' });
  groups.authorizeGroupFromPanel('222@g.us', { inviteLink: 'https://chat.whatsapp.com/bbb', clientLabel: 'Grupo B' });
  // Los dos renteros prendidos (panel + asistente).
  privado.setOwnerActive('521234567890', true);
  assert.equal(privado.getOwner('529934076547').panelActive, true);
  assert.equal(privado.getOwner('529934076547').active, true);
  assert.equal(privado.getOwner('521234567890').panelActive, true);
  assert.equal(privado.getOwner('521234567890').active, true);

  // Lo que hace el endpoint /api/groups/:jid/disconnect (v3): sale del
  // grupo y apaga el privado de los renteros vinculados a ese grupo.
  const groupJid = '111@g.us';
  groups.disconnectGroup(groupJid);
  for (const linked of privado.listOwners().filter((o) => o.groupJid === groupJid)) {
    privado.setOwnerActive(linked.ownerNumber, false);
    privado.setOwnerPaused(linked.ownerNumber, false);
    privado.setOwnerPanelActive(linked.ownerNumber, false);
  }

  assert.equal(groups.getGroupConfig('111@g.us').authorized, false, 'el grupo A quedó desconectado');
  const rtj = privado.getOwner('529934076547');
  assert.equal(rtj.active, false, 'el privado de Rtj se apagó con la cascada');
  assert.equal(rtj.panelActive, false, 'el panel de Rtj se apagó con la cascada');
  assert.equal(rtj.paused, false);
  const ana = privado.getOwner('521234567890');
  assert.equal(ana.active, true, 'el privado de Ana sigue prendido');
  assert.equal(ana.panelActive, true, 'el panel de Ana sigue prendido');
  assert.equal(groups.getGroupConfig('222@g.us').authorized, true, 'el grupo B sigue autorizado');

  // Reactivación SOLO-privado: Rtj vuelve a ingresar el número en el
  // sub-menú de chat privado y lo prende. Funciona solo en privado: el
  // grupo A sigue desconectado.
  privado.upsertOwner({ ownerNumber: '529934076547', ownerName: 'Rtj', panelActive: true });
  privado.setOwnerActive('529934076547', true);
  const back = privado.getOwner('529934076547');
  assert.equal(back.panelActive, true);
  assert.equal(back.active, true);
  assert.deepEqual(canPrivateBotReply({ owner: back, conv: { chatEnabled: true } }), { ok: true, reason: null }, 'el privado vuelve a responder solo');
  assert.equal(groups.getGroupConfig('111@g.us').authorized, false, 'el grupo A sigue desconectado: solo-privado');
});

// ---- Aislamiento total (re-verificación v3) ----

test('aislamiento (v3): lo que Rtj carga con .url no lo sabe el bot de Ana, ni al revés', () => {
  const html = `<script>
const profiles = [["Disney+","DISNEY+","disney","Perfil individual",65]];
const accounts = [["Disney+","DISNEY+","disney","Cuenta completa",150]];
const combos = [{name:"Dúo Violeta",type:"Dúo",items:["Apple TV","Crunchyroll"],price:90}];
const procedures = [];
</script>`;
  const built = buildCatalogFromParsed(parseCatalogHtml(html));
  // Rtj importa su catálogo; Ana tiene el suyo.
  privado.setCatalogText('529934076547', 'stock', built.stock);
  privado.setCatalogText('529934076547', 'combos', built.combos);
  privado.setCatalogText('521234567890', 'stock', 'Disney perfil $99, completa $199');
  assert.ok(privado.getCatalog('529934076547').stock.includes('Perfil: $65'));
  assert.ok(privado.getCatalog('529934076547').combos.includes('Dúo Violeta'));
  assert.ok(!privado.getCatalog('521234567890').stock.includes('$65'), 'el catálogo de Rtj no se filtra a Ana');
  assert.ok(!privado.getCatalog('521234567890').stock.includes('Dúo Violeta'));
  assert.ok(!privado.getCatalog('529934076547').stock.includes('$99'), 'el catálogo de Ana no se filtra a Rtj');
  // Ni los grupos saben lo del privado ni al revés.
  assert.ok(!groups.getGroupConfig('111@g.us').info.stock.includes('$65'), 'el grupo no sabe lo del privado');
  assert.ok(!privado.getCatalog('529934076547').stock.includes('Grupo A'));
});

// ---- Cableado en index-render-full.js (sin importar el archivo: al importarlo arrancaría el bot) ----

const copyDir = path.dirname(new URL(import.meta.url).pathname) + '/..';
const indexSrc = fs.readFileSync(path.join(copyDir, 'index-render-full.js'), 'utf-8');
const panelSrc = fs.readFileSync(path.join(copyDir, 'panel.html'), 'utf-8');

test('cableado: el panel maestro, la activación por cliente y la cascada existen en el handler', () => {
  for (const piece of [
    'handleClientActivation',
    'canPrivateBotReply({ owner, conv })',
    "setOwnerPanelActive(ownerNumber, panelActive)",
    'buildClientActivatedReply()',
    'setChatEnabled(ownerNumber, target, true)',
    'setChatEnabled(ownerNumber, target, false)',
    "urlPath.match(/^\\/api\\/owners\\/([^/]+)\\/panel$/)",
    'disconnectedOwners',
    'setOwnerPanelActive(linked.ownerNumber, false)'
  ]) {
    assert.ok(indexSrc.includes(piece), `falta en index-render-full.js: ${piece}`);
  }
  // v11 (Rtj 2026-11-28 09:35): cuando el bot está apagado NO le contesta
  // nada a los clientes, solo a él. Los avisos de apagado/pausa/sin panel
  // ya NO se le mandan al cliente (silencio), así que el handler no debe
  // llamar a buildClientOffReply, buildClientPausedReply ni
  // buildClientNotPanelActiveReply.
  assert.ok(!indexSrc.includes('buildClientOffReply('), 'v11: el handler no manda el aviso de apagado al cliente');
  assert.ok(!indexSrc.includes('buildClientPausedReply('), 'v11: el handler no manda el aviso de pausa al cliente');
  assert.ok(!indexSrc.includes('buildClientNotPanelActiveReply('), 'v11: el handler no manda el aviso de sin panel al cliente');
  // .ayuda es su propio comando (no el mismo texto que .menu) y solo para el admin.
  assert.ok(indexSrc.includes('PRIVATE_ADMIN_HELP'), 'el handler usa PRIVATE_ADMIN_HELP');
  assert.ok(indexSrc.includes("if (cmd === 'menu')"), '.menu tiene su propio caso');
  assert.ok(indexSrc.includes("if (cmd === 'ayuda')"), '.ayuda tiene su propio caso');
  assert.ok(indexSrc.includes("['apagar', 'ayuda'].includes(parsed.cmd)"), 'un cliente que mande .ayuda recibe el aviso de solo-admin');
  // La puerta del panel también está en el flujo del cliente (no solo en .activar).
  assert.ok(indexSrc.includes('const gate = canPrivateBotReply({ owner, conv })'));
  assert.ok(indexSrc.includes('if (!gate.ok) return;'));
});

// ---- Panel: layout por grupo y modal del privado ----
// NOTA v4 (Rtj 2026-11-27 17:09): el layout de v3 quedó reemplazado por el
// rediseño v4. Las afirmaciones de abajo son las de v4; el detalle fino
// (aria-label en cada botón, orden de los botones, sin "Reactivar") está
// en tests/test-cuarta-vuelta-27nov.js.

test('panel: cada grupo muestra nombre y teléfono, Desconectar arriba y Pausa/Activar abajo en el lateral derecho', () => {
  assert.ok(panelSrc.includes('group-row'), 'fila del grupo (info a la izquierda, acciones a la derecha)');
  assert.ok(panelSrc.includes('group-side'), 'columna lateral derecha con los dos botones apilados');
  assert.ok(panelSrc.includes('Teléfono: '), 'el teléfono del grupo se muestra como texto');
  assert.ok(panelSrc.includes('Desconectar definitivamente'), 'botón Desconectar definitivamente');
  assert.ok(panelSrc.includes('togglePause'), 'botón Pausa/Activar');
  assert.ok(!panelSrc.includes('Reactivar'), 'ya no se usa la palabra "Reactivar"');
  assert.ok(panelSrc.includes('form-actions'), 'los botones del formulario van en su fila');
  assert.ok(panelSrc.includes('Bots de chat privado'), 'hay botón general para abrir el panel privado');
  assert.ok(panelSrc.includes('openPrivModal()'), 'el botón general abre el modal');
});

test('panel: el privado es un modal con botón Cerrar, registro por número y Prender/Apagar maestro', () => {
  assert.ok(panelSrc.includes('id="privModal"'), 'el modal existe');
  assert.ok(panelSrc.includes('role="dialog"'), 'el modal es un diálogo accesible');
  assert.ok(panelSrc.includes('aria-modal="true"'), 'el modal marca aria-modal');
  assert.ok(panelSrc.includes('✕ Cerrar'), 'el modal tiene botón Cerrar');
  assert.ok(panelSrc.includes('closePrivModal'), 'hay función para cerrar el modal');
  assert.ok(panelSrc.includes("e.key === 'Escape'"), 'Escape cierra el modal');
  assert.ok(panelSrc.includes('openPrivModal'), 'hay función para abrir el modal');
  assert.ok(panelSrc.includes('Bots de chat privado'), 'hay botón general para abrir el panel privado');
  assert.ok(panelSrc.includes('toggleOwnerPanel'), 'botón Prender/Apagar maestro por bot privado');
  assert.ok(panelSrc.includes('/panel'), 'el botón maestro llama al endpoint del panel');
  assert.ok(panelSrc.includes('privPanelActive'), 'el registro tiene el checkbox de activar desde el panel');
  assert.ok(panelSrc.includes('El panel manda'), 'el modal explica que el panel manda');
  assert.ok(panelSrc.includes("disconnectedOwners"), 'al desconectar un grupo se avisa de la cascada al privado');
});
