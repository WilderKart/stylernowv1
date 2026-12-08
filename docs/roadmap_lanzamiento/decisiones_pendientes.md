# Decisiones y dependencias pendientes

> Generado el 2026-12-06T03:11:29.437Z por `herramientas/sincronizar.mjs` desde `decisiones.json`. No editar a mano.

Tipos: `bloqueante_actual`, `bloqueante_previo_lanzamiento`, `pospuesto`, `decision_propietario`, `tercero`.

| ID | Decisión / dependencia | Tipo | Estado | Detalle |
|---|---|---|---|---|
| D-01 | Contratar Supabase Pro | decision_propietario | Pendiente de demostrar necesidad | No autorizado ahora. Los respaldos externos cifrados funcionan en Free (PR-101). Pro aportaría copias diarias de plataforma (7 días), contraseñas filtradas (AUD-18) y no pausar por inactividad; PITR es un adicional aparte (≈ US$100/mes por 7 días, según la documentación) y exige un cómputo mayor. |
| D-02 | Contratar el plan comercial de Vercel | bloqueante_prelanzamiento | Pospuesto deliberadamente | No se contrata ahora. Obligatorio antes del lanzamiento comercial: los términos de Hobby limitan el uso a personal y no comercial. Al cambiar, comprobar variables, dominios, cron y despliegues. |
| D-03 | MFA del SuperAdmin | bloqueante_prelanzamiento | Pospuesto deliberadamente | Se implementa en la fase previa al lanzamiento. Hoy no se toca la única cuenta SuperAdmin. No se declara resuelto hasta implementarlo y probarlo. |
| D-04 | Retirar la venta de créditos de IA de la oferta | decision_propietario | Decidida | Pospuesta a una fase posterior al lanzamiento. No es bloqueante. Se conservan las funciones de IA que no dependen de la venta. |
| D-05 | Autorizar ocultar (suspender) los tres negocios demo en producción | decision_propietario | Solicitada | El propietario autorizó eliminarlos si es necesario; recomiendo suspenderlos (reversible) porque eliminar exige borrar en cascada manual 60 tablas con claves foráneas sin cascada. Hace falta su visto bueno para ejecutar en producción. |
| D-06 | Autorizar un respaldo fresco de producción (solo lectura) y dónde guardarlo | bloqueante_actual | Solicitada | Lee producción con una conexión de solo lectura y deja un archivo cifrado con datos personales. Hay que elegir una ubicación fuera de este equipo y guardar la clave aparte. |
| D-07 | Autorizar aplicar la migración 222 a producción y desplegar el retiro de créditos IA | bloqueante_actual | Solicitada | Primero la base, luego el código; hay reversión escrita. Requiere también autorizar commit y push de la rama fase0/retiro-creditos-ia (D-12). |
| D-08 | Vía de facturación de los ingresos de TAWILSTACK | dependencia_tercero | Pendiente del contador | Definir con el contador si se emite manualmente al inicio. La facturación de las barberías queda fuera de esta fase. |
| D-09 | Cuentas y credenciales de prueba de Mercado Pago | dependencia_tercero | Pendiente | Hacen falta cuentas de vendedor y comprador de prueba para el guion sandbox. Ningún cobro ni devolución reales sin su autorización expresa. |
| D-10 | Revisión jurídica de Términos, Política y del retiro de créditos IA | dependencia_tercero | Pendiente | Un abogado debe validar el borrador de cambio y el resto de textos antes de publicarlos. |
| D-11 | Confirmar en el panel de Vercel el plan actual y sus límites | bloqueante_actual | Pendiente | El conector no devuelve el plan. Indicar plan y límites de cron y funciones. |
| D-12 | Autorizar commit y push de la rama fase0/retiro-creditos-ia | decision_propietario | Solicitada | El cambio está sin commit en el worktree ../stylernow-lanzamiento. |
| D-13 | Corregir el duplicado de la versión 210 y versionar .env.example | decision_propietario | Solicitada | Cambios pequeños en el repositorio; el segundo toca un archivo de migración, por eso se pide visto bueno. |
| D-14 | Autorizar apartar o borrar los archivos basura y limpieza_total_produccion.sql del árbol de trabajo | decision_propietario | Solicitada | Son archivos sin versionar en la carpeta del proyecto. |

## Ya resueltas o cerradas

