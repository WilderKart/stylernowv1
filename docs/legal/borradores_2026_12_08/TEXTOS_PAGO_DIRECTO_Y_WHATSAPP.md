# Textos de pago directo y WhatsApp — borrador para revisión jurídica

**Estado:** BORRADOR (8 de diciembre de 2026). No está publicado ni cambiado en la app. Responsable del tratamiento y operador: TAWILSTACK S.A.S., NIT 902127652-0.

Cada bloque indica dónde aparece el texto hoy, cuál es el texto vigente y cuál es la propuesta. Los textos que el cliente **acepta** se guardan como evidencia. Por eso un cambio de redacción exige subir la versión del texto (`texto_info_pago_directo()` en la base y `src/lib/pagos-directos/aviso.ts` en el código), mediante una migración y con aprobación.

---

## 1. «Información importante» del pago directo (el cliente la acepta con una casilla propia)

**Dónde:** pantalla de pago de la reserva (`/reserva/[id]/pago`). Se guarda en `aceptacion_info_pago_directo`.

**Vigente (versión aceptada hoy):**

> El pago va directo a la cuenta del negocio. StylerNow solo facilita la reserva: no custodia ni valida transferencias. StylerNow no reembolsa ese dinero: cualquier devolución o acuerdo lo gestionas directamente con la barbería.

**Problema:** no le avisa al cliente que la reserva queda **pendiente** hasta que el negocio verifique el pago, ni que se cancela si el negocio no verifica a tiempo (migración 223). Además dice «barbería», aunque la app atiende otros tipos de negocio.

**Propuesta (versión 2):**

> - El pago va directo a la cuenta del negocio. StylerNow no recibe, custodia ni reembolsa ese dinero.
> - Tu horario queda apartado, pero la cita se confirma solo cuando el negocio verifique que recibió el pago. Si no lo verifica antes de {hora_limite}, la cita se cancela y el horario se libera.
> - StylerNow solo revisa que el comprobante sea un archivo válido subido por ti; no comprueba la transferencia.
> - Cualquier devolución la gestiona el negocio: si tu cita se cancela y ya pagaste, el negocio debe devolverte lo que corresponda según la política de cancelación que aceptaste.

Casilla: «Leí y acepto cómo funciona el pago directo».

> Nota técnica: `{hora_limite}` es variable. El texto que se guarda como evidencia debe incluir la hora ya calculada, o bien el texto fijo más la hora en un campo aparte (`expira_at` ya se guarda en la reserva). Hay que decidirlo antes de implementar.

## 2. Estado de la reserva mientras espera la verificación

**Dónde:** `/reserva/[id]`. Esto **ya está implementado** en la rama, en el commit e39d95c del punto 5.

**Texto actual en la rama:**

> Esperando que el negocio verifique tu pago. Si no lo verifica antes de {hora}, la reserva se cancela y el horario se libera.

**Propuesta:** se mantiene y se añade una frase: «Si ya pagaste y la cita se cancela, el negocio debe devolverte el dinero».

## 3. Cancelación por falta de verificación o por rechazo

**Dónde:** `/reserva/[id]`, con los motivos `VERIFICACION_VENCIDA` y `PAGO_NO_VERIFICADO`.

**Propuesta:**

- **Vencida:** «El negocio no verificó tu pago a tiempo y la reserva se canceló. Si transferiste el dinero, el negocio debe devolvértelo completo. Si no lo hace, escríbenos desde Ayuda».
- **Rechazada:** «El negocio indicó que no recibió tu pago: {motivo}. Si sí pagaste, comunícate con el negocio con tu comprobante. Si no se resuelve, escríbenos desde Ayuda».

## 4. Panel del negocio: configuración de pagos directos

**Dónde:** `/panel/pagos`.

**Texto actual en la rama:**

> El cliente te paga directo a tu cuenta y sube el comprobante. El turno queda apartado y la cita se confirma cuando tú verificas el pago aquí; si no lo verificas dentro del plazo, la cita se cancela y el horario se libera. StylerNow no custodia ni valida transferencias.

**Propuesta:** se añaden dos frases:

> «Revisa cada pago en tu cuenta antes de verificarlo. Si la cita se cancela y el dinero ya te llegó, debes devolverlo al cliente».
>
> Y junto al botón «Rechazar»: «Rechaza solo si el dinero no llegó. Indica el motivo; el cliente lo verá».

## 5. Advertencia de comprobante no verificado en el servidor (panel)

**Dónde:** `/panel/pagos`. Ya está implementada en el commit 17b4bcb del punto 7.

**Texto:**

> «Este comprobante no pasó la comprobación del servidor. Revísalo con más cuidado».

No hace falta revisión jurídica; se incluye para que el documento quede completo.

## 6. Botón de WhatsApp del cliente hacia el negocio

**Dónde:** perfil público del negocio y `/reserva/[id]`. Ya está implementado en el commit 6c8cfe4 del punto 6.

- **Botón:** «Escribir al negocio por WhatsApp».
- **Mensaje sugerido, con reserva:** «Hola, {negocio}. Te escribo por mi cita {codigo} del {fecha}, reservada en StylerNow.»
- **Mensaje sugerido, sin reserva:** «Hola, {negocio}. Te escribo desde tu perfil en StylerNow.»
- **Usuario sin sesión:** «Inicia sesión para escribir al negocio por WhatsApp».

**Propuesta:** añadir debajo del botón una línea pequeña: «Se abre WhatsApp. La conversación es entre tú y el negocio; StylerNow no la ve».

## 7. WhatsApp manual del negocio hacia el cliente (migración 217)

**Propuesta para el panel, al abrir un contacto:**

> «El mensaje lo envías tú desde tu WhatsApp. Si es una promoción, solo puedes enviarlo a clientes que la autorizaron, en los horarios permitidos (lunes a viernes de 7:00 a. m. a 7:00 p. m.; sábados de 8:00 a. m. a 3:00 p. m.; nunca domingos ni festivos), una vez al día como máximo y con una forma de dejar de recibirlos (Ley 2300 de 2023)».

---

## Implementación (cuando se aprueben los textos)

1. Una migración nueva que actualice `texto_info_pago_directo()` y su versión, y que guarde la versión aceptada.
2. Mantener `src/lib/pagos-directos/aviso.ts` idéntico al texto de la base. Ya hay una prueba que lo exige.
3. Los textos de los puntos 2 a 7 son solo de interfaz: se cambian en el código y en i18n (es y en). No requieren migración.
