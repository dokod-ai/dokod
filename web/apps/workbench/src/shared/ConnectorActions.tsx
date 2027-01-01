import type { ReactNode } from "react";
import { Button, buttonVariants } from "@dokod/ui-system/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { useDokodI18n } from "../i18n";

const actionWidth = "min-w-[60px]";

export const CONNECTOR_ACTION_CLASS = buttonVariants({
  variant: "outline",
  className: actionWidth,
});

export const CONNECTOR_PRIMARY_ACTION_CLASS = buttonVariants({
  variant: "default",
  className: actionWidth,
});

export const CONNECTOR_ICON_MENU_CLASS = buttonVariants({
  variant: "ghost",
  size: "icon-sm",
  className: "text-[var(--text-tertiary)] hover:text-[var(--text-primary)]",
});

export function ConnectedStatusMenu({
  ariaLabel,
  disabled = false,
  children,
}: {
  ariaLabel: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  const { t } = useDokodI18n();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="brand-soft"
          className={actionWidth}
          disabled={disabled}
          aria-label={ariaLabel}
        >
          <span>{t("computers.connectors.panel.manageButton")}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-36">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
