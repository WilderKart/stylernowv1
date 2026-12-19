# Borradores legales: facturación electrónica, servicios adicionales y pagos (2026-12-18)

**BORRADOR. No es asesoría jurídica y no está aprobado.** Texto para que el abogado de TAWILSTACK S.A.S. lo revise antes de publicarlo. Los puntos marcados con ⚖️ son los que necesitan criterio jurídico; no bloquean el desarrollo, sí la publicación.

## 0. Quién es quién (debe quedar claro en todos los textos)

| Papel | Quién | Qué hace |
|---|---|---|
| Plataforma | TAWILSTACK S.A.S., NIT 902127652-0 (StylerNow) | Vende software: suscripción, adicionales (IA, WhatsApp, Facturación electrónica $109.900/mes). Cobra **con Bold**. |
| Barbería | Cada negocio, con su propio NIT/identificación | Presta el servicio al cliente final, cobra al cliente final (pago directo o en línea con **su propia cuenta de Wompi**) y es el **emisor** de sus facturas electrónicas. |
| Proveedor tecnológico | KIAI | Habilita y transmite documentos a la DIAN por encargo de la barbería. No es el emisor ni el vendedor. |
| Cliente final | Quien reserva | Paga a la barbería, no a StylerNow. |

⚖️ Confirmar que StylerNow no actúa como agente de recaudo ni intermediario financiero: el dinero cobrado por Wompi va a la cuenta de la barbería (llaves propias de cada barbería) (comisión de StylerNow = 0).

## 1. Términos y condiciones (cambios a incorporar)
1. StylerNow es una plataforma tecnológica; no presta los servicios de barbería ni es parte de la venta entre barbería y cliente.
2. Los pagos a TAWILSTACK (suscripciones, adicionales) se procesan por Bold. Los pagos del cliente a la barbería se hacen directamente a la barbería o en línea por Wompi, con las llaves y la cuenta de la propia barbería.
3. La barbería es responsable de sus obligaciones tributarias, de la veracidad de sus datos fiscales y de decidir si está obligada a facturar electrónicamente. StylerNow no hace esa determinación.
4. ⚖️ Limitación de responsabilidad por indisponibilidad de DIAN, KIAI, Bold o Wompi.

## 2. Condiciones del Adicional «Facturación electrónica»
- Precio: $109.900 COP/mes por barbería (impuestos según corresponda ⚖️), pagado con Bold. Se activa solo cuando Bold confirma el pago; vigencia mensual; renovación en los 7 días previos al vencimiento.
- Incluye la integración con el NIT de la barbería; **no** incluye documentos ilimitados. Costos por tramos de documentos y tratamiento de documentos rechazados: ⚖️ pendiente de definir con KIAI (preguntas 9 de la doc técnica).
- Requiere habilitación ante la DIAN: datos fiscales completos, RUT y resolución. StylerNow no garantiza plazos de habilitación.
- Aplica solo a Colombia.
- Vencimiento o suspensión: no se emiten nuevos documentos; los ya aceptados se conservan y siguen descargables. ⚖️ Plazo de conservación.
- Reembolsos del adicional: ⚖️ política a definir (el servicio es mensual y de activación inmediata).
- El comprobante interno **no** es factura electrónica ni documento equivalente.

## 3. Condiciones de pagos y devoluciones
- Pagos a la barbería: la devolución al cliente final es decisión y responsabilidad de la barbería; se registra en StylerNow desde el historial de ventas (total o parcial). La comisión del profesional se ajusta de forma proporcional.
- Cancelación con anticipo: reglas vigentes (24 h / 2 h / 50 %) aceptadas por el cliente al reservar. ⚖️ Verificar redacción frente al Estatuto del Consumidor (derecho de retracto, servicios con fecha determinada).
- Devolución sobre una factura ya aceptada: requiere **nota crédito**. Hoy StylerNow solo la **prepara**; no la transmite hasta que KIAI confirme el procedimiento. La barbería debe ser informada de que, mientras tanto, la nota crédito no existe ante la DIAN. ⚖️
- Pagos con Wompi: los contracargos, comisiones de la pasarela y retenciones son entre la barbería y Wompi. Los reembolsos de cobros de Wompi los ejecuta la barbería desde su panel de Wompi (no hay API de reembolso general); StylerNow solo registra la solicitud y su estado. ⚖️ Redacción de esta responsabilidad frente al cliente final.
- Pagos a TAWILSTACK con Bold: reembolsos y contracargos según las condiciones de suscripción/adicionales. ⚖️

## 4. Política de tratamiento de datos (añadidos)
- Nuevos tratamientos: datos fiscales de la barbería (NIT, RUT, dirección, correo), datos del adquirente de la factura (tipo y número de documento, nombre, correo, dirección), envío de facturas por correo (Resend) y transmisión a KIAI y DIAN.
- Encargados/terceros: KIAI (proveedor tecnológico), Bold, Wompi (cuenta de la barbería; guardamos sus llaves cifradas), proveedor de correo. ⚖️ Verificar contratos de transmisión/transferencia y transferencias internacionales.
- Finalidad: emisión y conservación de documentos fiscales, cumplimiento tributario. Base legal: obligación legal y ejecución del servicio. ⚖️ Plazo de retención fiscal (el estatuto tributario exige conservar 5 años o más).
- Derechos del titular: canal PQRS existente (Centro de Cumplimiento).

## 5. Aviso de privacidad (añadido para el cliente final)
«Si la barbería te emite una factura electrónica, tus datos de identificación y contacto se usarán para emitirla, enviártela por correo y reportarla a la DIAN a través de un proveedor tecnológico. El responsable de esa factura es la barbería; StylerNow actúa como plataforma.» ⚖️ Revisar quién es responsable y quién encargado en cada caso.

## 6. Puntos abiertos para el abogado (resumen)
1. Rol de StylerNow frente al dinero cobrado por Wompi (no recaudador; la barbería usa sus propias llaves).
2. Reembolso y suspensión del Adicional; IVA sobre los $109.900.
3. Nota crédito pendiente de procedimiento KIAI: texto de advertencia a la barbería.
4. Cobro de documentos rechazados y tramos de tarifa (depende de KIAI).
5. Retención de documentos fiscales y de datos del adquirente.
6. Retracto y cancelación frente al Estatuto del Consumidor.
7. Contratos con KIAI, Bold y Wompi (encargo de tratamiento).
