"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import {
  CHORD_TIMEOUT_MS,
  stepChord,
  type ChordState,
} from "../lib/destinations";

/** `g n`, `g f`, `g r`, `g s`, `g i`, `g a` switch screens. */
export function useGoShortcuts() {
  const router = useRouter();
  useEffect(() => {
    let state: ChordState = "idle";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onKey = (event: KeyboardEvent) => {
      const next = stepChord(state, {
        key: event.key,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        target: event.target as HTMLElement | null,
      });
      state = next.state;
      if (timer) clearTimeout(timer);
      if (state === "armed") {
        timer = setTimeout(() => {
          state = "idle";
        }, CHORD_TIMEOUT_MS);
      }
      if (next.go) {
        event.preventDefault();
        router.push(next.go);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (timer) clearTimeout(timer);
    };
  }, [router]);
}
