import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href], select:not([disabled])';

/** Only for actions that unmount this step. Ignore a second click before React commits the swap. */
export function useDialogHandoff(next: () => void) {
  const leaving = useRef(false);
  return () => {
    if (leaving.current) return;
    leaving.current = true;
    next();
  };
}

/**
 * The behavior of a modal that holds a form: the sign-in dialog and the Basic
 * dialog over the home page. The page under it does not scroll, Escape closes
 * it, Tab stays inside it, focus starts on its first field and returns to where
 * it was when it closes. `useModalDialogBehavior` is the same for confirm
 * dialogs made of buttons; this one's Tab also reaches inputs and text areas.
 */
export function useFormDialog(
  dialogRef: RefObject<HTMLElement | null>,
  open: boolean,
  onClose: () => void,
): void {
  // Read through a ref: a caller's handler is often a new function on every
  // render, and re-running the effect would pull focus back to the first field
  // on every keystroke.
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    if (!open) return undefined;
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement;
    const page = dialogRef.current?.closest('main.legal-main');
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeRef.current();
      if (event.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = dialog.querySelectorAll<HTMLElement>(FOCUSABLE);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      // A disabled or removed control can leave focus on body between steps.
      if (!dialog.contains(active) || active === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    const frame = window.requestAnimationFrame(() => {
      const dialog = dialogRef.current;
      if (dialog && !dialog.contains(document.activeElement)) {
        dialog.querySelector<HTMLElement>('input, button')?.focus();
      }
    });
    return () => {
      window.cancelAnimationFrame(frame);
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus();
      }
      // Session discovery can remove the guest CTA while the dialog is open.
      if (page?.isConnected && document.activeElement === document.body) {
        const target =
          page.querySelector<HTMLElement>('.home__site-input:enabled') ??
          page.querySelector<HTMLElement>('h1');
        if (target?.tagName === 'H1') target.tabIndex = -1;
        target?.focus();
      }
    };
  }, [dialogRef, open]);
}
