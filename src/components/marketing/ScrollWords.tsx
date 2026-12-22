"use client";

import { Fragment, useEffect, useRef, type CSSProperties, type ElementType, type ReactNode } from "react";

type Segment = string | { em: string };

type ScrollWordsProps = {
  /** Plain strings, or `{ em }` for the words set in the italic serif accent. */
  segments: readonly Segment[];
  as?: "p" | "h2";
  className?: string;
};

/**
 * Statement that "inks in" word by word as it scrolls through the viewport —
 * the reading rhythm of the Groupe TRIO site. The scroll position is written
 * to one CSS variable; each word derives its own opacity from it, so React
 * never re-renders while scrolling.
 *
 * Without JS, with reduced motion, or for assistive tech, the full text is
 * simply there: the effect only ever dims words that are still readable.
 */
export function ScrollWords({ segments, as = "p", className }: ScrollWordsProps) {
  const Tag = as as ElementType;
  const ref = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      node.style.setProperty("--progress", "1");
      return;
    }

    let frame: number | null = null;
    const update = () => {
      frame = null;
      const rect = node.getBoundingClientRect();
      const viewport = window.innerHeight || 1;
      // 0 when the block's top reaches 85% of the viewport, 1 once its bottom
      // has climbed to 45%: the text finishes inking while still on screen.
      const start = viewport * 0.85;
      const distance = rect.height + viewport * 0.4;
      const progress = Math.min(1, Math.max(0, (start - rect.top) / distance));
      node.style.setProperty("--progress", progress.toFixed(4));
    };
    const schedule = () => {
      if (frame === null) frame = requestAnimationFrame(update);
    };

    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, []);

  const words = segments.flatMap((segment) => {
    const emphasised = typeof segment !== "string";
    const text = emphasised ? segment.em : segment;
    return text.split(/\s+/).filter(Boolean).map((word) => ({ word, emphasised }));
  });

  const content: ReactNode = words.map((item, position) => (
    <Fragment key={position}>
      <span
        className={item.emphasised ? "font-serif font-medium italic text-primary" : undefined}
        style={{ ["--w" as string]: (position / words.length).toFixed(4) } as CSSProperties}
      >
        {item.word}
      </span>{" "}
    </Fragment>
  ));

  return (
    <Tag
      className={`scroll-words ${className ?? ""}`}
      ref={ref}
      style={{ ["--n" as string]: Math.max(6, Math.round(words.length * 0.55)) } as CSSProperties}
    >
      {content}
    </Tag>
  );
}
