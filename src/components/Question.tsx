import { useEffect, useRef, type ReactNode } from "react";

/** A question over the page. Esc answers no. The button with `data-first` is ready for Enter. */
export function Question({ title, children, onNo }: { title: string; children: ReactNode; onNo: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
    dialog.current?.querySelector<HTMLElement>("[data-first]")?.focus();
  }, []);
  return (
    // The window's own keys, like Esc for the menu, stay out of this.
    <dialog ref={dialog} className="tag" aria-labelledby="question" onClose={onNo} onKeyDown={(e) => e.stopPropagation()}>
      <h1 id="question">{title}</h1>
      {children}
    </dialog>
  );
}
