/** Ctrl+Z. Returns what stops it, for an effect. */
export function onUndoKey(undo: () => void): () => void {
  const key = (e: KeyboardEvent) => {
    if (!e.ctrlKey || e.shiftKey || e.altKey || e.key.toLowerCase() !== "z") return;
    e.preventDefault();
    // A number that's being typed would stay in its field.
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
    undo();
  };
  window.addEventListener("keydown", key);
  return () => window.removeEventListener("keydown", key);
}
