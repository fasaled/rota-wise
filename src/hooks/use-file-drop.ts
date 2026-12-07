import { useEffect, useRef } from 'react';

const ACCEPTED = /\.(rw|json)$/i;

function hasFiles(e: DragEvent): boolean {
  return Array.from(e.dataTransfer?.types ?? []).includes('Files');
}

type DroppedHandle = Promise<FileSystemHandle | null> | null;

/**
 * Lets the user drop a `.rw` / `.json` file anywhere on the window. Where the
 * browser allows it (Chromium), the file's handle comes along so the document
 * can be saved back to it; it must be asked for during the drop event itself.
 */
export function useFileDrop(onFile: (file: File, handle: DroppedHandle) => void): void {
  const onFileRef = useRef(onFile);
  useEffect(() => {
    onFileRef.current = onFile;
  });

  useEffect(() => {
    const onDragOver = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      const file = e.dataTransfer?.files?.[0];
      if (!file || !ACCEPTED.test(file.name)) return;
      const item = e.dataTransfer?.items?.[0] as
        | (DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> })
        | undefined;
      onFileRef.current(file, item?.getAsFileSystemHandle?.() ?? null);
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, []);
}
