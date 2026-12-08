import { describe, expect, it } from "vitest";
import { enlaceClienteANegocio, mensajeClienteANegocio } from "@/lib/whatsapp-manual/cliente-a-negocio";

describe("WhatsApp del cliente hacia el negocio (punto 6)", () => {
  it("arma el mensaje del perfil público", () => {
    expect(mensajeClienteANegocio({ negocio: "Barbería Sur" })).toBe("Hola, Barbería Sur. Te escribo desde tu perfil en StylerNow.");
  });

  it("arma el mensaje de una cita con código y fecha", () => {
    expect(mensajeClienteANegocio({ negocio: "Barbería Sur", codigoCita: "AB12CD", fechaCita: "martes 9 de diciembre, 10:00" })).toBe(
      "Hola, Barbería Sur. Te escribo por mi cita AB12CD del martes 9 de diciembre, 10:00, reservada en StylerNow.",
    );
  });

  it("produce un enlace wa.me con el número normalizado y el texto codificado", () => {
    const url = enlaceClienteANegocio("300 111 2233", { negocio: "Peluquería & Spa #1" });
    expect(url).toMatch(/^https:\/\/wa\.me\/573001112233\?text=/);
    const texto = decodeURIComponent(new URL(url!).searchParams.get("text")!);
    expect(texto).toBe("Hola, Peluquería & Spa #1. Te escribo desde tu perfil en StylerNow.");
  });

  it("no muestra el botón si el negocio no tiene un celular válido", () => {
    expect(enlaceClienteANegocio(null, { negocio: "X" })).toBeNull();
    expect(enlaceClienteANegocio("", { negocio: "X" })).toBeNull();
    expect(enlaceClienteANegocio("6012345678", { negocio: "X" })).toBeNull();
  });
});
