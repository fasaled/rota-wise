import { differenceInCalendarDays, format, isSameDay, startOfMonth, endOfMonth } from 'date-fns';
import type { DoctorFormFieldInput, DoctorProfile, Schedule, ScheduleEntry } from './types';
import { deduplicateEntries } from './utils';
import { parseDateValue, toDateKey } from './dates';

function isWorkLike(assignment: ScheduleEntry['assignment']): boolean {
  return assignment === 'Work' || assignment === 'Pre-assigned';
}

export function toDoctorProfile(doc: Partial<DoctorFormFieldInput> & { id: string }): DoctorProfile {
  return {
    id: doc.id,
    name: doc.name ?? '',
    freeDates: doc.freeDates ?? [],
    preAssignedWorkDates: doc.preAssignedWorkDates ?? [],
    excludedDates: doc.excludedDates ?? [],
    isExcludedFromAutomaticAssignment: doc.isExcludedFromAutomaticAssignment ?? false,
    unitId: doc.unitId || undefined,
    coverAssignments: doc.coverAssignments ?? [],
  };
}

export function applyArbitraryScheduleEntry(schedule: Schedule, updatedEntry: ScheduleEntry): Schedule {
  const newEntries = schedule.entries.filter((e) => {
    if (isSameDay(e.date, updatedEntry.date)) {
      if (
        e.doctorId === updatedEntry.doctorId &&
        isWorkLike(e.assignment) &&
        isWorkLike(updatedEntry.assignment)
      ) {
        return false;
      }
      if (
        isWorkLike(updatedEntry.assignment) &&
        isWorkLike(e.assignment) &&
        e.doctorId !== updatedEntry.doctorId
      ) {
        return false;
      }
      if (isWorkLike(updatedEntry.assignment) && e.doctorId === 'system' && e.assignment === 'Off') {
        return false;
      }
    }
    return true;
  });

  newEntries.push(updatedEntry);
  return { ...schedule, entries: deduplicateEntries(newEntries) };
}

export function applySwapScheduleEntries(
  schedule: Schedule,
  entry1: ScheduleEntry,
  entry2: ScheduleEntry,
  oldDate1?: Date,
  oldDate2?: Date,
): Schedule {
  const newEntries = schedule.entries.filter((e) => {
    if (
      oldDate1 &&
      isSameDay(e.date, oldDate1) &&
      e.doctorId === entry1.doctorId &&
      isWorkLike(e.assignment) &&
      isWorkLike(entry1.assignment)
    ) {
      return false;
    }

    if (
      oldDate2 &&
      isSameDay(e.date, oldDate2) &&
      e.doctorId === entry2.doctorId &&
      isWorkLike(e.assignment) &&
      isWorkLike(entry2.assignment)
    ) {
      return false;
    }

    if (
      !oldDate1 &&
      isSameDay(e.date, entry1.date) &&
      e.doctorId === entry1.doctorId &&
      isWorkLike(e.assignment) &&
      isWorkLike(entry1.assignment)
    ) {
      return false;
    }

    if (
      !oldDate2 &&
      isSameDay(e.date, entry2.date) &&
      e.doctorId === entry2.doctorId &&
      isWorkLike(e.assignment) &&
      isWorkLike(entry2.assignment)
    ) {
      return false;
    }

    return true;
  });

  newEntries.push(entry1, entry2);
  return { ...schedule, entries: deduplicateEntries(newEntries) };
}

export function applyUpdateScheduleEntry(
  schedule: Schedule,
  updatedEntry: ScheduleEntry,
  oldDate?: Date,
): Schedule {
  let newEntries: ScheduleEntry[];

  if (updatedEntry.assignment === 'Off') {
    newEntries = schedule.entries.filter((e) => {
      if (isSameDay(e.date, updatedEntry.date)) {
        return e.assignment === 'Free';
      }
      return true;
    });
    if (
      !newEntries.some(
        (e) => isSameDay(e.date, updatedEntry.date) && e.doctorId === 'system' && e.assignment === 'Off',
      )
    ) {
      newEntries.push(updatedEntry);
    }
  } else {
    newEntries = schedule.entries.filter((e) => {
      if (
        oldDate &&
        isSameDay(e.date, oldDate) &&
        e.doctorId === updatedEntry.doctorId &&
        isWorkLike(e.assignment) &&
        isWorkLike(updatedEntry.assignment)
      ) {
        return false;
      }

      if (isSameDay(e.date, updatedEntry.date)) {
        if (e.doctorId === updatedEntry.doctorId) {
          if (isWorkLike(e.assignment) && isWorkLike(updatedEntry.assignment)) {
            return false;
          }
        }
        if (
          isWorkLike(updatedEntry.assignment) &&
          isWorkLike(e.assignment) &&
          e.doctorId !== updatedEntry.doctorId
        ) {
          return false;
        }
        if (isWorkLike(updatedEntry.assignment) && e.doctorId === 'system' && e.assignment === 'Off') {
          return false;
        }
      }
      return true;
    });
    newEntries.push(updatedEntry);
  }

  newEntries.sort((a, b) => {
    const diff = a.date.getTime() - b.date.getTime();
    return diff !== 0 ? diff : a.doctorId.localeCompare(b.doctorId);
  });

  return { ...schedule, entries: deduplicateEntries(newEntries) };
}

export function applyToggleMonthFixed(schedule: Schedule, month: Date, isFixed: boolean): Schedule {
  const monthStart = startOfMonth(month);
  const monthEnd = endOfMonth(month);
  const updatedEntries = schedule.entries.map((entry) => {
    const d = new Date(entry.date);
    if (d >= monthStart && d <= monthEnd && isWorkLike(entry.assignment)) {
      return { ...entry, isFixed };
    }
    return entry;
  });
  return { ...schedule, entries: updatedEntries };
}

export function applyToggleEntryFixed(
  schedule: Schedule,
  entry: ScheduleEntry,
  isFixed: boolean,
): Schedule {
  const updatedEntries = schedule.entries.map((e) => {
    if (isSameDay(e.date, entry.date) && e.doctorId === entry.doctorId && e.assignment === entry.assignment) {
      return { ...e, isFixed };
    }
    return e;
  });
  return { ...schedule, entries: updatedEntries };
}

export function applyRemoveWorkEntriesForDate(schedule: Schedule, targetDate: Date): Schedule {
  return {
    ...schedule,
    // A pre-assigned shift can be removed too; the roster keeps the pre-assignment (and warns).
    entries: schedule.entries.filter(
      (e) => !((e.assignment === 'Work' || e.assignment === 'Pre-assigned') && isSameDay(e.date, targetDate)),
    ),
  };
}

export function applyToggleFreeDayOnSchedule(
  schedule: Schedule,
  date: Date,
  doctorId: string,
  adding: boolean,
): Schedule {
  if (adding) {
    return {
      ...schedule,
      entries: [
        ...schedule.entries,
        {
          date,
          doctorId,
          assignment: 'Free' as const,
          dayOfWeek: format(date, 'EEEE'),
        },
      ],
    };
  }
  return {
    ...schedule,
    entries: schedule.entries.filter(
      (e) => !(isSameDay(e.date, date) && e.doctorId === doctorId && e.assignment === 'Free'),
    ),
  };
}

type RosterDoctor = Partial<Pick<DoctorFormFieldInput, 'id' | 'freeDates' | 'preAssignedWorkDates'>>;

const dateKeysOf = (dates: unknown): Set<string> =>
  new Set(
    (Array.isArray(dates) ? dates : [])
      .filter((d): d is Date => d instanceof Date && !Number.isNaN(d.getTime()))
      .map(toDateKey),
  );

/** What a roster edit did to the schedule, so the UI can tell the user. */
export interface RosterSyncResult {
  schedule: Schedule;
  /** A pre-assignment added in the roster that took a day from another doctor. */
  replaced: { date: Date; doctorId: string; previousDoctorId: string }[];
  /** A pre-assignment added in the roster that was not applied: two days in a row. */
  blocked: { date: Date; doctorId: string }[];
}

/**
 * Brings the schedule in line with a roster edit, so a change made on the
 * Roster tab shows in the calendar (and the saved file) at once instead of at
 * the next generation.
 *
 * - **Free days** are the roster's: every doctor in `next` gets exactly one
 *   Free entry per free date inside the period.
 * - **Pre-assigned dates** follow what changed between `prev` and `next`:
 *   a date added in the roster becomes that day's shift (keeping the day's
 *   pin) unless the doctor is on call the day before or after — nobody works
 *   two days in a row — and a date removed leaves the doctor on that shift as
 *   plain Work. Dates that did not change are left alone, so a pre-assigned
 *   day changed by hand in the calendar stays as it is.
 *
 * Entries of doctors no longer in the roster are not touched. The schedule in
 * the result is the same object when nothing changes.
 */
export function applyRosterToSchedule(schedule: Schedule, prev: RosterDoctor[], next: RosterDoctor[]): RosterSyncResult {
  const startKey = toDateKey(schedule.startDate);
  const endKey = toDateKey(schedule.endDate);
  const inPeriod = (key: string) => key >= startKey && key <= endKey;
  const rosterDoctors = next.filter((d): d is RosterDoctor & { id: string } => Boolean(d?.id));
  const replaced: RosterSyncResult['replaced'] = [];
  const blocked: RosterSyncResult['blocked'] = [];
  let changed = false;

  // --- Free days: derived from the roster.
  const wantedFree = new Map<string, Set<string>>();
  for (const d of rosterDoctors) {
    wantedFree.set(d.id, new Set([...dateKeysOf(d.freeDates)].filter(inPeriod)));
  }
  const seenFree = new Set<string>();
  let entries = schedule.entries.filter((e) => {
    if (e.assignment !== 'Free' || !wantedFree.has(e.doctorId)) return true;
    const key = toDateKey(e.date);
    const id = `${e.doctorId}|${key}`;
    if (wantedFree.get(e.doctorId)!.has(key) && !seenFree.has(id)) {
      seenFree.add(id);
      return true;
    }
    changed = true;
    return false;
  });
  for (const [doctorId, keys] of wantedFree) {
    for (const key of keys) {
      if (seenFree.has(`${doctorId}|${key}`)) continue;
      const date = parseDateValue(key);
      entries.push({ date, doctorId, assignment: 'Free', dayOfWeek: format(date, 'EEEE') });
      changed = true;
    }
  }

  // --- Pre-assigned dates: apply what the edit added or removed.
  const prevPre = new Map(prev.filter((d) => d?.id).map((d) => [d.id!, dateKeysOf(d.preAssignedWorkDates)]));
  for (const d of rosterDoctors) {
    const before = prevPre.get(d.id) ?? new Set<string>();
    const after = dateKeysOf(d.preAssignedWorkDates);

    for (const key of [...after].sort()) {
      if (before.has(key) || !inPeriod(key)) continue;
      const onDay = entries.filter((e) => isWorkLike(e.assignment) && toDateKey(e.date) === key);
      if (onDay.length === 1 && onDay[0].doctorId === d.id && onDay[0].assignment === 'Pre-assigned') continue;
      const date = parseDateValue(key);
      const consecutive = entries.some(
        (e) =>
          e.doctorId === d.id &&
          isWorkLike(e.assignment) &&
          Math.abs(differenceInCalendarDays(e.date, date)) === 1,
      );
      if (consecutive) {
        blocked.push({ date, doctorId: d.id });
        continue;
      }
      for (const e of onDay) {
        if (e.doctorId !== d.id) replaced.push({ date, doctorId: d.id, previousDoctorId: e.doctorId });
      }
      entries = entries.filter(
        (e) =>
          toDateKey(e.date) !== key ||
          !(isWorkLike(e.assignment) || (e.doctorId === 'system' && e.assignment === 'Off')),
      );
      entries.push({
        date,
        doctorId: d.id,
        assignment: 'Pre-assigned',
        dayOfWeek: format(date, 'EEEE'),
        ...(onDay.some((e) => e.isFixed) ? { isFixed: true } : {}),
      });
      changed = true;
    }

    for (const key of before) {
      if (after.has(key)) continue;
      entries = entries.map((e) => {
        if (e.doctorId !== d.id || e.assignment !== 'Pre-assigned' || toDateKey(e.date) !== key) return e;
        changed = true;
        return { ...e, assignment: 'Work' as const };
      });
    }
  }

  if (!changed) return { schedule, replaced, blocked };
  entries.sort((a, b) => a.date.getTime() - b.date.getTime() || a.doctorId.localeCompare(b.doctorId));
  return { schedule: { ...schedule, entries }, replaced, blocked };
}

/** `applyRosterToSchedule`, schedule only. */
export function syncScheduleWithRoster(schedule: Schedule, prev: RosterDoctor[], next: RosterDoctor[]): Schedule {
  return applyRosterToSchedule(schedule, prev, next).schedule;
}
