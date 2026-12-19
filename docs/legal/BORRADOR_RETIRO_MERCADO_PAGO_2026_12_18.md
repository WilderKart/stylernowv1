# Textos legales actualizados (2026-12-18): Wompi, Bold y fin de Mercado Pago

**Estado:** los textos ya están integrados y alineados con el código; no son un borrador de cláusulas sueltas. La revisión del abogado consiste en aprobarlos o pedir cambios sobre el texto completo.

- Fuentes canónicas: `docs/legal/TERMINOS_v6_texto_vigente.txt` y `docs/legal/POLITICA_DATOS_v4_texto_vigente.txt`.
- Publicación: migración `251_publicar_terminos_v6_politica_v4.sql` (TERMINOS 5 → 6, POLITICA_DATOS 3 → 4, `cambio_material = true`: reaceptación en el próximo ingreso).
- Base: los borradores del 8 de diciembre (`borradores_2026_12_08/`, pago directo, 0 % de comisión, WhatsApp manual) más los cambios de este documento.

## Qué cambió
1. **Mercado Pago eliminado.** Pago en línea cliente → barbería = Wompi con las llaves de cada barbería; pago directo con comprobante sin cambios; comisión 0 %.
2. **Planes y servicios** (barbería → TAWILSTACK) se pagan con **Bold** (la v5 decía Mercado Pago, lo cual era inexacto). Se retiró la marca «[PROCESADOR A CONFIRMAR]».
3. **Reembolsos** de pago directo y de Wompi: los hace la barbería en 5 días hábiles (se retiró «[PLAZO A CONFIRMAR]»); la solicitud queda «en revisión» hasta confirmarse (no hay devolución automática).
4. Nuevo: pago en línea con Wompi (confirmación automática por Wompi, sin comprobante), gift cards y membresías, obligaciones de la barbería con sus llaves de Wompi (sección 9), facturación electrónica opcional (sección 8A, KIAI/DIAN).
5. **Política de datos:** pagos de Wompi y Bold, llaves de Wompi cifradas, facturación electrónica, encargados (Bold, Wompi, KIAI), retención de llaves y documentos fiscales. Se retiró «[CONFIRMAR CUÁLES SIGUEN ACTIVAS]» de IA.

## Puntos que el abogado puede querer ajustar (decisiones ya tomadas en el texto)
- Plazo de reembolso del Negocio: 5 días hábiles.
- StylerNow no es recaudador ni agregador: el dinero va a la cuenta de la barbería (llaves propias) y la comisión es 0 %.
- Notas crédito: mientras no se informe otra cosa, las gestiona el Negocio (la Plataforma las prepara pero no las transmite).
- Los pagos en línea se rigen además por las condiciones de Wompi, que la barbería acepta al abrir su cuenta.
