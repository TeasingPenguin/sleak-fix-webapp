"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

/** True when a CSS media query matches. False during server rendering. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", notify);
      return () => list.removeEventListener("change", notify);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** Tailwind's `lg` breakpoint: side panel and anchored popups from here up. */
export const useIsDesktop = () => useMediaQuery("(min-width: 1024px)");

let mouseSeen = false;
const mouseWatchers = new Set<() => void>();

/** Notices the first time a real mouse moves over the page. */
function watchForMouse(notify: () => void): () => void {
  mouseWatchers.add(notify);
  const onMove = (event: PointerEvent) => {
    if (event.pointerType !== "mouse") return;
    mouseSeen = true;
    window.removeEventListener("pointermove", onMove);
    for (const watcher of mouseWatchers) watcher();
  };
  if (!mouseSeen) window.addEventListener("pointermove", onMove, { passive: true });
  return () => {
    mouseWatchers.delete(notify);
    window.removeEventListener("pointermove", onMove);
  };
}

/**
 * A mouse or trackpad, as opposed to a finger: the only place hover previews
 * make sense. The browser usually says so up front. Some don't (a remote
 * desktop, an embedded preview pane), so a mouse that actually moves counts too.
 */
export function useCanHover(): boolean {
  const declared = useMediaQuery("(hover: hover) and (pointer: fine)");
  const seen = useSyncExternalStore(
    watchForMouse,
    () => mouseSeen,
    () => false,
  );
  return declared || seen;
}

/** A clock that ticks, for "3 min ago" labels and countdowns that stay current. */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** Keeps the latest value of something in a ref, for use inside long-lived callbacks. */
export function useLatest<T>(value: T) {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  });
  return ref;
}

/** Runs a handler when Escape is pressed, while `active`. */
export function useEscape(active: boolean, handler: () => void) {
  const latest = useLatest(handler);
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      // A dialog or menu on top takes Escape first and marks it handled; one press closes one thing.
      if (event.key === "Escape" && !event.defaultPrevented) latest.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, latest]);
}

/** True once the component is running in the browser, i.e. its buttons and inputs are live. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
}
