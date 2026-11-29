// v13.3 (29 nov 2026): el comando .n (menciones ocultas) cita un mensaje
// falso de Estado para que arriba salga el recuadro verificado
// "StreaminBot / No mandar mensajes, soy un bot" y debajo el aviso con
// las menciones ocultas. Solo afecta al .n; los demás comandos no cambian.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync('./index-render-full.js', 'utf-8');

// El bloque del .n empieza en "firstWord === 'n'" y termina en el siguiente
// "} else if (firstWord ===".
const nStart = src.indexOf("firstWord === 'n'");
assert.ok(nStart > 0, 'no se encontró el handler del .n');
const nEnd = src.indexOf("} else if (firstWord ===", nStart);
const nBlock = src.slice(nStart, nEnd > 0 ? nEnd : undefined);

test('v13.3: el .n define mensajeFalso con la estructura pedida', () => {
  assert.ok(nBlock.includes('const mensajeFalso = {'), 'falta la constante mensajeFalso en el .n');
  assert.ok(nBlock.includes("remoteJid: 'status@broadcast'"), 'falta remoteJid status@broadcast');
  assert.ok(nBlock.includes('fromMe: false'), 'falta fromMe en falso');
  assert.ok(nBlock.includes("participant: '0@s.whatsapp.net'"), 'falta participant 0@s.whatsapp.net');
  assert.ok(nBlock.includes("conversation: 'StreaminBot\\nNo mandar mensajes, soy un bot'"), 'falta el texto StreaminBot / No mandar mensajes, soy un bot');
});

test('v13.3: mensajeFalso se crea ANTES del envío del .n', () => {
  const defPos = nBlock.indexOf('const mensajeFalso = {');
  // El envío final del .n es el que lleva el AVISO GENERAL (los anteriores
  // son las ramas .n on/off, desactivado y mensaje vacío).
  const sendPos = nBlock.indexOf('text: `📢 *AVISO GENERAL*');
  assert.ok(defPos > 0 && sendPos > 0, 'falta la definición o el envío');
  assert.ok(defPos < sendPos, 'mensajeFalso debe crearse ANTES del envío');
});

test('v13.3: el envío del .n lleva quoted: mensajeFalso', () => {
  assert.ok(nBlock.includes('quoted: mensajeFalso'), 'el envío del .n no lleva quoted: mensajeFalso');
});

test('v13.3: sendGroupMessage pasa el quoted tal cual a Baileys', () => {
  const helperStart = src.indexOf('async function sendGroupMessage');
  assert.ok(helperStart > 0, 'no se encontró sendGroupMessage');
  const helper = src.slice(helperStart, src.indexOf('}', src.indexOf('return sock.sendMessage', helperStart)) + 1);
  assert.ok(helper.includes('const out = { ...content };'), 'el helper no copia el contenido tal cual');
  assert.ok(helper.includes('return sock.sendMessage(groupJid, out);'), 'el helper no pasa el contenido a sendMessage');
});

test('v13.3: el quoted solo se usa en el .n (ningún otro envío lo lleva)', () => {
  const count = (src.match(/quoted: mensajeFalso/g) || []).length;
  assert.equal(count, 1, `quoted: mensajeFalso aparece ${count} veces, debe ser 1 (solo .n)`);
  assert.ok(!src.includes('quoted: {'), 'no debe haber otro quoted en línea');
});

test('v13.3: el .n sigue igual en lo demás (menciones, texto, on/off)', () => {
  assert.ok(nBlock.includes("const mentions = metadata.participants.map((p) => p.id);"), 'las menciones ya no salen de los participantes');
  assert.ok(nBlock.includes('text: `📢 *AVISO GENERAL*\\n\\n${restText}`'), 'el texto del aviso cambió');
  assert.ok(nBlock.includes("mentions"), 'el envío ya no lleva las menciones');
  assert.ok(nBlock.includes("if (modeArg === 'on' || modeArg === 'off')"), 'el .n on/off se perdió');
  assert.ok(nBlock.includes('if (!cfg.settings.nEnabled)'), 'la guarda de .n desactivado se perdió');
  assert.ok(nBlock.includes('if (!restText)'), 'la guarda de mensaje vacío se perdió');
});

test('v13.3: el pie de grupo sigue aplicándose al texto del .n', () => {
  assert.ok(src.includes('withGroupFooter(out.text)'), 'el helper ya no aplica el pie de grupo');
});
