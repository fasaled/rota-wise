import type { AppFileData } from '@/lib/types';
import { isEmptyAppFileData } from '@/lib/schedule-storage';

/**
 * Earlier versions kept a working copy of the roster in IndexedDB. Rotawise
 * now keeps data only in files, so that copy is offered once for recovery
 * (save it to a file) and then deleted. Nothing is written to the browser.
 */
const DB_NAME = 'rotawise';
const STORE = 'kv';
const KEY = 'workingCopy';

function canUseIdb(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && typeof indexedDB.open === 'function';
  } catch {
    return false;
  }
}

/** The roster an earlier version left in this browser, if any and not empty. */
export async function loadLegacyBrowserCopy(): Promise<AppFileData | null> {
  if (!canUseIdb()) return null;
  return new Promise((resolve) => {
    let created = false;
    const req = indexedDB.open(DB_NAME);
    req.onupgradeneeded = () => {
      // The database did not exist: do not leave an empty one behind.
      created = true;
    };
    req.onerror = () => resolve(null);
    req.onsuccess = () => {
      const db = req.result;
      const done = (value: AppFileData | null) => {
        db.close();
        if (created) indexedDB.deleteDatabase(DB_NAME);
        resolve(value);
      };
      if (created || !db.objectStoreNames.contains(STORE)) return done(null);
      try {
        const get = db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY);
        get.onsuccess = () => {
          const data = (get.result as { data?: AppFileData } | undefined)?.data ?? null;
          done(data && !isEmptyAppFileData(data) ? data : null);
        };
        get.onerror = () => done(null);
      } catch {
        done(null);
      }
    };
  });
}

/** Remove everything earlier versions stored in this browser. */
export async function deleteLegacyBrowserData(): Promise<void> {
  if (!canUseIdb()) return;
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}
