"use client";

import { createContext, useContext } from "react";

/**
 * ¿El usuario actual puede verificar pagos directos? Lo calcula la base en el layout del panel (solo para administrador y guardian);
 * aquí solo decide si el menú muestra el acceso. La autorización real la exigen la página y las RPC.
 */
const Contexto = createContext(false);

export function PagosNavProvider({ puede, children }: { puede: boolean; children: React.ReactNode }) {
  return <Contexto.Provider value={puede}>{children}</Contexto.Provider>;
}

export function usePuedeVerificarPagos(): boolean {
  return useContext(Contexto);
}
