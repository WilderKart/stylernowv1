import "server-only";

import { funcionDeCobro, funcionHabilitada, MENSAJE_NO_DISPONIBLE } from "@/lib/alcance/fuera-de-alcance";
import { createAdminClient } from "@/lib/supabase/admin";
import { ConexionNoDisponible, cuentaDePago } from "./conexiones";
import { entornoPagos, tiposExcluidosCobroNegocio } from "./entorno";
import { crearPreferencia, type PreferenciaCreada } from "./mercadopago";

/**
 * Único punto de creación de cobros en línea (Checkout Pro).
 *
 * Quien llama solo aporta textos de presentación y la URL de retorno. Monto, comisión
 * y cuenta de cobro salen del `pago` que la base de datos ya fijó
 * (migraciones 008/119): un cobro del negocio se crea con el token DE SU CUENTA y nunca
 * con el de StylerNow; un ingreso de StylerNow, con el de la plataforma.
 */

export interface DatosCobro {
  pagoId: string;
  titulo: string;
  emailPagador?: string | null;
  urlRetorno: string;
  expiraEn?: string | null;
}

function urlSitio() {
  return (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

export class CobroNoDisponible extends Error {}

export async function crearPreferenciaDePago(d: DatosCobro): Promise<PreferenciaCreada> {
  const admin = createAdminClient();
  const { data } = await (admin as unknown as {
    from: (t: string) => {
      select: (c: string) => { eq: (c: string, v: string) => { single: () => Promise<{ data: unknown }> } };
    };
  })
    .from("pago")
    .select("id, monto, estado, entorno, tipo, metadata, pasarela")
    .eq("id", d.pagoId)
    .single();
  const pago = data as {
    id: string;
    monto: number;
    estado: string;
    entorno: string | null;
    tipo: string;
    metadata: { concepto?: string } | null;
    pasarela?: string | null;
  } | null;
  if (!pago) throw new CobroNoDisponible("PAGO_NO_ENCONTRADO");
  // Un cobro de Bold nunca se envía a Mercado Pago (tiene su propio enlace y su propia confirmación).
  if (pago.pasarela === "BOLD") throw new CobroNoDisponible("PAGO_DE_OTRO_PROVEEDOR");
  // Cobros de funciones fuera del alcance del lanzamiento (reservas por Mercado Pago, adicionales, publicidad).
  const fueraDeAlcance = funcionDeCobro(pago.tipo, pago.metadata?.concepto);
  if (fueraDeAlcance && !funcionHabilitada(fueraDeAlcance)) throw new CobroNoDisponible(MENSAJE_NO_DISPONIBLE);
  // La venta de créditos de IA está retirada de la oferta (migración 222).
  if (pago.tipo === "PAQUETE_CREDITOS_IA") throw new CobroNoDisponible("La compra de créditos de IA no está disponible.");
  if (pago.estado !== "PENDIENTE") throw new CobroNoDisponible("PAGO_YA_PROCESADO");
  // Antes de cobrar algo de StylerNow se pueden exigir los datos fiscales (ajuste de la consola; apagado por defecto).
  const permitido = await (admin as unknown as { rpc?: (n: string, a: object) => Promise<{ data: unknown }> }).rpc?.call(admin, "fiscal_pago_puede_cobrarse", { p_pago_id: pago.id });
  if (permitido?.data === false) throw new CobroNoDisponible("Completa tus datos de facturación en Plan y facturación antes de pagar.");
  const entorno = entornoPagos();
  // Un cobro iniciado en un entorno nunca se reintenta en el otro.
  if (pago.entorno && pago.entorno !== entorno) throw new CobroNoDisponible("PAGO_DE_OTRO_ENTORNO");

  let cuenta;
  try {
    cuenta = await cuentaDePago(pago.id);
  } catch (e) {
    if (e instanceof ConexionNoDisponible) {
      throw new CobroNoDisponible("El negocio no tiene su cuenta de Mercado Pago conectada. No se puede cobrar en línea.");
    }
    throw e;
  }

  const sitio = urlSitio();
  // Sin URL pública (desarrollo local) la pasarela no puede notificar: se reconcilia por consulta.
  const webhook = sitio.startsWith("https://")
    ? `${sitio}/api/webhooks/pasarela/mercadopago${cuenta.conexionId ? `?c=${cuenta.conexionId}` : ""}`
    : null;

  const preferencia = await crearPreferencia({
    pagoId: pago.id,
    titulo: d.titulo,
    monto: Number(pago.monto),
    emailPagador: d.emailPagador,
    urlRetorno: d.urlRetorno,
    urlWebhook: webhook,
    expiraEn: d.expiraEn ?? null,
    token: cuenta.token,
    // Cobro del negocio (token OAuth del vendedor): sin PSE ni Efecty salvo la prueba aislada de sandbox.
    excluirTiposPago: cuenta.conexionId ? tiposExcluidosCobroNegocio() : undefined,
  });

  // `pago` no tiene política de escritura para roles de producto: lo guarda el servidor.
  await (admin as unknown as {
    from: (t: string) => { update: (v: object) => { eq: (c: string, v: string) => Promise<unknown> } };
  })
    .from("pago")
    .update({ id_preferencia_pasarela: preferencia.id, entorno })
    .eq("id", pago.id);
  return preferencia;
}
