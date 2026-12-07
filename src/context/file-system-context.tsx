import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
  type ReactNode,
} from 'react';
import { type AppFileData } from '@/lib/types';
import { FileOpenElsewhereError, FilePermissionError, parseAppFileJson } from '@/lib/schedule-storage';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface OpenFileResult {
  handle: FileSystemFileHandle | null;
  data: AppFileData;
  fileName: string;
  convertedFromJson?: boolean;
}

export interface SaveFileResult {
  handle: FileSystemFileHandle | null;
  fileName: string;
  downloaded: boolean;
}

interface FileSystemContextValue {
  /** The file this tab's document is saved to. Each tab has its own. */
  fileHandle: FileSystemFileHandle | null;
  fileName: string | null;
  /** True if showOpenFilePicker / showSaveFilePicker exist (Chromium). */
  isFileSystemAccessSupported: boolean;
  openFile: () => Promise<OpenFileResult | null>;
  /** A file dropped on the window; `handle` comes from the drop event where the browser gives one. */
  openDroppedFile: (file: File, handle: Promise<FileSystemHandle | null> | null) => Promise<OpenFileResult>;
  /**
   * Start a new document in a new file: asks where to save it and writes
   * `data` there. Without the File System Access API there is nothing to
   * create (the document is downloaded later). Null if the user cancels.
   */
  createFile: (data: AppFileData) => Promise<SaveFileResult | null>;
  saveAsFile: (data: AppFileData) => Promise<SaveFileResult | null>;
  /** Writes to the bound file. Throws `FilePermissionError` if write access is missing. */
  saveToFile: (data: AppFileData) => Promise<void>;
  /** Ask for write access to the bound file. Must be called from a user gesture. */
  requestWritePermission: () => Promise<boolean>;
  clearBinding: () => void;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function detectFileSystemSupport(): boolean {
  return 'showOpenFilePicker' in window && 'showSaveFilePicker' in window;
}

const RW_OPEN_TYPES = [
  {
    description: 'Rotawise files',
    accept: {
      'application/x-rotawise': ['.rw'],
      'application/json': ['.json'],
    },
  },
];

const RW_SAVE_TYPES = [
  {
    description: 'Rotawise file',
    accept: { 'application/x-rotawise': ['.rw'] },
  },
];

async function writeFileData(handle: FileSystemFileHandle, data: AppFileData): Promise<void> {
  const perm = await (
    handle as FileSystemFileHandle & { queryPermission: (d: { mode: string }) => Promise<string> }
  ).queryPermission({ mode: 'readwrite' });
  if (perm !== 'granted') throw new FilePermissionError();
  const writable = await handle.createWritable();
  try {
    await writable.write(JSON.stringify(data, null, 2));
    await writable.close();
  } catch (err) {
    await writable.abort?.().catch(() => {});
    throw err;
  }
}

function pickFileViaInput(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.rw,.json,application/json,application/x-rotawise';
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null), { once: true });
    input.addEventListener('cancel', () => resolve(null), { once: true });
    input.click();
  });
}

function downloadRwFile(data: AppFileData, suggestedName: string): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = suggestedName.endsWith('.rw') ? suggestedName : `${suggestedName}.rw`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function showSavePicker(suggestedName: string): Promise<FileSystemFileHandle> {
  return (
    window as typeof window & { showSaveFilePicker: (opts?: object) => Promise<FileSystemFileHandle> }
  ).showSaveFilePicker({ suggestedName, types: RW_SAVE_TYPES });
}

/** `rotawise-2026-12-07.rw` */
function defaultFileName(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `rotawise-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.rw`;
}

async function permissionGranted(handle: FileSystemFileHandle, request: boolean): Promise<boolean> {
  const withPerm = handle as FileSystemFileHandle & {
    queryPermission: (d: { mode: string }) => Promise<string>;
    requestPermission: (d: { mode: string }) => Promise<string>;
  };
  const current = await withPerm.queryPermission({ mode: 'readwrite' });
  if (current === 'granted') return true;
  if (!request) return false;
  return (await withPerm.requestPermission({ mode: 'readwrite' })) === 'granted';
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

const FileSystemContext = createContext<FileSystemContextValue | null>(null);

export function useFileSystem(): FileSystemContextValue {
  const ctx = useContext(FileSystemContext);
  if (!ctx) throw new Error('useFileSystem must be used inside FileSystemProvider');
  return ctx;
}

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

export function FileSystemProvider({ children }: { children: ReactNode }) {
  const [fileHandle, setFileHandle] = useState<FileSystemFileHandle | null>(null);
  // Name of the last file opened or downloaded in browsers without the File
  // System Access API (there is no handle to read it from).
  const [looseFileName, setLooseFileName] = useState<string | null>(null);
  const [isFileSystemAccessSupported, setIsFileSystemAccessSupported] = useState(false);

  useEffect(() => {
    setIsFileSystemAccessSupported(detectFileSystemSupport());
  }, []);

  // ---- one file, one tab -------------------------------------------------
  // Tabs are independent: each holds its own document and file. Two tabs
  // auto-saving the same file would overwrite each other, so before binding
  // a file this tab asks the others whether one of them has it open.
  const handleRef = useRef<FileSystemFileHandle | null>(null);
  handleRef.current = fileHandle;
  const channelRef = useRef<BroadcastChannel | null>(null);

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel('rotawise-open-files');
    channelRef.current = channel;
    channel.onmessage = async (e: MessageEvent<{ type: string; id: string; handle?: FileSystemFileHandle }>) => {
      const mine = handleRef.current;
      if (e.data.type !== 'ask' || !mine || !e.data.handle) return;
      try {
        if (await mine.isSameEntry(e.data.handle)) channel.postMessage({ type: 'mine', id: e.data.id });
      } catch {
        // not comparable
      }
    };
    return () => {
      channel.close();
      channelRef.current = null;
    };
  }, []);

  const isOpenInAnotherTab = useCallback(async (handle: FileSystemFileHandle): Promise<boolean> => {
    const channel = channelRef.current;
    if (!channel) return false;
    const id = `${Date.now()}-${Math.random()}`;
    return new Promise((resolve) => {
      const onReply = (e: MessageEvent<{ type: string; id: string }>) => {
        if (e.data.type === 'mine' && e.data.id === id) finish(true);
      };
      const timer = window.setTimeout(() => finish(false), 300);
      function finish(open: boolean) {
        window.clearTimeout(timer);
        channel!.removeEventListener('message', onReply);
        resolve(open);
      }
      channel.addEventListener('message', onReply);
      try {
        channel.postMessage({ type: 'ask', id, handle });
      } catch {
        // The handle cannot be sent (not a real one): nothing to compare.
        finish(false);
      }
    });
  }, []);

  /** Bind this tab to `handle`, unless another tab already has that file. */
  const bindHandle = useCallback(
    async (handle: FileSystemFileHandle) => {
      if (await isOpenInAnotherTab(handle)) throw new FileOpenElsewhereError();
      setFileHandle(handle);
      setLooseFileName(null);
    },
    [isOpenInAnotherTab],
  );

  const readHandle = useCallback(
    async (handle: FileSystemFileHandle): Promise<OpenFileResult> => {
      // Ask for write access up front so auto-save works. If the user
      // declines, the first auto-save fails with FilePermissionError and the
      // page shows the "auto-save paused" control.
      await permissionGranted(handle, true);
      const data = parseAppFileJson(await (await handle.getFile()).text());

      if (handle.name.endsWith('.json')) {
        const suggestedName = handle.name.replace(/\.json$/, '.rw');
        try {
          const rwHandle = await showSavePicker(suggestedName);
          await bindHandle(rwHandle);
          await writeFileData(rwHandle, data);
          return { handle: rwHandle, data, fileName: rwHandle.name, convertedFromJson: true };
        } catch (saveErr: unknown) {
          if ((saveErr as { name?: string }).name !== 'AbortError') throw saveErr;
        }
      }

      await bindHandle(handle);
      return { handle, data, fileName: handle.name };
    },
    [bindHandle],
  );

  const openFile = useCallback(async (): Promise<OpenFileResult | null> => {
    if (isFileSystemAccessSupported) {
      try {
        const [handle] = await (
          window as typeof window & { showOpenFilePicker: (opts?: object) => Promise<FileSystemFileHandle[]> }
        ).showOpenFilePicker({ types: RW_OPEN_TYPES, multiple: false });
        return await readHandle(handle);
      } catch (err: unknown) {
        if ((err as { name?: string }).name === 'AbortError') return null;
        throw err;
      }
    }

    const file = await pickFileViaInput();
    if (!file) return null;
    const data = parseAppFileJson(await file.text());
    setFileHandle(null);
    setLooseFileName(file.name);
    return { handle: null, data, fileName: file.name };
  }, [isFileSystemAccessSupported, readHandle]);

  const openDroppedFile = useCallback(
    async (file: File, handlePromise: Promise<FileSystemHandle | null> | null): Promise<OpenFileResult> => {
      const handle = handlePromise ? await handlePromise.catch(() => null) : null;
      if (handle && handle.kind === 'file') return readHandle(handle as FileSystemFileHandle);
      const data = parseAppFileJson(await file.text());
      setFileHandle(null);
      setLooseFileName(file.name);
      return { handle: null, data, fileName: file.name };
    },
    [readHandle],
  );

  const createFile = useCallback(
    async (data: AppFileData): Promise<SaveFileResult | null> => {
      if (!isFileSystemAccessSupported) {
        setFileHandle(null);
        setLooseFileName(null);
        return { handle: null, fileName: '', downloaded: false };
      }
      try {
        const handle = await showSavePicker(defaultFileName());
        await bindHandle(handle);
        await writeFileData(handle, data);
        return { handle, fileName: handle.name, downloaded: false };
      } catch (err: unknown) {
        if ((err as { name?: string }).name === 'AbortError') return null;
        throw err;
      }
    },
    [isFileSystemAccessSupported, bindHandle],
  );

  const saveAsFile = useCallback(
    async (data: AppFileData): Promise<SaveFileResult | null> => {
      if (isFileSystemAccessSupported) {
        try {
          const handle = await showSavePicker(fileHandle?.name ?? defaultFileName());
          await bindHandle(handle);
          await writeFileData(handle, data);
          return { handle, fileName: handle.name, downloaded: false };
        } catch (err: unknown) {
          if ((err as { name?: string }).name === 'AbortError') return null;
          throw err;
        }
      }

      const name = looseFileName ?? defaultFileName();
      downloadRwFile(data, name);
      setLooseFileName(name.endsWith('.rw') ? name : `${name}.rw`);
      return { handle: null, fileName: name, downloaded: true };
    },
    [isFileSystemAccessSupported, fileHandle, looseFileName, bindHandle],
  );

  const saveToFile = useCallback(
    async (data: AppFileData) => {
      if (!fileHandle) return;
      await writeFileData(fileHandle, data);
    },
    [fileHandle],
  );

  const requestWritePermission = useCallback(async () => {
    if (!fileHandle) return false;
    return permissionGranted(fileHandle, true);
  }, [fileHandle]);

  const clearBinding = useCallback(() => {
    setFileHandle(null);
    setLooseFileName(null);
  }, []);

  const fileName = fileHandle?.name ?? looseFileName;

  return (
    <FileSystemContext.Provider
      value={{
        fileHandle,
        fileName,
        isFileSystemAccessSupported,
        openFile,
        openDroppedFile,
        createFile,
        saveAsFile,
        saveToFile,
        requestWritePermission,
        clearBinding,
      }}
    >
      {children}
    </FileSystemContext.Provider>
  );
}
