# 03 · Autoservicio bajo demanda y acceso amplio a la red

## 3.1 Autoservicio — estado: PARCIAL

**Inspección estática (HEAD `20a52a9`):**
- Alta de cuenta y negocio: `src/app/registro/` (tipo de cuenta, selector de servicio, formulario), `src/app/onboarding/` y `src/app/panel/onboarding/`. Pruebas SQL existentes: `registro_pendiente_127.sql`, `registro_telefono_128.sql`, `onboarding_verificacion_157.sql`.
- Configuración autónoma del negocio: `panel/servicios`, `panel/staff`, `panel/sedes`, `panel/agenda`, `panel/perfil-publico`, `panel/pagos` (medios de pago directos).
- Plan/suscripción: `panel/suscripcion`; límites de plan aplicados en servidor (migración 156, `limites_plan_156.sql`).
- Suspensión/reactivación: acción de SuperAdmin `suspenderNegocio` (reversible).

**Intervención humana identificada (a confirmar con el propietario):**
| Paso | ¿Manual? | Motivo |
|---|---|---|
| Registro, creación del negocio, servicios, horarios, barberos | No (autogestión) | — |
| Activación del plan | **Opcional manual** | `activacion_manual` en migración 090 (SuperAdmin) para casos excepcionales; el camino normal debe ser autónomo — **sin verificar** |
| Verificación de negocio para el directorio público | Posible | `panel/verificacion`, `admin/verificaciones` (migración 157/203): revisar si bloquea el uso |
| Soporte | Voluntario | PQRS/soporte no condicionan el uso |

**Pruebas:** SQL local de registro **pasó** (`evidencias/sql_registro_pendiente_127.log`). El recorrido E2E (`tests/e2e/fase3-recorridos.spec.ts`) **NO EJECUTADO** en esta fase (requiere build y entorno E2E). Capturas: **no existen** capturas reales de un alta de prueba; no se fabricaron.

**Brecha:** ejecutar el recorrido completo en entorno local con capturas fechadas, y documentar con el propietario qué pasos no son 100 % autónomos (verificación de negocio, activación manual).

## 3.2 Acceso amplio a la red — estado: PARCIAL

**Mecanismos verificados por lectura:** HTTPS con HSTS (`max-age=63072000; includeSubDomains`) en `next.config.ts`; `public/manifest.json` (PWA `standalone`, iconos 192/512/maskable) y `public/sw.js`; diseño responsivo; interfaz en navegador, sin instalación obligatoria.

**Matriz dispositivo/SO/navegador** (solo lo comprobado; el resto NO PROBADO):

| Plataforma | Resultado |
|---|---|
| Chromium escritorio 1440 px | Configurado en `playwright.config.ts`; **no ejecutado hoy** |
| Chromium móvil 390 px / tablet 768 px | Configurado; **no ejecutado hoy** |
| Android Chrome real | NO PROBADO |
| iOS Safari real / PWA en iOS | NO PROBADO |
| Firefox / Edge / Safari escritorio | NO PROBADO |

**Limitaciones conocidas:** se requiere JavaScript y conexión a internet; `sw.js` no se evaluó para uso sin conexión. **No se afirma compatibilidad universal.**

**Pendiente del propietario:** pruebas manuales en al menos un Android y un iPhone con capturas fechadas (ver 09).
