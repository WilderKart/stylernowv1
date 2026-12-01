import { describe, expect, it } from "vitest";
import { normalizarTelefonoWhatsApp } from "@/lib/whatsapp-manual/telefono";
import { construirEnlaceWhatsApp, limpiarMensaje, LONGITUD_MAXIMA_URL } from "@/lib/whatsapp-manual/enlace";
import {
  CANCELACION_YA_CANCELADA,
  datosSuficientes,
  formatearFechaHora,
  PLANTILLAS_POR_DEFECTO,
  renderizarPlantilla,
  TIPOS_MENSAJE,
  validarCuerpoPlantilla,
  variablesDeReserva,
} from "@/lib/whatsapp-manual/plantillas";

describe("teléfonos: normalización para wa.me", () => {
  it("celular colombiano sin prefijo", () => {
    const r = normalizarTelefonoWhatsApp("3001234567");
    expect(r).toMatchObject({ ok: true, digitos: "573001234567", e164: "+573001234567", esColombia: true });
  });
  it("celular colombiano con prefijo, con y sin «+», sin duplicar el 57", () => {
    for (const e of ["573001234567", "+573001234567", "+57 300 123 4567", "0057 300 123 4567"]) {
      expect(normalizarTelefonoWhatsApp(e)).toMatchObject({ ok: true, digitos: "573001234567" });
    }
  });
  it("espacios, guiones, paréntesis y puntos", () => {
    for (const e of ["300 123 4567", "300-123-4567", "(300) 123-4567", "300.123.4567", "+57 (300) 123-4567", "  3001234567  "]) {
      expect(normalizarTelefonoWhatsApp(e)).toMatchObject({ ok: true, digitos: "573001234567" });
    }
  });
  it("número internacional con «+» y con «00»", () => {
    expect(normalizarTelefonoWhatsApp("+1 305 555 0123")).toMatchObject({ ok: true, digitos: "13055550123", esColombia: false });
    expect(normalizarTelefonoWhatsApp("0034 612 345 678")).toMatchObject({ ok: true, digitos: "34612345678", esColombia: false });
    expect(normalizarTelefonoWhatsApp("+52 55 1234 5678")).toMatchObject({ ok: true, digitos: "525512345678" });
  });
  it("vacío, nulo e indefinido", () => {
    for (const e of ["", "   ", null, undefined]) expect(normalizarTelefonoWhatsApp(e)).toMatchObject({ ok: false, motivo: "VACIO" });
  });
  it("inválidos: letras, longitud, fijos, símbolos y «+» en medio", () => {
    expect(normalizarTelefonoWhatsApp("abc")).toMatchObject({ ok: false, motivo: "CARACTERES" });
    expect(normalizarTelefonoWhatsApp("300 123 45x7")).toMatchObject({ ok: false, motivo: "CARACTERES" });
    expect(normalizarTelefonoWhatsApp("300+1234567")).toMatchObject({ ok: false, motivo: "CARACTERES" });
    expect(normalizarTelefonoWhatsApp("12345")).toMatchObject({ ok: false, motivo: "LONGITUD" });
    expect(normalizarTelefonoWhatsApp("+0123456789")).toMatchObject({ ok: false, motivo: "LONGITUD" });
    expect(normalizarTelefonoWhatsApp("+1234567890123456")).toMatchObject({ ok: false, motivo: "LONGITUD" });
    expect(normalizarTelefonoWhatsApp("6012345678")).toMatchObject({ ok: false, motivo: "NO_CELULAR_CO" });
    expect(normalizarTelefonoWhatsApp("+576012345678")).toMatchObject({ ok: false, motivo: "NO_CELULAR_CO" });
  });
  it("no repite el indicativo ni adivina el país de un número sin indicativo", () => {
    expect(normalizarTelefonoWhatsApp("57573001234567")).toMatchObject({ ok: false, motivo: "INDICATIVO_DUPLICADO" });
    expect(normalizarTelefonoWhatsApp("+57573001234567")).toMatchObject({ ok: false, motivo: "INDICATIVO_DUPLICADO" });
    expect(normalizarTelefonoWhatsApp("13055550123")).toMatchObject({ ok: false, motivo: "SIN_INDICATIVO" });
  });
  it("el mensaje de error es legible para el negocio", () => {
    const r = normalizarTelefonoWhatsApp("");
    expect(r.ok === false && r.mensaje.length > 10).toBe(true);
  });
});

describe("enlaces wa.me", () => {
  const tel = "3001234567";
  const base = "https://wa.me/573001234567";

  it("formato oficial: solo dígitos y texto codificado", () => {
    const r = construirEnlaceWhatsApp(tel, "Hola");
    expect(r).toEqual({ ok: true, url: `${base}?text=Hola`, digitos: "573001234567" });
    expect(r.ok && r.url).not.toMatch(/\+57|\s|-/);
  });
  it("tildes, eñes y emojis se codifican y se recuperan íntegros", () => {
    const msg = "Hola María 👋 ¿Cómo estás? Mañana a las 2:00 p. m.";
    const r = construirEnlaceWhatsApp(tel, msg);
    expect(r.ok).toBe(true);
    if (r.ok) expect(decodeURIComponent(new URL(r.url).searchParams.get("text") ?? "")).toBe(msg);
  });
  it("saltos de línea (\\n y \\r\\n) quedan como %0A", () => {
    const r = construirEnlaceWhatsApp(tel, "Línea 1\r\nLínea 2\nLínea 3");
    expect(r.ok && r.url).toContain("%0A");
    expect(r.ok && r.url).not.toContain("%0D");
    if (r.ok) expect(new URL(r.url).searchParams.get("text")).toBe("Línea 1\nLínea 2\nLínea 3");
  });
  it("caracteres especiales no rompen la consulta (& # ? % = + / \\ comillas)", () => {
    const msg = `Total: $50.000 & más #1 ¿ok? 100% a=b +57 "ok" 'x' <b> / \\ ~ *negrita* _cursiva_`;
    const r = construirEnlaceWhatsApp(tel, msg);
    expect(r.ok).toBe(true);
    if (r.ok) {
      const u = new URL(r.url);
      expect([...u.searchParams.keys()]).toEqual(["text"]);
      expect(u.searchParams.get("text")).toBe(msg);
      expect(u.hash).toBe("");
    }
  });
  it("mensaje largo: se rechaza si la URL supera el límite, no se trunca en silencio", () => {
    const largo = construirEnlaceWhatsApp(tel, "á".repeat(500));
    expect(largo).toMatchObject({ ok: false, motivo: "MENSAJE_LARGO" });
    const normal = construirEnlaceWhatsApp(tel, "a".repeat(1200));
    expect(normal.ok && normal.url.length).toBeLessThanOrEqual(LONGITUD_MAXIMA_URL);
  });
  it("sin texto: abre el chat sin ?text=", () => {
    expect(construirEnlaceWhatsApp(tel, "")).toEqual({ ok: true, url: base, digitos: "573001234567" });
    expect(construirEnlaceWhatsApp(tel, undefined)).toMatchObject({ ok: true, url: base });
  });
  it("teléfono inválido o ausente: no se construye enlace", () => {
    expect(construirEnlaceWhatsApp(null, "Hola")).toMatchObject({ ok: false, motivo: "VACIO" });
    expect(construirEnlaceWhatsApp("123", "Hola")).toMatchObject({ ok: false });
    expect(construirEnlaceWhatsApp("abc", "Hola")).toMatchObject({ ok: false, motivo: "CARACTERES" });
  });
  it("limpiarMensaje quita caracteres de control y exceso de líneas en blanco", () => {
    expect(limpiarMensaje("a\u0000b\u0007c\n\n\n\nd  ")).toBe("abc\n\nd");
  });
});

describe("plantillas y variables", () => {
  const completo = variablesDeReserva({
    clienteNombre: "María José Pérez",
    negocioNombre: "Barbería Central",
    servicios: ["Manicure", "Pedicure"],
    horaInicioISO: "2026-12-03T19:00:00Z", // 2:00 p. m. en Bogotá
    zonaHoraria: "America/Bogota",
    profesionalNombre: "Laura",
    direccion: "Calle 5 # 4-30",
    ciudad: "Cali",
    latitud: 3.4516,
    longitud: -76.532,
  });

  it("fecha y hora en la zona horaria de la sede, sin espacios especiales", () => {
    const fh = formatearFechaHora("2026-12-03T19:00:00Z", "America/Bogota", new Date("2026-12-01T12:00:00Z"));
    expect(fh).toEqual({ fecha: "jueves 3 de diciembre", hora: "2:00 p. m." });
    expect(fh?.hora).not.toMatch(/[  ]/);
    // otra zona: la misma hora UTC es otra hora local
    expect(formatearFechaHora("2026-12-03T19:00:00Z", "America/Mexico_City", new Date("2026-12-01T12:00:00Z"))?.hora).toBe("1:00 p. m.");
    // año distinto al actual
    expect(formatearFechaHora("2027-01-05T15:00:00Z", "America/Bogota", new Date("2026-12-01T12:00:00Z"))?.fecha).toContain("de 2027");
    expect(formatearFechaHora("no-es-fecha", "America/Bogota")).toBeNull();
  });

  it("confirmación con todos los datos: usa datos reales y el primer nombre", () => {
    const r = renderizarPlantilla(PLANTILLAS_POR_DEFECTO.CONFIRMACION, completo);
    expect(r.texto).toContain("Hola María 👋");
    expect(r.texto).toContain("Barbería Central");
    expect(r.texto).toContain("Servicio: Manicure + Pedicure");
    expect(r.texto).toContain("Fecha: jueves 3 de diciembre");
    expect(r.texto).toContain("Hora: 2:00 p. m.");
    expect(r.texto).toContain("Profesional: Laura");
    expect(r.texto).toContain("Dirección: Calle 5 # 4-30, Cali");
    expect(r.faltantes).toEqual([]);
  });

  it("reserva sin profesional ni dirección: esas líneas desaparecen, sin vacíos ni «null»", () => {
    const sin = variablesDeReserva({ ...{ clienteNombre: "Ana", negocioNombre: "Salón Luna", servicios: ["Corte"], horaInicioISO: "2026-12-03T19:00:00Z", zonaHoraria: "America/Bogota" } });
    for (const tipo of TIPOS_MENSAJE) {
      const r = renderizarPlantilla(PLANTILLAS_POR_DEFECTO[tipo], sin);
      expect(r.texto, tipo).not.toMatch(/null|undefined|NaN|\{|\}|:\s*$/im);
      expect(r.texto, tipo).not.toMatch(/\n\n\n/);
    }
    const r = renderizarPlantilla(PLANTILLAS_POR_DEFECTO.RECORDATORIO, sin);
    expect(r.texto).not.toContain("Profesional");
    expect(r.texto).not.toContain("Dirección");
    expect(r.faltantes).toEqual(expect.arrayContaining(["profesional", "direccion"]));
    expect(r.texto).toContain("Servicio: Corte");
  });

  it("datos incompletos: sin nombre del cliente se omite el saludo; sin nada útil no hay placeholders", () => {
    const r = renderizarPlantilla(PLANTILLAS_POR_DEFECTO.RECORDATORIO, variablesDeReserva({ negocioNombre: "Salón Luna" }));
    expect(r.texto).toContain("Te recordamos tu próxima cita en Salón Luna.");
    expect(r.texto).not.toMatch(/Hola|null|undefined|\{/);
    const vacio = renderizarPlantilla(PLANTILLAS_POR_DEFECTO.RECORDATORIO, {});
    expect(vacio.texto).not.toMatch(/\{|null|undefined/);
  });

  it("variables inexistentes: no quedan como texto, se informan", () => {
    const r = renderizarPlantilla("Hola {cliente}\nPromo {descuento_secreto}\nGracias {negocio}", { cliente: "Ana", negocio: "Luna" });
    expect(r.texto).toBe("Hola Ana\nGracias Luna");
    expect(r.desconocidas).toEqual(["descuento_secreto"]);
  });
  it("valores «null», «undefined» o vacíos cuentan como ausentes", () => {
    const r = renderizarPlantilla("A {servicio}\nB {profesional}\nC {fecha}", { servicio: "null", profesional: "undefined", fecha: "  " });
    expect(r.texto).toBe("");
    expect(r.faltantes.sort()).toEqual(["fecha", "profesional", "servicio"]);
  });
  it("un valor con llaves no se vuelve a interpretar como variable", () => {
    const r = renderizarPlantilla("Hola {cliente}", { cliente: "{negocio}" });
    expect(r.texto).toBe("Hola {negocio}"); // texto literal del dato; no se re-sustituye
  });

  it("cancelación: variante informativa (ya cancelada) y de coordinación son distintas y completas", () => {
    const ya = renderizarPlantilla(CANCELACION_YA_CANCELADA, completo).texto;
    const coord = renderizarPlantilla(PLANTILLAS_POR_DEFECTO.CANCELACION, completo).texto;
    expect(ya).toContain("quedó cancelada");
    expect(coord).toContain("coordinar la cancelación");
    expect(ya).not.toBe(coord);
  });

  it("reprogramación habla de «fecha actual» y no promete un cambio ya hecho", () => {
    const r = renderizarPlantilla(PLANTILLAS_POR_DEFECTO.REPROGRAMACION, completo).texto;
    expect(r).toContain("coordinar un cambio");
    expect(r).toContain("Fecha actual: jueves 3 de diciembre");
  });

  it("ubicación: incluye dirección y enlace de mapa cuando existen; exige alguno de los dos", () => {
    const r = renderizarPlantilla(PLANTILLAS_POR_DEFECTO.UBICACION, completo).texto;
    expect(r).toContain("Dirección: Calle 5 # 4-30, Cali");
    expect(r).toContain("https://www.google.com/maps/search/?api=1&query=3.4516,-76.532");
    expect(datosSuficientes("UBICACION", completo)).toEqual({ ok: true });
    expect(datosSuficientes("UBICACION", variablesDeReserva({ negocioNombre: "X" }))).toMatchObject({ ok: false });
    expect(datosSuficientes("RECORDATORIO", variablesDeReserva({ negocioNombre: "X" }))).toMatchObject({ ok: false });
    expect(datosSuficientes("PERSONALIZADO", {})).toEqual({ ok: true });
  });

  it("los 10 tipos existen, tienen plantilla y renderizan con datos completos sin variables sueltas", () => {
    expect(TIPOS_MENSAJE).toHaveLength(10);
    for (const t of TIPOS_MENSAJE) {
      const r = renderizarPlantilla(PLANTILLAS_POR_DEFECTO[t], completo);
      expect(r.texto.length, t).toBeGreaterThan(3);
      expect(r.desconocidas, t).toEqual([]);
    }
  });

  it("el mensaje generado se convierte en un enlace válido (flujo completo)", () => {
    const { texto } = renderizarPlantilla(PLANTILLAS_POR_DEFECTO.CONFIRMACION, completo);
    const r = construirEnlaceWhatsApp("+57 300 123 4567", texto);
    expect(r.ok).toBe(true);
    if (r.ok) expect(new URL(r.url).searchParams.get("text")).toBe(texto);
  });

  it("validación de plantillas editadas por el negocio", () => {
    expect(validarCuerpoPlantilla("Hola {cliente}, tu cita es {fecha} a las {hora}")).toEqual({ ok: true });
    expect(validarCuerpoPlantilla("Hola {cliente} {inventada}")).toMatchObject({ ok: false });
    expect(validarCuerpoPlantilla("hi")).toMatchObject({ ok: false });
    expect(validarCuerpoPlantilla("x".repeat(901))).toMatchObject({ ok: false });
  });
});

import { situacionDeContacto, tipoSugerido, tiposPermitidosParaReserva, validarTipoParaReserva } from "@/lib/whatsapp-manual/reglas";

describe("reglas por estado de la reserva", () => {
  const futuro = "2026-12-03T19:00:00Z";
  const ahora = new Date("2026-12-01T12:00:00Z");

  it("solo se ofrecen mensajes que tienen sentido para cada estado", () => {
    expect(tiposPermitidosParaReserva("CONFIRMADA")).toEqual(expect.arrayContaining(["CONFIRMACION", "RECORDATORIO", "SOLICITAR_CONFIRMACION", "REPROGRAMACION", "CANCELACION"]));
    expect(tiposPermitidosParaReserva("CANCELADA")).toEqual(["CANCELACION", "UBICACION", "INFORMACION", "PERSONALIZADO"]);
    expect(tiposPermitidosParaReserva("CANCELADA")).not.toContain("RECORDATORIO");
    expect(tiposPermitidosParaReserva("COMPLETADA")).toEqual(expect.arrayContaining(["AGRADECIMIENTO", "SEGUIMIENTO"]));
    expect(tiposPermitidosParaReserva("COMPLETADA")).not.toContain("CONFIRMACION");
    expect(tiposPermitidosParaReserva("PENDIENTE_PAGO")).not.toContain("CONFIRMACION");
    expect(tiposPermitidosParaReserva("ESTADO_RARO")).toEqual(["UBICACION", "INFORMACION", "PERSONALIZADO"]);
  });
  it("recordar o confirmar una cita que ya pasó se rechaza; otros mensajes no dependen de la hora", () => {
    expect(validarTipoParaReserva("RECORDATORIO", "CONFIRMADA", futuro, ahora)).toEqual({ ok: true });
    expect(validarTipoParaReserva("RECORDATORIO", "CONFIRMADA", "2026-11-20T19:00:00Z", ahora)).toMatchObject({ ok: false });
    expect(validarTipoParaReserva("RECORDATORIO", "CONFIRMADA", null, ahora)).toMatchObject({ ok: false });
    expect(validarTipoParaReserva("AGRADECIMIENTO", "COMPLETADA", "2026-11-20T19:00:00Z", ahora)).toEqual({ ok: true });
    expect(validarTipoParaReserva("CONFIRMACION", "CANCELADA", futuro, ahora)).toMatchObject({ ok: false });
  });
  it("tipo sugerido por estado", () => {
    expect(tipoSugerido("CONFIRMADA")).toBe("RECORDATORIO");
    expect(tipoSugerido("COMPLETADA")).toBe("AGRADECIMIENTO");
    expect(tipoSugerido("CANCELADA")).toBe("CANCELACION");
    expect(tipoSugerido("NO_SHOW")).toBe("SEGUIMIENTO");
    expect(tipoSugerido(undefined)).toBe("PERSONALIZADO");
  });
  it("situación de contacto: pendiente, contactado, no se pudo, no aplica; no depende de «abrir» WhatsApp", () => {
    expect(situacionDeContacto("CONFIRMADA", [])).toBe("PENDIENTE");
    expect(situacionDeContacto("CONFIRMADA", [{ motivo: "RECORDATORIO", estado: "CONTACTO_REALIZADO" }])).toBe("CONTACTADO");
    expect(situacionDeContacto("CONFIRMADA", [{ motivo: "SOLICITAR_CONFIRMACION", estado: "CLIENTE_RESPONDIO" }])).toBe("CONTACTADO");
    expect(situacionDeContacto("CONFIRMADA", [{ motivo: "RECORDATORIO", estado: "NO_SE_PUDO_CONTACTAR" }])).toBe("NO_SE_PUDO");
    // un intento fallido y luego uno logrado = contactado
    expect(situacionDeContacto("CONFIRMADA", [{ motivo: "RECORDATORIO", estado: "NO_SE_PUDO_CONTACTAR" }, { motivo: "RECORDATORIO", estado: "CONTACTO_REALIZADO" }])).toBe("CONTACTADO");
    // quitar la marca (PENDIENTE) vuelve a dejarlo pendiente
    expect(situacionDeContacto("CONFIRMADA", [{ motivo: "RECORDATORIO", estado: "PENDIENTE" }])).toBe("PENDIENTE");
    // un mensaje que no es de asistencia (ubicación) no saca la cita de pendiente
    expect(situacionDeContacto("CONFIRMADA", [{ motivo: "UBICACION", estado: "CONTACTO_REALIZADO" }])).toBe("PENDIENTE");
    expect(situacionDeContacto("COMPLETADA", [])).toBe("NO_APLICA");
    expect(situacionDeContacto("CANCELADA", [])).toBe("NO_APLICA");
  });
});
