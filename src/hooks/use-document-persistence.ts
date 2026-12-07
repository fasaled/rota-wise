import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppFileData } from '@/lib/types';
import {
  FilePermissionError,
  buildAppFileData,
  deserializeAppFileData,
  parseAppFileJson,
} from '@/lib/schedule-storage';
import { useDebouncedCallback } from '@/hooks/use-debounced-callback';

const PERSIST_DEBOUNCE_MS = 500;

/** A document in the app's own normal form, to compare two of them. */
export function canonicalDocument(data: AppFileData): string {
  return JSON.stringify(buildAppFileData(deserializeAppFileData(data)));
}

/** What the bound file holds, in normal form; null if it cannot be read or parsed. */
async function readCanonical(handle: FileSystemFileHandle): Promise<string | null> {
  try {
    return canonicalDocument(parseAppFileJson(await (await handle.getFile()).text()));
  } catch {
    return null;
  }
}

interface Options {
  /** Current document, already serialized. */
  data: AppFileData;
  /** False while no document is open. */
  enabled: boolean;
  fileHandle: FileSystemFileHandle | null;
  saveToFile: (data: AppFileData) => Promise<void>;
  requestWritePermission: () => Promise<boolean>;
  onFileError: (err: unknown) => void;
}

/**
 * Auto-saves the document to its bound `.rw` file, debounced. The file is the
 * only place the document is kept: nothing is stored in the browser.
 *
 * - The file is only written when the document differs from what is in it
 *   (read once per binding, in normal form): opening a file does not rewrite
 *   it, however soon after opening the first change comes.
 * - `suspend()` / `resume()` bracket operations that swap the document and
 *   the file binding (open, drop, new) so a stale document is never written
 *   into a newly bound file.
 * - If the browser has revoked write access, auto-save pauses
 *   (`autoSaveBlocked`) until `reactivate()` is called from a user gesture.
 * - `hasUnsavedChanges()` says whether closing the tab now would lose edits.
 */
export function useDocumentPersistence({
  data,
  enabled,
  fileHandle,
  saveToFile,
  requestWritePermission,
  onFileError,
}: Options) {
  const [autoSaveBlocked, setAutoSaveBlocked] = useState(false);
  const blockedRef = useRef(false);
  const suspendedRef = useRef(false);
  const latest = useRef(data);
  useEffect(() => {
    latest.current = data;
  });

  const setBlocked = useCallback((blocked: boolean) => {
    blockedRef.current = blocked;
    setAutoSaveBlocked(blocked);
  }, []);

  // A new binding starts with a clean slate.
  useEffect(() => {
    setBlocked(false);
  }, [fileHandle, setBlocked]);

  // What the bound file holds, in normal form (null until read).
  const fileContent = useRef<{ handle: FileSystemFileHandle | null; json: string | null }>({ handle: null, json: null });
  // A change is waiting for the debounce or being written.
  const pendingRef = useRef(false);

  const persist = useDebouncedCallback(async (doc: AppFileData, handle: FileSystemFileHandle | null) => {
    if (suspendedRef.current || !handle || blockedRef.current) {
      pendingRef.current = false;
      return;
    }
    try {
      const json = canonicalDocument(doc);
      if (fileContent.current.handle !== handle) {
        fileContent.current = { handle, json: await readCanonical(handle) };
      }
      if (fileContent.current.json === json) return;
      await saveToFile(doc);
      fileContent.current = { handle, json };
    } catch (err) {
      if (err instanceof FilePermissionError) setBlocked(true);
      else onFileError(err);
    } finally {
      pendingRef.current = false;
    }
  }, PERSIST_DEBOUNCE_MS);

  useEffect(() => {
    if (!enabled || suspendedRef.current || !fileHandle) return;
    pendingRef.current = true;
    persist(data, fileHandle);
  }, [data, fileHandle, enabled, persist]);

  // Do not lose the last half second of edits when the tab is hidden or closed.
  useEffect(() => {
    const flush = () => persist.flush();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
    };
  }, [persist]);

  /** Write pending edits now and stop persisting until `resume()`. */
  const suspend = useCallback(() => {
    persist.flush();
    suspendedRef.current = true;
  }, [persist]);

  /** Resume persisting; the next document change is saved as usual. */
  const resume = useCallback(() => {
    suspendedRef.current = false;
  }, []);

  /** `handle` holds `doc` (just read from it or written to it): no need to read it again. */
  const markFileContent = useCallback((handle: FileSystemFileHandle, doc: AppFileData) => {
    fileContent.current = { handle, json: canonicalDocument(doc) };
  }, []);

  /** The bound file is behind the document: an edit waits, is being written, or cannot be. */
  const hasUnsavedChanges = useCallback(() => {
    if (!fileHandle) return false;
    if (blockedRef.current) return true;
    const known = fileContent.current;
    if (known.handle === fileHandle && known.json !== null) return known.json !== canonicalDocument(latest.current);
    return pendingRef.current;
  }, [fileHandle]);

  /** Ask for write access again (needs a user gesture) and save immediately. */
  const reactivate = useCallback(async (): Promise<boolean> => {
    const granted = await requestWritePermission();
    if (!granted) return false;
    setBlocked(false);
    try {
      await saveToFile(latest.current);
      fileContent.current = { handle: fileHandle, json: canonicalDocument(latest.current) };
    } catch (err) {
      if (err instanceof FilePermissionError) setBlocked(true);
      else onFileError(err);
      return false;
    }
    return true;
  }, [requestWritePermission, saveToFile, setBlocked, onFileError, fileHandle]);

  return {
    autoSaveBlocked,
    suspend,
    resume,
    reactivate,
    hasUnsavedChanges,
    markFileContent,
    cancelPending: persist.cancel,
  };
}
