# 02 · Arquitectura cloud de StylerNow (estado real al commit `20a52a9`)

Fuentes: `package.json`, `next.config.ts`, `vercel.json`, migraciones, `src/app/api`. Servicios externos solo los hallados en el código; su contratación/plan real **no está verificada**.

```mermaid
flowchart LR
  subgraph Clientes["Clientes (navegador / PWA)"]
    C1[Cliente final]
    C2[Dueño / staff de barbería]
    C3[SuperAdmin TAWILSTACK]
  end
  subgraph Vercel["Vercel (plan sin confirmar)"]
    APP[Next.js 16 · Server Actions · rutas API]
    CRON[Cron diario /api/cron/diario]
  end
  subgraph Supabase["Supabase (plan Free)"]
    AUTH[Auth]
    DB[(PostgreSQL + RLS por negocio_id)]
    ST[(Storage · bucket pagos-directos privado)]
    PGC[pg_cron: recordatorios, lista de espera, fiscal_worker]
  end
  subgraph Terceros["Otros proveedores en el código"]
    RS[Resend · correo]
    SE[Sentry]
    MP[Mercado Pago · fuera del alcance de lanzamiento]
    MA[MATIAS / Yabi · facturación, sin credenciales]
    WA[wa.me · enlace externo, sin API]
  end
  C1 & C2 & C3 -->|HTTPS| APP
  APP --> AUTH & DB & ST
  CRON --> APP
  PGC --> DB
  APP --> RS & SE
  APP -.suspendido.-> MP & MA
  C2 -.sale de StylerNow.-> WA
```

## Límites de confianza y tenancy

- El navegador **no es de confianza**: toda autorización se decide en Postgres (RLS y RPC `SECURITY DEFINER` que validan negocio y rol) o en Server Actions.
- **Tenant = `negocio`.** Las tablas operativas llevan `negocio_id`; el disparador `proteger_negocio_id_inmutable` impide reasignarlo. Un solo proyecto Supabase y un solo despliegue sirven a todos los negocios (multi‑tenant lógico).
- Los comprobantes viven en un bucket privado con rutas `negocio_id/reserva_id/…` y URL firmada de 10 min.

## Responsabilidades

| Capa | TAWILSTACK | Proveedor |
|---|---|---|
| Código, datos lógicos, RLS, configuración | Sí | — |
| Cómputo y red (Vercel), base y almacenamiento (Supabase) | Contrata y configura | Operan y escalan según su plan |
| Respaldo de base | **Pendiente** (ver 11) | Respaldos propios solo en planes de pago |

## Modelo de implementación
Los componentes corren en proveedores de uso abierto (Vercel y Supabase), lo que apunta a **nube pública**; **no demostrado** hasta contar con contratos y consolas del propietario. No se afirma PaaS ni IaaS: TAWILSTACK ofrece una aplicación completa (SaaS) construida sobre servicios de terceros.
