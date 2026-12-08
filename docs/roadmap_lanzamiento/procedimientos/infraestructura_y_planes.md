# Infraestructura y planes (Vercel y Supabase)

Decisiones del propietario: **no comprar Vercel Pro ahora** (D-02) y **no pagar Supabase Pro ahora** (D-01).

## Vercel

- El plan actual **no se pudo confirmar desde las herramientas disponibles** (la API no lo expone con claridad). El propietario debe confirmarlo en el panel de Vercel (decisión D‑11).
- Si es **Hobby**: su licencia es de uso **no comercial**. Por eso el cambio a Pro (≈ $20/mes por usuario) queda registrado como **tarea obligatoria antes del lanzamiento comercial** (T‑F5‑VERCEL). No se lanza comercialmente mientras el plan no lo permita.
- Hobby limita los cron a ejecución **diaria**; el recordatorio de citas cada 10 minutos (migración 212‑216) depende de `pg_cron` de Supabase, no de Vercel, así que no se ve afectado.
- Al cambiar de plan hay que comprobar que se conserven: variables de entorno, dominios, despliegues, cron y firewall. Lista de verificación: comparar `filter_project_envs`, `list_project_domains` y `list_deployments` antes y después.

## Supabase

- Organización en Free. Respaldo y límites: ver `respaldo_y_recuperacion.md`.
- Límites a vigilar antes del piloto: tamaño de base, ancho de banda, pausa por inactividad (los proyectos Free se pausan tras una semana sin uso), conexiones, y ausencia de alertas de capacidad.

## Riesgo aceptado

Operar con Free/Hobby hasta el piloto es una decisión del propietario. Consecuencia concreta: sin respaldo del proveedor ni recuperación a un instante, y sin licencia comercial en Vercel. Ninguna se corrige sola; ambas permanecen como bloqueantes **previos al lanzamiento**, no actuales.
