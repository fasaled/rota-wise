import { useCallback, useMemo, useRef, useState } from 'react';
import type { DoctorFormFieldInput, DoctorProfile, Schedule, ScheduleFormValues, Unit } from '@/lib/types';
import { emptyFormValues, normalizeUnit } from '@/lib/schedule-storage';
import { applyRosterToSchedule, toDoctorProfile, type RosterSyncResult } from '@/lib/schedule-edits';
import { useHistory } from '@/hooks/use-history';

export interface DocumentState {
  schedule: Schedule | null;
  /** The roster form. Single source of truth for doctors, units and holidays. */
  formValues: Partial<ScheduleFormValues>;
  /** Min interval the current schedule was generated with. */
  currentMinInterval: number;
}

/** `formValues` is only recorded for actions that change the roster form. */
interface Snapshot {
  schedule: Schedule | null;
  currentMinInterval: number;
  formValues?: Partial<ScheduleFormValues>;
  /**
   * The roster's doctors when the snapshot was taken. Roster edits are not in
   * history, so a restored schedule is brought up to date with the edits made
   * since (free days, pre-assigned dates added or removed).
   */
  roster?: DoctorFormFieldInput[];
}

/** What the user sees of a document, to tell whether two states differ. */
const fingerprint = (d: DocumentState) => JSON.stringify([d.schedule, d.currentMinInterval, d.formValues]);

/**
 * The document a snapshot brings back. The restored schedule may predate
 * roster edits (they are not in history): what changed in the roster since
 * the snapshot was taken is replayed on it.
 */
function restoreSnapshot(snapshot: Snapshot, cur: DocumentState): DocumentState {
  const formValues = snapshot.formValues ?? cur.formValues;
  const now = formValues.doctors ?? [];
  const then = snapshot.formValues?.doctors ?? snapshot.roster ?? now;
  return {
    schedule: snapshot.schedule && applyRosterToSchedule(snapshot.schedule, then, now).schedule,
    currentMinInterval: snapshot.currentMinInterval,
    formValues,
  };
}

/** Some snapshot of the stack (newest first) would change what is on screen. */
function hasEffectiveStep(stack: Snapshot[], cur: DocumentState): boolean {
  const shown = fingerprint(cur);
  for (let i = stack.length - 1; i >= 0; i--) {
    if (fingerprint(restoreSnapshot(stack[i], cur)) !== shown) return true;
  }
  return false;
}

export interface ScheduleDocumentOptions {
  /** Told what a roster edit did to the schedule, so the UI can say it. */
  onRosterSync?: (result: Omit<RosterSyncResult, 'schedule'>, roster: DoctorFormFieldInput[]) => void;
}

const emptyDocument = (): DocumentState => ({
  schedule: null,
  formValues: emptyFormValues(),
  currentMinInterval: 1,
});

/**
 * The open document (schedule + roster form) with undo / redo.
 *
 * Doctors, units and holidays are always derived from `formValues`, so the
 * calendar, the summaries, the warnings and the saved file can never disagree
 * with what the form shows.
 */
export function useScheduleDocument({ onRosterSync }: ScheduleDocumentOptions = {}) {
  const onRosterSyncRef = useRef(onRosterSync);
  onRosterSyncRef.current = onRosterSync;
  const [doc, setDoc] = useState<DocumentState>(emptyDocument);
  // The form is uncontrolled: it is re-mounted (new key) with these values
  // whenever something other than the user typing changes the roster.
  const [formSeed, setFormSeed] = useState(() => ({ key: 0, values: doc.formValues }));
  const docRef = useRef(doc);
  const history = useHistory<Snapshot>();
  const { push: historyPush, undo: historyUndo, redo: historyRedo, clear: historyClear } = history;

  const apply = useCallback((next: DocumentState, reseedForm = false) => {
    docRef.current = next;
    setDoc(next);
    if (reseedForm) setFormSeed((s) => ({ key: s.key + 1, values: next.formValues }));
  }, []);

  /** Replace the whole document (open / restore / new). Clears history. */
  const load = useCallback(
    (next: DocumentState) => {
      historyClear();
      apply(next, true);
    },
    [historyClear, apply],
  );

  const reset = useCallback(() => load(emptyDocument()), [load]);

  /**
   * Live edits typed into the form. Not recorded in history. Free days and
   * pre-assigned dates also live in the schedule, which follows them at once.
   */
  const setFormValues = useCallback(
    (formValues: Partial<ScheduleFormValues>) => {
      const cur = docRef.current;
      if (!cur.schedule) {
        apply({ ...cur, formValues });
        return;
      }
      const { schedule, replaced, blocked } = applyRosterToSchedule(
        cur.schedule,
        cur.formValues.doctors ?? [],
        formValues.doctors ?? [],
      );
      apply({ ...cur, schedule, formValues });
      if (replaced.length > 0 || blocked.length > 0) onRosterSyncRef.current?.({ replaced, blocked }, formValues.doctors ?? []);
    },
    [apply],
  );

  /** Record an undoable change to the schedule. */
  const commitSchedule = useCallback(
    (schedule: Schedule | null, currentMinInterval?: number) => {
      const cur = docRef.current;
      historyPush({
        schedule: cur.schedule,
        currentMinInterval: cur.currentMinInterval,
        roster: cur.formValues.doctors,
      });
      apply({ ...cur, schedule, currentMinInterval: currentMinInterval ?? cur.currentMinInterval });
    },
    [historyPush, apply],
  );

  /** Record an undoable change that also rewrites the roster form. */
  const commitWithForm = useCallback(
    (schedule: Schedule | null, formValues: Partial<ScheduleFormValues>) => {
      const cur = docRef.current;
      historyPush({
        schedule: cur.schedule,
        currentMinInterval: cur.currentMinInterval,
        formValues: cur.formValues,
        roster: cur.formValues.doctors,
      });
      apply({ ...cur, schedule, formValues }, true);
    },
    [historyPush, apply],
  );

  const travel = useCallback(
    (step: typeof historyUndo): boolean => {
      const cur = docRef.current;
      const shown = fingerprint(cur);
      // A step whose effect a later roster edit already undid would change
      // nothing on screen: skip it and take the next one.
      for (;;) {
        const restored = step((target) => ({
          schedule: cur.schedule,
          currentMinInterval: cur.currentMinInterval,
          formValues: target.formValues ? cur.formValues : undefined,
          roster: cur.formValues.doctors,
        }));
        if (!restored) return false;
        const next = restoreSnapshot(restored, cur);
        if (fingerprint(next) === shown) continue;
        apply(next, Boolean(restored.formValues));
        return true;
      }
    },
    [apply],
  );

  const undo = useCallback(() => travel(historyUndo), [travel, historyUndo]);
  const redo = useCallback(() => travel(historyRedo), [travel, historyRedo]);

  // Undo / Redo are offered only if a step would change what is on screen.
  const { peek, version: historyVersion } = history;
  const { canUndo, canRedo } = useMemo(() => {
    void historyVersion;
    const { past, future } = peek();
    return { canUndo: hasEffectiveStep(past, doc), canRedo: hasEffectiveStep(future, doc) };
  }, [peek, historyVersion, doc]);

  const { formValues } = doc;
  const doctors = useMemo<DoctorProfile[]>(
    () => (formValues.doctors ?? []).filter((d) => Boolean(d?.id)).map(toDoctorProfile),
    [formValues.doctors],
  );
  const units = useMemo<Unit[]>(() => (formValues.units ?? []).map(normalizeUnit), [formValues.units]);
  const holidays = useMemo<Date[]>(
    () => (formValues.holidays ?? []).filter((d): d is Date => d instanceof Date),
    [formValues.holidays],
  );

  return {
    ...doc,
    /** Latest state, readable from callbacks without re-creating them. */
    docRef,
    doctors,
    units,
    holidays,
    formSeed,
    load,
    reset,
    setFormValues,
    commitSchedule,
    commitWithForm,
    undo,
    redo,
    canUndo,
    canRedo,
  };
}
