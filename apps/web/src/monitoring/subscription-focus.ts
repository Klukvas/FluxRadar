// Moving keyboard focus after a change, the way the question screen does: a button
// that was pressed is disabled while its request runs and may be gone when it ends,
// so each change names where focus goes next and it moves once the page has settled.

import { useEffect, useState } from 'react';

export function focusFirstPresent(ids: readonly string[]): void {
  for (const id of ids) {
    const element = document.getElementById(id);
    if (element !== null) {
      element.focus();
      return;
    }
  }
}

/** Returns a function that focuses the first of `ids` still on the page after the next render. */
export function useFocusAfterRender(): (ids: readonly string[]) => void {
  const [ids, setIds] = useState<readonly string[] | null>(null);
  useEffect(() => {
    if (ids === null) return;
    focusFirstPresent(ids);
    setIds(null);
  }, [ids]);
  return setIds;
}
