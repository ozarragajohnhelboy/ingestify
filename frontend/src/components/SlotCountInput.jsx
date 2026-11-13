import { useEffect, useRef, useState } from "react";

/**
 * Count box for an All Flow In/Out slot. Shows the number like a chip until it
 * is focused, then commits on Enter or blur and drops the draft on Escape.
 * Pointer events stop here so a drag on the block behind it does not start.
 */
export function SlotCountInput({
  value,
  onCommit,
  className = "",
  style = undefined,
  ariaLabel = "",
}) {
  const inputRef = useRef(null);
  const skipCommitRef = useRef(false);
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState("");
  const text = String(value ?? "");

  useEffect(() => {
    if (!focused) setDraft(text);
  }, [text, focused]);

  const stop = (event) => event.stopPropagation();

  return (
    <input
      ref={inputRef}
      type="text"
      inputMode="numeric"
      value={focused ? draft : text}
      aria-label={ariaLabel}
      onFocus={(event) => {
        setDraft(text);
        setFocused(true);
        event.currentTarget.select();
      }}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        setFocused(false);
        if (skipCommitRef.current) {
          skipCommitRef.current = false;
          return;
        }
        if (draft.trim() !== text) onCommit?.(draft);
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") {
          event.preventDefault();
          inputRef.current?.blur();
        } else if (event.key === "Escape") {
          skipCommitRef.current = true;
          setDraft(text);
          inputRef.current?.blur();
        }
      }}
      onPointerDown={stop}
      onMouseDown={stop}
      onClick={stop}
      className={className}
      style={style}
    />
  );
}
