import { useEffect, useState } from "react";
import { onFrame, watch } from "./api.ts";
import type { Frame } from "./pad.ts";

/** What a controller is doing right now. */
export function useFrame(id: string): Frame | null {
  const [frame, setFrame] = useState<Frame | null>(null);
  useEffect(() => {
    const stop = onFrame((f) => f.id === id && setFrame(f));
    watch(id);
    return () => {
      stop();
      watch(null);
    };
  }, [id]);
  return frame;
}
