import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href], select:not([disabled])';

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
    const previousFocus = document.activeElement as HTMLElement | null;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeRef.current();
      if (event.key !== 'Tab') return;
      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE);
      if (!focusable || focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    window.requestAnimationFrame(() =>
      dialogRef.current?.querySelector<HTMLElement>('input, button')?.focus(),
    );
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
      previousFocus?.focus();
    };
  }, [dialogRef, open]);
}
