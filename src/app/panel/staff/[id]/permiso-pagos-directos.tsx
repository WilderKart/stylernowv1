"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { fijarPermisoPagosDirectos } from "../actions";

/**
 * Interruptor exclusivo del propietario: «Puede verificar pagos directos». Apagado por defecto. No da acceso a los datos de las
 * cuentas del negocio ni a Bold; un guardian solo verifica los pagos de su propia sede.
 */
export function PermisoPagosDirectos({ vinculoId, nombre, inicial, esGuardian }: { vinculoId: string; nombre: string; inicial: boolean; esGuardian: boolean }) {
  const router = useRouter();
  const [activo, setActivo] = useState(inicial);
  const [error, setError] = useState<string | null>(null);
  const [pendiente, iniciar] = useTransition();

  function cambiar() {
    setError(null);
    const nuevo = !activo;
    iniciar(async () => {
      const r = await fijarPermisoPagosDirectos(vinculoId, nuevo);
      if (!r.ok) return setError(r.error);
      setActivo(nuevo);
      router.refresh();
    });
  }

  return (
    <Card className="mx-auto mt-4 flex w-full max-w-3xl flex-col gap-2 p-4">
      <h2 className="section">Pagos directos</h2>
      <p className="text-[13px]">
        <b>Puede verificar pagos directos:</b> {activo ? "Sí" : "No"}
      </p>
      <p className="sn-meta">
        {nombre} {activo ? "puede" : "podría"} revisar los comprobantes de los clientes y confirmar o rechazar los pagos {esGuardian ? "de su sede" : "del negocio"}. No ve ni cambia tus cuentas, llaves ni Nequi.
        Puedes quitarle este permiso cuando quieras y el acceso se corta al instante. Cada decisión queda registrada con su nombre, rol y sede.
      </p>
      {error ? <p role="alert" className="text-[13px] font-semibold text-danger">{error}</p> : null}
      <div>
        <Button variant={activo ? "secondary" : "primary"} loading={pendiente} disabled={pendiente} onClick={cambiar}>
          {activo ? "Quitar permiso" : "Dar permiso"}
        </Button>
      </div>
    </Card>
  );
}
