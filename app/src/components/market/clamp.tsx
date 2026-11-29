"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/** Clamps its content to ~6 lines with a "Show more" toggle (only when it overflows). */
export function Clamp({ children, id }: { children: ReactNode; id: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (el) setOverflows(el.scrollHeight > el.clientHeight + 4);
  }, [children]);
  return (
    <div>
      <div
        id={id}
        ref={ref}
        className={
          open
            ? ""
            : "max-h-[9.5em] overflow-hidden [mask-image:linear-gradient(to_bottom,black_70%,transparent)]"
        }
      >
        {children}
      </div>
      {(overflows || open) && (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className="mt-[8px] min-h-[36px] text-[13px] text-accent hover:text-text-hi"
        >
          {open ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}
