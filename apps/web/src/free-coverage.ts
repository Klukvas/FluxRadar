// How much of the full audit a Free check covers (D-237). The strip built from
// this says how little was checked, never that anything was lost or failed.

import type { ScanModule } from './api';
import { geoCatalogCapabilities } from './complete-catalog-copy';
import {
  COMPLETE_CATALOG_MODULES,
  completeCatalogChecks,
  recordedCatalogIds,
} from './complete-check-catalog';
import { ukCountForm, type Language } from './i18n';
import { ruCountForm } from './i18n.ru.grammar';

/**
 * How many items the locked catalogue under this report lists as not run. It
 * leaves out the Free rule ids and whatever this report recorded, exactly as
 * `CompleteCheckCatalog` does, so the strip's "not checked" number is the
 * length of the list the reader sees. Computed from the catalogue, never
 * hardcoded.
 */
export function uncheckedCatalogItemCount(modules: readonly ScanModule[]): number {
  const recordedIds = recordedCatalogIds(modules);
  const lockedChecks = COMPLETE_CATALOG_MODULES.reduce(
    (sum, module) => sum + completeCatalogChecks(module, recordedIds, 'en').length,
    0,
  );
  return lockedChecks + geoCatalogCapabilities.en.length;
}

export interface FreeCoverageCopy {
  /** One line; numbers come after a colon, so each stays in the nominative. */
  readonly line: (total: number, checked: number, rest: number) => string;
  /** The bar's accessible name. */
  readonly barLabel: (checked: number, total: number) => string;
}

export const freeCoverageCopy: Readonly<Record<Language, FreeCoverageCopy>> = {
  en: {
    line: (total, checked, rest) =>
      `Full audit: ${total} items. Checked here: ${checked}. The other ${rest} ${rest === 1 ? 'was' : 'were'} not checked — that does not mean anything failed.`,
    barLabel: (checked, total) => `Checked ${checked} of ${total} items`,
  },
  uk: {
    line: (total, checked, rest) =>
      `Повний аудит: ${total} ${ukCountForm(total, 'пункт', 'пункти', 'пунктів')}. Перевірено тут: ${checked}. Решту (${rest}) не перевіряли — це не означає, що з ними щось не так.`,
    barLabel: (checked, total) => `Перевірено ${checked} з ${total}`,
  },
  ru: {
    line: (total, checked, rest) =>
      `Полный аудит: ${total} ${ruCountForm(total, 'пункт', 'пункта', 'пунктов')}. Проверено здесь: ${checked}. Остальные (${rest}) не проверялись — это не значит, что с ними что-то не так.`,
    barLabel: (checked, total) => `Проверено ${checked} из ${total}`,
  },
};
