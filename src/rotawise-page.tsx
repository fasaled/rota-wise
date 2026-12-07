import { useState, useEffect, useRef, useCallback, useMemo, lazy, Suspense } from 'react';
import { type UseFormReturn } from 'react-hook-form';
import { format, isSameDay } from 'date-fns';
import { Users, CalendarDays, BarChart2, LayoutGrid } from 'lucide-react';
import type { Schedule, ScheduleFormValues, ScheduleEntry, AppFileData } from '@/lib/types';
import { cn, deduplicateEntries } from '@/lib/utils';
import type { TFunction, LooseTFunction } from '@/lib/i18n';
import { useLanguage } from '@/context/language-context';
import { useFileSystem } from '@/context/file-system-context';
import { useScheduleWorker } from '@/hooks/use-schedule-worker';
import { msg, useInfoBar, type InfoBarMessage } from '@/hooks/use-info-bar';
import { useScheduleDocument, type ScheduleDocumentOptions } from '@/hooks/use-schedule-document';
import { canonicalDocument, useDocumentPersistence } from '@/hooks/use-document-persistence';
import { useUndoShortcuts } from '@/hooks/use-undo-shortcuts';
import { useFileDrop } from '@/hooks/use-file-drop';
import {
  FileOpenElsewhereError,
  RotawiseFileError,
  buildAppFileData,
  deserializeAppFileData,
  makeEmptyAppFileData,
} from '@/lib/schedule-storage';
import { deleteLegacyBrowserData, loadLegacyBrowserCopy } from '@/lib/legacy-browser-copy';
import { computeScheduleWarnings } from '@/lib/schedule-warnings';
import { findNearestWorkNeighbors, violatesMinInterval } from '@/lib/schedule-interval';
import {
  applyRemoveWorkEntriesForDate,
  applySwapScheduleEntries,
  applyToggleEntryFixed,
  applyToggleFreeDayOnSchedule,
  applyToggleMonthFixed,
  applyUpdateScheduleEntry,
} from '@/lib/schedule-edits';
import { InfoBarList } from '@/components/rotawise/info-bar';
import { type ActiveFilter } from '@/components/rotawise/calendar-filter-bar';
import { AppSidebar, type AppTab } from '@/components/rotawise/app-sidebar';
import { CommandBar } from '@/components/rotawise/command-bar';
import { ScheduleWarningsBanner } from '@/components/rotawise/schedule-warnings-banner';
import { ConfirmDialogs } from '@/components/rotawise/confirm-dialogs';
import { FileSystemBanner } from '@/components/rotawise/file-system-banner';
import { StartScreen } from '@/components/rotawise/start-screen';

const DataInputForm = lazy(() => import('@/components/rotawise/data-input-form'));
const ScheduleCalendarView = lazy(() => import('@/components/rotawise/schedule-calendar-view'));
const ScheduleSummaryTable = lazy(() => import('@/components/rotawise/schedule-summary-table'));
const MonthlyWorkloadSummaryTable = lazy(
  () => import('@/components/rotawise/monthly-workload-summary-table'),
);

type Notice = Omit<InfoBarMessage, 'id'>;

function Spinner({ className }: { className?: string }) {
  return (
    <div className={cn('flex justify-center py-16', className)} role="status">
      <div className="animate-spin rounded-full h-8 w-8 border-t-2 border-b-2 border-primary" />
    </div>
  );
}

/** Human-readable reason for a file that could not be opened. */
function fileErrorText(err: unknown, t: TFunction): string {
  if (err instanceof RotawiseFileError) {
    return t(`file.error.${err.code}` as const);
  }
  return t('file.openError');
}

/** Toasts for a manual edit that leaves a doctor with too little rest. */
function minIntervalNotices(
  entries: ScheduleEntry[],
  entry: ScheduleEntry,
  minInterval: number,
  doctorName: string | undefined,
): Notice[] {
  if (!doctorName || (entry.assignment !== 'Work' && entry.assignment !== 'Pre-assigned')) return [];
  const { before, after } = findNearestWorkNeighbors(entries, entry.doctorId, entry.date);
  const broken =
    (before && violatesMinInterval(before.date, entry.date, minInterval)) ||
    (after && violatesMinInterval(entry.date, after.date, minInterval));
  if (!broken) return [];
  return [
    {
      severity: 'warning',
      title: msg('page.toast.minIntervalWarning.title'),
      description: msg('page.toast.minIntervalWarning.description', { doctorName, interval: minInterval }),
      autoDismissMs: 5000,
    },
  ];
}

export default function RotawisePage() {
  const { t, currentDateFnsLocale, language } = useLanguage();
  const {
    fileHandle,
    fileName,
    isFileSystemAccessSupported,
    openFile,
    openDroppedFile,
    createFile,
    saveAsFile,
    saveToFile,
    requestWritePermission,
  } = useFileSystem();
  const { messages, addMessage, dismissMessage } = useInfoBar();

  // Say what a pre-assignment typed on the Roster tab did to the calendar.
  const handleRosterSync = useCallback(
    (
      { replaced, blocked }: Parameters<NonNullable<ScheduleDocumentOptions['onRosterSync']>>[0],
      roster: Parameters<NonNullable<ScheduleDocumentOptions['onRosterSync']>>[1],
    ) => {
      const name = (id: string) => roster.find((d) => d.id === id)?.name || t('calendar.removedDoctor');
      const day = (date: Date) => format(date, 'PPP', { locale: currentDateFnsLocale });
      for (const b of blocked) {
        addMessage({
          severity: 'warning',
          title: msg('page.toast.preAssignmentBlocked.title'),
          description: msg('page.toast.preAssignmentBlocked.description', { doctor: name(b.doctorId), date: day(b.date) }),
          autoDismissMs: 8000,
        });
      }
      for (const r of replaced) {
        addMessage({
          severity: 'info',
          title: msg('page.toast.preAssignmentApplied.title'),
          description: msg('page.toast.preAssignmentApplied.description', {
            doctor: name(r.doctorId),
            previous: name(r.previousDoctorId),
            date: day(r.date),
          }),
          autoDismissMs: 6000,
        });
      }
    },
    [addMessage, t, currentDateFnsLocale],
  );
  const { generate } = useScheduleWorker();
  const {
    schedule,
    formValues,
    currentMinInterval,
    doctors,
    units,
    holidays,
    formSeed,
    docRef,
    load,
    reset,
    setFormValues,
    commitSchedule,
    commitWithForm,
    undo,
    redo,
    canUndo,
    canRedo,
  } = useScheduleDocument({ onRosterSync: handleRosterSync });

  // A document is open in this tab (until then, the start screen).
  const [docOpen, setDocOpen] = useState(false);
  // Without a bound file (browsers without file access): the document as last
  // opened or downloaded, to know whether there is anything to lose.
  const [savedJson, setSavedJson] = useState<string | null>(null);
  // Roster an earlier version kept in this browser, offered for recovery.
  const [legacyCopy, setLegacyCopy] = useState<AppFileData | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isExportingWord, setIsExportingWord] = useState(false);
  const [activeTab, setActiveTab] = useState<AppTab>('config');
  const [warningsCollapsed, setWarningsCollapsed] = useState(true);
  const [calendarFilters, setCalendarFilters] = useState<ActiveFilter[]>([]);
  const [showNewScheduleDialog, setShowNewScheduleDialog] = useState(false);
  const [showOpenReplaceDialog, setShowOpenReplaceDialog] = useState(false);
  const [showClearDoctorDetailsDialog, setShowClearDoctorDetailsDialog] = useState(false);
  const [showRegenerateDialog, setShowRegenerateDialog] = useState(false);

  const formRef = useRef<UseFormReturn<ScheduleFormValues> | null>(null);
  /** File dropped on the window while waiting for the "replace?" confirmation. */
  const pendingDropRef = useRef<{ file: File; handle: Promise<FileSystemHandle | null> | null } | null>(null);

  // ---------------------------------------------------------------- derived

  const scheduleWarnings = useMemo(
    () =>
      computeScheduleWarnings(
        schedule,
        doctors,
        units,
        currentMinInterval,
        language,
        currentDateFnsLocale,
        t as LooseTFunction,
        holidays,
      ),
    [schedule, doctors, units, currentMinInterval, language, currentDateFnsLocale, t, holidays],
  );

  const fileData = useMemo<AppFileData>(
    () => buildAppFileData({ schedule, formValues, currentMinInterval }),
    [schedule, formValues, currentMinInterval],
  );

  // ------------------------------------------------------------ persistence

  const onFilePersistError = useCallback(
    (err: unknown) => {
      console.error('[Page] Auto-save failed:', err);
      addMessage({ severity: 'error', title: msg('file.saveError'), autoDismissMs: 5000 });
    },
    [addMessage],
  );

  const persistence = useDocumentPersistence({
    data: fileData,
    enabled: docOpen,
    fileHandle,
    saveToFile,
    requestWritePermission,
    onFileError: onFilePersistError,
  });

  const hydrateFromFileData = useCallback(
    (data: AppFileData) => {
      const next = deserializeAppFileData(data);
      load(next);
      setCalendarFilters([]);
      setActiveTab(next.schedule ? 'calendar' : 'config');
    },
    [load],
  );

  // Earlier versions kept the roster in this browser: offer it once.
  useEffect(() => {
    let cancelled = false;
    void loadLegacyBrowserCopy().then((copy) => {
      if (!cancelled) setLegacyCopy(copy);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // ------------------------------------------------------------- file menu

  /** No file to write to (browsers that can only download): edits since the last download. */
  const hasUndownloadedWork = docOpen && !fileHandle && savedJson !== canonicalDocument(fileData);

  /**
   * Replacing the document (open, new) would lose edits. With a bound file,
   * pending edits are written before the switch, so only a file that cannot
   * be written to loses them.
   */
  const hasUnsavedWork = useCallback(
    () => (fileHandle ? persistence.autoSaveBlocked : hasUndownloadedWork),
    [fileHandle, persistence.autoSaveBlocked, hasUndownloadedWork],
  );

  // Warn before the tab closes with edits that are not in a file yet.
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!(fileHandle ? persistence.hasUnsavedChanges() : hasUndownloadedWork)) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [fileHandle, persistence, hasUndownloadedWork]);

  /** Show `data`, which `handle` (if any) holds as it is. */
  const showDocument = useCallback(
    (data: AppFileData, handle: FileSystemFileHandle | null) => {
      if (handle) persistence.markFileContent(handle, data);
      hydrateFromFileData(data);
      setSavedJson(canonicalDocument(data));
      setDocOpen(true);
    },
    [hydrateFromFileData, persistence],
  );

  const fileErrorToast = useCallback(
    (err: unknown) =>
      addMessage({
        severity: 'error',
        title: err instanceof FileOpenElsewhereError ? msg('file.error.openElsewhere') : fileErrorText(err, t),
        autoDismissMs: 8000,
      }),
    [addMessage, t],
  );

  const performOpenFile = useCallback(async () => {
    // Flush pending edits to the current file, then keep quiet until the new
    // document is in place: the binding changes before the data does.
    persistence.suspend();
    try {
      const result = await openFile();
      if (!result) return;
      showDocument(result.data, result.handle);
      addMessage({ severity: 'success', title: msg('file.opened'), autoDismissMs: 3000 });
    } catch (err) {
      fileErrorToast(err);
    } finally {
      persistence.resume();
    }
  }, [persistence, openFile, showDocument, addMessage, fileErrorToast]);

  const performOpenDroppedFile = useCallback(
    async (file: File, handle: Promise<FileSystemHandle | null> | null) => {
      persistence.suspend();
      try {
        const result = await openDroppedFile(file, handle);
        showDocument(result.data, result.handle);
        addMessage({ severity: 'success', title: msg('file.opened'), autoDismissMs: 3000 });
      } catch (err) {
        fileErrorToast(err);
      } finally {
        persistence.resume();
      }
    },
    [persistence, openDroppedFile, showDocument, addMessage, fileErrorToast],
  );

  const handleOpenFileRequest = useCallback(() => {
    pendingDropRef.current = null;
    if (hasUnsavedWork()) setShowOpenReplaceDialog(true);
    else void performOpenFile();
  }, [hasUnsavedWork, performOpenFile]);

  useFileDrop((file, handle) => {
    if (isLoading) return;
    if (hasUnsavedWork()) {
      pendingDropRef.current = { file, handle };
      setShowOpenReplaceDialog(true);
    } else {
      void performOpenDroppedFile(file, handle);
    }
  });

  /** A new, empty document in a new file (asked for first). */
  const startNewSchedule = useCallback(async () => {
    const empty = makeEmptyAppFileData();
    persistence.suspend();
    try {
      const created = await createFile(empty);
      if (!created) return;
      persistence.cancelPending();
      if (created.handle) persistence.markFileContent(created.handle, empty);
      reset();
      setActiveTab('config');
      setCalendarFilters([]);
      setSavedJson(canonicalDocument(empty));
      setDocOpen(true);
    } catch (err) {
      fileErrorToast(err);
    } finally {
      persistence.resume();
    }
  }, [persistence, createFile, reset, fileErrorToast]);

  const handleNewScheduleRequest = useCallback(() => {
    if (hasUnsavedWork()) setShowNewScheduleDialog(true);
    else void startNewSchedule();
  }, [hasUnsavedWork, startNewSchedule]);

  const handleSaveToFile = useCallback(async () => {
    try {
      const result = await saveAsFile(fileData);
      if (!result) return;
      if (result.handle) persistence.markFileContent(result.handle, fileData);
      if (result.downloaded) setSavedJson(canonicalDocument(fileData));
      addMessage({
        severity: 'success',
        title: result.downloaded ? msg('file.downloaded') : msg('file.savedSuccessfully'),
        autoDismissMs: 3000,
      });
    } catch (err) {
      if (err instanceof FileOpenElsewhereError) fileErrorToast(err);
      else addMessage({ severity: 'error', title: msg('file.createError'), autoDismissMs: 5000 });
    }
  }, [saveAsFile, fileData, addMessage, fileErrorToast, persistence]);

  const handleReactivateAutoSave = useCallback(async () => {
    if (await persistence.reactivate()) {
      addMessage({ severity: 'success', title: msg('file.autoSaveResumed'), autoDismissMs: 3000 });
    }
  }, [persistence, addMessage]);

  // The roster an earlier version left in this browser: put it in a file, or drop it.
  const handleRecoverLegacy = useCallback(async () => {
    if (!legacyCopy) return;
    try {
      const created = await createFile(legacyCopy);
      if (!created) return;
      showDocument(legacyCopy, created.handle);
      if (!created.handle) {
        // No file access in this browser: hand it over as a download.
        const saved = await saveAsFile(legacyCopy);
        if (saved?.downloaded) setSavedJson(canonicalDocument(legacyCopy));
      }
      await deleteLegacyBrowserData();
      setLegacyCopy(null);
      addMessage({ severity: 'success', title: msg('start.legacy.recovered'), autoDismissMs: 4000 });
    } catch (err) {
      fileErrorToast(err);
    }
  }, [legacyCopy, createFile, showDocument, saveAsFile, addMessage, fileErrorToast]);

  const handleDiscardLegacy = useCallback(async () => {
    await deleteLegacyBrowserData();
    setLegacyCopy(null);
  }, []);

  // -------------------------------------------------------------- generate

  const handleSubmitForm = async (data: ScheduleFormValues, keepFixed = true) => {
    if (isLoading) return;
    setIsLoading(true);
    const fixedEntries = keepFixed ? (docRef.current.schedule?.entries.filter((e) => e.isFixed) ?? []) : [];
    const result = await generate(data, fixedEntries);
    setIsLoading(false);

    if (result.error || !result.schedule) {
      // The previous schedule, if any, is left untouched.
      addMessage({
        severity: 'error',
        title: msg('page.toast.errorGenerating.title'),
        description: result.error,
        autoDismissMs: 6000,
      });
      return;
    }

    const generated: Schedule = {
      ...result.schedule,
      entries: deduplicateEntries(result.schedule.entries.map((e) => ({ ...e, date: new Date(e.date) }))),
    };
    commitSchedule(generated, data.minIntervalBetweenWorkDays ?? 1);
    setActiveTab('calendar');
    addMessage({
      severity: 'success',
      title: msg('page.toast.scheduleGenerated.title'),
      description: msg('page.toast.scheduleGenerated.description'),
      autoDismissMs: 3000,
    });
  };

  const validationToastRef = useRef<string | null>(null);

  // The roster form is lazy-loaded: a click on Generar that comes before it is
  // ready waits for it instead of being lost.
  const pendingGenerateRef = useRef<boolean | null>(null);
  const runGenerateRef = useRef<(keepFixed: boolean) => void>(() => {});
  const setFormRef = useCallback((form: UseFormReturn<ScheduleFormValues> | null) => {
    formRef.current = form;
    if (form && pendingGenerateRef.current !== null) {
      const keepFixed = pendingGenerateRef.current;
      pendingGenerateRef.current = null;
      window.setTimeout(() => runGenerateRef.current(keepFixed), 0);
    }
  }, []);

  const runGenerate = (keepFixed: boolean) => {
    if (!formRef.current) {
      pendingGenerateRef.current = keepFixed;
      return;
    }
    if (validationToastRef.current) dismissMessage(validationToastRef.current);
    validationToastRef.current = null;
    void formRef.current.handleSubmit(
      (data) => handleSubmitForm({ ...data, numberOfDoctors: data.doctors.length }, keepFixed),
      () => {
        // The errors are shown next to each field in the roster form.
        setActiveTab('config');
        validationToastRef.current = addMessage({
          severity: 'error',
          title: msg('validation.fixErrors'),
          autoDismissMs: 5000,
        });
        // Bring the first offending field into view once the form tab is shown.
        window.setTimeout(() => {
          const target = document.querySelector<HTMLElement>(
            '.app-main [aria-invalid="true"], .app-main [role="alert"]',
          );
          target?.scrollIntoView({ block: 'center', behavior: 'smooth' });
          if (target?.matches('[aria-invalid="true"]')) target.focus({ preventScroll: true });
        }, 50);
      },
    )();
  };

  runGenerateRef.current = runGenerate;

  const handleGenerateClick = () => {
    if (schedule?.entries.some((e) => e.isFixed)) setShowRegenerateDialog(true);
    else runGenerate(true);
  };

  // ------------------------------------------------------- schedule editing

  const doctorName = useCallback((id: string) => doctors.find((d) => d.id === id)?.name, [doctors]);

  const handleSwapScheduleEntries = useCallback(
    (entry1: ScheduleEntry, entry2: ScheduleEntry, oldDate1?: Date, oldDate2?: Date) => {
      const current = docRef.current.schedule;
      if (!current) return;
      const updated = applySwapScheduleEntries(current, entry1, entry2, oldDate1, oldDate2);
      const minInterval = current.minIntervalBetweenWorkDays ?? docRef.current.currentMinInterval;
      commitSchedule(updated);
      [entry1, entry2]
        .flatMap((e) => minIntervalNotices(updated.entries, e, minInterval, doctorName(e.doctorId)))
        .forEach(addMessage);
    },
    [docRef, commitSchedule, doctorName, addMessage],
  );

  const handleUpdateScheduleEntry = useCallback(
    (updatedEntry: ScheduleEntry, oldDate?: Date) => {
      const current = docRef.current.schedule;
      if (!current) return;
      const updated = applyUpdateScheduleEntry(current, updatedEntry, oldDate);
      const minInterval = current.minIntervalBetweenWorkDays ?? docRef.current.currentMinInterval;
      const doctor = doctors.find((d) => d.id === updatedEntry.doctorId);
      const notices = minIntervalNotices(updated.entries, updatedEntry, minInterval, doctor?.name);

      if (doctor && updatedEntry.assignment === 'Work') {
        if (doctor.freeDates.some((d) => isSameDay(d, updatedEntry.date))) {
          notices.push({
            severity: 'error',
            title: msg('page.toast.scheduleWarning.title'),
            description: msg('page.toast.scheduleWarning.description', { doctorName: doctor.name }),
            autoDismissMs: 5000,
          });
        }
        if (doctor.excludedDates.some((d) => isSameDay(d, updatedEntry.date))) {
          notices.push({
            severity: 'warning',
            title: msg('page.toast.scheduleWarning.title'),
            description: msg('page.toast.excludedDayWarning.description', { doctorName: doctor.name }),
            autoDismissMs: 5000,
          });
        }
      }

      commitSchedule(updated);
      notices.forEach(addMessage);
    },
    [docRef, commitSchedule, doctors, addMessage],
  );

  const handleToggleMonthFixed = useCallback(
    (month: Date, isFixed: boolean) => {
      const current = docRef.current.schedule;
      if (!current) return;
      commitSchedule(applyToggleMonthFixed(current, month, isFixed));
      const monthLabel = format(month, 'LLLL yyyy', { locale: currentDateFnsLocale });
      addMessage({
        severity: 'success',
        title: isFixed ? t('page.toast.monthFixed.title') : t('page.toast.monthUnfixed.title'),
        description: isFixed
          ? t('page.toast.monthFixed.description', { month: monthLabel })
          : t('page.toast.monthUnfixed.description', { month: monthLabel }),
        autoDismissMs: 3000,
      });
    },
    [docRef, commitSchedule, addMessage, t, currentDateFnsLocale],
  );

  const handleToggleEntryFixed = useCallback(
    (entry: ScheduleEntry, isFixed: boolean) => {
      const current = docRef.current.schedule;
      if (current) commitSchedule(applyToggleEntryFixed(current, entry, isFixed));
    },
    [docRef, commitSchedule],
  );

  const handleRemoveWorkEntriesForDate = useCallback(
    (targetDate: Date) => {
      const current = docRef.current.schedule;
      if (current) commitSchedule(applyRemoveWorkEntriesForDate(current, targetDate));
    },
    [docRef, commitSchedule],
  );

  const handleToggleFreeDay = useCallback(
    (date: Date, doctorId: string) => {
      const { schedule: current, formValues: form } = docRef.current;
      if (!current || !form.doctors?.some((d) => d.id === doctorId)) return;

      const isFree = current.entries.some(
        (e) => e.doctorId === doctorId && e.assignment === 'Free' && isSameDay(e.date, date),
      );
      const nextForm: Partial<ScheduleFormValues> = {
        ...form,
        doctors: form.doctors.map((d) =>
          d.id === doctorId
            ? {
                ...d,
                freeDates: isFree
                  ? (d.freeDates ?? []).filter((fd) => !isSameDay(fd, date))
                  : [...(d.freeDates ?? []), date],
              }
            : d,
        ),
      };
      commitWithForm(applyToggleFreeDayOnSchedule(current, date, doctorId, !isFree), nextForm);
    },
    [docRef, commitWithForm],
  );

  const handleClearDoctorDetails = () => {
    const { schedule: current, formValues: form } = docRef.current;
    commitWithForm(current, { ...form, numberOfDoctors: 0, doctors: [] });
    addMessage({
      severity: 'success',
      title: msg('page.toast.clearedDoctorItems.title'),
      description: msg('page.toast.clearedDoctorItems.description'),
      autoDismissMs: 3000,
    });
    setShowClearDoctorDetailsDialog(false);
  };

  // ------------------------------------------------------------ undo / redo

  const isBusy = isLoading || isExportingWord;

  const handleUndo = useCallback(() => {
    if (isBusy || !undo()) return;
    addMessage({ severity: 'info', title: msg('page.toast.undone'), autoDismissMs: 2000 });
  }, [isBusy, undo, addMessage]);

  const handleRedo = useCallback(() => {
    if (isBusy || !redo()) return;
    addMessage({ severity: 'info', title: msg('page.toast.redone'), autoDismissMs: 2000 });
  }, [isBusy, redo, addMessage]);

  useUndoShortcuts(handleUndo, handleRedo, docOpen);

  // ----------------------------------------------------------------- export

  const handleExportWord = async () => {
    if (!schedule || !doctors.length) {
      addMessage({
        severity: 'error',
        title: msg('page.toast.noScheduleToExport.title'),
        description: msg('page.toast.noScheduleToExport.description'),
        autoDismissMs: 4000,
      });
      return;
    }
    setIsExportingWord(true);
    try {
      const { exportWord } = await import('@/lib/export-word');
      await exportWord({
        schedule,
        doctorsProfiles: doctors,
        holidays,
        fileName,
        locale: currentDateFnsLocale,
        defaultTitle: t('export.defaultTitle'),
      });
    } catch (err) {
      addMessage({
        severity: 'error',
        title: msg('page.toast.errorSavingWord.title'),
        description: (err as Error).message,
        autoDismissMs: 5000,
      });
    } finally {
      setIsExportingWord(false);
    }
  };

  // ----------------------------------------------------------------- render

  const hasScheduleEntries = !!schedule && schedule.entries.length > 0;
  const hasDoctors = doctors.some((d) => d.name.trim());
  // A schedule tab can be left selected after an undo removes the schedule.
  const visibleTab: AppTab = !schedule && activeTab !== 'config' ? 'config' : activeTab;

  const navItems = [
    { id: 'config' as const, icon: Users, labelKey: 'nav.config' as const, disabled: !docOpen },
    { id: 'calendar' as const, icon: CalendarDays, labelKey: 'nav.calendar' as const, disabled: !schedule },
    { id: 'weekly' as const, icon: BarChart2, labelKey: 'nav.weeklySummary' as const, disabled: !hasScheduleEntries },
    { id: 'monthly' as const, icon: LayoutGrid, labelKey: 'nav.monthlySummary' as const, disabled: !hasScheduleEntries },
  ];

  return (
    <>
      <div className="app-shell">
        <AppSidebar navItems={navItems} activeTab={visibleTab} onTabChange={setActiveTab} />

        <div className="app-body">
          <CommandBar
            fileName={fileName}
            canAutoSave={isFileSystemAccessSupported}
            hasDocument={docOpen}
            unsaved={docOpen && !fileHandle && savedJson !== canonicalDocument(fileData)}
            autoSaveBlocked={persistence.autoSaveBlocked}
            canGenerate={docOpen && hasDoctors}
            canUndo={canUndo}
            canRedo={canRedo}
            hasSchedule={!!schedule}
            hasDoctors={(formValues.doctors?.length ?? 0) > 0}
            isBusy={isBusy}
            isLoading={isLoading}
            isExportingWord={isExportingWord}
            onGenerate={handleGenerateClick}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onExportWord={handleExportWord}
            onClearDoctors={() => setShowClearDoctorDetailsDialog(true)}
            onNewSchedule={handleNewScheduleRequest}
            onOpenFile={handleOpenFileRequest}
            onSaveToFile={() => void handleSaveToFile()}
            onReactivateAutoSave={() => void handleReactivateAutoSave()}
          />

          {!isFileSystemAccessSupported && <FileSystemBanner />}

          {scheduleWarnings.length > 0 && visibleTab !== 'config' && (
            <ScheduleWarningsBanner
              warnings={scheduleWarnings}
              collapsed={warningsCollapsed}
              onToggleCollapsed={() => setWarningsCollapsed((c) => !c)}
            />
          )}

          <main className="app-main">
            <h1 className="sr-only">{t('meta.title')}</h1>
            {!docOpen && (
              <StartScreen
                canAutoSave={isFileSystemAccessSupported}
                hasLegacyCopy={Boolean(legacyCopy)}
                onNew={() => void startNewSchedule()}
                onOpen={() => void performOpenFile()}
                onRecoverLegacy={() => void handleRecoverLegacy()}
                onDiscardLegacy={() => void handleDiscardLegacy()}
              />
            )}
            {/* The roster form stays mounted so its state survives tab changes. */}
            <div
              className={cn('p-4 md:p-6 w-full max-w-5xl mx-auto', (visibleTab !== 'config' || !docOpen) && 'hidden')}
            >
              <Suspense fallback={<Spinner />}>
                <DataInputForm
                  key={formSeed.key}
                  ref={setFormRef}
                  initialValues={formSeed.values}
                  onValuesChange={setFormValues}
                />
              </Suspense>
            </div>

            {visibleTab === 'calendar' && schedule && (
              <div className="p-2 sm:p-4 md:p-6">
                <Suspense fallback={<Spinner />}>
                  <ScheduleCalendarView
                    schedule={schedule}
                    doctors={doctors}
                    units={units}
                    holidays={holidays}
                    minIntervalBetweenWorkDays={schedule.minIntervalBetweenWorkDays ?? currentMinInterval}
                    onUpdateScheduleEntry={handleUpdateScheduleEntry}
                    onSwapScheduleEntries={handleSwapScheduleEntries}
                    onToggleMonthFixed={handleToggleMonthFixed}
                    onToggleEntryFixed={handleToggleEntryFixed}
                    onRemoveWorkEntriesForDate={handleRemoveWorkEntriesForDate}
                    onToggleFreeDay={handleToggleFreeDay}
                    onNotify={addMessage}
                    activeFilters={calendarFilters}
                    onFiltersChange={setCalendarFilters}
                  />
                </Suspense>
              </div>
            )}

            {visibleTab === 'weekly' && schedule && (
              <div className="p-2 sm:p-4 md:p-6">
                <Suspense fallback={<Spinner />}>
                  <ScheduleSummaryTable schedule={schedule} doctors={doctors} />
                </Suspense>
              </div>
            )}

            {visibleTab === 'monthly' && schedule && (
              <div className="p-2 sm:p-4 md:p-6">
                <Suspense fallback={<Spinner />}>
                  <MonthlyWorkloadSummaryTable schedule={schedule} doctors={doctors} />
                </Suspense>
              </div>
            )}

          </main>
        </div>
      </div>

      <ConfirmDialogs
        showNewSchedule={showNewScheduleDialog}
        showOpenReplace={showOpenReplaceDialog}
        showClearDoctors={showClearDoctorDetailsDialog}
        showRegenerate={showRegenerateDialog}
        onShowNewScheduleChange={setShowNewScheduleDialog}
        onShowOpenReplaceChange={(open) => {
          setShowOpenReplaceDialog(open);
          if (!open) pendingDropRef.current = null;
        }}
        onShowClearDoctorsChange={setShowClearDoctorDetailsDialog}
        onShowRegenerateChange={setShowRegenerateDialog}
        onConfirmNewSchedule={() => {
          setShowNewScheduleDialog(false);
          void startNewSchedule();
        }}
        onConfirmOpenReplace={() => {
          const dropped = pendingDropRef.current;
          pendingDropRef.current = null;
          setShowOpenReplaceDialog(false);
          if (dropped) void performOpenDroppedFile(dropped.file, dropped.handle);
          else void performOpenFile();
        }}
        onConfirmClearDoctors={handleClearDoctorDetails}
        onConfirmRegenerateKeepFixed={() => {
          setShowRegenerateDialog(false);
          runGenerate(true);
        }}
        onConfirmRegenerateFromScratch={() => {
          setShowRegenerateDialog(false);
          runGenerate(false);
        }}
      />

      <InfoBarList messages={messages} onDismiss={dismissMessage} />
    </>
  );
}
