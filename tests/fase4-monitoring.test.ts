import { beforeEach, describe, expect, it, vi } from "vitest";

const estado = vi.hoisted(() => ({ ok: true as boolean, retryAfter: 0 }));

vi.mock("@/lib/rate-limit", () => ({
  ipDelLlamador: vi.fn(async () => "203.0.113.7"),
  limitar: vi.fn(async () => ({ ok: estado.ok, retryAfter: estado.retryAfter })),
}));

const base = vi.hoisted(() => ({ ok: true as boolean }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: () => ({ select: () => ({ limit: async () => ({ error: base.ok ? null : { message: "caída" } }) }) }) }),
}));

vi.mock("@sentry/nextjs/tunnel", () => ({
  POST: vi.fn(async () => new Response("aceptado")),
}));

import { GET } from "@/app/api/monitoring/route";

describe("Fase 4 · healthcheck de /api/monitoring", () => {
  beforeEach(() => {
    estado.ok = true;
    estado.retryAfter = 0;
    process.env.NEXT_PUBLIC_APP_VERSION = "fase4-prueba";
    delete process.env.SUPABASE_SECRET_KEY;
  });

  it("público: solo devuelve {status:'ok'} (sin huella de configuración)", async () => {
    const respuesta = await GET(new Request("http://localhost/api/monitoring"));
    const cuerpo = (await respuesta.json()) as Record<string, unknown>;

    expect(respuesta.status).toBe(200);
    expect(cuerpo).toEqual({ status: "ok" });
    expect(respuesta.headers.get("cache-control")).toBe("no-store");
  });

  it("con el token interno devuelve estado, versión y timestamp sin exponer secretos", async () => {
    process.env.CRON_SECRET = "secreto-de-prueba";
    const respuesta = await GET(new Request("http://localhost/api/monitoring", { headers: { authorization: "Bearer secreto-de-prueba" } }));
    delete process.env.CRON_SECRET;
    const cuerpo = (await respuesta.json()) as Record<string, unknown>;

    expect(respuesta.status).toBe(200);
    expect(cuerpo).toMatchObject({ status: "ok", version: "fase4-prueba" });
    expect(typeof cuerpo.timestamp).toBe("string");
    expect(JSON.stringify(cuerpo)).not.toContain("SUPABASE_SECRET_KEY");
    expect(respuesta.headers.get("cache-control")).toBe("no-store");
  });

  it("respeta el límite de tasa con Retry-After", async () => {
    estado.ok = false;
    estado.retryAfter = 17;

    const respuesta = await GET(new Request("http://localhost/api/monitoring"));

    expect(respuesta.status).toBe(429);
    expect(respuesta.headers.get("retry-after")).toBe("17");
  });

  it("?profundo=1: 200 si la base responde y 503 si no (sin detalles internos)", async () => {
    base.ok = true;
    const bien = await GET(new Request("http://localhost/api/monitoring?profundo=1"));
    expect(bien.status).toBe(200);
    expect(await bien.json()).toEqual({ status: "ok", base_de_datos: "ok" });

    base.ok = false;
    const mal = await GET(new Request("http://localhost/api/monitoring?profundo=1"));
    expect(mal.status).toBe(503);
    expect(await mal.json()).toEqual({ status: "degradado", base_de_datos: "sin_respuesta" });
    base.ok = true;
  });
});
