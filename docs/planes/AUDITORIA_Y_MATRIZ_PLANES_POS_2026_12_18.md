# Auditoría y matriz de planes, Caja/POS y Facturación Electrónica (18-dic-2026)

Rama `feat/planes-pos-facturacion` (desde `origin/main` 5d3c2bd). **Nada de esto está en producción.** Migraciones 240 y 241 solo en local.
El HTML `REVISION_PLANES_PDF_VS_SISTEMA_2026_12_17.html` no se tomó como prueba: cada punto se comprobó en la definición real de la base de producción (lectura) y en el código.

## 1. Hallazgos de la auditoría (antes de cambiar nada)

| Función | Estado encontrado | Evidencia |
|---|---|---|
| Cobro de reserva, efectivo/datáfono, propina, cierre del día, caja menor | Implementada | `completar_venta_pos`, `cierre_caja_dia`, `egreso_caja` |
| Venta de productos en el POS | **Existente sin bloqueo por plan** | La función no consultaba el plan: Essential podía vender |
| Canje de puntos en el cobro | **Existente sin bloqueo por plan** | Solo dependía de que hubiera puntos |
| Gift cards en el POS | Existente; habilitada en los 4 planes | `plan_caracteristica.gift_cards = true` en todos |
| Descuento de inventario al cobrar | Implementada, con control de existencias y bloqueo de fila | `STOCK_INSUFICIENTE`; el descuento solo ocurre en la transición a COMPLETADA, así que no se descuenta dos veces |
| Consumo de inventario por servicio | **Riesgo** | Usa `greatest(stock - consumo, 0)`: si falta stock lo oculta en vez de avisar |
| Inventario «básico» vs «completo» | Existente sin bloqueo por plan | Solo la etiqueta `inventario = basico/completo` |
| «Caja básica» vs «completa» | Era solo una etiqueta (`crm_caja`) sin efecto | Ningún código la leía |
| Pagos mixtos | Inexistente | Un único medio por cobro |
| Devoluciones y reversos | Inexistente | Solo reembolsos de reservas pagadas por pasarela |
| Comisiones | Implementada (migración 201): una ganancia por (reserva, servicio), sin duplicados | No auditado a fondo: productos comisionables, descuentos y devoluciones |
| Facturación a barberías | Inexistente (solo el motor para TAWILSTACK, migraciones 219-221) | Sin proveedor ni credenciales: no emite |
| `facturacion_dian` incluida en Studio+ | **Contradice la decisión** (adicional, en ningún plan) | `plan_caracteristica` |

## 2. Estructura comercial (Fase 2): diferencias con la base, NO modificadas

**ACTUALIZADO 2026-12-18: el propietario autorizó las cifras del prompt.** Aplicadas en la migración 242 (local, sin producción). Gift cards se mantienen en los 4 planes. Tabla con el estado anterior y el nuevo:

| Dato | Prompt | Base de producción hoy |
|---|---|---|
| Barberos incluidos Essential | 2 | 1 → **2 (migración 242)** |
| Barberos incluidos Signature | 50 | 50 (coincide) |
| Barbero adicional | $14.900 | $51.900 → **$14.900 en los 4 planes (migración 242)** |
| Sede adicional | no definida en el prompt | $90.000 / $90.000 / $50.000 / sin precio |
| Máximo de profesionales por plan | no definido en el prompt | no existe |

El descuento anual (paga 10, recibe 12) ya coincide.

## 3. Matriz definitiva de permisos implementada (migración 240)

| Capacidad | Essential | Studio | Prestige | Signature | Dónde se exige |
|---|---|---|---|---|---|
| Cobrar, efectivo/datáfono, anticipos y pagos directos, cierre, caja menor | sí | sí | sí | sí | existente |
| Propina | sí | sí | sí | sí | existente (todos los planes) |
| `pos_completo` (vender productos) | no | sí | sí | sí | `completar_venta_pos` (servidor) |
| `pagos_mixtos` | no | sí | sí | sí | `completar_venta_pos_mixto` (servidor) |
| `devoluciones_pos` | no | sí | sí | sí | `registrar_devolucion_pos` (servidor) |
| Canje de puntos | no (sin fidelización) | sí | sí | sí | `completar_venta_pos` exige `fidelizacion` |
| Gift cards | **sin cambio: habilitada** | sí | sí | sí | pendiente de decisión (ver §6) |
| StylerNow Facturación Electrónica | adicional $99.000 | adicional | adicional | adicional | solo precio registrado (241) |

Mecanismo central: `plan_caracteristica` + `_plan_incluye()`. La pantalla lee `capacidades_pos()` solo para mostrar u ocultar; el servidor vuelve a exigir el plan en cada RPC.

## 4. Qué se construyó

- **240**: capacidades; `completar_venta_pos` ahora es un envoltorio con control de plan sobre `_completar_venta_pos_base` (la lógica original sin tocar); `completar_venta_pos_mixto` (una transacción, suma exacta, sin negativos ni medios repetidos, una fila de `pago` por componente con el mismo `pago_mixto_id`, no toca `pago_reserva` ni pasarelas); tabla `venta_devolucion` (inmutable, con RLS, idempotente, motivo ≥ 5 letras, solo dueño o guardián); reposición de inventario (`ENTRADA`); `cierre_caja_dia` descuenta lo devuelto; `capacidades_pos`.
- **241**: `FACTURACION_ELECTRONICA` en `addon_precio` a $99.000 (Colombia) y `facturacion_dian` en false en todos los planes.
- **Aplicación**: mensajes comerciales por plan, `obtenerCapacidadesPOS`, `completarVentaMixta`, `registrarDevolucionPOS`, y la pantalla de cobro muestra el aviso de «caja básica» o el selector de pagos mixtos según el plan.

## 5. Pruebas (reales, base local `supabase_db_sn-bold`, transacción con ROLLBACK)

`tests/sql/pos_planes_240.sql`: 8 bloques, todos pasan. Cubren: capacidades por plan; Essential bloqueado en productos, puntos, pagos mixtos y devoluciones sin mover stock; Essential cobra con propina; Studio vende y descuenta stock; pagos mixtos exactos y rechazo por exceso, defecto, negativo, cero, medio repetido, medio inválido y un solo componente (sin dejar pagos ni cambiar la reserva); no se cobra dos veces; devoluciones (sin motivo, sin clave, exceso, total ≠ saldo, cantidad > vendida, reserva sin cobrar, reintento idempotente, stock repuesto una sola vez, cierre de caja neto, pagos confirmados intactos); inmutabilidad; intruso sin acceso. Comprobado que tras el ROLLBACK no queda nada.
`tsc` sin errores en `src/app/panel/pos`.

**No probado**: E2E de navegador, la pantalla nueva en ejecución, concurrencia de dos cobros simultáneos, comisiones tras un pago mixto (las ganancias dependen de la reserva y no del pago, pero no se ejecutó el caso), cambio de plan con datos existentes.

## 6. Pendiente y decisiones tuyas

1. **Cifras de la tabla oficial** (§2): Essential 2 barberos, barbero adicional $14.900, sede adicional y máximo por plan. No se cambió nada.
2. **Gift cards en Essential**: la base las habilita en los 4 planes; el prompt dice bloquear si no están incluidas. Decidir.
3. **Devoluciones**: no ajustan comisiones ni emiten nota crédito (marcadas `requiere_ajuste_comision` y `requiere_revision_nota_credito`). Necesitan reglas de comisión aprobadas y una factura asociada validada. Falta la pantalla para registrarlas (el servidor ya está).
4. **Inventario completo vs básico** y **comisiones**: auditoría a fondo pendiente; el consumo por servicio oculta faltantes (riesgo anotado).
5. **Bajar de plan**: no se probó que los datos históricos se conserven en solo lectura.
6. **Facturación electrónica (Fases 8 y 9)**: solo el precio. Sin hacer: contratar el adicional (`negocio_addon`), cobrarlo con Bold (`concepto_facturable`), configuración tributaria por negocio, proveedor multiempresa, emisión, estados de documento, separación contable. Evaluación de proveedores (Yabi, MATIAS u otros, costo por documento, multiempresa, notas crédito, sandbox): **no hecha en esta pasada**; existe el material previo en `docs/auditoria_matias` del árbol principal. No se contrata ni integra nada sin tu aprobación. El precio de $99.000 no implica documentos ilimitados: la cuota hay que definirla con cotizaciones reales.
7. **Página comercial y preguntas frecuentes (Fase 10)**: no se modificaron.
8. **Aplicar 240 y 241 en producción**: requiere tu aprobación expresa, un plan de despliegue (la renombración de `completar_venta_pos` y el reemplazo de `cierre_caja_dia`) y revisar que otras ramas con migraciones numeradas 240+ (la contable usa 237-239) no choquen.
