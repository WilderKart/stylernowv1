# 03 · Diseño propuesto, plan de retiro de Mercado Pago, riesgos y pruebas

Fecha: 2026-12-14 · Fase 1 (auditoría). **Nada de esto está implementado ni aprobado.** Se implementa solo tras tu autorización de la Fase 2.

## 1. Principio de separación

| Operación | Recaudador | Ingreso de | Dónde se registra |
|---|---|---|---|
| Suscripción, renovación, barbero o servicio adicional de StylerNow | **Bold** | TAWILSTACK SAS | `pago` + `pago_bold` + `libro_movimiento` |
| Seña, anticipo o pago de servicio de un cliente | Banco o Nequi **de la barbería** | La barbería | `pago_reserva` (nunca `pago`, nunca libro de TAWILSTACK, nunca facturación) |

Sin Split Payments, sin custodia, sin cuenta de TAWILSTACK en este flujo, sin Bold para fondos de barberías. La clasificación tributaria definitiva queda para revisión con la contadora.

## 2. Decisión pendiente: plazo del cliente para pagar

**Lo que ya existe** (migración 008 y política `03_Payment_Rules`): al elegir horario, la reserva queda en `PENDIENTE_PAGO` con un bloqueo de **10 minutos** (`expira_at`). Si el cliente sube el comprobante, el plazo pasa a ser el de verificación del negocio (**60 min** por defecto). Si no sube nada, a los 10 minutos la cita se cancela con `PAGO_EXPIRADO` y el horario se libera.

**Cosas que pesan en la decisión**
- En el pago directo el cliente debe salir de StylerNow, abrir su app bancaria o Nequi, transferir y volver a subir una captura; 10 minutos es ajustado en un celular con poca señal o con verificación en dos pasos del banco.
- Un plazo largo mantiene un horario ocupado sin dinero; en una barbería con agenda llena eso cuesta citas.
- La misma ventana protege el cupo para los demás clientes.

**Opciones**
1. Mantener **10 min** (sin cambios, cero riesgo en el calendario).
2. **15 min solo para pago directo** (propuesto): suficiente para cambiar de app y adjuntar; el cambio se limita a la ventana inicial de reservas con medio directo activo.
3. 20–30 min: más cómodo para el cliente, mayor riesgo de bloquear horarios.

**Recomendación:** opción 2, 15 minutos. **Requiere tu aprobación antes de implementarla.** Los 60 minutos de verificación de la barbería se mantienen (ya existen y son configurables de 15 min a 24 h).

## 3. Modelo de datos propuesto (migración aditiva, nueva)

Todo aditivo, idempotente y con reversión. No se borra ni se renombra nada histórico.

**`negocio_medio_pago`** (nueva, reemplaza el uso de columnas sueltas de `negocio_medio_pago_directo`; esa tabla se conserva y se migra por copia):

| Columna | Nota |
|---|---|
| `id`, `negocio_id` | un negocio, varios medios |
| `tipo` | `NEQUI`, `DAVIPLATA`, `LLAVE`, `CUENTA_BANCARIA`, `QR`, `LINK` |
| `activo` | **interruptor por medio** |
| `titular` | nombre del titular |
| `llave_tipo` | celular, correo, documento, alfanumérica (solo para `LLAVE`) |
| `identificador` | celular de Nequi, llave, o enlace |
| `entidad`, `cuenta_tipo`, `cuenta_numero` | solo para `CUENTA_BANCARIA` (ahorros/corriente) |
| `instrucciones` | por medio (≤ 500) |
| `orden`, `updated_by`, `updated_at` | |

- Restricciones de largo y formato; ningún campo para claves, PIN, OTP ni credenciales.
- RLS idéntica a la actual: lectura y escritura solo del dueño o personal autorizado del negocio y SUPERSU; el cliente los recibe solo vía una función `medios_pago_para_reserva(p_reserva_id)` que valida que la reserva es suya.
- **Número de cuenta:** guardarlo enmascarado en listados y **cifrado en reposo** (pgcrypto con llave en Vault) o, como mínimo, nunca en logs ni en `evento_auditoria`. Decisión de seguridad a aprobar.

**Cambios en `pago_reserva`** (aditivos): `medio_id` (medio elegido), `referencia_transaccion` (texto opcional, ≤ 60), `monto_confirmado` (lo fija la barbería al verificar; por defecto el declarado), `confirmado_por`/`confirmado_at` (ya existen `revisado_*`). Se amplía el bucket para **`application/pdf`** (mismo tope 2 MB, validación por bytes mágicos `%PDF-`, más hash SHA-256).

**Vista `pago_directo_estado`** que expone los nombres `PENDING_PAYMENT`, `AWAITING_CONFIRMATION`, `CONFIRMED`, `REJECTED`, `EXPIRED`, `CANCELLED` derivados de `reserva` + `pago_reserva`, sin tocar los enums.

## 4. Flujo del cliente

1. Reserva normal → «Pagar anticipo / pago total / pagar servicio».
2. Panel con los **medios activos** de esa barbería: nombre del negocio, servicio, monto a pagar, valor restante, titular, dato copiable, instrucciones, referencia `CITA-XXXXXX`.
3. Botón **«Abrir Nequi / mi banco»** con enlace profundo cuando el dispositivo lo permita (sin pedir ni leer credenciales); si no, solo copiar.
4. El cliente paga en su app y vuelve; formulario: medio usado, valor pagado, referencia del banco (opcional), archivo (imagen o PDF).
5. La cita queda **«Pendiente de verificación»** (`AWAITING_CONFIRMATION`), sin afirmar que el dinero llegó. Contador de tiempo y botón para ver el estado.
6. Recibe aviso al confirmarse, rechazarse o vencer.

## 5. Panel de la barbería

- Nueva pantalla **«Medios de pago»** (rehace `/panel/cobros` y el bloque de medios de `/panel/pagos`): alta, edición y activación individual de Nequi, llaves y cuenta bancaria.
- **Bandeja de solicitudes** en `/panel/pagos`: cliente, servicio, barbero, cita, valor pedido y declarado, medio, referencia, comprobante (URL firmada), hora de envío y **contador regresivo** con color de urgencia.
- **Confirmar pago** (reserva → `CONFIRMADA`) y **Rechazar** (motivo obligatorio, libera el horario). Quedan `revisado_por`, fecha y hora y auditoría.
- **Permiso delegable `can_verify_direct_payments`** («Puede verificar pagos directos»): decisión del propietario del producto el 2026-12-14, ver sección 5.1. Hoy solo el dueño o SUPERSU.
- Barberos sin permiso y clientes no ven ni confirman nada.

### 5.1 Permiso `can_verify_direct_payments` (DECIDIDO, pendiente de implementar en la Fase 2)

**Principio:** no se crean roles ni tablas de roles, ni se altera el cupo de los planes. Se añade **una capacidad individual** al modelo existente (`vinculo_staff_negocio`, migraciones 158 y 161), que se evalúa en la base de datos y en el servidor.

| Rol | Alcance |
|---|---|
| Propietario (`BARBERIA`) | Siempre: consultar, confirmar y rechazar pagos de **todas sus sedes** |
| Administrador delegado (`BUSINESS_ADMIN`) | Solo si el propietario activa el permiso, dentro de su ámbito actual |
| Administrador-barbero (`ADMIN_BARBER`) | Solo si el propietario activa el permiso, dentro de su ámbito actual |
| Guardian | Puede recibirlo, **solo para los pagos de su sede asignada**; nunca los de otras sedes |
| Barbero (`BARBER`) | No lo tiene ni lo puede recibir |
| Cliente | No |
| SuperAdmin | Conserva sus facultades excepcionales de soporte, con trazabilidad |

**Funcionamiento**
- Casilla **«Puede verificar pagos directos»** en la administración de cada miembro del equipo. **Apagada para todos, incluidos los administradores y Guardianes que ya existen.**
- Solo el propietario la activa o revoca. Ningún administrador puede concedérsela a sí mismo ni a otros. Revocarla **retira de inmediato** la capacidad de nuevas confirmaciones (la comprobación se hace en cada llamada, sin caché).
- Con el permiso la persona puede: ver solicitudes de su ámbito, ver comprobantes, ver importe esperado y declarado, método usado y datos de la reserva, **confirmar** y **rechazar con motivo**.
- **No** da acceso a cuentas, llaves, Nequi ni demás configuración de cobro (siguen con los permisos administrativos actuales), ni a suscripciones Bold, pagos de TAWILSTACK o información de otras barberías.

**Responsabilidad de la verificación**
- La persona autorizada comprueba **directamente en la cuenta bancaria, Nequi o entidad de la barbería** que el dinero ingresó. Cargar un comprobante no equivale a recibir el dinero; la pantalla lo dice de forma explícita.
- Confirmar en StylerNow es la **declaración** de esa persona de que verificó el ingreso.
- Registro obligatorio en cada confirmación o rechazo: usuario, **rol**, **sede**, fecha y hora, resultado y motivo (si es rechazo) en `evento_auditoria` y en `pago_reserva`.

**Implementación propuesta (mínima)**
- Columna booleana `puede_verificar_pagos_directos` en `vinculo_staff_negocio`, por defecto `false`, con un trigger que **solo deja cambiarla al propietario** (o SUPERSU con rastro) y la apaga si el vínculo pasa a `SUSPENDIDO` o `RETIRADO`.
- Función `puede_verificar_pago_directo(p_pago_id)`: propietario → sí; SUPERSU → sí (auditado); vínculo `ACTIVO` con la capacidad y **mismo negocio**; si es Guardian, la `sede` de la reserva debe ser su `sede_activa_id`; barbero y cualquier otro → no. Reemplaza a `_es_dueno_o_supersu` dentro de `verificar_pago_reserva` y `anular_cita_por_pago_invalido`.
- Políticas de lectura de `pago_reserva`, comprobantes (URL firmada) y reserva ligadas a la misma función; la pantalla `/panel/pagos` pasa a admitir `ADMIN` y `GUARDIAN`, pero **solo muestra** la bandeja; la configuración de medios se mantiene exclusiva del propietario.
- Una migración aditiva con reversión; ninguna tabla de roles nueva; sin cambios en cupos.
- Pruebas: cada rol con y sin permiso; Guardian de la sede A frente a un pago de la sede B (debe fallar); un administrador intentando concederse el permiso (debe fallar); revocar y reintentar confirmar (debe fallar al instante); acceso por llamada directa a la API/RPC sin pasar por la interfaz.

## 6. Bloqueo de horario y expiración (no cambia el motor)

Se **reutiliza** lo que ya protege el calendario: restricción `EXCLUDE USING gist` y `expirar_reservas_vencidas()` con pg_cron cada 5 min. La Fase 2 no toca ese motor salvo (a) la ventana inicial de 15 min, si aprobaste la opción 2, y (b) mensajes de notificación al cliente. Cualquier cambio a esas funciones va con reversión y prueba de concurrencia.

## 7. Ajustes contables

- `_anticipo_descontado_reserva` pasa a descontar **solo `VERIFICADO`** (y por el `monto_confirmado`), no el reportado.
- Rotular en historial y cierres de caja de la barbería «**Pago directo externo**».
- Prueba automática: ningún `pago_reserva` genera filas en `pago`, `libro_movimiento`, `fiscal_*` ni facturas de TAWILSTACK.

## 8. Plan de retiro de Mercado Pago (orden seguro)

**Previo:** respaldo de datos (`pago`, `pago_reserva`, `conexion_pago_negocio`, `webhook_evento`); comprobar de nuevo 0 conexiones, 0 pagos MP pendientes y 0 webhooks.

1. **Interfaz**: quitar el botón de Mercado Pago y el botón secundario «Pagar con Bold» de `/panel/suscripcion`; queda **un solo botón naranja «Pagar» que abre Bold**. Mismo cambio en adicionales, sede extra, Mi Marca, WhatsApp y Ads (hoy muestran «Pagar con MP»; pasan a Bold o quedan ocultos si la función sigue fuera de alcance).
2. **Servidor**: retirar `modal-pago-mercadopago`, `modal-actions` (parte MP), `cobro.ts`, `mercadopago.ts`, `modo-mercadopago.ts`, `sincronizar.ts`, `reembolsos.ts`, `proveedores/*` y `conexiones.ts` (partes de MP).
3. **OAuth y webhooks**: retirar `/api/pagos/mercadopago/*`, `/api/webhooks/mercadopago`, `/api/webhooks/pasarela/mercadopago`, `oauth-mercadopago.ts`, `webhook-mercadopago.ts` y la excepción en `src/proxy.ts`. Las rutas antiguas responderán 410 una release y luego se borran.
4. **Consola**: `/admin/mercadopago` y menciones en sistema, planes, reglas, adicionales y facturación; las páginas de historial siguen leyendo los datos antiguos con la etiqueta «Mercado Pago (histórico)».
5. **Base de datos**: **no se borra nada**. Una migración nueva (con reversión) impide crear **nuevos** pagos con `pasarela = 'MERCADOPAGO'` y bloquea nuevas conexiones. Tablas y columnas permanecen para consultar el historial.
6. **Configuración**: quitar las variables `MERCADOPAGO_*` y `NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY` de `.env.example`, de Vercel Production y del código; quitar `COBRO_RESERVAS_MERCADOPAGO` de la lista de funciones.
7. **Pruebas**: se retiran las que solo prueban MP y se añaden las de que **no se puede iniciar un cobro con MP**.
8. **Documentos**: se conservan como historial con una nota de retiro.

## 9. Pruebas requeridas (Fase 3)

Configurar Nequi, llave y cuenta · cada medio activable por separado · el cliente ve instrucciones y copia · sube imagen y PDF · rechazo de otros tipos y de > 2 MB · comprobante reutilizado · barbería confirma · barbería rechaza con motivo · vence el plazo de verificación y se libera el horario · dos clientes simultáneos sobre el mismo horario (concurrencia real) · cliente intenta subir/leer comprobante ajeno · barbería A intenta ver comprobantes de B · un barbero sin permiso intenta confirmar · pagos externos no afectan libro ni facturación de TAWILSTACK · Bold sigue cobrando y cerrando suscripciones · imposible iniciar un cobro con Mercado Pago · registros históricos siguen consultables.

## 10. Riesgos

| Riesgo | Mitigación |
|---|---|
| Romper el calendario al tocar expiraciones | No se modifica el motor; pruebas de concurrencia; reversión de cada migración |
| Datos de cuenta expuestos | RLS por negocio, función de lectura por reserva, cifrado o enmascarado, sin logs |
| Dejar a barberías sin forma de cobrar anticipos | Hoy ya no cobran por MP (apagado y 0 conexiones); el pago directo está activo |
| Tocar Bold por accidente | No se modifica `src/lib/pagos/bold` ni la migración 228; se corre la suite Bold completa |
| Borrar historial | No se elimina ninguna tabla, columna, migración ni dato |

## 11. Qué necesito de ti para la Fase 2

1. Aprobar o ajustar el **plazo inicial** (opción 1, 2 o 3 de la sección 2).
2. Aprobar el **cifrado o enmascarado** del número de cuenta.
3. ~~Permiso para verificar pagos~~ **DECIDIDO (2026-12-14):** permiso `can_verify_direct_payments`, apagado para todos, concedido solo por el propietario; propietario siempre; administradores y administradores-barbero con permiso; Guardian solo en su sede; barbero y cliente nunca. Ver sección 5.1.
4. Confirmar que **adicionales, Mi Marca, sede extra, WhatsApp y Ads** pasan a Bold cuando se habiliten (hoy están fuera de alcance).
5. Tu autorización expresa para: migración nueva en producción (con respaldo previo), retiro de código de Mercado Pago, y despliegue.
