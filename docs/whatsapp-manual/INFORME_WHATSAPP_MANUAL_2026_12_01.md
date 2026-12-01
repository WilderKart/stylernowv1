# WhatsApp manual (Click to Chat · `wa.me`) — informe técnico

Fecha: 2026-12-01 · Estado: **implementado y probado en local; sin commit, sin migración en producción, sin despliegue.**

StylerNow prepara el mensaje con datos reales y abre WhatsApp con el chat y el texto prellenados. **La persona lo envía a mano.** Abrir WhatsApp no envía nada: el sistema no afirma envío, entrega ni lectura. No usa API, proveedor, webhooks, créditos, wallets ni cobros.

---

## 1. Diagnóstico inicial (auditoría previa a escribir código)

| Pregunta | Resultado |
|---|---|
| **Qué existía** | Un módulo de WhatsApp pensado para la **API** (migración 120, ~1.450 líneas de SQL): cuotas por plan, recargas con pago, plantillas con aprobación de Meta, campañas, lotes, 15 tablas, 2 pantallas (`/panel/whatsapp`, `/admin/whatsapp`) y un adaptador `proveedorNoConectado`. |
| **Qué funcionaba de verdad** | La contabilidad (lotes, consumos, transiciones de estado) probada con SQL. **Nada enviaba mensajes**: ninguna ruta de webhook y ningún código llamaba a las funciones de envío. |
| **Qué estaba incompleto** | Todo el envío. Además la pantalla vendía **recargas con pago** (Mercado Pago) de un servicio que no entrega nada. |
| **Qué se reutiliza** | La Agenda (`PanelCita` ya traía nombre y teléfono del cliente bajo RLS), el CRM del cliente, la agenda del profesional, `ConfirmDialog`/`Button`/`Badge`/`Card`, `_auditar`, `is_barberia_de`/`is_guardian_de_sede`, el patrón de RPC con autorización en el servidor, y los teléfonos ya guardados en formato `+57…`. |
| **Qué se adaptó** | `/panel/whatsapp` (ahora: cómo funciona + plantillas), el detalle de la reserva, una vista nueva dentro de la Agenda, la ficha del cliente y la agenda del profesional. |
| **Qué se desactivó** | Las acciones que **cobran o programan envíos** del módulo API (recargas, campañas, plantillas de Meta), en interfaz y en servidor. **Nada se borró.** |
| **Riesgos** | Que alguien pagara una recarga sin recibir servicio (mitigado); que un profesional viera contactos de citas ajenas (probado que no); que se confundiera «abrir» con «enviar» (el texto y las pruebas lo vigilan). |
| **No se creó un segundo sistema** | No hay tablas de mensajes, saldos ni estados de entrega nuevas; solo un registro manual y plantillas. |

## 2. Resumen de cambios

**Lógica pura (testeable):** `src/lib/whatsapp-manual/`
- `telefono.ts` — normaliza teléfonos a dígitos internacionales para `wa.me` (Colombia y otros países; rechaza fijos, letras, indicativos duplicados y números sin país reconocible).
- `enlace.ts` — **única** función que construye `https://wa.me/NUMERO?text=…` (codificación de tildes, emojis, saltos de línea y caracteres especiales; rechaza URLs mayores de 2.000 caracteres en lugar de truncar).
- `plantillas.ts` — 10 plantillas, variables `{cliente} {negocio} {servicio} {fecha} {hora} {profesional} {direccion}` (+ `{mapa}`), fecha y hora en la zona de la sede. **Una variable sin dato elimina su línea**: nunca queda vacía, `null`, `undefined` ni `{placeholder}`.
- `reglas.ts` — qué mensajes tienen sentido según el estado de la reserva y situación de contacto (pendiente / contactado / no se pudo).

**Servidor:** `src/app/panel/whatsapp-manual/actions.ts` — preparar el mensaje de una reserva o de un cliente (bajo RLS con la sesión del usuario), registrar contacto, listar contactos, leer y guardar plantillas.

**Base de datos:** migración **217** (ver §5).

**Interfaz:** `ContenidoWhatsApp` / `DialogoWhatsApp` (vista previa editable, «Abrir WhatsApp», registro manual con confirmación) integrados en:
1. Detalle de la reserva (Agenda): botón **WhatsApp con el cliente**; tras **cancelar** o **reprogramar** se ofrece avisar al cliente.
2. Agenda: vista nueva **Por contactar** (las citas del día, su situación de contacto y el botón WhatsApp). Reutiliza las citas ya cargadas por la Agenda.
3. Ficha del cliente (CRM): **WhatsApp con el cliente** (seguimiento, agradecimiento, información, ubicación, personalizado).
4. Agenda del profesional: botón **WhatsApp** solo en sus citas.
5. `/panel/whatsapp`: explicación del flujo y **editor de plantillas por negocio**.

## 3. Archivos modificados y creados

Modificados: `src/app/panel/agenda/vista-agenda.tsx` · `src/app/panel/crm/[clienteId]/detalle-cliente.tsx` · `src/app/panel/whatsapp/actions.ts` · `src/app/panel/whatsapp/page.tsx` · `src/app/staff/agenda/vista-agenda-staff.tsx` · `src/types/database.ts` (tipos de las 2 tablas y 2 funciones).
Nuevos: `src/lib/whatsapp-manual/{telefono,enlace,plantillas,reglas}.ts` · `src/lib/whatsapp/modo.ts` · `src/app/panel/whatsapp-manual/actions.ts` · `src/app/panel/agenda/por-contactar.tsx` · `src/app/panel/whatsapp/vista-manual.tsx` · `src/components/whatsapp-manual/{contenido-whatsapp,dialogo-whatsapp}.tsx` · `supabase/migrations/217_whatsapp_manual_contactos_y_plantillas.sql` (+ `_REVERSION.sql.txt`) · `tests/whatsapp-manual.test.ts` · `tests/sql/whatsapp_manual_217.sql` · `tests/e2e/whatsapp-manual.spec.ts`.
**No se tocó** ningún archivo del módulo API (`src/lib/whatsapp/{proveedor,reglas,servidor,tipos,errores}.ts`, la migración 120, `/admin/whatsapp`), salvo `actions.ts` del panel (5 guardas).

## 4. Funcionalidades

**Implementadas y probadas** (ver §6): confirmar reserva · recordatorio · pedir confirmación · reprogramación · cancelación (coordinación **y** aviso de ya cancelada) · ubicación · agradecimiento · seguimiento · información del negocio · mensaje personalizado · vista previa editable · enlaces `wa.me` válidos · normalización telefónica · registro manual de contactos con confirmación · plantillas editables por negocio · vista «Por contactar».
**Desactivadas (conservadas):** recargas de WhatsApp, campañas, plantillas de la API, cuotas, lotes y cobros del módulo API. Se reactivan definiendo `WHATSAPP_API_ACTIVA=1` cuando exista un proveedor oficial conectado y probado (`src/lib/whatsapp/modo.ts`).
**Aplazadas:** envío automático, recordatorios automáticos, campañas masivas, recepcionista, webhooks, historial de entrega/lectura, wallets.

Reglas de producto aplicadas:
- **Honestidad:** el flujo dice «Abrir WhatsApp», nunca «Enviar». El registro es una **declaración del usuario** («Contacto realizado (marcado por el negocio)», «Cliente respondió (registrado manualmente)»), con diálogo de confirmación; abrir WhatsApp **no registra nada**.
- **Datos incompletos:** «Ubicación» exige dirección o mapa; recordar/confirmar una cita pasada se rechaza; no se ofrece «confirmar» una cita cancelada ni «agradecer» una que no ocurrió.
- **Cancelación:** antes de cancelar, el mensaje es de coordinación (no afirma que ya esté cancelada); después de cancelar, dice que quedó cancelada. **Abrir WhatsApp nunca cancela ni reprograma.**

## 5. Migración 217 (solo local; **no aplicada en producción**)

Dos tablas nuevas, pequeñas, y dos funciones. Reversible (`217_…_REVERSION.sql.txt`, que borra solo lo creado por esta migración).

| Objeto | Qué es |
|---|---|
| `contacto_cliente_manual` | Registro **manual**: negocio, reserva (opcional), cliente, motivo, estado (`PENDIENTE`/`CONTACTO_REALIZADO`/`NO_SE_PUDO_CONTACTAR`/`CLIENTE_RESPONDIO`), quién registró y cuándo. Un registro por (negocio, cliente, motivo, reserva) y día: repetir **actualiza**, no duplica. |
| `plantilla_whatsapp_manual` | Texto base por negocio y tipo (5–900 caracteres). Sin fila = plantilla por defecto. |
| `whatsapp_manual_registrar_contacto(…)` | Único camino de escritura de contactos. El negocio y el cliente **salen de la reserva**, no del navegador. |
| `whatsapp_manual_guardar_plantilla(…)` | Solo el dueño; valida variables, largo y tipo; `NULL` restablece. |

**Permisos y RLS** (nuevos; no se modificó ninguna política existente):
- Las tablas solo se **leen** (RLS); `authenticated` no tiene `INSERT/UPDATE/DELETE`; `anon` no tiene nada.
- Registrar un contacto: **dueño** del negocio, **guardián** de la sede de la reserva, o el **profesional asignado a esa cita**. Sin reserva (ficha del cliente): solo dueño o guardián, y el cliente debe tener reservas en ese negocio.
- Leer contactos: dueño; el guardián de la sede; el profesional solo los de **sus** citas; quien registró.
- Plantillas: lectura para quien tiene acceso interno al negocio; **escritura solo del dueño**.
- Cada registro y cada cambio de plantilla quedan en `evento_auditoria` (actor y negocio).
- Decisión: el **registro de contactos no exige suscripción operativa** (un negocio restringido aún puede «cumplir las citas ya confirmadas» y esto no cuesta nada); la **edición de plantillas sí** (es configuración).

## 6. Pruebas y resultados

**Ejecutadas y en verde:**

| Prueba | Resultado |
|---|---|
| Unitarias `tests/whatsapp-manual.test.ts` (teléfonos, enlaces, mensajes, plantillas, reglas por estado) | **33/33** |
| Suite completa del proyecto (`vitest`) | **435 pasan**, 30 omitidas (las de autorización con base aislada, ya ejecutadas en la ronda anterior) |
| SQL `tests/sql/whatsapp_manual_217.sql` contra la base aislada con negocios A y B | **13 comprobaciones OK** |
| Prueba de mutación: se rompió a propósito la autorización y la política de lectura | **La suite las detectó** (falla 4a y 4c) |
| Suites SQL existentes con la 217 aplicada: `rls_cross_tenant`, `seguridad_regresion` | **pasan** |
| E2E del WhatsApp manual (`tests/e2e/whatsapp-manual.spec.ts`): 8 escenarios × 3 tamaños (390 / 768 / 1440 px), corrida limpia | **24/24** (ver §6.1) |
| E2E general de perfiles y accesibilidad (`fase3-recorridos`), regresión | **33/33** |
| `tsc` | sin errores |
| `eslint` de los archivos tocados | sin avisos |
| `check:auth` | sin problemas |
| `npm run build` (producción local) | exit 0 |

### 6.1 Qué cubren las pruebas E2E (navegador real, base local)
1. **Flujo completo:** vista previa con datos reales (nombre, servicio, hora `3:00 p. m.`, dirección) y sin `null`/`undefined`/`{}` · el usuario **edita** el texto · el enlace es `https://wa.me/573001234567?text=…` y su texto decodificado es **idéntico** al editado · se abre en pestaña nueva (`noopener`) · **abrir no registra nada** · el registro exige **confirmación** y cancelar no registra · tras registrar, la cita pasa a «Contacto realizado» y baja el contador de pendientes.
2. **Cliente sin teléfono:** se explica por qué y **no existe** el enlace; el botón queda deshabilitado.
3. **Detalle de la reserva** en la Agenda ofrece WhatsApp; cambiar de tipo prepara otro mensaje.
4. **Plantillas:** variable inexistente rechazada; guardar; se usa en el mensaje con datos reales; restablecer. El módulo de la API (recargas, campañas, cuota) **no aparece**.
5. **Profesional:** ve solo **sus** citas (la cita sin profesional no aparece) y puede abrir WhatsApp en ellas.
6. **Cliente:** no accede a `/panel/whatsapp`.
7. **Cancelar y avisar:** antes de cancelar el mensaje es de coordinación; **abrir WhatsApp no cancela**; tras cancelar de verdad se ofrece avisar y el mensaje dice «quedó cancelada».
8. **Accesibilidad básica** de las pantallas nuevas: nombres accesibles, etiquetas, objetivos táctiles ≥ 24 px y sin desbordamiento.
La ventana de `wa.me` se **intercepta**: la prueba verifica la URL con la que se abriría; no sale a internet.

### 6.2 SQL (13 comprobaciones)
Registro idempotente por día/motivo/reserva · negocio y cliente derivados de la reserva · auditoría con actor y negocio · sin `INSERT/UPDATE/DELETE` directo (incluido `anon`) · **negocio A, intruso y el propio cliente no registran ni ven nada del negocio B** (reservas y fichas de cliente) · el profesional solo opera sus citas · el guardián opera en su sede · validaciones (`ENVIADO` rechazado) · plantillas: solo el dueño las edita, no se ven desde otro negocio · **ningún saldo ni consumo cambia** (`whatsapp_*` y `credito_ia_*` idénticos antes y después).

## 7. Errores encontrados y corregidos durante el trabajo
- La suite SQL reveló que el negocio de la semilla estaba **restringido** (ciclo vencido): llevó a decidir que el registro de contactos no exija suscripción operativa (§5).
- Un `$$` convertido en `$` por mi propio script en la prueba SQL (corregido).
- E2E: el banner de cookies y el de notificaciones tapaban botones en móvil (llegan con retraso); el límite de intentos de login se agotaba con decenas de ingresos; una redirección del cliente (`ERR_ABORTED`); dos selectores; **datos residuales entre corridas** (un registro y una plantilla que dejó una corrida fallida) y **datos sembrados «para mañana» que quedaron en el pasado al cruzar la medianoche de Bogotá**. Todos eran de la prueba, no de la función. La suite ahora **siembra y limpia sus propios datos locales** con fechas relativas al día en que corre.
- Un test mío («sin consumo de saldo») era una tautología: se reemplazó por una comparación real de saldos antes y después.

## 8. Lo que NO se comprobó (hay que decirlo)
- **No se probó en un dispositivo real** que `wa.me` abra la app de WhatsApp en móvil ni WhatsApp Web/Escritorio. Se verificó el **formato oficial de la URL** y que se abre en una pestaña nueva; el comportamiento de WhatsApp en cada plataforma depende de WhatsApp. **Conviene una prueba manual con un celular y con un computador antes de publicar.**
- **Reprogramación**: el mensaje y la oferta tras reprogramar están probados por pruebas unitarias del texto y revisión de código, **no** con un E2E de reprogramación completa.
- La migración 217 **no se ha aplicado en producción** y el código **no está desplegado**.
- La prueba de teléfonos sin «+» asume Colombia: un número extranjero escrito sin indicativo que empiece por 3 y tenga 10 dígitos se interpretará como colombiano (documentado en el código y en las pruebas).
- Tarifa, privacidad y consentimiento: este flujo **no envía** mensajes desde StylerNow; el negocio los envía desde su propio WhatsApp y es responsable de contar con la autorización del cliente. **No se creó ningún registro de consentimiento por canal** (queda para la fase de la API).

## 9. Riesgos restantes
- Un usuario puede **declarar** «contacto realizado» sin haberlo enviado: es un registro manual por diseño y la interfaz lo dice.
- Los clientes sin teléfono válido no se pueden contactar por este medio (se explica en pantalla).
- `perfil.telefono` no está verificado (viene del registro); un número equivocado abrirá el chat de otra persona. El negocio revisa el número antes de enviar.
- Si más adelante se reactiva la API, `/panel/whatsapp` mostrará dos bloques `<main>`: habrá que fusionarlos.

## 10. Compatibilidad con una futura API oficial
Nada del flujo manual depende de la API ni la estorba: las tablas nuevas son independientes de `whatsapp_*`, el módulo API está íntegro y reactivable con una bandera, y el registro manual, las plantillas y los enlaces `wa.me` seguirán funcionando como alternativa. `construirEnlaceWhatsApp` y `normalizarTelefonoWhatsApp` son reutilizables (por ejemplo, para validar el número antes de enviar por API).

## 11. Producción
**Sin cambios.** Para publicar hace falta: (1) tu autorización, (2) aplicar la migración 217 en producción **antes**, (3) commit solo de los archivos de este informe y push, (4) prueba manual con un celular real. La migración es aditiva (dos tablas y dos funciones nuevas) y reversible.

## 12. Recomendaciones para la siguiente fase
1. Probar `wa.me` con un celular y un computador reales antes de publicar.
2. Añadir un E2E de reprogramación completa.
3. Si el negocio lo pide, un recordatorio visual en la Agenda (insignia en la vista Día de las citas «pendientes de contacto»).
4. Cuando se avance a la API: consentimiento por negocio, canal y finalidad (diseñado en la Fase 1 de IA y WhatsApp) antes de cualquier envío automático.
