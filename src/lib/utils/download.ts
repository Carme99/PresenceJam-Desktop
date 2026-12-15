/**
 * V6-08 — hand a generated file to the user from the webview.
 *
 * The app ships no filesystem/dialog plugin, so a generated export (the weekly
 * recap PNG, the listening-history JSON/CSV) leaves through an object URL on a
 * hidden anchor with a `download` filename. This is the whole mechanism; the
 * caller decides what to show when it returns `false` (the canvas fallback in
 * `History.svelte`).
 *
 * `document`/`URL` are injectable so the contract is unit-testable without a
 * real browser download.
 */

export interface DownloadDeps {
  doc?: Document;
  url?: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'>;
}

/**
 * Trigger a download of `blob` as `filename`. Returns `true` when the anchor
 * was created and clicked, `false` when the environment cannot (no
 * `createObjectURL`, a refusing DOM, or a thrown click).
 */
export function downloadBlob(
  blob: Blob,
  filename: string,
  deps: DownloadDeps = {}
): boolean {
  const doc = deps.doc ?? (typeof document === 'undefined' ? null : document);
  const url = deps.url ?? (typeof URL === 'undefined' ? null : URL);
  if (doc === null || url === null || typeof url.createObjectURL !== 'function') {
    return false;
  }
  let objectUrl: string;
  try {
    objectUrl = url.createObjectURL(blob);
  } catch {
    return false;
  }
  const anchor = doc.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  try {
    doc.body.appendChild(anchor);
    anchor.click();
    return true;
  } catch {
    return false;
  } finally {
    anchor.remove();
    // Give the download handler a turn before the URL is released.
    try {
      setTimeout(() => url.revokeObjectURL(objectUrl), 1000);
    } catch {
      /* revoking is best-effort; a leaked object URL dies with the webview */
    }
  }
}

/** Filename slug for an exported listening history: `presencejam-history-YYYY-MM-DD.ext`. */
export function historyExportFilename(extension: 'json' | 'csv', nowMs: number): string {
  const date = new Date(nowMs);
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `presencejam-history-${date.getFullYear()}-${month}-${day}.${extension}`;
}
