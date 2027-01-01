import { createPinHubVisibilityCoordinator } from "../domain/pinHubAggregation.ts";

const pinHubVisibilityCoordinators = new WeakMap<
  object,
  ReturnType<typeof createPinHubVisibilityCoordinator>
>();

export function acquirePinHubPinnedVisibility(
  taskProgress: { readonly showPinned: (visible: boolean) => void },
): () => void {
  let coordinator = pinHubVisibilityCoordinators.get(taskProgress);
  if (!coordinator) {
    coordinator = createPinHubVisibilityCoordinator((visible) => {
      taskProgress.showPinned(visible);
    });
    pinHubVisibilityCoordinators.set(taskProgress, coordinator);
  }
  return coordinator.acquire();
}
