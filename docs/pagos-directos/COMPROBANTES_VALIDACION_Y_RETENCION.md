# Comprobantes de pago directo: validación en el servidor y retención

Estado: **validación implementada (migración 224). Retención APROBADA por el propietario el 2026-12-08 (18 meses para el archivo, 10 años para el registro) e implementada (migración 226 + cron diario)**; falta la revisión del abogado del texto de la política.

Responsable del tratamiento: TAWILSTACK S.A.S., NIT 902127652-0, operadora de StylerNow.

## 1. Qué es un comprobante y por qué es dato personal

Es la captura que sube el cliente después de transferir el anticipo a la cuenta del negocio (Nequi, Daviplata, llave Bre-B, link de pago). Suele mostrar el nombre del cliente, parte de su número de cuenta o celular, el valor y la fecha. Es dato personal (Ley 1581 de 2012) y puede revelar información financiera. Por eso:

- se guarda en el bucket **privado** `pagos-directos` (2 MiB máximo; solo PNG, JPEG o WEBP);
- solo lo ven el cliente que lo subió y el dueño del negocio de esa reserva, siempre con enlaces firmados que caducan en 15 minutos;
- StylerNow no valida si el dinero llegó: eso lo hace el negocio contra su extracto.

## 2. Validación en el servidor (punto 7)

| Control | Dónde | Qué impide |
|---|---|---|
| La ruta es `<negocio>/<reserva>/<12 primeros del hash>-<sello>.<ext>` | App (servidor) | Registrar el comprobante de otra reserva o salir de la carpeta |
| El archivo existe en Storage | App y base (224) | Registrar una ruta inventada |
| Lo subió el mismo cliente (`owner_id`) | Base (224) | Usar el archivo subido por otra persona |
| Pesa ≤ 2 MiB y es PNG/JPEG/WEBP por sus bytes | App | Archivos disfrazados (PDF, HTML, SVG) |
| El SHA-256 del archivo es el declarado | App | Que el hash guardado no corresponda al archivo; así funciona la detección de comprobantes duplicados |
| Marca `comprobante_verificado_at` | Base, solo cuenta de servicio | Distinguir lo que el servidor comprobó |

Si alguien llama la función de la base directamente, sin pasar por la app, el registro queda **sin** marca y el panel del negocio muestra: «StylerNow no pudo comprobar que este archivo sea el que el cliente declaró».

## 3. Retención (aprobada)

| Dato | Propuesta | Motivo | Decisión pendiente |
|---|---|---|---|
| Archivo del comprobante | Borrar **18 meses** después de la fecha de la cita, salvo reclamo, PQRS o retención legal abiertos | Cubre reclamos de consumo (garantía y retracto), contracargos y la prescripción práctica de disputas pequeñas; después no tiene finalidad | Plazo exacto: propietario y abogado |
| Registro `pago_reserva` (monto, estado, fechas, quién verificó) | Conservar **10 años** | Soporte de una operación comercial del negocio y evidencia contractual (Ley 962 de 2005 art. 28; C. Civil art. 2536) | Confirmar con contador y abogado |
| Hash SHA-256 del comprobante | Conservar con el registro | No identifica a la persona por sí solo y sirve para detectar reutilización de comprobantes | — |
| Comprobante de una reserva cancelada sin pago verificado | Borrar a los **6 meses** | No hay operación que soportar | Propietario |
| Solicitud de supresión del titular | Borrar el archivo cuando no haya deber legal o contractual de conservarlo; mantener el registro sin imagen | Decreto 1074 de 2015, art. 2.2.2.25.2.6 | Abogado |

**Implementación (2026-12-08):** la migración 226 añade `pago_reserva.comprobante_eliminado_at` y dos funciones solo para `service_role`. El cron diario (`src/lib/pagos-directos/retencion.ts`) pide los comprobantes de citas de hace más de 18 meses, borra el archivo con la API de Storage y, solo si Storage lo confirma, marca el pago: deja `comprobante_url` en NULL, conserva la huella y registra un evento de auditoría. Pruebas: `tests/sql/retencion_comprobantes_226.sql` y `tests/retencion-comprobantes.test.ts`.

## 4. Puntos que debe confirmar el abogado

1. Si StylerNow actúa como **responsable** o como **encargado** del comprobante frente al negocio. Hoy lo almacena StylerNow y el negocio solo lo consulta.
2. El plazo de 18 meses frente a reclamos ante la SIC y a los contracargos de los medios de pago.
3. Si el texto «Sobre tu pago» que acepta el cliente debe mencionar el almacenamiento y el plazo de conservación del comprobante.
