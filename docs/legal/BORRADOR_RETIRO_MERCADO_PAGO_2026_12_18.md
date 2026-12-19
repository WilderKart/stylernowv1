# Borrador para revisión de abogado — retiro de Mercado Pago, Wompi como único pago en línea (2026-12-18)

**Estado:** BORRADOR. No está publicado en `texto_legal`. Publicarlo exige una migración nueva (versión siguiente, `cambio_material = true`, reaceptación), y solo después de la revisión jurídica. ⚖️ = punto que debe decidir el abogado.

## 1. Contexto del cambio
- Cliente → barbería: Wompi con **las llaves de cada barbería** (la barbería es la comerciante en Wompi; StylerNow no recibe, custodia ni administra el dinero, comisión 0 %) o pago directo con comprobante.
- Barbería → TAWILSTACK (planes, adicionales, facturación electrónica): solo Bold.
- Los textos vigentes (TERMINOS v4 y POLITICA_DATOS v3 en `texto_legal`) todavía hablan de Mercado Pago. Además la cláusula 6(b) dice que el Plan se paga «a través de Mercado Pago», lo cual **ya era inexacto** (el plan se paga por Bold). ⚖️

## 2. Términos y Condiciones — cláusulas a reemplazar
| Cláusula actual (resumen) | Texto propuesto |
|---|---|
| Pagos en línea se procesan en Mercado Pago; el Anticipo se paga a la cuenta de Mercado Pago del Negocio; sin cuenta conectada no hay Anticipos en línea | «Los pagos en línea del Cliente al Negocio se procesan en Wompi, cuyas condiciones también aplican. El Negocio es el comerciante: usa sus propias credenciales de Wompi y el dinero se acredita en su cuenta. Los datos de tu tarjeta los recibe y guarda Wompi; StylerNow no los almacena. Si el Negocio no tiene Wompi activo, no se cobran pagos en línea para sus Reservas y puede ofrecer pago directo.» |
| Reembolso: «la Plataforma lo solicita a Mercado Pago… solo lo damos por hecho cuando Mercado Pago lo confirma» | «Cuando corresponde un reembolso, la Plataforma registra la solicitud y te muestra su estado (solicitado, en revisión, reembolsado). El reembolso de un pago en línea lo ejecuta el Negocio desde su cuenta de Wompi, al mismo medio de pago; solo se considera hecho cuando el Negocio lo confirma. El dinero puede tardar según tu medio de pago.» ⚖️ Plazo máximo para que el Negocio devuelva, y qué pasa si no lo hace (¿responde TAWILSTACK subsidiariamente? hoy no). |
| 6(b) El Plan se paga «a través de Mercado Pago» y se activa cuando Mercado Pago confirma | Reemplazar por Bold («a través de Bold… se activa cuando Bold confirma el pago»). |
| Anticipos «a la cuenta de Mercado Pago del Negocio, que el Negocio conecta» | «…a la cuenta de Wompi del Negocio, que el Negocio configura con sus propias credenciales». |
| Negocio responsable de «tarifas que Mercado Pago le cobre» | «tarifas que Wompi le cobre». |
| Terceros: «procesadores de pago (por ejemplo, Mercado Pago)» | «(por ejemplo, Wompi y Bold)». |
| Cierre/suspensión: «El Negocio sigue obligado a esos reembolsos si Mercado Pago no puede procesarlos» | «…si el reembolso no puede procesarse por la pasarela». |

⚖️ Preguntas: (a) ¿StylerNow conserva obligaciones de supervisión al guardar llaves de terceros (riesgo de uso indebido de credenciales)? (b) Cláusula de responsabilidad por indisponibilidad de Wompi. (c) Reservas antiguas pagadas por Mercado Pago: cláusula de transición (los reembolsos históricos se gestionan manualmente).

## 3. Política de Tratamiento de Datos — cambios
- (d) Pagos: «Los datos de tu tarjeta los recibe y guarda **Wompi**…».
- (f) Negocios: sustituir «Si el Negocio conecta su cuenta de Mercado Pago, guardamos cifradas las credenciales…» por «Si el Negocio activa Wompi, guardamos **cifradas** sus llaves (pública, privada, de eventos y de integridad) para crear cobros a su nombre y validar las notificaciones; nunca se muestran de nuevo ni se comparten.» ⚖️ Confirmar que basta como finalidad y medidas de seguridad.
- Finalidad (c): «Procesar pagos a través de Wompi (cobros del Negocio) y Bold (pagos a TAWILSTACK)…».
- Encargados/terceros: reemplazar «Mercado Pago» por «Wompi (Bancolombia / Wompi S.A.S., a confirmar razón social)» y añadir Bold. ⚖️ Transferencia/transmisión y contratos de encargo.

## 4. Política de retención (borrador)
- «Referencia de Mercado Pago» → «referencia de la pasarela (Wompi/Bold)»; los `pago` históricos de Mercado Pago se conservan 10 años (libro contable).
- «Credenciales cifradas de Mercado Pago del Negocio»: ya **eliminadas** con la migración 250 (no hay respaldo); en su lugar, llaves cifradas de Wompi: mientras estén activas; borrar al desactivar/eliminar o cerrar la cuenta (+30 días para reembolsos pendientes). ⚖️ Confirmar plazo.

## 5. Avisos al usuario (UI)
Textos ya cambiados en la app: pago en línea «Wompi», reembolso «lo gestiona la barbería directamente contigo». ⚖️ Revisar que el aviso al cliente final sobre reembolsos manuales sea suficiente frente al Estatuto del Consumidor (Ley 1480/2011).

## 6. Documentos relacionados a actualizar tras la revisión
`docs/legal/TERMINOS_v4_borrador.txt` y `POLITICA_DATOS_v3_texto.txt` son **historial** (no se editan); la fuente vigente es `texto_legal`. Notas previas para el abogado: `docs/legal/borradores_2026_12_08/NOTAS_PARA_ABOGADO.md` (P5: la frase sobre credenciales de Mercado Pago queda resuelta: ya no existen) y `docs/legal/borradores_facturacion_pagos_2026_12_18.md` (actualizado a Wompi).
