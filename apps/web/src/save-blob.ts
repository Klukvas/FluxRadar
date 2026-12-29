// Hands bytes the browser holds to the person as a download.

/**
 * How long a saved file's object URL stays valid. Safari on iOS reads the blob after `click()`
 * returns, so revoking at once would break the download; a minute is far past that and far
 * short of holding a PDF in memory for the life of the page.
 */
export const OBJECT_URL_LIFETIME_MS = 60_000;

/** Hands the bytes to the browser as a download under `filename`. */
export function saveBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), OBJECT_URL_LIFETIME_MS);
}
