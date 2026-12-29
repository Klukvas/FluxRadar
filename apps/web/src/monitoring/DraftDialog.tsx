// The draft dialog of an action: pick nothing, press Generate, read the text, copy it.
//
// A draft is a suggestion to check before it is published, so the banner is always on the
// screen. The text is plain text and is shown in a read-only field, never as HTML: a brand
// name with a script tag in it reads as text. The dialog keeps its own refusals inside
// itself, because the page behind it is out of reach while it is open.

import { useEffect, useRef, useState } from 'react';

import { ApiRequestError } from '../api';
import type { Language } from '../i18n';
import { useModalDialogBehavior } from '../use-modal-dialog';
import { createDraft, type ActionDraftKind, type ActionDraftView } from './actions-api';
import { formatActionDay } from './actions-copy';
import { endingSentence } from './year-mark';

export interface DraftCopy {
  readonly dialogTitle: (kind: ActionDraftKind) => string;
  readonly forItem: (title: string) => string;
  readonly banner: string;
  readonly kindHelp: Readonly<Record<ActionDraftKind, string>>;
  readonly faqLeft: (left: number) => string;
  readonly faqNextSlot: (date: string) => string;
  readonly freeNote: string;
  readonly generate: string;
  readonly generateAgain: string;
  readonly generating: string;
  readonly resultLabel: string;
  readonly copy: string;
  readonly copied: string;
  readonly copyFailed: string;
  readonly close: string;
  /** Stays beside the disabled button once the message that said why is dismissed. */
  readonly spendBlockedNote: string;
  readonly errors: Readonly<Record<string, string>>;
  /** The draft could not be made, and it used one of the month's FAQ drafts. */
  readonly draftFailedCounted: string;
  /** The draft could not be made, and nothing was counted (schema and llms.txt are never counted). */
  readonly draftFailedNotCounted: string;
  readonly genericError: string;
  readonly dismissError: string;
}

const EN: DraftCopy = {
  dialogTitle: (kind) =>
    ({ faq: 'FAQ draft', schema: 'Schema markup draft', 'llms-txt': 'llms.txt draft' })[kind],
  forItem: (title) => `For: ${title}`,
  banner: 'Draft: check every fact before publishing',
  kindHelp: {
    faq: 'Questions and answers for a page of yours. Facts we do not know are marked [like this]: fill them in or remove them. FAQ markup comes with no promise of a rich result in search.',
    schema:
      'Structured data (JSON-LD) for a page of yours. Facts we do not know are marked [like this]. Have it checked before it goes on your site.',
    'llms-txt':
      'A draft llms.txt file. llms.txt is a proposed convention that no answer engine has confirmed using, so adding it is optional and may change nothing.',
  },
  faqLeft: (left) => `${left} of 10 FAQ drafts left this month`,
  faqNextSlot: (date) => `The next FAQ draft is available from ${endingSentence(date)}.`,
  freeNote: 'This draft does not use one of your FAQ drafts.',
  generate: 'Generate draft',
  generateAgain: 'Generate again',
  generating: 'Generating…',
  resultLabel: 'Draft text (read only)',
  copy: 'Copy text',
  copied: 'Copied.',
  copyFailed: 'Copying did not work. Select the text and copy it yourself.',
  close: 'Close',
  spendBlockedNote:
    'FAQ drafts stay off because spending on your account is stopped. Contact support.',
  errors: {
    DRAFT_LIMIT: 'All 10 FAQ drafts of this month are used.',
    MONITORING_GENERATION_HELD:
      'Drafts are paused for now. Nothing was charged and this month’s draft allowance was not reduced. Try again once they resume.',
    BUDGET_STOPPED: 'Drafts are paused for now because of your plan’s cost limit.',
    BUDGET_BLOCKED:
      'Drafts are paused for your account because spending on it was stopped. Waiting will not change that and nothing was counted. Please contact support.',
    DRAFT_STORE_FAILED:
      'The draft was made but could not be saved, so it is lost. This FAQ draft still counts as one of this month’s 10. Please contact support.',
    CONSENT_REQUIRED: 'Drafts need your consent to process your site data, and it is missing now.',
    DRAFT_KIND_NOT_APPLICABLE: 'This kind of draft does not fit this item.',
    MONITORING_NOT_AVAILABLE: 'Drafts need an active subscription.',
    NOT_FOUND:
      'This item is no longer in the list, so no draft can be made for it. Close this window and reload the list.',
    RATE_LIMITED: 'You have reached the limit of 20 drafts per hour. Try again in a little while.',
  },
  draftFailedCounted: 'The FAQ draft could not be made. It still counts as one of this month’s 10.',
  draftFailedNotCounted: 'The draft could not be made from your site’s data; nothing was counted.',
  genericError: 'The draft could not be made. Try again.',
  dismissError: 'Dismiss this message',
};

const UK: DraftCopy = {
  dialogTitle: (kind) =>
    ({
      faq: 'Чернетка FAQ',
      schema: 'Чернетка розмітки schema',
      'llms-txt': 'Чернетка llms.txt',
    })[kind],
  forItem: (title) => `Для: ${title}`,
  banner: 'Чернетка: перевірте кожен факт перед публікацією',
  kindHelp: {
    faq: 'Запитання й відповіді для вашої сторінки. Факти, яких ми не знаємо, позначено [так]: заповніть їх або видаліть. Розмітка FAQ не обіцяє розширеного результату в пошуку.',
    schema:
      'Структуровані дані (JSON-LD) для вашої сторінки. Факти, яких ми не знаємо, позначено [так]. Перевірте їх, перш ніж додавати на сайт.',
    'llms-txt':
      'Чернетка файлу llms.txt. llms.txt — запропонована конвенція, використання якої жоден рушій відповідей не підтвердив, тож додавати його необов’язково, і він може нічого не змінити.',
  },
  faqLeft: (left) => `Залишилось ${left} з 10 чернеток FAQ цього місяця`,
  faqNextSlot: (date) => `Наступна чернетка FAQ буде доступна з ${endingSentence(date)}.`,
  freeNote: 'Ця чернетка не витрачає чернеток FAQ.',
  generate: 'Створити чернетку',
  generateAgain: 'Створити ще раз',
  generating: 'Створюємо…',
  resultLabel: 'Текст чернетки (лише читання)',
  copy: 'Скопіювати текст',
  copied: 'Скопійовано.',
  copyFailed: 'Не вдалося скопіювати. Виділіть текст і скопіюйте самі.',
  close: 'Закрити',
  spendBlockedNote:
    'Чернетки FAQ вимкнено, бо витрати на вашому обліковому записі зупинено. Зверніться до підтримки.',
  errors: {
    DRAFT_LIMIT: 'Усі 10 чернеток FAQ цього місяця використано.',
    MONITORING_GENERATION_HELD:
      'Чернетки зараз призупинено. Нічого не списано, і це не зменшило ліміт чернеток цього місяця. Спробуйте ще раз, коли їх відновлять.',
    BUDGET_STOPPED: 'Чернетки поки призупинено через ліміт вартості вашого тарифу.',
    BUDGET_BLOCKED:
      'Чернетки призупинено для вашого облікового запису, бо витрати на ньому зупинено. Очікування цього не змінить, і нічого не зараховано. Зверніться до підтримки.',
    DRAFT_STORE_FAILED:
      'Чернетку створено, але не вдалося зберегти, тож вона втрачена. Ця чернетка FAQ усе одно входить до 10 чернеток цього місяця. Зверніться до підтримки.',
    CONSENT_REQUIRED: 'Для чернеток потрібна ваша згода на обробку даних сайту, її зараз немає.',
    DRAFT_KIND_NOT_APPLICABLE: 'Такий вид чернетки не підходить до цього пункту.',
    MONITORING_NOT_AVAILABLE: 'Для чернеток потрібна активна підписка.',
    NOT_FOUND:
      'Цього пункту вже немає в списку, тож чернетку для нього не створити. Закрийте це вікно й оновіть список.',
    RATE_LIMITED: 'Досягнуто ліміт: 20 чернеток на годину. Спробуйте трохи згодом.',
  },
  draftFailedCounted:
    'Чернетку FAQ не вдалося створити. Вона все одно входить до 10 чернеток цього місяця.',
  draftFailedNotCounted: 'Чернетку не вдалося створити з даних вашого сайту; нічого не зараховано.',
  genericError: 'Не вдалося створити чернетку. Спробуйте ще раз.',
  dismissError: 'Закрити це повідомлення',
};

const RU: DraftCopy = {
  dialogTitle: (kind) =>
    ({
      faq: 'Черновик FAQ',
      schema: 'Черновик разметки schema',
      'llms-txt': 'Черновик llms.txt',
    })[kind],
  forItem: (title) => `Для: ${title}`,
  banner: 'Черновик: проверьте каждый факт перед публикацией',
  kindHelp: {
    faq: 'Вопросы и ответы для вашей страницы. Факты, которых мы не знаем, отмечены [так]: заполните их или удалите. Разметка FAQ не обещает расширенного результата в поиске.',
    schema:
      'Структурированные данные (JSON-LD) для вашей страницы. Факты, которых мы не знаем, отмечены [так]. Проверьте их, прежде чем добавлять на сайт.',
    'llms-txt':
      'Черновик файла llms.txt. llms.txt — предложенная конвенция, использование которой ни один движок ответов не подтвердил, поэтому добавлять его необязательно, и он может ничего не изменить.',
  },
  faqLeft: (left) => `Осталось ${left} из 10 черновиков FAQ в этом месяце`,
  faqNextSlot: (date) => `Следующий черновик FAQ будет доступен с ${endingSentence(date)}.`,
  freeNote: 'Этот черновик не расходует черновики FAQ.',
  generate: 'Создать черновик',
  generateAgain: 'Создать ещё раз',
  generating: 'Создаём…',
  resultLabel: 'Текст черновика (только чтение)',
  copy: 'Скопировать текст',
  copied: 'Скопировано.',
  copyFailed: 'Скопировать не получилось. Выделите текст и скопируйте сами.',
  close: 'Закрыть',
  spendBlockedNote:
    'Черновики FAQ отключены, потому что расходы по вашей учётной записи остановлены. Обратитесь в поддержку.',
  errors: {
    DRAFT_LIMIT: 'Все 10 черновиков FAQ этого месяца использованы.',
    MONITORING_GENERATION_HELD:
      'Черновики сейчас приостановлены. Ничего не списано, и это не уменьшило лимит черновиков этого месяца. Попробуйте ещё раз, когда их возобновят.',
    BUDGET_STOPPED: 'Черновики пока приостановлены из-за лимита стоимости вашего тарифа.',
    BUDGET_BLOCKED:
      'Черновики приостановлены для вашей учётной записи, потому что расходы по ней остановлены. Ожидание этого не изменит, и ничего не засчитано. Обратитесь в поддержку.',
    DRAFT_STORE_FAILED:
      'Черновик создан, но его не удалось сохранить, поэтому он потерян. Этот черновик FAQ всё равно входит в 10 черновиков этого месяца. Обратитесь в поддержку.',
    CONSENT_REQUIRED:
      'Для черновиков нужно ваше согласие на обработку данных сайта, сейчас его нет.',
    DRAFT_KIND_NOT_APPLICABLE: 'Такой вид черновика не подходит к этому пункту.',
    MONITORING_NOT_AVAILABLE: 'Для черновиков нужна активная подписка.',
    NOT_FOUND:
      'Этого пункта больше нет в списке, поэтому черновик для него не создать. Закройте это окно и обновите список.',
    RATE_LIMITED: 'Достигнут лимит: 20 черновиков в час. Попробуйте чуть позже.',
  },
  draftFailedCounted:
    'Черновик FAQ не удалось создать. Он всё равно входит в 10 черновиков этого месяца.',
  draftFailedNotCounted: 'Черновик не удалось создать из данных вашего сайта; ничего не засчитано.',
  genericError: 'Не удалось создать черновик. Попробуйте ещё раз.',
  dismissError: 'Закрыть это сообщение',
};

/** The dialog's own words: the panel never needs them, so they live beside the dialog. */
export const draftCopy: Readonly<Record<Language, DraftCopy>> = { en: EN, uk: UK, ru: RU };

type CopyState = 'idle' | 'copied' | 'failed';

/** A 404 means the item is gone whatever code the server put on it. */
function refusalCode(caught: unknown): string | null {
  if (!(caught instanceof ApiRequestError)) return null;
  return caught.status === 404 ? 'NOT_FOUND' : caught.code;
}

export function DraftDialog(props: {
  readonly language: Language;
  readonly siteId: string;
  readonly actionId: string;
  readonly itemTitle: string;
  readonly kind: ActionDraftKind;
  readonly draftsLeftThisMonth: number;
  readonly nextDraftSlotDate: string | null;
  readonly displayTimeZone: string;
  readonly onClose: () => void;
  /** Told once a draft exists, so the list can keep its own FAQ counter in step. */
  readonly onCreated: (kind: ActionDraftKind) => void;
  /**
   * Told when an FAQ draft failed after it was counted (the model was paid, or the text could not
   * be saved): no draft exists, yet one of the month's slots is used, so the list lowers its counter.
   */
  readonly onSlotUsed: () => void;
  /** Told when the API says every FAQ draft of the month is used, so the list drops its FAQ button. */
  readonly onLimitReached: () => void;
}) {
  const { language, kind } = props;
  const copy = draftCopy[language];
  const [isBusy, setIsBusy] = useState(false);
  // A draft in the making is paid for and must reach the list, so nothing closes the dialog
  // (Escape, a click outside, Close) until the answer is in.
  const requestClose = () => {
    if (!isBusy) props.onClose();
  };
  const dialogRef = useModalDialogBehavior(true, requestClose);
  const generateRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const resultRef = useRef<HTMLTextAreaElement>(null);
  const isOpenRef = useRef(true);
  const [draft, setDraft] = useState<ActionDraftView | null>(null);
  const [problem, setProblem] = useState<{
    readonly code: string | null;
    readonly text: string;
  } | null>(null);
  const [copyState, setCopyState] = useState<CopyState>('idle');
  const [faqLeft, setFaqLeft] = useState(props.draftsLeftThisMonth);
  // Spending on the account is stopped: pressing the button again can only meet the same refusal,
  // so it stays off for the life of the dialog, whether or not the message is still shown.
  const [isSpendBlocked, setIsSpendBlocked] = useState(false);

  useEffect(() => {
    // Set here, not only at first render: React StrictMode runs the cleanup once in
    // development and the dialog would never see its own answer.
    isOpenRef.current = true;
    return () => {
      isOpenRef.current = false;
    };
  }, []);
  // A new text is read from its start; a refusal puts the customer back on the button to retry.
  useEffect(() => {
    if (draft !== null) resultRef.current?.focus();
  }, [draft]);
  useEffect(() => {
    if (problem !== null) focusNextStep();
  }, [problem]);

  const isFaq = kind === 'faq';
  const hasNoSlot = isFaq && faqLeft <= 0;
  // The alert already says why; this line takes over once it is dismissed, so the button that
  // stays off keeps a reason.
  const showsSpendBlockedNote = isSpendBlocked && problem === null;

  /** Generate to try again; when it is off, the way out is the one thing left to reach. */
  function focusNextStep() {
    const target = generateRef.current?.disabled === true ? closeRef.current : generateRef.current;
    target?.focus();
  }

  function dismissProblem() {
    setProblem(null);
    // The dismiss button leaves with its message, and focus must not fall out of the dialog.
    focusNextStep();
  }

  async function generate() {
    // The button stays focusable while busy (so Tab cannot leave the dialog), so it guards itself.
    if (isBusy) return;
    setIsBusy(true);
    setProblem(null);
    setCopyState('idle');
    try {
      const created = await createDraft(props.siteId, props.actionId, kind);
      // Tell the list first: the draft is made and counted even if this dialog is gone.
      props.onCreated(kind);
      if (!isOpenRef.current) return;
      setDraft(created);
      if (isFaq) setFaqLeft((left) => Math.max(0, left - 1));
    } catch (caught) {
      const code = refusalCode(caught);
      // The list learns of a used-up month even if this dialog is gone.
      if (code === 'DRAFT_LIMIT') props.onLimitReached();
      const isCounted = isFaq && (code === 'DRAFT_FAILED' || code === 'DRAFT_STORE_FAILED');
      if (isCounted) props.onSlotUsed();
      if (!isOpenRef.current) return;
      if (code === 'DRAFT_LIMIT') setFaqLeft(0);
      if (code === 'BUDGET_BLOCKED') setIsSpendBlocked(true);
      if (isCounted) setFaqLeft((left) => Math.max(0, left - 1));
      setProblem({ code, text: refusalText(code) });
    } finally {
      if (isOpenRef.current) setIsBusy(false);
    }
  }

  /** DRAFT_FAILED counts a slot for FAQ only, so its sentence depends on the kind. */
  function refusalText(code: string | null): string {
    if (code === 'DRAFT_FAILED') {
      return isFaq ? copy.draftFailedCounted : copy.draftFailedNotCounted;
    }
    return (code !== null ? copy.errors[code] : undefined) ?? copy.genericError;
  }

  async function copyText() {
    if (draft === null) return;
    try {
      await navigator.clipboard.writeText(draft.contentText);
      setCopyState('copied');
    } catch {
      // No clipboard permission: leave the text selected so the customer can copy it by hand.
      resultRef.current?.select();
      setCopyState('failed');
    }
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        // Without this the browser moves focus to the page after the dialog is gone,
        // undoing the return of focus to the button that opened it.
        event.preventDefault();
        requestClose();
      }}
    >
      <section
        ref={dialogRef}
        className="window window--dialog actions-draft"
        role="dialog"
        aria-modal="true"
        aria-labelledby="actions-draft-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="window__content actions-draft__content">
          <div className="actions-draft__body stack">
            <h2 id="actions-draft-title" className="section-heading">
              {copy.dialogTitle(kind)}
            </h2>
            <p className="muted actions-draft__for">{copy.forItem(props.itemTitle)}</p>
            <p className="sr-only" aria-live="polite">
              {isBusy ? copy.generating : ''}
            </p>
            <p className="actions-draft__banner" role="note">
              {copy.banner}
            </p>
            <p>{copy.kindHelp[kind]}</p>
            {isFaq ? (
              <p className="technical" data-draft-counter="faq">
                {copy.faqLeft(faqLeft)}
                {hasNoSlot && props.nextDraftSlotDate !== null
                  ? ` ${copy.faqNextSlot(formatActionDay(props.nextDraftSlotDate, props.displayTimeZone, language))}`
                  : ''}
              </p>
            ) : (
              <p className="muted">{copy.freeNote}</p>
            )}
            {problem === null ? null : (
              <div className="alert actions__error" role="alert">
                <p>{problem.text}</p>
                <button className="button" type="button" onClick={dismissProblem}>
                  {copy.dismissError}
                </button>
              </div>
            )}
            {showsSpendBlockedNote ? (
              <p id="actions-draft-blocked" className="muted">
                {copy.spendBlockedNote}
              </p>
            ) : null}
            {draft === null ? null : (
              <div className="actions-draft__result">
                <label htmlFor="actions-draft-text">{copy.resultLabel}</label>
                <textarea
                  id="actions-draft-text"
                  ref={resultRef}
                  className="control technical actions-draft__text"
                  readOnly
                  rows={12}
                  spellCheck={false}
                  value={draft.contentText}
                />
                <div className="button-row">
                  <button className="button" type="button" onClick={() => void copyText()}>
                    {copy.copy}
                  </button>
                </div>
                <p className="muted" role="status">
                  {copyState === 'copied'
                    ? copy.copied
                    : copyState === 'failed'
                      ? copy.copyFailed
                      : ''}
                </p>
              </div>
            )}
          </div>
          <div className="button-row actions-draft__footer">
            <button
              ref={generateRef}
              className="button button--primary"
              type="button"
              disabled={hasNoSlot || isSpendBlocked}
              aria-describedby={showsSpendBlockedNote ? 'actions-draft-blocked' : undefined}
              aria-disabled={isBusy}
              aria-busy={isBusy}
              onClick={() => void generate()}
            >
              {isBusy ? copy.generating : draft === null ? copy.generate : copy.generateAgain}
            </button>
            <button
              ref={closeRef}
              className="button"
              type="button"
              aria-disabled={isBusy}
              onClick={requestClose}
            >
              {copy.close}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
