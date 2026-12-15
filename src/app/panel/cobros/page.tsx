import { redirect } from "next/navigation";

/**
 * «Cobros» era la conexión OAuth con Mercado Pago, retirada (migración 229). Los clientes pagan directo a la barbería y la
 * configuración vive en «Medios de pago» (/panel/pagos). La ruta se conserva solo para no romper marcadores antiguos.
 */
export default function CobrosPage() {
  redirect("/panel/pagos");
}
