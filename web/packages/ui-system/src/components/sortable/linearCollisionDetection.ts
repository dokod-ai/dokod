import {
  closestCenter,
  pointerWithin,
  type CollisionDetection
} from "@dnd-kit/core";
import { hasSortableData } from "@dnd-kit/sortable";

export function linearCollisionDetection(
  axis: "vertical" | "horizontal"
): CollisionDetection {
  return (args) => {
    if (args.pointerCoordinates) {
      const collisions = pointerWithin(args);
      return collisions.length > 0 ? collisions : closestCenter(args);
    }

    // sortableKeyboardCoordinates aligns the leading/trailing edges, not the
    // centers. Center distance can select the active item again at unequal sizes.
    const start = axis === "vertical" ? "top" : "left";
    const end = axis === "vertical" ? "bottom" : "right";
    const activeContainer = args.droppableContainers.find(
      (container) => container.id === args.active.id
    );
    return args.droppableContainers
      .flatMap((container) => {
        const rect = args.droppableRects.get(container.id);
        if (!rect) return [];
        const followsActive =
          activeContainer &&
          hasSortableData(activeContainer) &&
          hasSortableData(container) &&
          activeContainer.data.current.sortable.containerId ===
            container.data.current.sortable.containerId &&
          activeContainer.data.current.sortable.index <
            container.data.current.sortable.index;
        // Match the keyboard getter's trailing-edge alignment for later items.
        // When both dimensions differ it deliberately uses leading edges.
        const edge =
          followsActive &&
          (args.collisionRect.width === rect.width ||
            args.collisionRect.height === rect.height)
            ? end
            : start;
        const value = Math.abs(args.collisionRect[edge] - rect[edge]);
        return [
          { id: container.id, data: { droppableContainer: container, value } }
        ];
      })
      .sort((a, b) => a.data.value - b.data.value);
  };
}
