import { vapidPublica } from "@/lib/notificaciones/claves-vapid";
import { createClient } from "@/lib/supabase/server";

/**
 * GET /api/notificaciones/clave — clave pública VAPID para que el navegador de una persona con sesión pueda activar los avisos
 * (push) desde cualquier pantalla (clientes y equipo, no solo el panel). La clave pública no es secreta, pero solo se entrega a
 * quien tiene sesión: así las visitas anónimas no disparan la lectura de la base.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return Response.json({ clave: null }, { status: 401, headers: { "Cache-Control": "no-store" } });
  return Response.json({ clave: await vapidPublica() }, { headers: { "Cache-Control": "private, no-store" } });
}
