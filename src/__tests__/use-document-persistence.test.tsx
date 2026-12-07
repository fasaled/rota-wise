import { describe, it, expect } from 'bun:test';
import { renderHook } from '@testing-library/react';
import { useDocumentPersistence } from '../hooks/use-document-persistence';
import { FilePermissionError, buildAppFileData } from '../lib/schedule-storage';
import { parseDateValue } from '../lib/dates';
import type { AppFileData, DoctorFormFieldInput } from '../lib/types';

const doctor = (id: string): DoctorFormFieldInput => ({
  id,
  name: id,
  freeDates: [],
  preAssignedWorkDates: [],
  excludedDates: [],
  isExcludedFromAutomaticAssignment: false,
});

const doc = (ids: string[]): AppFileData =>
  buildAppFileData({
    schedule: null,
    formValues: { startDate: parseDateValue('2026-10-01'), endDate: parseDateValue('2026-10-31'), doctors: ids.map(doctor) },
    currentMinInterval: 1,
  });

/** A bound file whose content is `onDisk`, recording what is written to it. */
function fakeFile(onDisk: AppFileData) {
  const writes: AppFileData[] = [];
  const handle = { getFile: async () => new File([JSON.stringify(onDisk)], 'f.rw') } as unknown as FileSystemFileHandle;
  const saveToFile = async (data: AppFileData) => {
    writes.push(data);
  };
  return { handle, writes, saveToFile };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function render(data: AppFileData, file: ReturnType<typeof fakeFile>) {
  return renderHook((props: { data: AppFileData }) =>
    useDocumentPersistence({
      data: props.data,
      enabled: true,
      fileHandle: file.handle,
      saveToFile: file.saveToFile,
      requestWritePermission: async () => true,
      onFileError: () => {},
    }), { initialProps: { data } });
}

describe('useDocumentPersistence: the bound file', () => {
  it('is not rewritten when the document is what the file holds', async () => {
    const opened = doc(['a', 'b']);
    const file = fakeFile(opened);
    render(opened, file);
    await wait(800);
    expect(file.writes).toHaveLength(0);
  });

  it('gets an edit made the instant it was opened (inside the auto-save delay)', async () => {
    const opened = doc(['a', 'b']);
    const file = fakeFile(opened);
    const { rerender } = render(opened, file);
    rerender({ data: doc(['a', 'b', 'c']) });
    await wait(800);
    expect(file.writes).toHaveLength(1);
    expect(file.writes[0].formValues.doctors.map((d) => d.id)).toEqual(['a', 'b', 'c']);
  });

  it('reports unsaved changes until the edit is in the file', async () => {
    const opened = doc(['a']);
    const file = fakeFile(opened);
    const { result, rerender } = render(opened, file);
    result.current.markFileContent(file.handle, opened);
    expect(result.current.hasUnsavedChanges()).toBe(false);

    rerender({ data: doc(['a', 'b']) });
    expect(result.current.hasUnsavedChanges()).toBe(true);
    await wait(800);
    expect(file.writes).toHaveLength(1);
    expect(result.current.hasUnsavedChanges()).toBe(false);
  });

  it('reports unsaved changes when the file cannot be written', async () => {
    const opened = doc(['a']);
    const file = fakeFile(opened);
    file.saveToFile = async () => {
      throw new FilePermissionError();
    };
    const { result, rerender } = render(opened, file);
    rerender({ data: doc(['a', 'b']) });
    await wait(800);
    expect(result.current.autoSaveBlocked).toBe(true);
    expect(result.current.hasUnsavedChanges()).toBe(true);
  });
});
