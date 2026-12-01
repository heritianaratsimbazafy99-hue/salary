"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

/**
 * Desktop sidebar wrapper: lets the navigation scroll between the pinned
 * header and the pinned logout, and shows a fade + "more below" hint while
 * links are hidden under the fold. On mobile it is layout-neutral
 * (display: contents) so the fixed bottom bar keeps working.
 */
export function NavScrollArea({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [moreBelow, setMoreBelow] = useState(false);

  useEffect(() => {
    const scroller = ref.current?.querySelector("nav");
    if (!scroller) return;
    const update = () => setMoreBelow(scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 8);
    update();
    scroller.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(scroller);
    window.addEventListener("resize", update);
    return () => {
      scroller.removeEventListener("scroll", update);
      observer?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

  return (
    <div ref={ref} className="contents lg:relative lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
      {children}
      {moreBelow ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 hidden h-12 items-end justify-center bg-gradient-to-t from-[hsl(212_50%_15%)] to-transparent pb-1 lg:flex"
        >
          <ChevronDown className="size-4 animate-bounce text-ink-muted motion-reduce:animate-none" />
        </div>
      ) : null}
    </div>
  );
}
