# 08 · Autodiagnóstico MinTIC — BORRADOR

> **Borrador técnico. No está firmado, no ha sido revisado por el responsable competente y no implica certificación, aprobación ni reconocimiento de MinTIC o la DIAN.** El Concepto 17056/2017 (Parte I num. 5) indica que lo realiza el proveedor con el formato que expide MinTIC; **el formato oficial vigente no fue obtenido ni usado aquí**: este documento solo ordena las respuestas técnicas por característica para trasladarlas al formato oficial.

Proveedor: TAWILSTACK S.A.S. · Servicio: suscripción de acceso a StylerNow · Versión del borrador: 0.1 · Fecha: 2026‑12‑06 · Vigencia de las evidencias: hasta el próximo cambio de código o de plan (reevaluar en cada versión).

| Característica | Respuesta técnica provisional | Evidencia | Estado |
|---|---|---|---|
| Autoservicio bajo demanda | El negocio se registra y configura sin intervención recurrente; activación manual solo excepcional | `03_AUTOSERVICIO_Y_ACCESO.md` | PARCIAL |
| Acceso amplio a la red | Acceso por navegador sobre HTTPS y PWA | `03_AUTOSERVICIO_Y_ACCESO.md` | PARCIAL |
| Asignación común de recursos | Plataforma compartida con aislamiento lógico por negocio | `04_MULTI_TENANT_Y_AISLAMIENTO.md` | PARCIAL |
| Rápida elasticidad | Sin evidencia demostrable con el plan actual | `05_ELASTICIDAD_Y_CAPACIDAD.md` | NO DEMOSTRADO |
| Servicio medible | Métricas funcionales; sin consumo cloud por tenant | `06_MEDICION_DE_SERVICIO.md` | PARCIAL |
| Modelo de servicio | SaaS | `07_INVENTARIO_SUSCRIPCION_Y_FUNCIONES.csv` | PARCIAL |
| Modelo de implementación | Probable nube pública; por confirmar con contratos | `02_ARQUITECTURA_CLOUD_STYLERNOW.md` | NO DEMOSTRADO |

## Espacios de revisión y firma (no diligenciar por terceros)

- Responsable técnico competente: ____________________  Cargo: __________  Fecha: ______
- Representante legal de TAWILSTACK S.A.S.: ____________________  Fecha: ______
- Revisión del contador/abogado tributario: ____________________  Fecha: ______

## Registro de versiones
| Versión | Fecha | Cambio | Autor |
|---|---|---|---|
| 0.1 | 2026‑12‑06 | Borrador inicial desde la auditoría técnica | Agente de auditoría (sin firma) |
