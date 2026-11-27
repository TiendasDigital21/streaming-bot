# Bot de grupos de WhatsApp — Modificaciones: asistente privado

Copia de trabajo bajo `~/workspace/whatsapp-bot/modificaciones-privado/`.
**NO desplegar todavía.** Los originales en `~/workspace/whatsapp-bot/` NO se tocaron
(hay un test que lo verifica: `tests/test-grupos-intactos.js`).
El despliegue real se planea DESPUÉS del 17 dic 2026 (migración a Supabase).

## Qué se implementó

### 1. Asistente privado (mismo bot, mismo número)
El bot también contesta en chats privados (antes los ignoraba). Es
**conversacional, no por comandos**: el cliente solo escribe normal y el bot
responde conversando. No hay menú de comandos para el cliente.

Flujo del cliente (decidido por Rtj):
saludo ("buenos días, ¿le puedo ayudar en algo?") → pregunta perfil o
completa → manda stock/precios → recomienda combo SOLO con los precios que
el admin subió (los combos NO van hardcodeados: salen de `.combos`, `.stock`
o `.url` con el catálogo; sin combos subidos no recomienda nada) → con
"quiero" manda los datos bancarios y pide el comprobante tras la
transferencia → detecta la imagen del comprobante y responde "Ok, unos
minutos por favor, en un momento le entregamos su acceso" y avisa al admin
→ **Rtj manda los accesos manualmente (el bot NO los entrega)**. Si el
cliente tarda 10 minutos, el bot le hace seguimiento; 10 minutos después,
lo despide.

El comprobante NO se lee por OCR por ahora: el bot solo detecta la imagen,
responde como persona y avisa al admin. El análisis a fondo del comprobante
se irá viendo después.

Plataformas del combo: Disney, Netflix, Prime Video, Crunchyroll, ViX
Premium, YouTube Premium, Apple TV, Claro Video, Universal+ (ej. Paramount
perfil $65).

### 2. Comandos del administrador (solo en privado, solo por texto)
No hay botones dentro de WhatsApp. Solo estos:

| Comando | Qué hace |
|---|---|
| `.activar` / `.on` | Prender el asistente privado |
| `.apagar` / `.off` | Apagar el asistente privado |
| `.activar <número>` / `.apagar <número>` | Prender/apagar el bot SOLO en el chat de ese cliente (v3) |
| `.ayuda` | Ayuda corta del admin: cómo funciona cada comando (v3) |
| `.stock [info]` | Guardar o ver la lista de stock y precios |
| `.pago [info]` | Guardar o ver los datos bancarios (para transferir) |
| `.guardar [número]` | Guardar una conversación curada para que el bot aprenda |
| `.conversaciones` | Ver las conversaciones con clientes (referencia para el aprendizaje) |

- **Encendido/apagado POR CHAT (v3, Rtj 2026-11-27 16:59):** el bot
  contesta al principio, pero si un cliente no va a comprar, el admin manda
  `.apagar <número>` y el bot ya no le contesta en ESE chat hasta que lo
  vuelva a prender con `.activar <número>`. Sin número es el asistente
  completo (global). El cliente también puede mandar `.activar` en su chat
  para volver a prenderlo, pero SOLO si el rentero está activado en el
  panel (el panel manda).
- **`.ayuda` (v3, Rtj 2026-11-27 17:04):** ayuda corta SOLO para el admin:
  explica `.stock`, `.combos`, `.guardar`, `.url`, `.activar`, `.apagar`
  (y `.pago`, `.conversaciones`, `.ver`, `.borrar`, `.responder`, `.saber`,
  `.olvidar`) — cómo funciona cada uno y cómo usarlo para mayor
  eficiencia. El cliente sigue sin ver menú de comandos; si un cliente
  manda `.ayuda`, recibe el aviso de solo-admin. `.menu` sigue siendo el
  menú corto.
- **El panel manda (v3):** si el asistente no está prendido desde el panel
  (interruptor maestro), `.activar` NO funciona en el chat, ni el del
  rentero ni el del cliente (puerta de pago: si el cliente no pagó, no se
  activa). El bot solo responde si: panel prendido + asistente prendido +
  sin pausa + chat prendido (`canPrivateBotReply`).

Herramientas secundarias del admin (funcionan, no se anuncian en el menú):
`.ver <número>`, `.borrar <número> <línea>`, `.responder <número> <texto>`,
`.saber`, `.olvidar <id>`, `.info`, `.combos [info]`, `.<plataforma> [info]`
(ej. `.disney Perfil $65, Completa $150`).

- **`.stock`**: Rtj sube su lista en privado y el bot la guarda; cuando un
  cliente pregunta un precio, el bot busca en esa lista y responde con los
  precios de la lista (ej. Disney perfil $65, completa $150).
- **`.pago`**: Rtj lo guarda con `.pago [datos]`; el bot lo muestra al
  cliente cuando dice que quiere comprar (después de elegir perfil/completa
  o combo) y pide el comprobante tras la transferencia. Si no está
  configurado, el bot NO inventa datos: le dice al cliente que el admin se
  los compartirá y avisa al admin.
- **`.guardar`**: ver "Aprendizaje" abajo.
- **`.url` (OCULTO, solo para el admin, no aparece en ningún menú)**:
  `.url [espacio] [URL]` — el bot lee la URL y carga la información en el
  catálogo de ese rentero. Con el catálogo de Neocities
  (`https://streaming824.neocities.org`) saca los precios de perfiles,
  cuentas completas, combos y trámites y actualiza stock/combos/precios
  (verificado en vivo: 31 perfiles, 14 cuentas completas, 25 combos, 26
  trámites). Con un enlace de YouTube lo reconoce como video y responde con
  el enlace listo para abrir. Con otra página intenta sacar líneas de
  precios; si no hay nada, avisa. Solo LEE la URL: **no modifica Neocities
  ni ninguna página**. La idea de actualizar el catálogo desde el chat queda
  aplazada para después, con Telegram (decisión de Rtj 2026-11-27 16:48).
- **`.play`: NO existe.** Rtj lo descartó (2026-11-27 16:48): es lo de
  menos. En WhatsApp el bot no puede poner un reproductor dentro del chat;
  solo pasa el enlace y el cliente lo abre (eso ya lo hace `.url` con un
  enlace de YouTube).

### 3. Aprendizaje del bot privado (como la IA de Meta Business)
El bot guarda las conversaciones y aprende a responder como Rtj:

1. El admin revisa cada conversación con `.conversaciones` y `.ver <número>`.
2. Responde él mismo con `.responder <número> <texto>`.
3. **Borra** las partes que el bot NO debe aprender con
   `.borrar <número> <línea>` (o un rango, ej. `2-4`).
4. Con `.guardar <número>` el bot guarda la conversación curada como pares
   pregunta/respuesta en la base de conocimiento de ese rentero.
5. Cuando otro cliente pregunte algo similar, el bot busca en las
   conversaciones guardadas y responde con la respuesta aprobada, como si
   fuera el administrador.

**NO es entrenamiento de un modelo**: es recuperación de respuestas
aprobadas por el administrador (búsqueda por coincidencia de palabras/frases,
umbral 0.5). Así el bot responde cada vez más natural, como Rtj. Con
`.saber` se ve lo aprendido y con `.olvidar <id>` se borra algo mal aprendido.

### 4. Independencia total por rentero
Si 10 personas rentan, las 10 tienen su bot de grupo independiente Y su bot
privado independiente. Cada rentero activa su bot privado con el número de
teléfono con el que se registró; catálogo, clientes, conversaciones y
conocimiento no se cruzan (todo va por `ownerNumber`).

Enrutado de un cliente: (1) conversación previa con un rentero → ese rentero
(fijo); (2) cliente miembro del grupo de un solo rentero → ese rentero;
(3) si no hay forma de saberlo → el primer rentero activo (dueño del bot).
Si el cliente está en grupos de varios renteros, gana el primero y se marca
ambiguo — **pendiente de confirmar con Rtj** (otra opción: preguntarle al
cliente de qué tienda es, o que cada rentero tenga su propio número de bot).

**Aislamiento total verificado con tests** (`tests/test-segunda-vuelta-27nov.js`
y `tests/test-tercera-vuelta-27nov.js`):
lo que el admin pone en SU chat privado no lo sabe ningún bot de cliente;
el bot privado del cliente A no sabe los precios/datos del cliente B; ningún
bot privado sabe lo que hay en los grupos; el bot de un grupo no sabe lo de
otro grupo. Los tests intentan cruzar datos entre renteros (mismo cliente,
misma pregunta, catálogos distintos) y confirman que no se filtran.
**Re-verificado en v3:** el mismo cliente apagado con un rentero sigue
activo con otro; lo que Rtj carga con `.url` no lo sabe el bot de Ana; la
desconexión de un grupo solo apaga el privado de ese rentero.

### 5. Panel web
- **Layout v4 (Rtj 2026-11-27 17:09, reemplaza el layout de v3):**
  ordenado y sin conflictos entre botones, con ACCESIBILIDAD COMPLETA
  para lector de pantalla (Rtj es ciego). Arriba: solo el formulario de
  registro (nombre del grupo, número de teléfono, enlace del grupo y
  botón de aprobar grupo); sin botones de desconectar ni de pausa en esa
  zona. El botón de Menú / Panel privado ("Bots de chat privado") va a
  un lado del botón de aprobar grupo (lateral izquierdo), sin interferir
  con las casillas ni con la lista ni con los botones de desconectar y
  pausa. Abajo: lista VERTICAL de grupos activos (uno debajo del otro,
  como escalerita); en cada fila, al final en el LATERAL DERECHO, dos
  botones apilados: arriba **Desconectar definitivamente**, abajo el
  botón **Pausa / Activar** (UN SOLO BOTÓN que cambia de nombre y de
  color: grupo activo dice "Pausa" en ámbar, grupo pausado dice
  "Activar" en verde; usa "Activar", NO "Reactivar"). El botón
  Autorizar/Revocar queda en la zona de info de cada fila, fuera del
  lateral derecho. Los bots privados en el modal usan el mismo patrón
  (Desconectar arriba, Pausa/Activar abajo; el interruptor maestro
  Prender/Apagar panel en la zona de info).
- **Accesibilidad del panel (v4):** todos los botones tienen `aria-label`
  que nombra la acción y el grupo o rentero al que aplica; todos los
  campos tienen su `<label>`; los mensajes de estado usan
  `aria-live="polite"`; las listas de grupos y de privados son listas
  semánticas (`ul`/`li` con `role="list"`/`role="listitem"`); los estados
  se muestran como texto ("Activo", "Pausado", "Teléfono: ..."), sin
  emoji que el lector de pantalla leería en voz alta.
- **Panel privado como MODAL (v3, se mantiene en v4):** al pulsar "Bots
  de chat privado" (a un lado del botón de aprobar grupo) se abre un
  modal (mitad de pantalla en escritorio, pantalla completa en móvil)
  con botón **Cerrar** (también cierra con Escape o tocando fuera, y al
  cerrar el foco vuelve al botón que lo abrió). Dentro está el panel de
  bots de chat privado: se ingresa el **número de teléfono** (también si
  el cliente NO tiene bot en un grupo) para vincularlo al chat privado
  del cliente y se pone **Activar** (checkbox "Activar ahora desde el
  panel", prendido por defecto). Después el cliente manda `.activar` en
  su chat y empieza a funcionar (solo si el panel lo prendió).
- **Interruptor maestro del panel (v3):** cada bot privado en el modal tiene
  su botón **Prender panel / Apagar panel** (además de Pausa/Activar y
  Desconectar). El panel manda: sin panel prendido, `.activar` no funciona
  en el chat.
- **Desconexión en cascada (v3):** al desconectar un grupo, el bot sale del
  grupo Y automáticamente se desconecta también el bot privado de ese
  rentero (panel, asistente y pausa apagados). El panel avisa de la cascada.
  Rtj puede volver a ingresar el número solo en el modal y prenderlo: así
  funciona SOLO en el chat privado y ya no en el grupo. La cascada es en un
  solo sentido: desconectar el privado NO desconecta el grupo.
- Tarjeta de registro del asistente privado (nombre + teléfono del admin +
  enlace del grupo). También se puede registrar el rentero al unir un grupo
  (campos opcionales en la tarjeta de unir grupo). Unir un grupo NO prende
  el panel del privado: son dos acciones diferentes, una para el bot de
  grupo y otra para el de chat privado.
- **Nombre del bot (opcional)**: al activar el bot privado desde el panel
  se le puede poner un nombre (lo pone Rtj o el cliente). Se guarda por
  rentero y se ve en la lista de asistentes registrados.
- **Precio de referencia en el panel**: bot de grupo $40 · bot privado +$30
  (los dos $70). Solo texto de referencia, no es cobro automático.
- Botón **Pausa/Activar por grupo** (v4: un solo botón, cambia de nombre y
  de color): el bot queda en silencio pero NO se desconecta; sirve si el
  cliente quiere renovar pero se le olvidó y paga hasta una semana después.
- Botón **Desconectar por grupo**: el bot sale del grupo y libera el lugar
  para otro grupo/cliente nuevo.
- En el historial del panel aparece el bot ya conectado (como antes).

### 6. Hosting
El bot privado corre en el **mismo servicio Render** que el bot de grupos
(`streaming-bot`) y se mantiene despierto con el **mismo UptimeRobot**
(`streaming-digitalbot`). **No se crea otro monitor ni otro servicio.**
No hacen falta variables de entorno nuevas: `DATABASE_URL` ya existe.

### 7. Migración a Supabase (preparada, sin aplicar)
Ver `migration/README.md`. La base temporal `whatsapp-bot-db` vence el
**20 dic 2026**; la migración se hace el **17 dic**. `migration/schema.sql`
crea las 7 tablas (3 actuales + 4 nuevas del privado) y
`migration/migrate.js` copia `wa_auth`, `groups_db` y `timers_db` de Render a
Supabase con conteos de verificación.

## Archivos

### Nuevos (en esta copia)
- `privado-logica.js` — lógica pura del asistente privado (sin dependencias):
  flujo del cliente, combos, base de conocimiento, comandos de admin.
- `privado.js` — persistencia local (JSON) del privado.
- `pg-privado.js` — persistencia en PostgreSQL del privado (misma API).
- `tests/test-privado-logica.js`, `tests/test-privado-requisitos-27nov.js`,
  `tests/test-privado-store.js`, `tests/test-grupos-intactos.js`,
  `tests/test-segunda-vuelta-27nov.js`,
  `tests/test-tercera-vuelta-27nov.js`,
  `tests/test-cuarta-vuelta-27nov.js` — pruebas.
- `migration/schema.sql`, `migration/migrate.js`, `migration/README.md`.
- `versions/v1-2026-11-27/` — snapshot de la primera vuelta.
- `versions/v2-2026-11-27/` — snapshot de la segunda vuelta (.url, combos
  desde stock, comprobante, aislamiento total, nombre del bot).
- `versions/v3-2026-11-27/` — snapshot de la tercera vuelta (encendido por
  chat, panel maestro, modal de privados, cascada grupo -> privado,
  `.ayuda` del admin).
- `versions/v4-2026-11-27/` — snapshot de la cuarta vuelta (rediseño del
  panel v4: layout ordenado, Pausa/Activar, botón de Menú a un lado del
  botón de aprobar grupo, accesibilidad completa para lector de pantalla).

### Modificados (solo en esta copia)
- `index-render-full.js` — handler de privados, endpoints del panel
  (pause/disconnect por grupo y por rentero, registro de renteros), chequeo
  de `paused` en grupos y bienvenidas, arranque del vigilante de seguimiento,
  comando `.url` (oculto) y registro con nombre del bot. En v3: puerta del
  panel (`canPrivateBotReply`), activación por cliente (`.activar` en el
  chat del cliente), encendido/apagado por chat (`.activar`/`.apagar`
  `<número>`), endpoint del interruptor maestro
  (`/api/owners/:number/panel`), cascada al desconectar un grupo y `.ayuda`
  del admin (separada de `.menu`).
- `store.js`, `pg-store.js` — `paused: false` por defecto, `setGroupPaused`,
  `disconnectGroup` (patrón Tienda).
- `privado.js`, `pg-privado.js` — `botName` en el registro del rentero. En
  v3: `panelActive` (interruptor maestro, `setOwnerPanelActive`), `chatEnabled`
  por conversación (`setChatEnabled`), `getDefaultOwner` exige panel
  prendido, el vigilante de seguimiento no toca chats apagados.
- `privado-logica.js` — en v3: `canPrivateBotReply`, respuestas de
  `.activar` del cliente, `.ayuda` del admin (`PRIVATE_ADMIN_HELP`), menú
  con encendido por chat.
- `panel.html` — en v3: layout por grupo (nombre + teléfono, Pausa lateral,
  Desconectar y Panel privado abajo), panel privado como modal con botón
  Cerrar, botón general "Bots de chat privado", botón Prender/Apagar maestro
  por bot privado y aviso de la cascada al desconectar un grupo. En v4:
  rediseño completo del layout (formulario solo arriba, lista vertical de
  grupos con Desconectar arriba y Pausa/Activar abajo en el lateral derecho,
  botón de Menú a un lado del botón de aprobar grupo) y accesibilidad
  completa (aria-label en cada botón, etiquetas en cada campo, estados como
  texto, sin emoji).

### Sin tocar (lógica de grupos)
Los comandos de grupo (`.menu`, `.n`, `.antilink`, `.abrir`, `.cerrar`,
temporizadores, `.bienvenida`, `.despedida`, `.kick`, `.sorteo`, etc.)
funcionan EXACTAMENTE igual. `MENU_TEXT` es byte a byte igual al original.

## Pruebas

```bash
cd ~/workspace/whatsapp-bot/modificaciones-privado
node --check <cada archivo JS tocado>
node --test tests/test-privado-logica.js tests/test-privado-requisitos-27nov.js tests/test-privado-store.js tests/test-grupos-intactos.js tests/test-segunda-vuelta-27nov.js tests/test-tercera-vuelta-27nov.js tests/test-cuarta-vuelta-27nov.js
```

Última corrida: **92 checks, 0 fallos** (2026-11-27). Cubre: flujo del
cliente, combos desde stock (sin valores por defecto), `.stock`/`.pago` por
rentero, `.on`/`.off`, aprendizaje (guardar/borrar/olvidar), enrutado por
rentero, seguimiento a los 10 min, menú corto del admin, que el cliente
nunca ve comandos, que `MENU_TEXT` y los comandos de grupo están intactos,
que los originales no se tocaron, `.url` (clasificación, parseo del catálogo
de Neocities, importación), comprobante (respuesta humana + aviso al admin),
aislamiento total entre renteros y entre grupos, y nombre del bot. En v3:
puerta del panel (`canPrivateBotReply` en sus 4 condiciones), encendido/
apagado por chat (por defecto prendido, independiente por rentero),
interruptor maestro (nuevo rentero nace apagado, `getDefaultOwner` exige
panel), activación por cliente (respuestas según qué esté apagado), cascada
grupo -> privado con reactivación solo-privado, `.ayuda` del admin (explica
cada comando, el cliente no la ve), layout del panel por grupo y modal del
privado (Cerrar, Escape, Prender/Apagar maestro). En v4 (10 checks nuevos):
el formulario no tiene botones de desconectar ni de pausa, el botón de Menú
va a un lado del botón de aprobar grupo, lista vertical de grupos con
Desconectar arriba y Pausa/Activar abajo en el lateral derecho, el botón
Pausa/Activar cambia de nombre y de color y dice "Activar" (sin
"Reactivar"), aria-label en los 10 botones (nombrando al grupo o rentero),
etiqueta en cada campo y mensajes de estado con aria-live, sin emoji que el
lector de pantalla leería en voz alta, y el modal del privado intacto.
El script de `panel.html` también se verifica con `node --check`
(extrayendo el `<script>`).
Verificación extra: `.url` contra el catálogo real en vivo
(`https://streaming824.neocities.org`): 31 perfiles, 14 cuentas completas,
25 combos, 26 trámites, con Disney perfil $65 / completa $150.

## Decisiones pendientes de Rtj (antes de cualquier despliegue)
- Regla de enrutado cuando un cliente está en grupos de varios renteros.
  (Rtj pidió que se le explique mejor, 2026-11-27 16:53; pendiente su
  respuesta: gana el primero, preguntarle al cliente de qué tienda es, o
  un número de bot por rentero.)
- (Resuelto 2026-11-27 16:44) Precio del combo de 2: ya no hay default —
  los combos salen solo de lo que el admin sube (`.combos`, `.stock` o
  `.url`).
- (Resuelto 2026-11-27 16:44) Aviso al admin cuando llega un comprobante:
  confirmado por el flujo que pidió Rtj (el bot dice "ok, unos minutos por
  favor" y Rtj entrega el acceso manualmente).
- (Descartado 2026-11-27 16:48) `.play`: no se implementa, es lo de menos.
- (Aplazado 2026-11-27 16:48) Modificar el código de Neocities desde el
  chat: no se hace por ahora; queda para después, con Telegram (Rtj tiene
  2-3 tokens de BotFather).
