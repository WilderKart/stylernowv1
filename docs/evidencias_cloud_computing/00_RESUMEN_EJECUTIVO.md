# 00 · Resumen ejecutivo — expediente técnico de computación en la nube (StylerNow)

Fecha: 2026‑12‑06 · Rama `audit/cloud-computing-evidence` (worktree `../stylernow-evidencias-cloud`, base `20a52a9`) · Sin cambios en producción, sin costos, sin tocar el RUT ni la configuración tributaria.

> **Este expediente no concluye que TAWILSTACK S.A.S. o la suscripción de StylerNow estén excluidas de IVA.** Reúne hechos técnicos para que el contador/abogado tributario decida. La exclusión se evalúa por servicio efectivamente prestado, y la DIAN no ha reconocido nada sobre StylerNow.

## Resultado por característica (configuración actual)

| # | Característica (Concepto 17056/2017, Parte I num. 2) | Estado | Resumen |
|---|---|---|---|
| 1 | Autoservicio bajo demanda | **PARCIAL** | Existen registro, onboarding y alta de negocio autónomos y suspensión/reactivación por SuperAdmin; **no ejecuté el recorrido E2E**. Hay activación manual opcional (migración 090). |
| 2 | Acceso amplio a la red | **PARCIAL** | Web HTTPS (HSTS), PWA (`manifest.json`, `sw.js`), diseño responsivo. Solo hay E2E en Chromium a 3 anchos; sin matriz real Android/iOS/Safari/Firefox. |
| 3 | Asignación común de recursos | **PARCIAL** | Aislamiento de datos por negocio **demostrado** en base local (suite cross‑tenant y regresión de seguridad pasan; la suite `aislamiento_multiempresa` se detuvo tras 12 comprobaciones por una regla de fecha del fixture, ver 04). Un solo despliegue y una sola base compartidos; no hay cuotas de cómputo por tenant. |
| 4 | Rápida elasticidad | **NO DEMOSTRADO** | Plan actual: Supabase Free; plan de Vercel sin confirmar. Sin prueba de carga ni evidencia de autoscaling habilitado. Capacidad futura = PLANIFICADA / NO IMPLEMENTADA. |
| 5 | Servicio medible | **PARCIAL** | Hay métricas funcionales por negocio (dashboard, reportes); **no** hay medición de consumo cloud por tenant. Borrador de vista de uso validado solo por sintaxis. |
| — | Modelo de servicio | **SaaS** (PARCIAL) | Aplicación del proveedor usada por navegador; falta matriz de funcionalidades y términos alineados. |
| — | Modelo de implementación | **NO DEMOSTRADO** | Infraestructura de proveedores públicos (Vercel, Supabase); sin contratos/soportes del propietario. |

## Alcance de lanzamiento confirmado en el código (HEAD)

El código **todavía permite** operaciones que el modelo aprobado deja suspendidas (ver `13_CAMBIOS_REALIZADOS.md` y la auditoría `docs/auditoria_prelanzamiento`): comisión de plataforma (`comision_plataforma_pct/monto`), cobros por Mercado Pago de reservas, productos adicionales (STAFF_EXTRA, MI_MARCA, SEDE_EXTRA, ADS_RECARGA), venta de créditos de IA y el módulo WhatsApp API (apagado solo por variable). Estas funciones, si estuvieran disponibles, **podrían constituir prestaciones o intermediación distintas del SaaS** y requieren evaluación tributaria separada. **No las modifiqué** en esta fase.

## Conclusiones

**A · Técnica.** Ningún criterio está DEMOSTRADO por completo. Parciales: 1, 2, 3 (aislamiento sólido), 5. No demostrado: 4. Puerta obligatoria previa a producción: respaldo y restauración (ver 11).

**B · Documental.** El expediente está **completo para una primera revisión profesional** en estructura, pero depende del propietario y de los proveedores para: capturas de planes/consolas, contratos, matriz real de dispositivos, pruebas de carga autorizadas y firma del autodiagnóstico (ver 09).

**C · Tributaria pendiente.** No emito dictamen. La evidencia respalda **someter a revisión profesional** si el servicio de suscripción cumple las cinco características y el modelo SaaS, con tres riesgos que el profesional debe resolver antes de facturar: (i) elasticidad y medición del consumo no demostradas; (ii) funciones adicionales activas en el código que pueden ser servicios distintos; (iii) el Oficio 900930/2022 y el Concepto 13328/2025 indican que los servicios «empaquetados» deben discriminarse y que la exclusión no se extiende a servicios no previstos por el legislador: el contador debe decidir si la suscripción es un solo servicio SaaS o debe descomponerse (ver 14). Lista completa en `10_MATRIZ_PREGUNTAS_CONTADOR_ABOGADO.md`.

## Fuentes oficiales leídas (fecha de lectura 2026‑12‑06)

1. Concepto 17056 de 2017 DIAN (25‑ago‑2017), Parte I num. 2–5 y Conclusión 3 — https://normograma.dian.gov.co/dian/compilacion/docs/concepto_tributario_dian_0017056_2017.htm
2. Oficio 900930 de 2022 DIAN (7‑feb‑2022) — https://normograma.dian.gov.co/dian/compilacion/docs/oficio_dian_900930_2022.htm
3. Concepto 013566 int. 1289 de 2026 DIAN (3‑ago‑2026), num. 4, 6, 8–10 — https://normograma.dian.gov.co/dian/compilacion/docs/oficio_dian_13566_2026.htm
4. Aportados por el propietario (no contrastados con el normograma): Oficio 906551/2020, Concepto 1959 int. 190/2024 y Concepto 13328 int. 1583/2025; ver `14_DOCTRINA_APORTADA_E_IMPLICACIONES.md`.
5. **No verificado en el Estatuto oficial:** texto vigente del art. 476 num. 21; solo lo transcriben los conceptos 13566/2026 y 906551/2020 (este añade que la Ley 2010/2019 lo dejó idéntico al de la Ley 1943/2018). El contador debe confirmarlo.
