# Notas para la revisión jurídica — borradores del 8 de diciembre de 2026

**Para:** abogado o abogada que revisa los textos legales de StylerNow.
**Operador y responsable del tratamiento:** TAWILSTACK S.A.S., NIT 902127652-0, Calle 15B # 20-79, Candelaria, Valle del Cauca.
**Estado:** borradores **no publicados**. Se publican solo después de su revisión y de la aprobación del representante legal.

## Qué contiene esta carpeta

| Archivo | Base | Qué cambia |
|---|---|---|
| `TERMINOS_v6_borrador.txt` | Términos v5, idénticos a los vigentes en producción (verificado byte a byte) | Modelo de pago directo, 0 % de comisión, WhatsApp manual y funciones no disponibles |
| `POLITICA_DATOS_v4_borrador.txt` | Política v3 vigente | Comprobantes de pago, huella digital, WhatsApp manual y retención de comprobantes |
| `TEXTOS_PAGO_DIRECTO_Y_WHATSAPP.md` | Textos actuales de la app | Aviso que el cliente acepta y mensajes de estado y del panel |

Todo lo que no se menciona abajo quedó **igual** a la versión vigente.

## Por qué hay que cambiar los textos

El modelo de negocio cambió y los textos vigentes describen el anterior:

1. **Antes:** el cliente pagaba el anticipo con Mercado Pago a la cuenta del negocio, y StylerNow pedía los reembolsos a Mercado Pago.
   **Ahora:** el cliente transfiere directamente a la cuenta del negocio (Bre-B, Nequi, Daviplata, QR o enlace del propio negocio) y sube un comprobante. **TAWILSTACK no toca el dinero.**
2. **Antes:** al subir el comprobante, la cita quedaba confirmada.
   **Ahora** (cambio técnico listo, pendiente de producción): la cita queda **pendiente** hasta que el negocio verifique el pago, dentro de un plazo que el negocio fija entre 15 minutos y 24 horas y que nunca pasa de la hora de la cita. Si el negocio no verifica a tiempo, la cita se cancela sola.
3. **Comisión:** 0 %. Están desactivados los cobros de reservas por Mercado Pago, los complementos, la publicidad, los créditos de IA y el envío automático de WhatsApp.
4. **WhatsApp:** solo hay enlaces que abren la aplicación (`wa.me`). No hay envío automático ni cuotas.

## Puntos que necesitan su confirmación

### Términos

| # | Sección | Pregunta |
|---|---|---|
| T1 | §5 | **Naturaleza de TAWILSTACK.** El texto afirma que TAWILSTACK no es entidad financiera, agregador, pasarela ni depositario de fondos. ¿Es suficiente frente a la SFC y a la normativa de sistemas de pago (Decreto 1692 de 2020), dado que solo muestra los datos de la cuenta del negocio y guarda el comprobante? |
| T2 | §5 | **Plazo de verificación** que fija el negocio (15 min a 24 h). Si un cliente reservó con 3 días de anticipación, la cita puede cancelarse a las pocas horas por inacción del negocio. ¿Es una práctica razonable frente al Estatuto del Consumidor (Ley 1480 de 2011)? ¿Hay que informar el plazo antes de pagar? Hoy se muestra después de subir el comprobante; la propuesta del aviso lo muestra antes. |
| T3 | §5 | **Comprobantes falsos y saldo pendiente.** Si el pago no llegó, el negocio rechaza y la cita se cancela; eso no crea saldo. Hay saldo pendiente en dos casos: (i) después de una cita COMPLETADA, si el negocio marca que el pago no llegó; (ii) si el negocio lo ajusta a mano con un motivo. El saldo se suma al siguiente cobro del cliente en ese negocio. ¿Es válido este mecanismo? ¿Qué garantías de defensa debe tener el cliente (aviso previo, reclamo, tope)? Hoy el ajuste manual no tiene tope práctico. |
| T4 | §6 | **Plazo de reembolso del negocio:** se propone **cinco (5) días hábiles**, entre corchetes. Hace falta una decisión del propietario y su validación. ¿Puede TAWILSTACK imponer ese plazo al negocio en los términos? |
| T5 | §6 y §9 | **Reembolsos.** TAWILSTACK ya no reembolsa: lo hace el negocio. ¿Basta con el traslado del caso, la conservación de la constancia y la posible suspensión del negocio, o la SIC podría considerar a TAWILSTACK solidario como portal de contacto (Ley 1480, art. 53, y Decreto 1074 de 2015, portales de contacto)? |
| T6 | §8(b) | **Procesador de pagos de los Planes:** está en validación con Bold. El texto dice «el procesador que se indica en el panel» y está marcado [A CONFIRMAR]. Hay que poner el nombre antes de publicar. |
| T7 | §8 | Se corrigió la numeración duplicada de la v5: había dos literales (f) y dos (g). Ahora va de (a) a (j). Las referencias internas no apuntaban a esos literales. Por favor, confírmelo. |
| T8 | §10 | **Comisión 0 %.** Si en el futuro se fija una comisión, el texto exige **aceptación expresa**; la v5 solo pedía aviso. ¿Está de acuerdo con ese cambio? |
| T9 | §11 | **WhatsApp manual del negocio.** El negocio envía desde su propio WhatsApp. ¿Basta con trasladarle la responsabilidad de la Ley 2300 (cláusula 9A(c)), considerando que la plataforma prepara el mensaje y registra el contacto? |
| T10 | §16 | **Límite de responsabilidad frente al Cliente:** sigue siendo «el valor del Anticipo de la Reserva implicada», igual que en la v5. Como TAWILSTACK ya no recibe ese dinero, ¿conviene otra base o un valor fijo? Es una decisión del propietario: **no la cambiamos**. |
| T11 | §2 y §5 | **Pago mayor al anticipo.** Con pago directo, **el cliente** puede pagar el anticipo, el total o un valor intermedio; el negocio no lo decide. El borrador dice que el Resto del Servicio siempre se devuelve si la cita no se presta. **Riesgo del código (no del texto):** cuando el negocio no activó «pago completo en la app», la plataforma calcula la devolución como si todo lo pagado fuera anticipo. En una cancelación tardía muestra $0 aunque el cliente haya pagado el total. Se debe corregir el código antes de publicar, o el texto tendría que cambiar. Recomendación: corregir el código. |
| T12 | General | **Nueva aceptación.** Son cambios materiales (§5, §6, §10). Según la §22, hay que pedir una nueva aceptación. ¿También a los negocios, por las nuevas obligaciones de la §9? |

### Política de datos

| # | Sección | Pregunta |
|---|---|---|
| P1 | §2(d) y §7 | **Retención del archivo del comprobante:** se proponen **18 meses** desde la cita; el registro del pago y su huella se conservan **10 años** como soporte. ¿Son adecuados? ¿El comprobante es soporte contable de TAWILSTACK (no lo es, porque el dinero no es suyo) o solo del negocio? El borrado automático **aún no está implementado**: hay que programarlo antes de publicar el plazo. |
| P2 | §2(d) | **Datos de terceros en el comprobante:** un comprobante puede contener datos bancarios del cliente o de un tercero que pagó por él. ¿Hace falta un aviso adicional? |
| P3 | §5(a) | **Teléfono del negocio** visible para clientes con sesión iniciada (botón de WhatsApp). El negocio lo publica él mismo. ¿Hace falta su autorización expresa en los términos de negocios? |
| P4 | §5(b) | **Proveedores de IA:** marcado [CONFIRMAR CUÁLES SIGUEN ACTIVAS]. El retiro de los créditos de IA está en la migración 222, que **aún no está en producción ni en esta rama**. Los términos dicen que no se ofrecen créditos, así que la migración 222 debe aplicarse **antes** de publicar. |
| P5 | §2(f) | Se mantiene la frase sobre las credenciales cifradas de Mercado Pago, porque pueden existir datos de negocios que conectaron su cuenta antes. ¿Retirarla o mantenerla con «si conectó su cuenta antes de [fecha]»? |
| P6 | §2(k.1) | **Registro de contactos de WhatsApp** del negocio (quién, a quién, cuándo y con qué plantilla). ¿El negocio es responsable de ese registro y TAWILSTACK solo encargado? Así lo plantea la cláusula 9A(a) para la información que carga el negocio. |
| P7 | §6 | Meta trata la conversación de WhatsApp como responsable independiente. ¿Hace falta mencionar algo sobre transferencia internacional, si TAWILSTACK no le comunica datos? |

### Texto que acepta el cliente (pago directo)

| # | Pregunta |
|---|---|
| A1 | El texto aceptado hoy no menciona que la reserva queda pendiente ni el plazo. Cada aceptación guarda el texto exacto y una huella (md5) como versión; el texto ya cambió una vez (migraciones 210→211). Las aceptaciones anteriores siguen valiendo para sus reservas. ¿Se puede aplicar el texto nuevo solo a las reservas nuevas? |
| A2 | ¿El texto debe incluir la hora límite exacta de verificación, o basta con remitir a ella? Ver la nota técnica del punto 1 de `TEXTOS_PAGO_DIRECTO_Y_WHATSAPP.md`. |

## Ajustes ya hechos tras la revisión técnica independiente

Una revisión independiente comparó el borrador con el código. Se corrigió:

- El comprobante solo puede ser una imagen (PNG, JPG o WEBP, hasta 2 MB); no se aceptan PDF.
- Quién ve los comprobantes: el dueño y **todo** el equipo vinculado activamente.
- Qué registra el WhatsApp manual: lo que declara la persona del negocio, no la apertura.
- El saldo pendiente.
- Las dos excepciones a la regla de 2 horas: el rechazo del pago y el vencimiento del plazo.
- Que el cliente decide cuánto paga.
- Que soporte de TAWILSTACK puede registrar una verificación a pedido del negocio.

**Contradicciones que siguen en textos de la app** (no en estos borradores). Se corrigen al implementar los textos aprobados:

- En la cancelación, la app dice «Te devolvemos {monto}… (a cargo del negocio)».
- En el aviso y en algunos textos aparece «barbería».
- Para reservas antiguas pagadas por Mercado Pago aún existe la ruta de reembolso por pasarela. ¿Hace falta una cláusula de transición para esas reservas?

## Qué no cambiamos, a propósito

- La política de cancelación 24 h / 2 h / 50 % (decisión del propietario, ya aceptada).
- Las cláusulas 9A (roles de datos), 12 a 15, 17, 19 a 23, salvo lo indicado.
- Los datos de la sociedad, el NIT y el domicilio.

## Próximos pasos, después de su revisión

1. El propietario decide los valores entre corchetes (T4, T6, P1, P4).
2. Se ajusta el texto y se prepara la publicación: una migración con la nueva versión de los términos y la política, la nueva aceptación y el nuevo texto del aviso de pago directo. Nada se publica sin la aprobación escrita del propietario.
