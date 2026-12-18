"use client";
import { Button } from "@/components/ui/button";
export function BotonImprimir() { return <Button variant="secondary" onClick={() => window.print()}>Imprimir</Button>; }
