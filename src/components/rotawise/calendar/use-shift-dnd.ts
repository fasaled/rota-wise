import { useCallback, useState } from 'react';
import { format, isSameDay } from 'date-fns';
import type { Locale } from 'date-fns';
import { PointerSensor, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from '@dnd-kit/core';
import type { DoctorProfile, Schedule, ScheduleEntry } from '@/lib/types';
import type { TFunction } from '@/lib/i18n';
import { msg, type InfoBarMessage } from '@/hooks/use-info-bar';
import { isDateInArray } from '@/lib/schedule-coverage';
import { isConsecutiveShift } from '@/lib/schedule-eligibility';
import { assignmentFor, isWorkLike } from './chips';

type Notify = (msg: Omit<InfoBarMessage, 'id'>) => void;

interface Options {
  schedule: Schedule;
  doctors: DoctorProfile[];
  /** Dragging is disabled while a doctor filter hides part of the roster. */
  hasDoctorFilter: boolean;
  onUpdateScheduleEntry: (entry: ScheduleEntry, oldDate?: Date) => void;
  onSwapScheduleEntries: (a: ScheduleEntry, b: ScheduleEntry, oldDateA?: Date, oldDateB?: Date) => void;
  onNotify: Notify;
  t: TFunction;
  locale: Locale;
}

/**
 * The shift on its new day. It is `Pre-assigned` only if the roster says so,
 * and `dayIsFixed` sets its pin: in a swap each day keeps its own pin.
 */
const moveTo = (
  entry: ScheduleEntry,
  date: Date,
  doctor: DoctorProfile | undefined,
  dayIsFixed: boolean,
): ScheduleEntry => {
  const { isFixed: _ownPin, ...rest } = entry;
  return {
    ...rest,
    date,
    assignment: assignmentFor(doctor, date),
    // Always English: `dayOfWeek` is data, not UI.
    dayOfWeek: format(date, 'EEEE'),
    ...(dayIsFixed ? { isFixed: true } : {}),
  };
};

/**
 * Drag a shift onto another day to move it, or onto another shift to swap
 * both doctors. Any shift can be moved, pinned and pre-assigned ones too, and
 * the rules are not enforced: manual edits overrule them on purpose, and the
 * warnings panel lists what they break. Pointer only: keyboard users reassign
 * through the doctor picker, which offers the same result.
 */
export function useShiftDragAndDrop({
  schedule,
  doctors,
  hasDoctorFilter,
  onUpdateScheduleEntry,
  onSwapScheduleEntries,
  onNotify,
  t,
  locale,
}: Options) {
  const [draggedEntry, setDraggedEntry] = useState<ScheduleEntry | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));

  const onDragStart = useCallback((event: DragStartEvent) => {
    const entry = event.active.data.current?.entry as ScheduleEntry | undefined;
    setDraggedEntry(entry ?? null);
  }, []);

  const onDragCancel = useCallback(() => setDraggedEntry(null), []);

  const onDragEnd = useCallback(
    (event: DragEndEvent) => {
      setDraggedEntry(null);
      const dragged = event.active.data.current?.entry as ScheduleEntry | undefined;
      const targetDate = event.over?.data.current?.date as Date | undefined;
      if (!dragged || !targetDate || isSameDay(dragged.date, targetDate)) return;

      if (hasDoctorFilter) {
        onNotify({
          severity: 'error',
          title: msg('calendar.toast.filterDisablesDrag.title'),
          description: msg('calendar.toast.filterDisablesDrag.description'),
          autoDismissMs: 5000,
        });
        return;
      }

      const onTarget = schedule.entries.find((e) => isSameDay(e.date, targetDate) && isWorkLike(e.assignment));
      if (onTarget?.doctorId === dragged.doctorId) return;

      const doctorOf = (id: string) => doctors.find((d) => d.id === id);
      const draggedDoctor = doctorOf(dragged.doctorId);
      const targetDoctor = onTarget ? doctorOf(onTarget.doctorId) : undefined;

      /** Shifts of a doctor once this drop is done, apart from the one landing on `date`. */
      const otherShifts = (doctorId: string, date: Date) =>
        schedule.entries
          .filter(
            (e) =>
              e.doctorId === doctorId &&
              isWorkLike(e.assignment) &&
              !isSameDay(e.date, date) &&
              !isSameDay(e.date, dragged.date) &&
              !isSameDay(e.date, targetDate),
          )
          .map((e) => e.date);
      // Two days in a row is the one rule a manual edit can never break.
      const consecutive = isConsecutiveShift(targetDate, otherShifts(dragged.doctorId, targetDate))
        ? { doctor: draggedDoctor, date: targetDate }
        : onTarget && isConsecutiveShift(dragged.date, otherShifts(onTarget.doctorId, dragged.date))
          ? { doctor: targetDoctor, date: dragged.date }
          : null;
      if (consecutive) {
        onNotify({
          severity: 'error',
          title: msg('calendar.toast.consecutiveDays.title'),
          description: msg('calendar.toast.consecutiveDays.description', {
            doctorName: consecutive.doctor?.name ?? t('calendar.removedDoctor'),
            targetDate: format(consecutive.date, 'PPP', { locale }),
          }),
          autoDismissMs: 5000,
        });
        return;
      }

      /** Free or excluded day of the doctor: allowed, but worth a heads-up. */
      const unavailable = (doctor: DoctorProfile | undefined, date: Date) =>
        !!doctor && (isDateInArray(date, doctor.freeDates) || isDateInArray(date, doctor.excludedDates));
      const conflict = unavailable(draggedDoctor, targetDate)
        ? { doctor: draggedDoctor!, date: targetDate }
        : onTarget && unavailable(targetDoctor, dragged.date)
          ? { doctor: targetDoctor!, date: dragged.date }
          : null;

      if (onTarget) {
        onSwapScheduleEntries(
          moveTo(dragged, targetDate, draggedDoctor, Boolean(onTarget.isFixed)),
          moveTo(onTarget, dragged.date, targetDoctor, Boolean(dragged.isFixed)),
          dragged.date,
          targetDate,
        );
      } else {
        // Moved to an empty day: the source day is left empty, so the pin
        // (if any) goes along with the shift to its new day.
        onUpdateScheduleEntry(moveTo(dragged, targetDate, draggedDoctor, Boolean(dragged.isFixed)), dragged.date);
      }

      if (conflict) {
        onNotify({
          severity: 'warning',
          title: msg('calendar.toast.ruleOverridden.title'),
          description: msg('calendar.toast.ruleOverridden.description', {
            doctorName: conflict.doctor.name,
            targetDate: format(conflict.date, 'PPP', { locale }),
          }),
          autoDismissMs: 5000,
        });
      } else if (onTarget) {
        onNotify({
          severity: 'success',
          title: msg('calendar.toast.doctorsSwapped.title'),
          description: msg('calendar.toast.doctorsSwapped.description'),
          autoDismissMs: 3000,
        });
      } else {
        onNotify({
          severity: 'success',
          title: msg('calendar.toast.doctorMoved.title'),
          description: msg('calendar.toast.doctorMoved.description'),
          autoDismissMs: 3000,
        });
      }
    },
    [schedule.entries, doctors, hasDoctorFilter, onUpdateScheduleEntry, onSwapScheduleEntries, onNotify, t, locale],
  );

  return { sensors, draggedEntry, onDragStart, onDragEnd, onDragCancel };
}
