# Borrador: retiro comercial de créditos de IA en textos legales y comerciales

> **Borrador. No publicado. Requiere revisión de un abogado.** Nada de esto se cambió en producción.

Decisión D‑04: la venta de créditos de IA queda suspendida hasta una fase posterior al lanzamiento. Ningún plan incluye ni comercializa paquetes de créditos.

## Qué sí se hizo (código, en la rama `fase0/retiro-creditos-ia`, sin commit)

Barreras independientes para que la venta no funcione ni invocando directamente una Server Action o RPC: restricción CHECK en base, `REVOKE` a `public`, `anon` y `authenticated`, función `comprar_paquete_creditos_ia` que siempre lanza `VENTA_CREDITOS_IA_RETIRADA`, disparador `BEFORE INSERT` en `pago` y guarda en `crearPreferenciaDePago`. Interfaz sin botones, precios ni ofertas. Las funciones de IA que no dependen de la venta siguen operando.

## Qué hay que quitar de los textos (propuesta)

- Menciones comerciales a: venta o recarga de créditos, saldos de créditos, «IA incluida» en planes, promesas de funciones que no operan.
- En los Términos (v5): eliminar la frase que describe la compra de paquetes de créditos y la que hace depender funciones de un saldo comprado.

## Qué **no** se debe quitar

- Todo lo relativo al **tratamiento de datos con IA**, proveedores de IA, finalidades, privacidad y encargados del tratamiento. Es una obligación de transparencia, exista o no venta de créditos.

## Documentos a revisar por el abogado

Términos y condiciones, Política de tratamiento de datos, contrato/anexo de encargado, página de precios, textos de planes y cualquier correo transaccional que hable de créditos. Marcar como **«pendiente de revisión legal»** cada cambio hasta que lo apruebe.
