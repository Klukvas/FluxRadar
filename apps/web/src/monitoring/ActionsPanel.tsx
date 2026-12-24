// "What to fix": the action list of a monitored site, inside the dashboard.
//
// The panel draws in every state of the dashboard, empty or not, and its heading is the
// anchor `#monitoring-actions` that the dashboard's links jump to. Open items sit under
// their severity, the ones opened or reopened most recently first. Done, dismissed and
// fixed items are folded behind a disclosure. A change (Done, Dismiss, Reopen) is made on
// the server first and shown from its answer; keyboard focus then goes to the item's status
// line, which says what happened and survives the item moving to another group.
//
// Drafts are optional: the draft buttons exist only while the API says drafts work, so a
// site with drafts cut sees the same panel without them.

import { useCallback, useEffect, useRef, useState } from 'react';

import { ApiRequestError } from '../api';
import type { Language } from '../i18n';
import {
  changeAction,
  closedItemsOf,
  draftKindsToOffer,
  isActionsList,
  loadActions,
  openItemsOf,
  scanIdOfLink,
  SEVERITIES,
  withChangedItem,
  type ActionCommand,
  type ActionDraftKind,
  type ActionItemView,
  type ActionsListResponse,
} from './actions-api';
import {
  actionDescription,
  actionsCopy,
  actionTitle,
  formatActionDay,
  impactNumbers,
  type ActionsCopy,
} from './actions-copy';
import { DraftDialog } from './DraftDialog';
import '../styles/monitoring-actions.css';

/** The heading that the dashboard's "see what to fix" links jump to. */
export const ACTIONS_ID = 'monitoring-actions';

/** The gap between clearing the live region and filling it, so a repeated text is read again. */
const ANNOUNCE_DELAY_MS = 100;

type LoadState =
  | { readonly kind: 'ready'; readonly siteId: string; readonly list: ActionsListResponse }
  | { readonly kind: 'failed'; readonly siteId: string };

interface DraftRequest {
  readonly item: ActionItemView;
  readonly kind: ActionDraftKind;
}

const statusLineId = (itemId: string) => `action-status-${itemId}`;
const commandButtonId = (itemId: string, command: ActionCommand) => `action-${command}-${itemId}`;
const draftButtonId = (itemId: string, kind: ActionDraftKind) => `action-draft-${itemId}-${kind}`;

function withoutKey(
  record: Readonly<Record<string, string>>,
  key: string,
): Readonly<Record<string, string>> {
  return Object.fromEntries(Object.entries(record).filter(([entryKey]) => entryKey !== key));
}

/** A live region's text, cleared before it is set so that the same sentence twice is announced twice. */
function useAnnouncer(): readonly [string, (message: string) => void] {
  const [text, setText] = useState('');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const announce = useCallback((message: string) => {
    window.clearTimeout(timer.current);
    setText('');
    timer.current = window.setTimeout(() => setText(message), ANNOUNCE_DELAY_MS);
  }, []);
  return [text, announce];
}

/** The moment the item's status line is about: when it was opened, done or fixed. */
function statusDate(item: ActionItemView): string | null {
  if (item.status === 'open') return item.openSince;
  if (item.status === 'done') return item.doneAt;
  if (item.status === 'resolved') return item.resolvedAt;
  return null;
}

function ItemImpact(props: {
  readonly item: ActionItemView;
  readonly copy: ActionsCopy;
  readonly language: Language;
}) {
  const { impact } = props.item;
  const { copy, language } = props;
  if (impact === null) return null;
  return (
    <div className="actions__impact">
      <p>
        <strong>{copy.impactTitle}</strong>
      </p>
      <p className="technical">
        {copy.impactBaseline(impactNumbers(impact.baseline, impact.scope, language))}
      </p>
      {impact.after === null ? (
        <p className="muted">{copy.impactPending}</p>
      ) : (
        <p className="technical">
          {copy.impactAfter({
            ...impactNumbers(impact.after, impact.scope, language),
            weeks: impact.after.weeks,
          })}
        </p>
      )}
      <p className="muted">{copy.impactNote}</p>
    </div>
  );
}

interface ItemViewContext {
  readonly language: Language;
  readonly copy: ActionsCopy;
  readonly list: ActionsListResponse;
  readonly busyId: string | null;
  readonly problems: Readonly<Record<string, string>>;
  readonly onCommand: (item: ActionItemView, command: ActionCommand) => void;
  readonly onDraft: (item: ActionItemView, kind: ActionDraftKind) => void;
  readonly onDismissProblem: (itemId: string) => void;
}

function ItemButtons(props: { readonly item: ActionItemView; readonly view: ItemViewContext }) {
  const { item, view } = props;
  const { copy } = view;
  const title = actionTitle(item, view.language);
  const isBusy = view.busyId === item.id;
  const commands: readonly ActionCommand[] = !view.list.writable
    ? []
    : item.status === 'open'
      ? ['done', 'dismiss']
      : item.status === 'done' || item.status === 'dismissed'
        ? ['reopen']
        : [];
  const draftKinds = draftKindsToOffer(item, view.list);
  if (commands.length === 0 && draftKinds.length === 0) return null;
  return (
    <div className="actions__buttons">
      {commands.map((command) => (
        <button
          key={command}
          id={commandButtonId(item.id, command)}
          className="button"
          type="button"
          disabled={isBusy}
          aria-label={copy.commandFor(command, title)}
          onClick={() => view.onCommand(item, command)}
        >
          {copy[command]}
        </button>
      ))}
      {draftKinds.map((kind) => (
        <button
          key={kind}
          id={draftButtonId(item.id, kind)}
          className="button"
          type="button"
          aria-haspopup="dialog"
          aria-label={copy.draftButtonFor(kind, title)}
          onClick={() => view.onDraft(item, kind)}
        >
          {copy.draftButton[kind]}
        </button>
      ))}
    </div>
  );
}

function ActionItem(props: { readonly item: ActionItemView; readonly view: ItemViewContext }) {
  const { item, view } = props;
  const { copy, language, list } = view;
  const day = (iso: string | null) =>
    iso === null ? null : formatActionDay(iso, list.displayTimeZone, language);
  const detail = copy.detail(item);
  const problem = view.problems[item.id];
  // The count is of the last four weeks, so it says nothing true about a closed item.
  const hasCitations =
    item.status === 'open' && item.evidence !== null && item.evidence.citations > 0;
  const scanId = item.kind === 'fix-scan-issue' ? scanIdOfLink(item.link) : null;
  return (
    <li className="actions__item" data-status={item.status} data-severity={item.severity}>
      <p className="actions__title">
        <strong>{actionTitle(item, language)}</strong>
      </p>
      <p>{actionDescription(item, language)}</p>
      {detail === null ? null : <p className="muted">{detail}</p>}
      {hasCitations ? (
        <p className="technical">{copy.evidence(item.evidence?.citations ?? 0)}</p>
      ) : null}
      {scanId === null ? null : (
        // The API's address for the scan is not a page of the app, so this is text for now;
        // the id stays on the element for the in-app navigation the integration step adds.
        <p className="muted" data-scan-id={scanId}>
          {copy.scanPointer}
        </p>
      )}
      <p className="muted actions__source">
        {copy.source(item.source.type, day(item.source.date))}
      </p>
      <p id={statusLineId(item.id)} tabIndex={-1} className="actions__status">
        {copy.status(item.status, day(statusDate(item)))}
      </p>
      {item.notSeenInAnswersSince === null ? null : (
        <p className="technical">{copy.notSeenSince(day(item.notSeenInAnswersSince) ?? '')}</p>
      )}
      <ItemImpact item={item} copy={copy} language={language} />
      {problem === undefined ? null : (
        <div className="alert actions__error" role="alert">
          <p>{problem}</p>
          <button className="button" type="button" onClick={() => view.onDismissProblem(item.id)}>
            {copy.dismissError}
          </button>
        </div>
      )}
      <ItemButtons item={item} view={view} />
    </li>
  );
}

function ItemList(props: {
  readonly items: readonly ActionItemView[];
  readonly view: ItemViewContext;
}) {
  return (
    <ul className="actions__list">
      {props.items.map((item) => (
        <ActionItem key={item.id} item={item} view={props.view} />
      ))}
    </ul>
  );
}

function ActionsBody(props: {
  readonly view: ItemViewContext;
  readonly isClosedOpen: boolean;
  readonly onClosedToggle: (isOpen: boolean) => void;
}) {
  const { view } = props;
  const { copy, list } = view;
  const closed = closedItemsOf(list.items);
  const openGroups = SEVERITIES.map((severity) => ({
    severity,
    items: openItemsOf(list.items, severity),
  })).filter((group) => group.items.length > 0);
  if (list.items.length === 0) {
    return (
      <div className="actions__empty">
        <p>
          <strong>{copy.emptyTitle}</strong>
        </p>
        <p className="muted">{copy.emptyBody}</p>
      </div>
    );
  }
  return (
    <>
      {openGroups.length === 0 ? <p className="muted">{copy.noOpenItems}</p> : null}
      {openGroups.map((group) => (
        <div key={group.severity} className="actions__group" data-severity={group.severity}>
          <h4 className="actions__group-title">
            {copy.severityHeading(group.severity, group.items.length)}
          </h4>
          <ItemList items={group.items} view={view} />
        </div>
      ))}
      {closed.length === 0 ? null : (
        <details
          className="actions__closed"
          open={props.isClosedOpen}
          onToggle={(event) => props.onClosedToggle(event.currentTarget.open)}
        >
          <summary>{copy.closedSummary(closed.length)}</summary>
          <ItemList items={closed} view={view} />
        </details>
      )}
    </>
  );
}

export function ActionsPanel(props: { readonly language: Language; readonly siteId: string }) {
  const { language, siteId } = props;
  const copy = actionsCopy[language];
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<LoadState | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [problems, setProblems] = useState<Readonly<Record<string, string>>>({});
  const [announcement, announce] = useAnnouncer();
  const [isClosedOpen, setIsClosedOpen] = useState(false);
  const [draftRequest, setDraftRequest] = useState<DraftRequest | null>(null);
  // Ids to try in order once the next render is on the page; the first one that exists gets focus.
  const [focusTargets, setFocusTargets] = useState<readonly string[]>([]);

  useEffect(() => {
    let isCurrent = true;
    loadActions(siteId)
      .then((list) => {
        if (!isCurrent) return;
        setLoaded(
          isActionsList(list) ? { kind: 'ready', siteId, list } : { kind: 'failed', siteId },
        );
      })
      .catch(() => {
        if (isCurrent) setLoaded({ kind: 'failed', siteId });
      });
    return () => {
      isCurrent = false;
    };
  }, [siteId, attempt]);

  useEffect(() => {
    if (focusTargets.length === 0) return;
    for (const id of focusTargets) {
      const element = document.getElementById(id);
      if (element !== null) {
        element.focus();
        break;
      }
    }
    setFocusTargets([]);
  }, [focusTargets]);

  const current = loaded?.siteId === siteId ? loaded : null;

  function updateList(update: (list: ActionsListResponse) => ActionsListResponse) {
    setLoaded((state) =>
      state?.kind === 'ready' ? { ...state, list: update(state.list) } : state,
    );
  }

  async function runCommand(item: ActionItemView, command: ActionCommand) {
    setBusyId(item.id);
    setProblems((existing) => withoutKey(existing, item.id));
    try {
      const changed = await changeAction(siteId, item.id, command);
      updateList((list) => ({ ...list, items: withChangedItem(list.items, changed) }));
      if (changed.status !== 'open') setIsClosedOpen(true);
      announce(copy.announce(command, actionTitle(item, language)));
      setFocusTargets([statusLineId(item.id)]);
    } catch (caught) {
      const refusal = caught instanceof ApiRequestError ? caught : null;
      const code = refusal?.status === 404 ? 'NOT_FOUND' : (refusal?.code ?? null);
      const message = (code !== null ? copy.errors[code] : undefined) ?? copy.genericError;
      setProblems((existing) => ({ ...existing, [item.id]: message }));
      setFocusTargets([commandButtonId(item.id, command), statusLineId(item.id)]);
      // The list is out of date: load it once more, and the message above says so.
      if (code === 'ACTION_STATUS_CONFLICT' || code === 'NOT_FOUND') {
        setAttempt((count) => count + 1);
      }
    } finally {
      setBusyId(null);
    }
  }

  function closeDraftDialog(request: DraftRequest) {
    setDraftRequest(null);
    // Back to the button that opened it; if it is gone (the last FAQ draft was used), to the item.
    setFocusTargets([draftButtonId(request.item.id, request.kind), statusLineId(request.item.id)]);
  }

  function noteDraftCreated(kind: ActionDraftKind) {
    if (kind !== 'faq') return;
    updateList((list) => ({
      ...list,
      draftsLeftThisMonth: Math.max(0, list.draftsLeftThisMonth - 1),
    }));
  }

  const view: ItemViewContext | null =
    current?.kind === 'ready'
      ? {
          language,
          copy,
          list: current.list,
          busyId,
          problems,
          onCommand: (item, command) => void runCommand(item, command),
          onDraft: (item, kind) => setDraftRequest({ item, kind }),
          onDismissProblem: (itemId) => setProblems((existing) => withoutKey(existing, itemId)),
        }
      : null;

  return (
    <section className="panel dash-panel actions" aria-labelledby={ACTIONS_ID}>
      <h3 id={ACTIONS_ID} tabIndex={-1} className="panel__label">
        {copy.title}
      </h3>
      <p>{copy.intro}</p>
      {/* No status role: the dashboard has its own status notices, and a second one per page
          would make "the status" ambiguous. A polite live region says the same thing. */}
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
      {current === null ? (
        <p className="muted" aria-live="polite">
          {copy.loading}
        </p>
      ) : null}
      {current?.kind === 'failed' ? (
        <div className="alert dash-load-error" role="alert">
          <p>{copy.loadFailed}</p>
          <button
            className="button"
            type="button"
            onClick={() => {
              setLoaded(null);
              setAttempt((count) => count + 1);
            }}
          >
            {copy.retry}
          </button>
        </div>
      ) : null}
      {view === null ? null : (
        <ActionsBody view={view} isClosedOpen={isClosedOpen} onClosedToggle={setIsClosedOpen} />
      )}
      {draftRequest === null || view === null ? null : (
        <DraftDialog
          language={language}
          siteId={siteId}
          actionId={draftRequest.item.id}
          itemTitle={actionTitle(draftRequest.item, language)}
          kind={draftRequest.kind}
          draftsLeftThisMonth={view.list.draftsLeftThisMonth}
          nextDraftSlotDate={view.list.nextDraftSlotDate}
          displayTimeZone={view.list.displayTimeZone}
          onClose={() => closeDraftDialog(draftRequest)}
          onCreated={noteDraftCreated}
        />
      )}
    </section>
  );
}
