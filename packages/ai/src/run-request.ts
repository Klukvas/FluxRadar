// Оркестрация одного AI-запроса (T-10, план §5): consent → prompt → redaction →
// quota reserve → provider.send → §5-валидация → quota commit. Инварианты:
// любой pre-response отказ происходит ДО обращения к провайдеру — без ответа
// и без списания квоты; ошибка провайдера освобождает резерв; retry с тем же
// ai_request_key квоту повторно не списывает (D-015).

import { ensureConsent } from './consent.js';
import type { AiConsent, ConsentPolicy } from './consent.js';
import {
  AiModuleError,
  AiRequestAbortedError,
  ConsentMissingError,
  QuotaExceededError,
  RedactionBlockedError,
  UnavailableError,
} from './errors.js';
import { buildPrompt, capsFor, enforceInputCap } from './prompt-builder.js';
import { cancellationReason } from './provider-support.js';
import type { AiQuotaTracker } from './quota.js';
import { redact } from './redaction.js';
import type { RedactionOptions, RedactionType } from './redaction.js';
import { aiRequestKey } from './request-key.js';
import { validateNormalizedResponse } from './response-contract.js';
import type { AiProvider, AiRequest, NormalizedAiResponse } from './types.js';

export const AI_UNAVAILABLE_REASONS = [
  'ConsentMissing',
  'RedactionBlocked',
  'QuotaExceeded',
  'ProviderUnavailable',
  'ProviderContract',
] as const;
export type AiUnavailableReason = (typeof AI_UNAVAILABLE_REASONS)[number];

/** Успешный запрос: материал будущего ai_response record (§5, T-11/T-12). */
export interface AiResponseOutcome {
  readonly kind: 'response';
  readonly request: AiRequest;
  readonly aiRequestKey: string;
  /** Точный redacted-текст, ушедший провайдеру (хранится как redacted input). */
  readonly promptText: string;
  readonly inputTruncated: boolean;
  /** Audit redaction-а: только тип и число замен, без исходных значений (§5). */
  readonly redaction: Readonly<Record<RedactionType, number>>;
  readonly response: NormalizedAiResponse;
}

/**
 * Отказ: ai_response record НЕ создаётся, квота не списана (§5 pre-response
 * ветка; provider-ошибки освобождают резерв). GEO-METHOD-005 трактует такой
 * запрос как Unavailable без штрафа score.
 */
export interface AiUnavailableOutcome {
  readonly kind: 'unavailable';
  readonly request: AiRequest;
  readonly reason: AiUnavailableReason;
  readonly detail: string;
}

export type AiRequestOutcome = AiResponseOutcome | AiUnavailableOutcome;

export interface RunAiRequestOptions {
  readonly provider: AiProvider;
  readonly quota: AiQuotaTracker;
  readonly consent: AiConsent | null;
  /**
   * Which notices authorise this request. Absent means the paid-scan policy;
   * the monitoring subscription passes its own (monitoring-consent.ts).
   */
  readonly consentPolicy?: ConsentPolicy;
  readonly redaction?: RedactionOptions;
  /**
   * Отмена вызывающего (отменённый скан, останов воркера). Уже отменённый
   * прогон запрос не отправляет; отмена в полёте прерывает его и поднимает
   * AiRequestAbortedError, освободив резерв квоты.
   *
   * Ни то ни другое не становится ветвью «unavailable» §5: иначе модуль счёл бы
   * вопрос повторяемым и оплатил его второй раз, а в строку модуля попал бы
   * ложный факт о провайдере.
   */
  readonly signal?: AbortSignal;
}

/** Пара «итог запроса + новое состояние квоты» (трекер иммутабелен). */
export interface RunAiRequestResult {
  readonly outcome: AiRequestOutcome;
  readonly quota: AiQuotaTracker;
}

function unavailable(
  request: AiRequest,
  quota: AiQuotaTracker,
  reason: AiUnavailableReason,
  detail: string,
): RunAiRequestResult {
  return { outcome: { kind: 'unavailable', request, reason, detail }, quota };
}

/**
 * Читается заново на каждом обращении: сигнал абортится извне и в любой момент,
 * поэтому кэшировать (и позволять компилятору сузить) этот флаг нельзя.
 */
function isAborted(signal: AbortSignal | undefined): boolean {
  return signal !== undefined && signal.aborted;
}

export async function runAiRequest(
  request: AiRequest,
  options: RunAiRequestOptions,
): Promise<RunAiRequestResult> {
  // Прогон, отменённый до старта, не строит prompt, не резервирует квоту и не
  // уходит к провайдеру: результат уже никому не нужен.
  if (isAborted(options.signal)) {
    throw new AiRequestAbortedError(request.scanId, cancellationReason(options.signal));
  }

  // Consent с чужим scanId — отсутствие записи для этого скана (§5, комментарий
  // в consent.ts: несоответствие записи блокирует запрос).
  const consent =
    options.consent !== null && options.consent.scanId === request.scanId ? options.consent : null;
  try {
    ensureConsent(consent, request.provider, options.consentPolicy);
  } catch (error) {
    if (error instanceof ConsentMissingError) {
      return unavailable(request, options.quota, 'ConsentMissing', error.message);
    }
    throw error;
  }

  const prompt = buildPrompt(request);
  let redacted;
  try {
    redacted = redact(prompt.promptText, options.redaction);
  } catch (error) {
    if (error instanceof RedactionBlockedError) {
      return unavailable(request, options.quota, 'RedactionBlocked', error.message);
    }
    throw error;
  }

  // Маркеры [REDACTED:<type>] длиннее заменённых значений и могут вытолкнуть
  // prompt за input cap — повторное усечение гарантирует cap для точного
  // текста, уходящего провайдеру (D-177). Секреты уже заменены: повторный срез
  // ничего не раскрывает.
  const caps = capsFor(request);
  const capped = enforceInputCap(redacted.text, caps);

  // Ключ считается от финального redacted-текста — именно он уходит провайдеру
  // (D-015/D-175) — плюс identity запроса, когда один и тот же текст может
  // принадлежать двум разным запросам (GEO judge: один вердикт на ответ).
  const requestKey = aiRequestKey(
    request.scanId,
    request.provider,
    capped.text,
    request.sequence,
    request.keyIdentity,
  );
  let reservedQuota;
  try {
    reservedQuota = options.quota.reserve(requestKey);
  } catch (error) {
    if (error instanceof QuotaExceededError) {
      return unavailable(request, options.quota, 'QuotaExceeded', error.message);
    }
    throw error;
  }

  let response;
  try {
    response = await options.provider.send(request, capped.text, options.signal);
  } catch (error) {
    const releasedQuota = reservedQuota.release(requestKey);
    // Отмена вызывающего — не ветка §5: не превращаем её в Unavailable, иначе
    // модуль сочтёт запрос повторяемым и оплатит его второй раз. Наверх уходит
    // причина отмены, а не транспортный AbortError конкретного адаптера.
    if (error instanceof AiRequestAbortedError) {
      throw error;
    }
    if (isAborted(options.signal)) {
      throw new AiRequestAbortedError(request.scanId, cancellationReason(options.signal) ?? error);
    }
    if (error instanceof UnavailableError) {
      return unavailable(request, releasedQuota, 'ProviderUnavailable', error.message);
    }
    // Прочие ошибки — баг интеграции, не легальная ветка §5: наверх с контекстом.
    throw new AiModuleError(`ai: provider send failed for "${requestKey}"`, { cause: error });
  }

  const violations = validateNormalizedResponse(response, caps);
  if (violations.length > 0) {
    // Ответ вне контракта §5 = Unavailable адаптера, не fail-open данные (D-175).
    return unavailable(
      request,
      reservedQuota.release(requestKey),
      'ProviderContract',
      `normalized response contract violated: ${violations.join('; ')}`,
    );
  }

  return {
    outcome: {
      kind: 'response',
      request,
      aiRequestKey: requestKey,
      promptText: capped.text,
      inputTruncated: prompt.truncated || capped.truncated,
      redaction: redacted.replacements,
      response,
    },
    quota: reservedQuota.commit(requestKey),
  };
}
