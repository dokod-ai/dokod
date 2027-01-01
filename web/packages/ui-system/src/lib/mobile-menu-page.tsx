import * as React from "react";
import { flushSync } from "react-dom";
import { ArrowLeftIcon } from "#icons/system-icons";
import { BareIconButton } from "../components/bare-icon-button";
import { dismissSubmenuLayer } from "./mobile-sheet";

export type MobileMenuNavigation = {
  title: string;
  backLabel: string;
};

const MobileMenuPageContext = React.createContext<{
  outlet: HTMLDivElement | null;
  setForward: React.Dispatch<React.SetStateAction<boolean>>;
} | null>(null);

/** Keep the previous page mounted, including its search/selection state. The
 * outlet is outside its hidden body so Radix submenus remain in the same sheet. */
export function MobileMenuPage({
  children,
  replaceParent
}: {
  children: React.ReactNode;
  replaceParent?: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  React.useLayoutEffect(() => {
    if (!replaceParent) return;
    replaceParent(true);
    return () => replaceParent(false);
  }, [replaceParent]);
  const [outlet, setOutlet] = React.useState<HTMLDivElement | null>(null);
  const [forward, setForward] = React.useState(false);
  const context = React.useMemo(() => ({ outlet, setForward }), [outlet]);
  return (
    <MobileMenuPageContext.Provider value={context}>
      <div data-slot="mobile-menu-page" hidden={forward}>
        {children}
      </div>
      <div data-slot="mobile-menu-outlet" ref={setOutlet} />
    </MobileMenuPageContext.Provider>
  );
}

export function useMobileMenuPage() {
  return React.useContext(MobileMenuPageContext);
}

export function MobileSubmenuPage({
  children,
  navigation,
  setForward,
  onBack
}: {
  children: React.ReactNode;
  navigation: MobileMenuNavigation;
  onBack?: () => void;
  setForward: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  const headerRef = React.useRef<HTMLDivElement>(null);
  return (
    <MobileMenuPage replaceParent={setForward}>
      <div ref={headerRef} data-slot="mobile-menu-header">
        <BareIconButton
          aria-label={navigation.backLabel}
          className="size-11 text-[var(--text-primary)]"
          onClick={() => {
            const menu = headerRef.current?.closest<HTMLElement>(
              '[role="menu"], [role="dialog"]'
            );
            if (menu) {
              // Radix restores focus synchronously; expose the previous page first.
              flushSync(() => setForward(false));
              if (onBack) onBack();
              else dismissSubmenuLayer(menu);
            }
          }}
        >
          <ArrowLeftIcon aria-hidden="true" className="size-5 rtl:rotate-180" />
        </BareIconButton>
        <span className="min-w-0 truncate type-body-strong">
          {navigation.title}
        </span>
      </div>
      {children}
    </MobileMenuPage>
  );
}
