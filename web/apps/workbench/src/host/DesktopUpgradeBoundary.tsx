import { Component, createRef, lazy, Suspense, type ReactNode } from "react";
import { Outlet } from "react-router";
import { useSnapshot } from "valtio";
import type { DokodApplication } from "../app/runtime";
import { retryDynamicImport } from "../shared/preloadableLazy";

const DesktopUpgradeDialog = lazy(() => retryDynamicImport(async () => ({
  default: (await import("../modules/desktop-update/upgradeDialog")).DesktopUpgradeDialog,
})));

/** In a Mac app that Server no longer admits no route runs: the update dialog lies over what was on screen. */
export function DesktopUpgradeBoundary({ application }: { application: DokodApplication }) {
  const { phase } = useSnapshot(application.store);
  return <StoppedPage stopped={phase === "upgrade-required"}><Outlet /></StoppedPage>;
}

/**
 * Stopping takes the page down with everything it runs, and leaves an inert copy of its DOM behind
 * the dialog. A window that starts outdated has at most its loading page to copy.
 */
class StoppedPage extends Component<{ stopped: boolean; children: ReactNode }> {
  private readonly background = createRef<HTMLDivElement>();

  // The last moment the page is still in the document.
  override getSnapshotBeforeUpdate(previous: { stopped: boolean }) {
    return this.props.stopped && !previous.stopped ? copyPage() : null;
  }

  override componentDidUpdate(_props: unknown, _state: unknown, copy: ReturnType<typeof copyPage> | null) {
    if (copy) copy.show(this.background.current!);
  }

  override render() {
    if (!this.props.stopped) return this.props.children;
    return (
      <>
        <div ref={this.background} inert className="contents" data-testid="desktop-upgrade-background" />
        <Suspense fallback={null}><DesktopUpgradeDialog /></Suspense>
      </>
    );
  }
}

/** Copies what the root shows, with what a DOM clone leaves out and without what would load or play again. */
function copyPage() {
  const root = document.getElementById("root")!;
  const copy = root.cloneNode(true) as HTMLElement;
  const twins = copy.querySelectorAll("*");
  const scrolled: [Element, number, number][] = [];
  root.querySelectorAll("*").forEach((element, index) => {
    const twin = twins[index]!;
    if (element.scrollTop || element.scrollLeft) scrolled.push([twin, element.scrollTop, element.scrollLeft]);
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      if (element.type !== "file") (twin as typeof element).value = element.value;
    } else if (element instanceof HTMLCanvasElement) {
      if (element.width && element.height) (twin as HTMLCanvasElement).getContext("2d")?.drawImage(element, 0, 0);
    } else if (/^(iframe|video|audio|source)$/.test(element.localName)) {
      twin.removeAttribute("src");
      twin.removeAttribute("srcdoc");
    }
  });
  return {
    show(background: HTMLElement) {
      background.replaceChildren(...copy.childNodes);
      for (const [twin, top, left] of scrolled) Object.assign(twin, { scrollTop: top, scrollLeft: left });
    },
  };
}
