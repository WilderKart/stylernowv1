# Wompi con credenciales propias de cada barbería (BYOK) — 2026-12-18

Decisión del propietario: Wompi como pasarela principal de **cobros de barberías** (tarjeta, PSE, Nequi), comisión 0 %, mientras Mercado Pago sigue disponible (se retira cuando Wompi esté validado). Bold sigue siendo la única vía para lo que se le paga a TAWILSTACK.

## Qué se construyó (rama `feat/wompi-byok`, solo local; **no desplegado**)
- **Migración 247** (+ reversión): `wompi_credencial` (llave pública + 3 secretos cifrados AES-256-GCM, formato `v1.`), `wompi_intento` (referencia única `SN-<pago>-<n>`), RPCs del dueño (guardar, estado sin secretos, activar, borrar) y del servidor (verificar, registrar intento), `negocio_cobra_con_wompi`, `negocio_proveedor_en_linea`, guardas en `pago` (Wompi solo para cobros de barbería y solo con cuenta activa y verificada; cuenta NEGOCIO, comisión 0) y `crear_pago_sena` que elige Wompi si la barbería lo tiene activo. Cambiar cualquier credencial desactiva el cobro hasta volver a probar la conexión.
- **Código** (`src/lib/pagos/wompi/*`): firma de integridad y checksum de eventos (servidor), cliente de la API, credenciales (descifrado solo en memoria), checkout y sincronización.
- **Webhook** `POST /api/webhooks/wompi/{slug}`: la barbería sale de la ruta; checksum con SU secreto de eventos; luego consulta la transacción a Wompi con SU llave privada; la referencia debe ser un intento de un pago de ESA barbería.
- **Respaldo por retorno**: `redirect-url` → `/api/pagos/wompi/retorno/{reservaId}` y `GET /api/pagos/wompi/verificar?transaction_id&reserva_id` (con la sesión del cliente; el `transaction_id` del navegador solo se usa para preguntarle a Wompi).
- **Panel** `/panel/cobros`: 4 campos, guardar (los secretos no vuelven a mostrarse), URL del webhook con «Copiar», «Probar conexión», activar/desactivar, eliminar.
- **Checkout del cliente**: botón «Paga en línea» (Wompi tiene prioridad sobre Mercado Pago) que redirige al Web Checkout oficial de Wompi.

## Pruebas
SQL `tests/sql/wompi_247.sql` (7 bloques OK, 244 sigue OK); Vitest `wompi.test.ts` y `wompi-cliente.test.ts` (17 pruebas); suite completa 652 OK. Prueba de punta a punta local con un Wompi simulado: guardar → probar → activar → `crear_pago_sena` elige WOMPI → webhook con firma inválida 401, barbería sin Wompi 404, evento válido → pago APROBADO y reserva CONFIRMADA, repetición idempotente, referencia desconocida ignorada, monto distinto → pago PENDIENTE + auditoría `WOMPI_MONTO_NO_COINCIDE`.

## NO verificado contra el Wompi real (por eso no se despliega)
1. «Probar conexión» asume `GET /merchants/{pub}` → 200 y que una transacción inexistente con llave privada válida → 404 (y 401/403 si es inválida). Confirmar en sandbox.
2. Que el payload del webhook y `signature.properties` coincidan con lo implementado (la guía de eventos de Wompi respondió 403 al leerla).
3. Parámetros del Web Checkout: `signature:integrity`, `expiration-time`, `customer-data:email`, `redirect-url` con `?id=`.
4. Que Nequi y PSE aparezcan según la configuración del comercio en Wompi.

## Brechas conocidas
- **Reembolsos**: la documentación de Wompi no muestra reembolso por API (solo anulación de tarjeta). Los pagos tardíos y las devoluciones de pagos Wompi quedan en auditoría y se devuelven a mano desde el panel de Wompi de la barbería.
- Solo el **anticipo** (SENA) usa Wompi. Saldo, gift cards y membresías siguen en Mercado Pago hasta extender `crear_*` igual que `crear_pago_sena`.
- La cola `pago_revision` es solo de cobros de StylerNow: las discrepancias de cobros de barbería quedan en `evento_auditoria` (`WOMPI_*`); falta una pantalla que se las muestre a la barbería.
- Un despliegue de producción solo acepta llaves `pub_prod_`.
- `WOMPI_BASE_URL_PRUEBAS` (Wompi simulado) se ignora en producción.

## Para activar
Variables ya existentes: `PAGOS_CIFRADO_CLAVE`, `NEXT_PUBLIC_SITE_URL`. Cada barbería carga sus 4 llaves en `/panel/cobros`, pega la URL de eventos en su panel de Wompi, prueba la conexión y activa.

---

## Ampliación 2026-12-18 (migración 248): Wompi, único canal en línea cliente → barbería

Regla definitiva: **barbería → TAWILSTACK = solo Bold** (sin tocar). **Cliente → barbería = Wompi (llaves de la barbería) o pago directo con comprobante** (sin tocar). Mercado Pago ya no crea cobros nuevos.

| Cobro | Estado |
|---|---|
| Anticipo / seña | Wompi (`crear_pago_sena`); sin Wompi activo la base responde `NEGOCIO_SIN_PAGO_EN_LINEA` y el cliente solo ve pago directo |
| Gift card | Wompi (`crear_gift_card`); sin Wompi no se crea ni la tarjeta |
| Membresía del cliente | Wompi (`suscribirse_membresia`) |
| Saldo / pago completo / propina | Misma base lista (beneficiario NEGOCIO, trigger de 247, `crearCheckoutWompi` genérico), **pero hoy no existe pantalla de pago en línea**: se cobran en el local (POS) o por pago directo |
| Productos de inventario | **No existe compra en línea de productos**: el inventario se vende solo en el POS (presencial) |

Retorno del checkout: reservas `/api/pagos/wompi/retorno/{reservaId}`; gift cards y membresías `/api/pagos/wompi/retorno-compra/{pagoId}` (comprueba que el pago es del comprador, confirma contra Wompi con la llave de la barbería y redirige a la pantalla de la compra).

Qué quedó de Mercado Pago (se retira cuando Wompi esté validado con sandbox real): módulo `lib/pagos/mercadopago*`, OAuth y webhooks `/api/webhooks/{mercadopago,pasarela/mercadopago}`, tablas de conexión (244), `crearPreferenciaDePago` (aún referenciada por pantallas de pagos a TAWILSTACK, que la base ya rechaza), modal MP y la pantalla `vista-cobros`. Los `pago` antiguos de Mercado Pago siguen pudiendo cerrarse por su camino viejo (`lib/pagos/cobro-cliente.ts`).

Pruebas: `tests/sql/correr_248.sh` (5 bloques: proveedor, creación con Wompi, rechazo sin Wompi sin residuos, permisos de los tres roles, confirmación de gift card y membresía idempotente).


## Validación contra el sandbox REAL de Wompi (2026-12-18)

Hecha con llaves sandbox del propietario (no se guardan en el repositorio). Resultados:

| Suposición | Resultado |
|---|---|
| `GET /merchants/{pub}` | 200; devuelve nombre, `accepted_payment_methods` (CARD, NEQUI, PSE, DAVIPLATA, BANCOLOMBIA…) y `acceptance_token` ✔ |
| «Probar conexión» de la llave privada con `GET /transactions/<inexistente>` | **FALSA**: responde 404 aun con una llave privada inventada (no valida nada). Se cambió a `GET /transactions?reference=…`: 200 con llave válida, 401 con inválida ✔ |
| «No se puede consultar por referencia» | **FALSA**: `GET /transactions?reference=` existe y funciona con la llave privada. Ahora es el respaldo de `sincronizarWompi` cuando no hay id de transacción |
| Firma de integridad `SHA-256(ref+centavos+COP[+expiración]+secreto)` | Wompi acepta la correcta y rechaza una mala con 422 «La firma es inválida» ✔ |
| Web Checkout con `public-key`, `currency`, `amount-in-cents`, `reference`, `signature:integrity`, `redirect-url`, `expiration-time`, `customer-data:email` | Abre sin error: muestra el comercio, el contador de expiración y Tarjeta, Nequi, DaviPlata, PSE, Bancolombia ✔ |
| Transacción con tarjeta de pruebas y consulta por referencia/id | APPROVED, monto y referencia coinciden ✔ |
| Cadena completa en la app local (panel → guardar llaves cifradas → probar conexión → activar → cobro → webhook) | pago APROBADO, reserva CONFIRMADA, checksum malo → 401, evento repetido → sin efecto ✔ |

**Aún sin comprobar con Wompi real:** el cuerpo exacto del evento que Wompi envía a la URL de eventos (se probó con el formato de su documentación: `signature.properties` + `timestamp` + secreto). Se verifica al configurar la URL en el panel de Wompi y hacer un pago: el panel de la barbería mostrará «evento recibido». Mientras tanto, el retorno del checkout y el polling confirman el pago por consulta directa.
