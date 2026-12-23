import type { MouseEvent } from "react";

/** A press on a native dialog's backdrop. The dialog's own padding has the same target, so the box decides; use it on mousedown: a text selection dragged out must not close a form. */
export function pressedBackdrop(event: MouseEvent<HTMLDialogElement>): boolean {
  const box = event.currentTarget.getBoundingClientRect();
  return event.target === event.currentTarget
    && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom);
}
