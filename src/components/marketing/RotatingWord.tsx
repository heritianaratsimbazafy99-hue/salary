"use client";

import { useEffect, useState } from "react";

type RotatingWordProps = {
  /** Words cycled in place. The first one is the static, accessible reading. */
  words: readonly string[];
  /** Milliseconds each word stays on screen. */
  intervalMs?: number;
  className?: string;
};

/**
 * Headline word that changes in place, each new word rising into view over a
 * hand-drawn underline that redraws with it.
 *
 * Accessibility: assistive tech reads only the first word (a headline that
 * rewrites itself is noise), the animated stack is aria-hidden, and reduced
 * motion keeps the first word still.
 */
export function RotatingWord({ words, intervalMs = 2600, className }: RotatingWordProps) {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (words.length < 2) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const timer = window.setInterval(() => {
      // Hold while the tab is hidden so the cycle never jumps on return.
      if (document.visibilityState === "visible") setIndex((current) => (current + 1) % words.length);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [words.length, intervalMs]);

  const previous = (index - 1 + words.length) % words.length;

  return (
    <span className={`relative inline-block ${className ?? ""}`}>
      <span className="sr-only">{words[0]}</span>
      <span aria-hidden="true" className="word-rotator">
        {words.map((word, position) => (
          <span
            data-state={position === index ? "active" : position === previous ? "past" : "idle"}
            key={word}
          >
            {word}
          </span>
        ))}
      </span>
      <svg
        aria-hidden="true"
        className="squiggle pointer-events-none absolute -bottom-[0.06em] left-0 h-[0.16em] w-full text-accent"
        key={index}
        preserveAspectRatio="none"
        viewBox="0 0 300 14"
      >
        <path
          d="M3 10 C 60 2, 110 2, 160 7 S 250 12, 297 4"
          fill="none"
          pathLength={1}
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="5"
        />
      </svg>
    </span>
  );
}
