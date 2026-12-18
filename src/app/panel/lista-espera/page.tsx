import { PanelNav } from "@/components/panel/panel-nav";
import { verificarAccesoPanel } from "@/lib/auth/verificar-acceso-panel";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Lista de espera" };

interface Fila {
  sede_id: string;
  fecha: string;
  en_espera: number;
  notificadas: number;
}

function fechaLarga(iso: string) {
  return new Date(`${iso}T12:00:00-05:00`).toLocaleDateString("es-CO", { weekday: "long", day: "numeric", month: "long", timeZone: "America/Bogota" });
}

/**
 * Tamaño de la fila virtual por día (10_Waitlist_System.md: el negocio ve cuántos esperan, NO sus datos de contacto).
 * El negocio sale de la sesión; la función SQL vuelve a verificar el acceso interno en cada llamada.
 */
export default async function ListaEsperaPage() {
  const contexto = await verificarAccesoPanel(["BARBERIA", "GUARDIAN"], "/panel/lista-espera");
  const supabase = await createClient();
  const [resumen, sedes] = await Promise.all([
    supabase.rpc("lista_espera_resumen", { p_negocio_id: contexto.negocioId! }),
    supabase.from("sede").select("id, nombre").eq("negocio_id", contexto.negocioId!),
  ]);
  const nombreSede = new Map(((sedes.data ?? []) as Array<{ id: string; nombre: string }>).map((s) => [s.id, s.nombre]));
  const filas = (resumen.data ?? []) as Fila[];

  return (
    <div className="flex min-h-dvh flex-col bg-app">
      <PanelNav rol={contexto.rol} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-6 lg:max-w-6xl 2xl:max-w-[1400px]">
        <h1 className="text-[22px] font-black uppercase">Lista de espera</h1>
        <p className="mt-1 mb-5 text-[13px] text-text-muted">
          Clientes que se anotaron cuando no había cupo. Si se cancela una cita, avisamos automáticamente al primero de la fila y tiene 15 minutos para reservar.
          Por privacidad aquí solo ves cuántos esperan.
        </p>
        {resumen.error ? (
          <p className="border-2 border-danger p-4 text-[13px] text-danger">No pudimos cargar la lista de espera. Intenta de nuevo.</p>
        ) : filas.length === 0 ? (
          <p className="border-2 border-dashed border-border p-6 text-center text-[13px] text-text-muted">Nadie está en la lista de espera por ahora.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {filas.map((f) => (
              <li key={`${f.sede_id}-${f.fecha}`} className="flex items-center justify-between gap-3 border-2 border-ink p-3">
                <div className="min-w-0">
                  <p className="text-[14px] font-bold capitalize">{fechaLarga(f.fecha)}</p>
                  <p className="truncate text-[12px] text-text-muted">{nombreSede.get(f.sede_id) ?? "Sede"}</p>
                </div>
                <div className="text-right text-[13px]">
                  <p>
                    <strong>{f.en_espera}</strong> {Number(f.en_espera) === 1 ? "en espera" : "en espera"}
                  </p>
                  {Number(f.notificadas) > 0 ? <p className="text-[12px] text-text-muted">{f.notificadas} con aviso enviado</p> : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
