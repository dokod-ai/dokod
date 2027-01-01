import { useEffect, useState } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { IAssistantPersonas } from "../contract";
import { personaCat, type PersonaCat } from "../domain/personaCats";

/**
 * The cat of the persona the server last confirmed. Undefined until this account's first read
 * has settled. When that read fails the cat is the black one, until a later read succeeds.
 */
export function useConfirmedPersonaCat(): PersonaCat | undefined {
  const personas = useService(IAssistantPersonas);
  const { data, loaded } = useSnapshot(personas.store);
  // Names the service it belongs to, so that another account starts out unknown again.
  const [settled, setSettled] = useState<typeof personas>();
  useEffect(() => {
    if (personas.store.loaded) return;
    let current = true;
    // Joins a read already under way, and resolves when it fails too.
    void personas.refresh({ silent: true }).then(() => {
      if (current) setSettled(personas);
    });
    return () => {
      current = false;
    };
  }, [personas]);
  return loaded || settled === personas ? personaCat(data.activePersonaId) : undefined;
}

/** The cat of the persona the server last confirmed, black until it is known. */
export function useCurrentPersonaCat(): PersonaCat {
  return useConfirmedPersonaCat() ?? "01";
}
