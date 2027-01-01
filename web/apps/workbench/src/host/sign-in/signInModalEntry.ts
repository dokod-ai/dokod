import { preloadableLazy } from "../../shared/preloadableLazy";

export const signInModal = preloadableLazy(
  () => import("./SignInModal").then(({ SignInModal }) => ({ default: SignInModal })),
  "signIn",
);
