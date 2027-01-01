import { useDocumentDarkTheme } from "../../../shared/useDocumentDarkTheme";
import { personaCat, personaCatIcon } from "../domain/personaCats";

export interface PersonaSettingsIconProps {
  /** Official (`preset:*`) or custom persona ID. */
  readonly personaId: string;
  readonly size: number;
}

/**
 * The cat shown beside a persona in settings. This is the only place settings maps a persona ID
 * to a character: official IDs resolve here, and custom or unknown IDs keep the black cat.
 */
export function PersonaSettingsIcon({ personaId, size }: PersonaSettingsIconProps) {
  const dark = useDocumentDarkTheme();
  return (
    <img
      alt=""
      aria-hidden="true"
      draggable={false}
      data-persona-icon={personaId}
      className="shrink-0"
      width={size}
      height={size}
      src={personaCatIcon(personaCat(personaId), dark)}
    />
  );
}
