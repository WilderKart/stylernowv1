# Facturación electrónica de StylerNow: despliegue, operación y matrices

Alcance: **solo** lo que StylerNow vende a las barberías. Señas, saldos, propinas, gift cards, membresías, reservas, ventas POS y todo cobro por la cuenta OAuth de una barbería quedan fuera.

## 1. Cómo funciona

```
pago de StylerNow APROBADO (confirmado por el servidor contra Mercado Pago)
  └─ trigger (nunca revierte el pago) ─▶ documento_fiscal (cola + registro, uno por pago)
       └─ pg_cron cada 5 min / cron diario / botón ─▶ /api/facturacion/procesar
            fiscal_tomar (lease, skip locked) ─▶ fiscal_preparar (valida, congela, reserva número)
            ─▶ marcar transmisión ─▶ proveedor (MATIAS o Yabi) ─▶ fiscal_resultado
            ─▶ archivos a bucket privado con SHA-256 ─▶ correo (un solo canal)
reintegro confirmado ─▶ reembolso_fiscal ─▶ nota crédito (solo si la factura está validada)
```

## 2. Matriz de cobros

| Cobro | `pago.tipo` / concepto | ¿Factura? |
|---|---|---|
| Plan (alta/renovación) | SUSCRIPCION / PLAN | Sí |
| Mejora | SUSCRIPCION / UPGRADE (ahora explícito) | Sí |
| Barberos, sedes, Mi Marca, publicidad | SUSCRIPCION / STAFF_EXTRA, SEDE_EXTRA, MI_MARCA, ADS_RECARGA | Sí |
| WhatsApp, IA | PAQUETE_CONVERSACIONES_WHATSAPP, PAQUETE_CREDITOS_IA | Sí |
| Transferencia verificada | pasarela TRANSFERENCIA, registrada por SuperSU | Sí |
| Seña, saldo, propina, gift card, membresía, reserva, cuenta OAuth | — | **No** |
| Cortesía / activación manual sin pago | — | No |
| Concepto desconocido o sin entorno | — | No: queda en auditoría `FISCAL_NO_CLASIFICADO` |

Criterio (`_pago_es_ingreso_stylernow` + `_fiscal_concepto`): tipo autorizado, sin reserva, sin conexión OAuth, beneficiario plataforma, pasarela conocida y concepto de la lista. `cuenta_cobro` sola no basta.

## 3. Matriz de estados

| Pago | Documento | DIAN | Archivos | Correo |
|---|---|---|---|---|
| PENDIENTE / RECHAZADO | no existe | — | — | — |
| RECHAZADO → APROBADO | PENDIENTE | — | — | — |
| APROBADO sin perfil fiscal | PENDIENTE_DATOS | no transmitido | — | — |
| APROBADO sin matriz, medio, emisor o resolución | PENDIENTE_CONFIG | no transmitido | — | — |
| APROBADO | EMITIENDO → EN_VALIDACION / INCIERTA | en curso o desconocido | — | — |
| APROBADO | RECHAZADA | rechazado | — | — |
| APROBADO | VALIDADA | CUFE | `xml_at`, `adjunto_at`, `pdf_at` | PENDIENTE → ENVIADO → ENTREGADO / REBOTADO / ERROR |

`ENTREGADO` solo llega por el webhook firmado de Resend.

## 4. Matriz de notas crédito

| Caso | Resultado |
|---|---|
| Reintegro total confirmado, factura validada | Una nota ANULACION |
| Reintegro parcial | Nota DEVOLUCION_PARCIAL; el acumulado nunca supera la factura |
| Reintegro pendiente o rechazado | Nada |
| Aviso repetido | Sin duplicado (único por reintegro) |
| Reintegro confirmado antes de validar la factura | La nota se crea al validarse |
| Excede lo facturado | Caso `REEMBOLSO_EXCEDE`, sin nota |
| Contracargo | Caso `CONTRACARGO` para decisión humana |
| Factura rechazada por DIAN | Corregir y reintentar con el mismo número |

## 5. Seguridad

| Control | Implementación |
|---|---|
| RLS | Todas las tablas nuevas; el dueño lee solo su perfil y columnas no sensibles de sus documentos; staff, clientes y anónimos, nada |
| Escritura | Solo funciones SECURITY DEFINER; internas revocadas de public, anon y authenticated |
| Consola | `requireSuperSU` en página, acción y ruta, más `is_supersu()` dentro de cada función |
| Archivos | Bucket privado sin políticas; URL firmada de 60 s tras comprobar propiedad; rutas fijadas por el servidor |
| Webhooks | HMAC sobre cuerpo crudo, tiempo constante; MATIAS deduplica por id y no cambia estados por el contenido |
| Secretos | Solo servidor; patrones añadidos a `tools/check-bundle-secrets.mjs` |
| Límites | Perfil, descargas y acciones administrativas con `limitar()` |

## 6. Guía de despliegue (requiere autorización; nada se ha aplicado en producción)

1. Copia de seguridad verificada.
2. Base primero: `219` → `220` → `221` (y antes la `218`, que sigue pendiente). Son reejecutables.
3. Verificar: `select public.fiscal_alertas('SANDBOX');`, `select jobname from cron.job;` y que el único SuperSU siga marcado.
4. Vault: `notif_despacho_url` debe apuntar a la app de producción (lo comparte con las notificaciones).
5. Desplegar el código. Con `BILLING_PROVIDER` vacío no se emite nada: los cobros se encolan.
6. En `/admin/facturacion`: emisor cotejado con el RUT, matriz tributaria firmada por el contador, medios de pago y resolución **SANDBOX**.
7. Con Yabi: confirmar con el proveedor a qué entorno pertenece `YABI_API_URL` antes de declarar `YABI_API_ENTORNO` (el sistema compara la declaración, no puede deducirlo de la URL).
   Variables de sandbox en Preview; registrar webhooks; pruebas reales del proveedor (sección 9).
8. Producción: contrato, habilitación DIAN, resolución, y solo entonces `BILLING_ENTORNO=produccion` + `BILLING_PRODUCCION_AUTORIZADA=si`. Primera factura controlada.

`fiscal_conciliar` no factura histórico: solo cobros aprobados desde que se instaló el módulo (`facturacion_control.activo_desde`).

**Reversión** (probada en local): `220_221_facturacion_REVERSION.sql.txt` y luego `219_…_REVERSION.sql.txt`, que restaura la prorrata anterior. Las tablas con evidencia se conservan. Rápido y sin tocar la base: vaciar `BILLING_PROVIDER` o pausar la cola.

## 7. Manual operativo

| Situación | Qué hacer |
|---|---|
| Pago rechazado y luego aprobado | Automático. Revisar solo si aparece `PAGO_TARDIO_SUSTITUIDO` |
| Doble cobro | Se detecta sin importar el orden: segundo cargo sobre el mismo cobro, o dos cobros de la misma obligación abiertos a la vez con un rechazo de por medio. El segundo no activa ni factura. Reintegrar en Mercado Pago (no genera nota: no hay factura de ese cargo) o aplicar a mano. La persona ve «Estamos revisando tu pago» y el equipo recibe una alerta |
| Aprobación que no se aplica sola | Cobro de más de 7 días, negocio no activo, o plan cancelado, suspendido por infracción o activado a mano: caso `PAGO_TARDIO_SUSTITUIDO` |
| Decisión sobre un caso | La consola **solo la registra**: devolver dinero, activar el servicio o emitir una nota se hace aparte |
| Timeout / INCIERTA | No hacer nada: se consulta. A los 15 minutos sin rastro se reenvía el mismo número y uuid |
| RECHAZADA | Leer motivo, corregir datos, Reintentar: se regenera con el mismo número y la versión anterior queda en el historial. Cualquier otro reenvío repite exactamente la misma emisión |
| REVISION_MANUAL | Ver historial; comprobar en el portal del proveedor antes de reintentar. Si el proveedor respondió «datos inválidos»: corregir datos y Reintentar; primero consulta y solo si no existe regenera con el mismo número |
| Número atado a una resolución reemplazada o vencida | «Liberar número» (solo si consta que no dejó documento; queda en el historial). Confirmar antes con el contador |
| Cobros sin clasificar | Revisar el evento `FISCAL_NO_CLASIFICADO`: ese cobro no se factura hasta resolverlo |
| Medio de pago nuevo | Aparece sin aprobar en la consola; asignarle código con el contador |
| PENDIENTE_DATOS | Pedir al dueño completar sus datos; se reactiva solo |
| Fallo de correo | Reenviar (solo existe con `BILLING_CORREO=resend`); nunca se reemite |
| Cola pausada (token, cupo, permiso) | Corregir en el proveedor y Reanudar |
| Numeración o resolución por agotarse | Pedir nueva resolución y activarla |
| Proveedor o DIAN caídos | Los pagos y servicios siguen. **Aplicar la contingencia que defina el contador** (Res. 165, art. 37): una factura en cola no está expedida |
| Contracargo | Revisión; no emitir nota sin criterio contable. Si una mediación ya resuelta pasa a contracargo, el caso se reabre, vuelve a avisar y conserva la decisión anterior en el historial |
| Alertas | La misma situación se avisa una vez al día; un cambio de asuntos avisa enseguida |
| Reintegro de una transferencia | Consola → Reintegro, solo cuando el dinero ya salió |
| Contracargo perdido sin reintegro informado | Resolver el caso como «gestionar nota crédito» y registrar el reintegro en la consola. Solo se admite si el caso es de la transacción facturada, y una vez por cobro |
| Yabi: «consecutivo sin identidad verificada» | Tras un envío sin respuesta, Yabi no permite probar por número que el documento sea nuestro. Verificar en su portal adquirente, total, fecha y número. Si es esta factura: «Vincular documento». Si es de otro: «Descartar consecutivo» (queda en el historial y toma el siguiente número) y revisar por qué la numeración está compartida. Si no aparece allí, escalar: no reenviar a ciegas |
| Aviso de reintegro perdido | El cron diario vuelve a leer en Mercado Pago, por turnos (10 por corrida), los cobros facturados de los últimos 180 días |

## 8. Retención

Se guardan XML, AttachedDocument, PDF, respuesta, payload y hashes. No hay borrado automático. **Plazo legal: pendiente de contador/abogado.**

## 9. Pruebas con proveedor pendientes (ninguna llamada real de emisión se ha hecho)

MATIAS sandbox: emisión aceptada y rechazada, Magic Values (`ERROR_TIMEOUT`, `ERROR_500`, `ERROR_DUPLICATE`, `ERROR_AUTH`), forma real de `/documents/xml` y `/documents/attached`, nota crédito total y parcial, webhook, `GET /documents/{uuid}` tras timeout.

Yabi: todo (sin cuenta). En particular los nombres de las consultas de notas, `voidInvoice`, enumeraciones, persona natural (hoy no se traduce: va a revisión) y consecutivo repetido.

## 10. Límites conocidos

- Un PDF o XML que el proveedor no entregue se pide hasta 40 veces, cada vez más espaciado.
- El reenvío por correo no está disponible cuando envía el proveedor o no hay canal.
- La revisión de reintegros perdidos cubre 10 facturas por día: con más volumen hay que subir la frecuencia.
- Posible falso positivo: dos compras del mismo paquete sin identificador de compra, abiertas a la vez y con un rechazo, van a revisión.
- Que MATIAS y Yabi no dejen documento al responder «datos inválidos» está sin verificar en sandbox; por eso siempre se consulta antes de regenerar.
- El worker acota su tiempo (cola 15 s, correo 8 s), pero un proveedor muy lento puede agotar la función; el lease vence y el documento se consulta, no se reemite.

- Emisión "al consumo" para recargas: no implementada; si el contador la elige, esos documentos quedan en `PENDIENTE_CONFIG`.
- Retenciones: no se informan.
- Ciudad DANE se guarda pero a MATIAS no se envía (usa ids propios).
- Solo Colombia y COP.
- Yabi exige declarar `YABI_API_ENTORNO` y, tras cualquier envío sin identificador devuelto, revisión humana. Si Yabi confirma «no existe» se reenvía el mismo número como en MATIAS.
- Señas rechazadas y luego aprobadas, y gift cards rechazadas, **conservan el defecto anterior** (fuera del alcance fiscal; ver pendientes).
