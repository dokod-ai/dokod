// Load the real error text, layout and retry actions in tests with isolated UI and i18n stubs.
// Register after the host's hooks, so its catch-all UI stub doesn't swallow ErrorState.
import { registerHooks } from "node:module";

const workbenchError = new URL("../src/shared/WorkbenchError.tsx", import.meta.url).href;
const errorState = import.meta.resolve("@dokod/ui-system/components/error-state");
const errorComponent = new URL("./error-state.tsx", errorState).href;
const primitives = `data:text/javascript,${encodeURIComponent(`
  import { createElement } from "${import.meta.resolve("react")}";
  export const Button = ({ variant, size, asChild, ...props }) => asChild ? props.children : createElement("button", props);
  export const CopyIcon = () => null, RefreshIcon = CopyIcon, ChevronDownIcon = CopyIcon;
  export const CopyStateIcon = CopyIcon, Spinner = CopyIcon;
  export const useCopyFeedback = () => ({ copied: false, copy() {} });
  export const useDokodI18n = () => ({ t: (key) => key });
`)}`;

export function registerWorkbenchError() {
  registerHooks({
    resolve(specifier, { parentURL }, nextResolve) {
      if (specifier.endsWith("/WorkbenchError")) return { url: workbenchError, shortCircuit: true };
      if (parentURL === workbenchError) {
        if (specifier === "./errorText") return { url: new URL("./errorText.ts", parentURL).href, shortCircuit: true };
        if (specifier === "@dokod/ui-system/components/error-state") return { url: errorState, shortCircuit: true };
        if (specifier.startsWith("@dokod/ui-system/") || specifier === "../i18n" || specifier === "./useCopyFeedback") {
          return { url: primitives, shortCircuit: true };
        }
      }
      if (parentURL?.endsWith("/ui-system/src/lib/utils.ts") && specifier === "./ime") {
        return { url: new URL("./ime.ts", parentURL).href, shortCircuit: true };
      }
      if (parentURL === errorState || parentURL === errorComponent) {
        if (specifier === "../button" || specifier === "#icons/system-icons") return { url: primitives, shortCircuit: true };
        if (specifier === "./error-state" || specifier === "./error-illo") {
          return { url: new URL(specifier + ".tsx", errorState).href, shortCircuit: true };
        }
      }
      return nextResolve(specifier);
    },
  });
}
