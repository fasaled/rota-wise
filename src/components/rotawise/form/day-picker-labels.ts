import type { DayPickerProps } from 'react-day-picker';
import { useLanguage } from '@/context/language-context';

/** Accessible names of the month arrows in the user's language (react-day-picker only ships English). */
export function useDayPickerLabels(): DayPickerProps['labels'] {
  const { t } = useLanguage();
  return {
    labelPrevious: () => t('calendar.nav.previousMonth'),
    labelNext: () => t('calendar.nav.nextMonth'),
  };
}
