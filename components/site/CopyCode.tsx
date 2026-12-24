"use client";
import { useEffect, useRef } from "react";

/** Makes the copy buttons of the rendered markdown before it work. They stay hidden without scripts. */
export function CopyCode() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const doc = ref.current?.previousElementSibling;
    if (!(doc instanceof HTMLElement)) return;
    doc.querySelectorAll<HTMLButtonElement>("[data-copy]").forEach((b) => (b.hidden = false));
    const copy = async (e: Event) => {
      const button = (e.target as Element).closest<HTMLButtonElement>("[data-copy]");
      const code = button?.parentElement?.querySelector("code")?.textContent;
      if (!button || !code) return;
      const said = await navigator.clipboard.writeText(code.trimEnd()).then(() => "Copied", () => "Couldn’t copy");
      button.textContent = said;
      ref.current!.textContent = said;
      setTimeout(() => (button.textContent = "Copy"), 1500);
    };
    doc.addEventListener("click", copy);
    return () => doc.removeEventListener("click", copy);
  }, []);
  return <span ref={ref} role="status" className="sr-only" />;
}
