/**
 * A press inside an iframe never reaches this document, so open menus missed it: the window only loses focus to the frame.
 * Tell the outside-click listeners from the root element, outside React: no pane is targeted by it.
 */
export function announceFramePresses(): () => void {
  const onBlur = () => setTimeout(() => {
    const frame = document.activeElement;
    // A frame that is part of a popup (the music player's video) is not outside it.
    if (!(frame instanceof HTMLIFrameElement) || frame.closest('[role="dialog"], [role="menu"], dialog')) return;
    for (const type of ["pointerdown", "mousedown"]) document.documentElement.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    // The browser closes these itself, except for a press inside a frame.
    document.querySelectorAll<HTMLElement>('[popover="auto"]').forEach((popover) => popover.hidePopover?.());
  });
  window.addEventListener("blur", onBlur);
  return () => window.removeEventListener("blur", onBlur);
}
