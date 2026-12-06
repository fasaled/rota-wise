import { describe, it, expect } from 'bun:test';
import { enUS } from 'date-fns/locale';
import { computeScheduleWarnings } from '../lib/schedule-warnings';
import type { DoctorProfile, Schedule } from '../lib/types';

const t = (key: string, params?: Record<string, any>) => {
  if (!params) return key;
  return `${key}:${JSON.stringify(params)}`;
};

const doctor = (id: string, name: string): DoctorProfile => ({
  id,
  name,
  freeDates: [],
  preAssignedWorkDates: [],
  excludedDates: [],
  isExcludedFromAutomaticAssignment: false,
});

describe('computeScheduleWarnings', () => {
  it('returns empty when there is no schedule', () => {
    expect(computeScheduleWarnings(null, [], [], 1, 'en', enUS, t)).toEqual([]);
  });

  it('warns on uncovered days when a doctor can be assigned', () => {
    const schedule: Schedule = {
      startDate: new Date('2024-01-01T00:00:00'),
      endDate: new Date('2024-01-02T00:00:00'),
      entries: [
        {
          date: new Date('2024-01-01T00:00:00'),
          doctorId: 'doc1',
          assignment: 'Work',
          dayOfWeek: 'Monday',
        },
      ],
    };
    const warnings = computeScheduleWarnings(
      schedule,
      [doctor('doc1', 'Dr. Smith')],
      [],
      1,
      'en',
      enUS,
      t,
    );
    expect(warnings.some((w) => w.startsWith('warnings.uncoveredDay'))).toBe(true);
  });

  it('warns when two pre-assignments land on the same date', () => {
    const date = new Date('2024-01-01T00:00:00');
    const schedule: Schedule = {
      startDate: date,
      endDate: date,
      entries: [
        { date, doctorId: 'doc1', assignment: 'Pre-assigned', dayOfWeek: 'Monday' },
        { date, doctorId: 'doc2', assignment: 'Pre-assigned', dayOfWeek: 'Monday' },
      ],
    };
    const warnings = computeScheduleWarnings(
      schedule,
      [doctor('doc1', 'Dr. A'), doctor('doc2', 'Dr. B')],
      [],
      1,
      'en',
      enUS,
      t,
    );
    expect(warnings.some((w) => w.startsWith('warnings.multiplePreAssignedInput'))).toBe(true);
  });
});

describe('computeScheduleWarnings: rest between shifts', () => {
  const d = (day: string) => new Date(`2024-01-${day}T00:00:00`);
  const shifts = (...days: string[]): Schedule => ({
    startDate: d('01'),
    endDate: d('10'),
    entries: days.map((day) => ({ date: d(day), doctorId: 'doc1', assignment: 'Work' as const, dayOfWeek: '' })),
  });
  const keysFor = (s: Schedule, minInterval: number) =>
    computeScheduleWarnings(s, [doctor('doc1', 'Dr. A')], [], minInterval, 'en', enUS, t).filter(
      (w) => w.startsWith('warnings.consecutiveDays') || w.startsWith('warnings.brokenMinInterval'),
    );

  it('reports two days in a row as such, not as a short interval', () => {
    const w = keysFor(shifts('01', '02'), 2);
    expect(w).toHaveLength(1);
    expect(w[0]).toStartWith('warnings.consecutiveDays');
  });

  it('counts full rest days for the interval', () => {
    // 1st and 3rd: one rest day.
    expect(keysFor(shifts('01', '03'), 2)[0]).toContain('"interval":1,"required":2');
    // 1st and 4th: two rest days, enough for a minimum of 2.
    expect(keysFor(shifts('01', '04'), 2)).toEqual([]);
  });
});

describe('computeScheduleWarnings: roster pre-assignments the calendar does not honour', () => {
  const d = (day: string) => new Date(`2024-01-${day}T00:00:00`);
  const period = { startDate: d('01'), endDate: d('10') };
  const pre = (day: string): DoctorProfile => ({ ...doctor('doc1', 'Dr. A'), preAssignedWorkDates: [d(day)] });
  const run = (entries: Schedule['entries']) =>
    computeScheduleWarnings({ ...period, entries }, [pre('05'), doctor('doc2', 'Dr. B')], [], 1, 'en', enUS, t).filter(
      (w) => w.startsWith('warnings.preAssignment'),
    );
  const shift = (id: string, day: string, isFixed?: boolean) => ({
    date: d(day),
    doctorId: id,
    assignment: 'Work' as const,
    dayOfWeek: '',
    ...(isFixed ? { isFixed } : {}),
  });

  it('says nothing when the pre-assigned doctor has the day', () => {
    expect(run([{ ...shift('doc1', '05'), assignment: 'Pre-assigned' }])).toEqual([]);
  });

  it('explains a pre-assignment given to someone else by hand', () => {
    const w = run([shift('doc2', '05')]);
    expect(w).toHaveLength(1);
    expect(w[0]).toStartWith('warnings.preAssignmentOverridden');
    expect(w[0]).toContain('"other":"Dr. B"');
  });

  it('is silent when that day was pinned on purpose', () => {
    expect(run([shift('doc2', '05', true)])).toEqual([]);
  });

  it('explains a pre-assignment blocked by two days in a row', () => {
    expect(run([shift('doc1', '04'), shift('doc2', '05')])[0]).toStartWith('warnings.preAssignmentBlocked');
  });

  it('explains a pre-assigned day left without a shift', () => {
    expect(run([])[0]).toStartWith('warnings.preAssignmentUncovered');
  });
});
