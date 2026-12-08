# Criterios de lanzamiento

> Generado el 2026-12-06T03:11:29.437Z. Método v1. Los porcentajes se derivan de los JSON; nadie los escribe.

## Lo que se exige antes de abrir al público

- Cero P0 y cero P1 abiertos que bloqueen el lanzamiento (compuertas abajo).
- MFA obligatorio y probado para la cuenta SuperAdmin (decisión D-03; no implementado todavía).
- Respaldos programados, cifrados, con copia fuera del equipo y restauración repetida (no basta una prueba).
- Plan de Vercel que permita uso comercial confirmado por el propietario.
- Pagos reales probados con aprobación, rechazo y reembolso en entorno aprobado; facturación con proveedor real o decisión expresa de no facturar.
- Textos legales revisados por un abogado; carga y recuperación probadas; piloto controlado sin incidentes graves.
- Una **nueva auditoría independiente** sin hallazgos P0/P1. Hasta entonces StylerNow **no** se declara listo para producción.

## Compuertas aplicadas ahora

- Con un P0 abierto la preparación no puede superar 49 %. Hallazgos: AUD-01.
- Con un P1 abierto que bloquea el lanzamiento no puede superar 79 %. Hallazgos: AUD-02, AUD-03, AUD-05, AUD-06, AUD-07.

## Preparación actual

**44 %** (sin compuertas: 44 %).

| Dimensión | Peso | Cumplimiento | Aporta |
|---|---|---|---|
| Validación funcional | 20 | 58 % | 11.7 |
| Seguridad | 20 | 43 % | 8.5 |
| Calidad de software | 15 | 42 % | 6.3 |
| Infraestructura | 15 | 27 % | 4 |
| Operación financiera | 15 | 27 % | 4.1 |
| Cumplimiento legal | 10 | 45 % | 4.5 |
| Implementación funcional | 5 | 92 % | 4.6 |

## Reglas del método

- Una capacidad o criterio solo suma por encima de 0 si cita pruebas que existen; para valer 1 necesita al menos una prueba aprobada.
- Las pruebas hechas por quien implementó el cambio no cuentan hasta que otro agente las verifica (campo independiente).
- Las pruebas omitidas, no ejecutadas, simuladas o de solo lectura de código nunca cuentan como aprobadas.
- Una capacidad pospuesta por decisión del propietario sale del cálculo solo si cita esa decisión; sigue visible y no cuenta como completa.
- Un hallazgo solo pasa a Aprobado con revisor independiente distinto del implementador y una prueba posterior.
- Un problema nuevo baja el porcentaje; no hay valores manuales.
