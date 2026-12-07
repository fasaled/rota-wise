import { describe, it, expect } from 'bun:test';
import { act, renderHook } from '@testing-library/react';
import { useScheduleDocument } from '../hooks/use-schedule-document';
import { parseDateValue, toDateKey } from '../lib/dates';
import type { DoctorFormFieldInput, Schedule, ScheduleEntry, ScheduleFormValues } from '../lib/types';

const d = (key: string) => parseDateValue(key);

const doctor = (id: string, preAssigned: string[] = [], free: string[] = []): DoctorFormFieldInput => ({
  id,
  name: id.toUpperCase(),
  freeDates: free.map(d),
  preAssignedWorkDates: preAssigned.map(d),
  excludedDates: [],
  isExcludedFromAutomaticAssignment: false,
});

const work = (key: string, doctorId: string): ScheduleEntry => ({ date: d(key), doctorId, assignment: 'Work', dayOfWeek: '' });

const form = (doctors: DoctorFormFieldInput[]): Partial<ScheduleFormValues> => ({
  startDate: d('2026-10-01'),
  endDate: d('2026-10-31'),
  doctors,
});

const generated: Schedule = {
  startDate: d('2026-10-01'),
  endDate: d('2026-10-31'),
  entries: [work('2026-10-10', 'a'), work('2026-10-20', 'b'), work('2026-10-25', 'b')],
};

const shiftOn = (schedule: Schedule | null, key: string) =>
  schedule?.entries.filter((e) => toDateKey(e.date) === key && e.assignment !== 'Free').map((e) => `${e.doctorId}:${e.assignment}`);

describe('useScheduleDocument: roster edits and undo', () => {
  it('undoing a calendar edit keeps a pre-assignment typed in the roster afterwards', () => {
    const { result } = renderHook(() => useScheduleDocument());
    act(() => result.current.load({ schedule: generated, formValues: form([doctor('a'), doctor('b'), doctor('c')]), currentMinInterval: 1 }));

    // Calendar edit: the 25th goes to C.
    act(() => result.current.commitSchedule({ ...generated, entries: [...generated.entries.filter((e) => toDateKey(e.date) !== '2026-10-25'), work('2026-10-25', 'c')] }));
    // Roster edit: C is pre-assigned on the 20th; the calendar follows at once.
    act(() => result.current.setFormValues(form([doctor('a'), doctor('b'), doctor('c', ['2026-10-20'])])));
    expect(shiftOn(result.current.schedule, '2026-10-20')).toEqual(['c:Pre-assigned']);

    act(() => {
      result.current.undo();
    });
    expect(shiftOn(result.current.schedule, '2026-10-25')).toEqual(['b:Work']);
    expect(shiftOn(result.current.schedule, '2026-10-20')).toEqual(['c:Pre-assigned']);

    act(() => {
      result.current.redo();
    });
    expect(shiftOn(result.current.schedule, '2026-10-25')).toEqual(['c:Work']);
    expect(shiftOn(result.current.schedule, '2026-10-20')).toEqual(['c:Pre-assigned']);
  });

  it('tells the caller when a roster pre-assignment is blocked or takes a day from someone', () => {
    const calls: unknown[] = [];
    const { result } = renderHook(() => useScheduleDocument({ onRosterSync: (r) => calls.push(r) }));
    act(() => result.current.load({ schedule: generated, formValues: form([doctor('a'), doctor('b')]), currentMinInterval: 1 }));

    // A on the 11th: next to their shift on the 10th.
    act(() => result.current.setFormValues(form([doctor('a', ['2026-10-11']), doctor('b')])));
    // A on the 20th: takes it from B.
    act(() => result.current.setFormValues(form([doctor('a', ['2026-10-11', '2026-10-20']), doctor('b')])));

    expect(calls).toHaveLength(2);
    expect(shiftOn(result.current.schedule, '2026-10-11')).toEqual([]);
    expect(shiftOn(result.current.schedule, '2026-10-20')).toEqual(['a:Pre-assigned']);
  });

  it('does not offer Undo for a step a roster edit already reverted', () => {
    const { result } = renderHook(() => useScheduleDocument());
    act(() => result.current.load({ schedule: generated, formValues: form([doctor('a'), doctor('b')]), currentMinInterval: 1 }));

    // B free on the 13th, marked on the calendar (schedule and roster at once)...
    const free: ScheduleEntry = { date: d('2026-10-13'), doctorId: 'b', assignment: 'Free', dayOfWeek: '' };
    act(() => result.current.commitWithForm({ ...generated, entries: [...generated.entries, free] }, form([doctor('a'), doctor('b', [], ['2026-10-13'])])));
    expect(result.current.canUndo).toBe(true);
    // ...and taken back on the Roster tab.
    act(() => result.current.setFormValues(form([doctor('a'), doctor('b')])));

    expect(result.current.canUndo).toBe(false);
  });
});
