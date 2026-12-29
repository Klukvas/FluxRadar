// The words of the state the monitoring area shows when the server's answer about
// monitoring could not be read (the address is kept; nothing is decided from a failure).

import type { Language } from '../i18n';

export interface MonitoringRoutesCopy {
  readonly windowTitle: string;
  readonly unavailableTitle: string;
  readonly retry: string;
}

export const monitoringRoutesCopy: Readonly<Record<Language, MonitoringRoutesCopy>> = {
  en: {
    windowTitle: 'Monitoring',
    unavailableTitle: 'Monitoring could not be loaded just now. Your subscription is not affected.',
    retry: 'Try again',
  },
  uk: {
    windowTitle: 'Моніторинг',
    unavailableTitle: 'Зараз не вдалося завантажити моніторинг. Ваша підписка не постраждала.',
    retry: 'Спробувати ще раз',
  },
  ru: {
    windowTitle: 'Мониторинг',
    unavailableTitle: 'Сейчас не удалось загрузить мониторинг. Ваша подписка не затронута.',
    retry: 'Попробовать ещё раз',
  },
};
