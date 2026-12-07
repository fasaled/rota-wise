import { FilePlus2, FolderOpen, History } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/context/language-context';

interface StartScreenProps {
  /** Browser with file access: work is auto-saved to the file. */
  canAutoSave: boolean;
  /** An earlier version left a roster in this browser. */
  hasLegacyCopy: boolean;
  onNew: () => void;
  onOpen: () => void;
  onRecoverLegacy: () => void;
  onDiscardLegacy: () => void;
}

/**
 * What a tab shows before a document is open. Data lives only in files, so
 * work starts by creating one or opening one.
 */
export function StartScreen({
  canAutoSave,
  hasLegacyCopy,
  onNew,
  onOpen,
  onRecoverLegacy,
  onDiscardLegacy,
}: StartScreenProps) {
  const { t } = useLanguage();
  return (
    <section aria-labelledby="start-title" className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 py-16">
      <div>
        <h2 id="start-title" className="text-xl font-semibold">
          {t('start.title')}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {canAutoSave ? t('start.description') : t('start.description.download')}
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Button size="lg" onClick={onNew} className="h-auto justify-start gap-3 whitespace-normal py-4">
          <FilePlus2 className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span className="text-left">
            <span className="block font-semibold">{t('file.newSchedule')}</span>
            <span className="block text-xs font-normal opacity-80">
              {canAutoSave ? t('start.new.help') : t('start.new.help.download')}
            </span>
          </span>
        </Button>
        <Button size="lg" variant="outline" onClick={onOpen} className="h-auto justify-start gap-3 whitespace-normal py-4">
          <FolderOpen className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span className="text-left">
            <span className="block font-semibold">{t('start.open')}</span>
            <span className="block text-xs font-normal text-muted-foreground">{t('start.open.help')}</span>
          </span>
        </Button>
      </div>

      {hasLegacyCopy && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
          <p className="flex items-center gap-2 font-medium">
            <History className="h-4 w-4 shrink-0" aria-hidden="true" />
            {t('start.legacy.title')}
          </p>
          <p className="mt-1">{t('start.legacy.description')}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" onClick={onRecoverLegacy}>
              {t('start.legacy.recover')}
            </Button>
            <Button size="sm" variant="ghost" onClick={onDiscardLegacy}>
              {t('start.legacy.discard')}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
