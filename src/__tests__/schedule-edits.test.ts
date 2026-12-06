import { describe, it, expect } from 'bun:test';
import { parseDateValue, toDateKey } from '../lib/dates';
import { applyRemoveWorkEntriesForDate, applyRosterToSchedule, syncScheduleWithRoster } from '../lib/schedule-edits';
import type { Schedule, ScheduleEntry } from '../lib/types';

const d = (key: string) => parseDateValue(key);

const entry = (key: string, doctorId: string, assignment: ScheduleEntry['assignment'], isFixed?: boolean): ScheduleEntry => ({
  date: d(key),
  doctorId,
  assignment,
  dayOfWeek: '',
  ...(isFixed ? { isFixed } : {}),
});

const schedule = (entries: ScheduleEntry[]): Schedule => ({
  startDate: d('2026-10-01'),
  endDate: d('2026-10-10'),
  entries,
});

const doctor = (id: string, freeDates: string[] = [], preAssignedWorkDates: string[] = []) => ({
  id,
  freeDates: freeDates.map(d),
  preAssignedWorkDates: preAssignedWorkDates.map(d),
});

const onDay = (s: Schedule, key: string) =>
  s.entries.filter((e) => toDateKey(e.date) === key).map((e) => `${e.doctorId}:${e.assignment}${e.isFixed ? ':fixed' : ''}`);

describe('syncScheduleWithRoster', () => {
  it('returns the same schedule when nothing relevant changed', () => {
    const s = schedule([entry('2026-10-01', 'a', 'Work'), entry('2026-10-02', 'b', 'Free')]);
    const roster = [doctor('a'), doctor('b', ['2026-10-02'])];
    expect(syncScheduleWithRoster(s, roster, roster)).toBe(s);
  });

  it('adds and removes free days to match the roster, inside the period only', () => {
    const s = schedule([entry('2026-10-02', 'b', 'Free')]);
    const next = [doctor('b', ['2026-10-03', '2026-11-01'])];
    const out = syncScheduleWithRoster(s, [doctor('b', ['2026-10-02'])], next);
    expect(onDay(out, '2026-10-02')).toEqual([]);
    expect(onDay(out, '2026-10-03')).toEqual(['b:Free']);
    expect(out.entries).toHaveLength(1);
  });

  it('leaves free days of doctors no longer in the roster alone', () => {
    const s = schedule([entry('2026-10-02', 'gone', 'Free')]);
    expect(syncScheduleWithRoster(s, [], [doctor('a')])).toBe(s);
  });

  it('a pre-assigned date added in the roster becomes the shift of that day, keeping the pin', () => {
    const s = schedule([entry('2026-10-04', 'b', 'Work', true)]);
    const out = syncScheduleWithRoster(s, [doctor('a')], [doctor('a', [], ['2026-10-04'])]);
    expect(onDay(out, '2026-10-04')).toEqual(['a:Pre-assigned:fixed']);
  });

  it('a pre-assigned date added on an uncovered day replaces the Off marker', () => {
    const s = schedule([entry('2026-10-04', 'system', 'Off')]);
    const out = syncScheduleWithRoster(s, [doctor('a')], [doctor('a', [], ['2026-10-04'])]);
    expect(onDay(out, '2026-10-04')).toEqual(['a:Pre-assigned']);
  });

  it('a pre-assigned date removed from the roster leaves the doctor on the shift as Work', () => {
    const s = schedule([entry('2026-10-04', 'a', 'Pre-assigned')]);
    const out = syncScheduleWithRoster(s, [doctor('a', [], ['2026-10-04'])], [doctor('a')]);
    expect(onDay(out, '2026-10-04')).toEqual(['a:Work']);
  });

  it('keeps a pre-assigned day changed by hand when other roster fields change', () => {
    // Day 4 is pre-assigned to a in the roster but was given to b in the calendar.
    const s = schedule([entry('2026-10-04', 'b', 'Work')]);
    const prev = [doctor('a', [], ['2026-10-04']), doctor('b')];
    const next = [doctor('a', [], ['2026-10-04']), doctor('b', ['2026-10-08'])];
    const out = syncScheduleWithRoster(s, prev, next);
    expect(onDay(out, '2026-10-04')).toEqual(['b:Work']);
    expect(onDay(out, '2026-10-08')).toEqual(['b:Free']);
  });
});

describe('applyRosterToSchedule: two days in a row', () => {
  it('does not apply a pre-assignment next to a shift of the same doctor, and says so', () => {
    const s = schedule([entry('2026-10-04', 'a', 'Work'), entry('2026-10-05', 'b', 'Work')]);
    const out = applyRosterToSchedule(s, [doctor('a'), doctor('b')], [doctor('a', [], ['2026-10-05']), doctor('b')]);
    expect(out.schedule).toBe(s);
    expect(out.blocked.map((b) => [b.doctorId, toDateKey(b.date)])).toEqual([['a', '2026-10-05']]);
    expect(out.replaced).toEqual([]);
  });

  it('reports the doctor who loses the day', () => {
    const s = schedule([entry('2026-10-05', 'b', 'Work')]);
    const out = applyRosterToSchedule(s, [doctor('a'), doctor('b')], [doctor('a', [], ['2026-10-05']), doctor('b')]);
    expect(onDay(out.schedule, '2026-10-05')).toEqual(['a:Pre-assigned']);
    expect(out.replaced.map((r) => [r.doctorId, r.previousDoctorId])).toEqual([['a', 'b']]);
  });

  it('applies the first of two consecutive pre-assigned dates added at once', () => {
    const s = schedule([]);
    const out = applyRosterToSchedule(s, [doctor('a')], [doctor('a', [], ['2026-10-06', '2026-10-05'])]);
    expect(onDay(out.schedule, '2026-10-05')).toEqual(['a:Pre-assigned']);
    expect(onDay(out.schedule, '2026-10-06')).toEqual([]);
    expect(out.blocked.map((b) => toDateKey(b.date))).toEqual(['2026-10-06']);
  });
});

describe('applyRemoveWorkEntriesForDate', () => {
  it('removes the shift of the day, pre-assigned included, and keeps free days', () => {
    const date = parseDateValue('2026-10-01');
    const schedule: Schedule = {
      startDate: date,
      endDate: parseDateValue('2026-10-31'),
      entries: [
        { date, doctorId: 'a', assignment: 'Pre-assigned', dayOfWeek: '' },
        { date, doctorId: 'b', assignment: 'Free', dayOfWeek: '' },
        { date: parseDateValue('2026-10-02'), doctorId: 'c', assignment: 'Work', dayOfWeek: '' },
      ],
    };
    const after = applyRemoveWorkEntriesForDate(schedule, date).entries.map((e) => `${toDateKey(e.date)}:${e.doctorId}:${e.assignment}`);
    expect(after).toEqual(['2026-10-01:b:Free', '2026-10-02:c:Work']);
  });
});
