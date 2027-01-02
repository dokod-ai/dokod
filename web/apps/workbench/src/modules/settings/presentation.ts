import { createElement, lazy, Suspense } from "react";

export {
  SettingsDialogGate as SettingsDialog,
  loadSettingsDialog,
  preloadSettingsDialog,
} from "./presentation/SettingsDialogGate";

const LazyGitHubCallbackPage = lazy(() =>
  import("./presentation/GitHubCallbackPage").then(({ GitHubCallbackPage }) => ({
    default: GitHubCallbackPage,
  })),
);

export function GitHubCallbackPage() {
  return createElement(Suspense, { fallback: null }, createElement(LazyGitHubCallbackPage));
}
