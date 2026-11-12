import { useEffect, useRef, useState } from "react";

/**
 * Table count that looks like plain text until focused. Commits on blur/Enter
 * so parent state (and Dif/status) does not re-render on every keystroke.
 */
export function InlineEditableCount({
  text,
  editable = false,
  onCommit = null,
  ariaLabel = "",
  onPointerDown = null,
}) {
  const inputRef = useRef(null);
  const skipCommitRef = useRef(false);
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState("");

  const liveText = text === "—" ? "" : String(text ?? "");

  useEffect(() => {
    if (!focused) setDraft(liveText);
  }, [liveText, focused]);

  if (!editable || !onCommit) {
    return <span>{text}</span>;
  }

  const shown = focused ? draft : text;

  return (
    <input
      ref={inputRef}
      type="text"
      inputMode="numeric"
      value={shown}
      aria-label={ariaLabel}
      onFocus={() => {
        setDraft(liveText);
        setFocused(true);
      }}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        setFocused(false);
        if (skipCommitRef.current) {
          skipCommitRef.current = false;
          return;
        }
        // Focus-then-blur (verify a cell, then toggle Duals / Select All) must
        // not freeze Cars onto that clock.
        if (String(draft) === liveText) return;
        onCommit(draft);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          inputRef.current?.blur();
        } else if (event.key === "Escape") {
          skipCommitRef.current = true;
          setDraft(liveText);
          inputRef.current?.blur();
        }
      }}
      onPointerDown={(event) => {
        event.stopPropagation();
        onPointerDown?.(event);
      }}
      className="m-0 w-full min-w-0 cursor-text appearance-none border-0 bg-transparent p-0 text-right font-[inherit] text-[length:inherit] leading-[inherit] tabular-nums text-[inherit] shadow-none outline-none ring-0 focus:underline focus:decoration-dotted focus:underline-offset-2"
    />
  );
}
