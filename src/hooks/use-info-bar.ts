import { useState, useCallback } from 'react';
import { generateId } from '@/lib/utils';
import type { TranslationKey, TranslationParams } from '@/lib/i18n';

export type InfoBarSeverity = 'success' | 'warning' | 'error' | 'info';

/**
 * A toast text. Give a translation key (see `msg`) rather than a translated
 * string, so the toast follows the language if the user switches while it
 * is on screen.
 */
export type InfoBarText = string | { key: TranslationKey; params?: TranslationParams };

export const msg = (key: TranslationKey, params?: TranslationParams): InfoBarText => ({ key, params });

export interface InfoBarMessage {
  id: string;
  severity: InfoBarSeverity;
  title: InfoBarText;
  description?: InfoBarText;
  autoDismissMs?: number;
}

export function useInfoBar() {
  const [messages, setMessages] = useState<InfoBarMessage[]>([]);

  const dismissMessage = useCallback((id: string) => {
    setMessages((prev) => prev.filter((m) => m.id !== id));
  }, []);

  const addMessage = useCallback(
    (msg: Omit<InfoBarMessage, 'id'>) => {
      const id = generateId();
      const full: InfoBarMessage = { ...msg, id };
      setMessages((prev) => [...prev, full]);
      if (msg.autoDismissMs) {
        setTimeout(() => dismissMessage(id), msg.autoDismissMs);
      }
      return id;
    },
    [dismissMessage],
  );

  return { messages, addMessage, dismissMessage };
}
