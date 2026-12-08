# 11 · Plan de respaldo prelanzamiento

**Estado: PENDIENTE — PUERTA OBLIGATORIA ANTES DE PRODUCCIÓN.** El respaldo y la restauración no están resueltos como control permanente. El respaldo y la restauración son un control de continuidad y seguridad, pero **no** una de las cinco características esenciales de cloud computing.

Lo existente: un respaldo cifrado manual de producción del 2026‑12‑05 restaurado con éxito en una base aislada (ver `docs/roadmap_lanzamiento/procedimientos/respaldo_y_recuperacion.md`). Es una prueba única, con la clave en la misma carpeta (AUD‑37), sin programación ni copia externa.

## Diseño objetivo (propuesta, sin contratar)
- **RPO:** ≤ 24 h con respaldo diario (≈ 0 con recuperación a un instante, solo en plan de pago). **RTO:** ≤ 1 h objetivo (medido ≈ 20 s para la base).
- **Método sin costo:** `supabase db dump` cifrado (`tools/backup-supabase.mjs`), copia fuera del equipo, clave en otro lugar, copia aparte de Storage.
- **Restauración:** `herramientas/ensayo-restauracion-aislada.mjs` mensual con informe.
- **Responsables:** propietario (custodia de clave y copia), responsable técnico (programación y pruebas).

## Requisitos del plan a confirmar al contratar
Respaldos del proveedor (Supabase Pro ≈ 25 USD/mes) y, si el propietario lo decide, recuperación a un instante (≈ +100 USD/mes y cómputo mínimo); costos a reconfirmar. Nada se contrata ahora.

## Puerta antes de producción
Antes del lanzamiento público: respaldo verificable y **restauración exitosa** documentada y verificada por un tercero. No se recomienda introducir datos reales de clientes o negocios en producción antes de un nivel de protección aprobado por el propietario.
