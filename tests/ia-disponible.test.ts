import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const CLAVES = ["OPENROUTER_API_KEY", "NEMOTRON_API_KEY", "GEMINI_API_KEY", "OLLAMA_BASE_URL"] as const;

describe("iaDisponible (no vender créditos de una IA que no responde · H-03)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("sin ninguna credencial → false", async () => {
    for (const k of CLAVES) vi.stubEnv(k, "");
    const { iaDisponible } = await import("@/lib/ia/ai-provider");
    expect(iaDisponible()).toBe(false);
  });
  it("con una credencial cualquiera → true", async () => {
    for (const k of CLAVES) vi.stubEnv(k, "");
    vi.stubEnv("GEMINI_API_KEY", "clave-de-prueba");
    const { iaDisponible } = await import("@/lib/ia/ai-provider");
    expect(iaDisponible()).toBe(true);
  });
});
