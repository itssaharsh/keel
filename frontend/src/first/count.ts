import { useEffect, useRef, useState } from "react";

import { reducedMotion } from "../site";

/**
 * A figure that counts up to its value, starting `delay` ms after the value
 * changes, so that it lands with what the scene sends. Down, it switches at once.
 */
export function useCount(target: number, delay = 0, ms = 600): number {
  const [shown, setShown] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    const start = from.current;
    from.current = target;
    if (reducedMotion || target <= start) {
      setShown(target);
      return;
    }
    const began = performance.now() + delay;
    let frame = requestAnimationFrame(function step(now) {
      const share = Math.min(1, Math.max(0, (now - began) / ms));
      // Ease out: fast at first, settling on the figure.
      setShown(start + (target - start) * (1 - (1 - share) ** 3));
      if (share < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [target, delay, ms]);
  return Math.min(shown, target);
}
