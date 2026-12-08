# Punto 18 · Aislamiento, E2E y carga local — 2026-12-08

**Entorno:**

- Todo local. Nada contra producción.
- Base: pila Supabase local `sn-fase0` con todas las migraciones, más 223 y 224, y GRANTs alineados con producción.
- App: build de producción local (`next build --webpack` + `next start`, puerto 3100), sin `STYLERNOW_FUNCIONES_HABILITADAS`; es decir, con las funciones fuera de alcance bloqueadas, como en el lanzamiento.

## 1. Aislamiento multiempresa — PASA

- **Fixture corregida:** desde la migración 188, el check-in solo se permite el día de la cita (`_reserva_es_hoy`). La reserva de la fixture empezaba en +30 h. Antes del recorrido legítimo del staff, ahora se mueve a hoy como superusuario. Las comprobaciones de cancelación y reprogramación previas siguen usando +30 h.
- **Resultado:** `TODAS LAS PRUEBAS DE AISLAMIENTO MULTIEMPRESA PASARON` (ver `aislamiento_multiempresa.log`). La suite corre dentro de una transacción con `rollback`, así que no deja datos.

## 2. E2E (Playwright, Chromium, anchos 390, 768 y 1440) — 95 de 102 pasan

| Corrida | Resultado | Causa de los fallos |
|---|---|---|
| 1 | 56 ok, 46 fallos | 31 se debían a que la pila local se levantó sin Realtime (error de WebSocket en consola). El resto, a datos sembrados en otra base. |
| 2 (solo fallidas) | 12 ok, 34 fallos | Las suites `whatsapp-manual` y `hoy-bogota` tenían el contenedor `supabase_db_stylernow` fijo en el código y sembraban en la base local del árbol principal. |
| 3 (solo fallidas) | 27 ok, 7 fallos | Ver abajo |

**Correcciones de la infraestructura de pruebas (sin cambios en la app):**

- `tools/preparar-e2e.mjs` acepta `E2E_SUPABASE_DIR`, `E2E_DB_CONTAINER` y `E2E_SIN_START` para reutilizar una pila ya levantada.
- El mismo script ahora crea el servicio fijo «Corte clásico» (`7f02ca36-…`) del que dependían las pruebas de WhatsApp. Antes solo existía porque alguien lo había creado a mano en otra base.
- `whatsapp-manual.spec.ts` y `hoy-bogota.spec.ts` leen `E2E_DB_CONTAINER`.

**Los 7 que quedan.** Ninguno se debe a cambios de esta rama:

| Prueba | Diagnóstico | Clase |
|---|---|---|
| WhatsApp manual: «Escape cierra solo la capa de arriba…» (390, 768 y 1440) | Después de «Quitar la marca de hoy», Escape no cierra el diálogo. Probablemente el foco se pierde al desaparecer el botón. El código es de `main` (856e4b4). | **Defecto real de accesibilidad**, ya existente |
| Públicas: `/para-negocios` a 390 px | 4 botones de 13×24 px (debe ser ≥ 24×24). | **Defecto real de accesibilidad**, ya existente |
| Acceso: staff no entra a `/panel/servicios` (768) | El acceso **sí se bloquea**: el staff ve «403 · No tienes acceso a esta sección». La prueba falla porque el código HTTP llega como 200: `loading.tsx` abre el streaming antes del bloqueo. Pasó en 390 y 1440. | Detalle de la prueba y del código HTTP, no de seguridad |
| fase6 `/negocio/e2e-barberia/reservar` sin desbordamiento (1440) | «Execution context was destroyed»: una navegación ocurre durante la medición. Pasa en 390 y 768. | Inestable |
| WhatsApp: accesibilidad básica (390) | Tiempo agotado en un clic. Pasa en 768 y 1440. | Inestable |

**Efecto lateral que debes conocer:** las corridas 1 y 2 ejecutaron la siembra de `whatsapp-manual` y `hoy-bogota` sobre la base **local** del árbol principal (`supabase_db_stylernow`):

- Insertó, en el negocio E2E `10000000-…-0010`, la usuaria de prueba «María Sintel» (`e2e-sintel@stylernow.test`) y citas de prueba.
- Borró en ese negocio E2E sus `contacto_cliente_manual` y sus `plantilla_whatsapp_manual`.
- Borró los `intento_auth` de `@stylernow.test` y los límites `login-ip:%`.

Es la misma siembra que esas pruebas hacen siempre en esa base. No toca producción ni otros negocios.

## 3. Carga local — 0 errores; tope de unas 33 peticiones/s en un solo proceso

**Herramienta:** `tools/carga-local.mjs`, sin dependencias. Solo acepta destinos `127.0.0.1`, `localhost` o `::1`, y rutas relativas. Tiene pruebas en `tests/carga-local.test.ts`.

**Rutas probadas:** `/`, `/negocio/e2e-barberia`, `/negocio/e2e-barberia/reservar` y `/para-negocios`, en rotación, 30 s por nivel.

| Concurrencia | Peticiones | Pet/s | Errores | p50 | p95 | p99 | Máx |
|---|---|---|---|---|---|---|---|
| 10 | 971 | 32,2 | 0 | 284 ms | 555 ms | 832 ms | 998 ms |
| 25 | 1043 | 34,5 | 0 | 733 ms | 1080 ms | 1587 ms | 1819 ms |
| 50 | 1019 | 33,5 | 0 | 1535 ms | 2256 ms | 2428 ms | 2710 ms |

La página más lenta es el perfil del negocio: p95 de 712 ms con 10 usuarios y de 2404 ms con 50. Los datos por ruta están en `carga_c10.json`, `carga_c25.json` y `carga_c50.json`.

**Cómo leerlo:**

- El rendimiento se estanca en unas 33 pet/s y la latencia crece de forma proporcional a la concurrencia. Ese es el techo de **un proceso Node en este portátil**, que además tenía cinco pilas Supabase en Docker.
- **No mide** la capacidad de Vercel, que escala por instancias, ni la de Supabase en la nube.
- Sí demuestra que la app, bajo saturación, **no falla**: no hubo errores 5xx ni tiempos agotados.
- La evidencia de elasticidad real exige una prueba en un entorno de preparación en la nube, con autorización y plan de pago (`P-05` del expediente cloud).
