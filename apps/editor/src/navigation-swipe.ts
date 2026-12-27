import { useRef, type Touch, type TouchEvent } from "react";

export function useNavigationSwipe(
  direction: "up" | "down",
  onSwipe: () => void,
) {
  const start = useRef<Touch | undefined>(undefined);

  function cancel() {
    start.current = undefined;
  }

  return {
    style: { touchAction: "pan-x pinch-zoom" },
    onTouchStartCapture({ touches }: TouchEvent) {
      start.current = touches.length === 1 ? touches[0] : undefined;
    },
    onTouchMoveCapture({ touches }: TouchEvent) {
      const from = start.current;
      if (!from) return;
      if (touches.length !== 1) return cancel();
      const dx = Math.abs(touches[0].clientX - from.clientX);
      if (dx > 12 && dx > Math.abs(touches[0].clientY - from.clientY)) cancel();
    },
    onTouchCancelCapture: cancel,
    onTouchEndCapture(event: TouchEvent) {
      const from = start.current;
      cancel();
      if (!from || event.touches.length || event.changedTouches.length !== 1)
        return;
      const to = event.changedTouches[0];
      if (to.identifier !== from.identifier) return;
      const dy = (to.clientY - from.clientY) * (direction === "up" ? -1 : 1);
      if (dy < 40 || dy < 1.5 * Math.abs(to.clientX - from.clientX)) return;

      // Cancel the compatibility mouse events before navigation exposes other controls.
      event.preventDefault();
      onSwipe();
    },
  };
}
