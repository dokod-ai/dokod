import type { CSSProperties } from "react";
import { useSnapshot } from "valtio";
import { useDocumentDarkTheme } from "../../../shared/useDocumentDarkTheme";
import { dokoAppearance } from "../domain/assistant-avatar/flowAppearance";
import { resolveAssistantAvatar } from "../domain/assistantIdentity";
import { personaCatIcon } from "../domain/personaCats";
import { useConfirmedPersonaCat } from "./useCurrentPersonaCat";

export interface PendingPersonaAvatarProps {
  readonly size?: number;
  readonly ariaLabel?: string;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly onClick?: () => void;
}

/** Reserve the live cat's exact space until this account's first persona read resolves. */
export function PendingPersonaAvatar({
  size = 48,
  ariaLabel,
  className,
  style,
  onClick,
}: PendingPersonaAvatarProps) {
  return (
    <span
      aria-busy="true"
      aria-label={ariaLabel}
      role={ariaLabel ? "img" : undefined}
      className={className}
      style={{ display: "block", width: size, height: size, flexShrink: 0, ...style }}
      onClick={onClick}
    />
  );
}

/**
 * Compact static portrait of the user's confirmed persona cat (light/dark adaptive).
 * Reserves its exact slot until the initial persona read settles instead of flashing black.
 */
export function CompactPersonaAvatar({
  size = 20,
  className,
  style,
}: {
  readonly size?: number;
  readonly className?: string;
  readonly style?: CSSProperties;
}) {
  const { form } = useSnapshot(dokoAppearance);
  const darkTheme = useDocumentDarkTheme();
  const cat = useConfirmedPersonaCat();

  if (form !== "classic" && !cat) {
    return <PendingPersonaAvatar size={size} className={className} style={style} />;
  }

  const src =
    form === "classic"
      ? resolveAssistantAvatar({ presetId: "sky" }, { frontFacing: true, darkTheme }).src
      : personaCatIcon(cat!, darkTheme);

  return (
    <img
      src={src}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      draggable={false}
      className={className}
      style={{
        width: size,
        height: size,
        objectFit: "contain",
        display: "block",
        flexShrink: 0,
        ...style,
      }}
    />
  );
}
