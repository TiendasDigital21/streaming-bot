// v13.4 (29 nov 2026): al mensajeFalso del .n le faltaba el `id` en el key.
// Baileys (6.7.24) pone quoted.key.id en contextInfo.stanzaId; sin id,
// WhatsApp no muestra la cita. La v13.3 se probó en vivo el 29 nov 09:16
// y el recuadro de Estado NO salió (el .n sí funcionó: menciones + texto).
// Este arreglo solo agrega el id; nada más cambia.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync('./index-render-full.js', 'utf-8');

const nStart = src.indexOf("firstWord === 'n'");
assert.ok(nStart > 0, 'no se encontró el handler del .n');
const nEnd = src.indexOf("} else if (firstWord ===", nStart);
const nBlock = src.slice(nStart, nEnd > 0 ? nEnd : undefined);

test('v13.4: mensajeFalso.key lleva id (stanzaId para la cita)', () => {
  const defStart = nBlock.indexOf('const mensajeFalso = {');
  assert.ok(defStart > 0, 'falta la constante mensajeFalso en el .n');
  const defEnd = nBlock.indexOf('};', defStart);
  const def = nBlock.slice(defStart, defEnd);
  // El id va en su propia línea (anclar al inicio de línea para no
  // confundirlo con "remoteJid: 'status@broadcast'").
  const m = def.match(/^\s*id:\s*'([^']+)'/m);
  assert.ok(m, 'mensajeFalso.key no lleva id');
  assert.ok(m[1].length >= 10, `el id es demasiado corto: ${m[1]}`);
  assert.ok(/^3EB0[0-9A-F]+$/.test(m[1]), `el id no tiene formato de id de mensaje de WhatsApp: ${m[1]}`);
});

test('v13.4: el resto de la estructura del mensajeFalso sigue igual', () => {
  assert.ok(nBlock.includes("remoteJid: 'status@broadcast'"), 'falta remoteJid status@broadcast');
  assert.ok(nBlock.includes('fromMe: false'), 'falta fromMe en falso');
  assert.ok(nBlock.includes("participant: '0@s.whatsapp.net'"), 'falta participant 0@s.whatsapp.net');
  assert.ok(nBlock.includes("conversation: 'StreaminBot\\nNo mandar mensajes, soy un bot'"), 'falta el texto StreaminBot / No mandar mensajes, soy un bot');
  assert.ok(nBlock.includes('quoted: mensajeFalso'), 'el envío del .n no lleva quoted: mensajeFalso');
});

test('v13.4: el .n sigue igual en lo demás (menciones, texto, on/off)', () => {
  assert.ok(nBlock.includes("const mentions = metadata.participants.map((p) => p.id);"), 'las menciones ya no salen de los participantes');
  assert.ok(nBlock.includes('text: `📢 *AVISO GENERAL*\\n\\n${restText}`'), 'el texto del aviso cambió');
  assert.ok(nBlock.includes("mentions"), 'el envío ya no lleva las menciones');
  assert.ok(nBlock.includes("if (modeArg === 'on' || modeArg === 'off')"), 'el .n on/off se perdió');
  assert.ok(nBlock.includes('if (!cfg.settings.nEnabled)'), 'la guarda de .n desactivado se perdió');
  assert.ok(nBlock.includes('if (!restText)'), 'la guarda de mensaje vacío se perdió');
});
