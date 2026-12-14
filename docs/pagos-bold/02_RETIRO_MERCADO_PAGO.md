# Retiro de Mercado Pago — plan (NO ejecutar todavía)

**Estado: solo documentado.** Mercado Pago sigue 100 % funcional. Este plan se ejecuta únicamente con autorización expresa del propietario, después de que Bold esté certificado/aprobado por Bold y probado con un pago real.

## Condiciones previas
1. Bold confirma por escrito la aprobación de la integración y la cuenta de producción.
2. Al menos un cobro real de plan por Bold aprobado de punta a punta (webhook firmado, activación, factura/clasificación decidida por el contador).
3. Decisión del propietario sobre los cobros de reservas/anticipos (siguen en Mercado Pago OAuth por barbería; **este plan solo trata del cobro de planes**).
4. Ninguna suscripción con cobro de MP pendiente (`pago.pasarela='MERCADOPAGO' and estado='PENDIENTE'`).

## Pasos (en este orden)
1. Ocultar el botón de Mercado Pago para planes en `vista-suscripcion.tsx` (el de Bold ya es independiente). Desplegar. Observar 7 días.
2. Mantener el webhook `/api/webhooks/mercadopago` y la conciliación para cobros antiguos y reembolsos (no se borran).
3. Si se retira también el cobro de reservas: cerrar `COBRO_RESERVAS_MERCADOPAGO` por la bandera de alcance (`fuera-de-alcance.ts`), no por código.
4. Solo al final y con otra aprobación: eliminar variables `MERCADOPAGO_*` de Vercel y el código muerto. **Nunca** borrar filas históricas de `pago`, `pago_intento`, `libro_movimiento`, `webhook_evento`.

## Reversión
Reactivar el botón y las variables. Como el código de MP no se toca durante la etapa de Bold, la reversión es inmediata.
