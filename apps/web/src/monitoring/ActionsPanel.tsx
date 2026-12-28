// "What to fix": the action list of a monitored site, inside the dashboard.
//
// The panel draws in every state of the dashboard, empty or not, and its heading is the
// anchor `#monitoring-actions` that the dashboard's links jump to. Open items sit under
// their severity, the ones opened or reopened most recently first; only the first few are
// in view and the rest sit behind a "Show more" disclosure, so the panels below stay within
// reach. Done, dismissed and fixed items are folded behind a second disclosure. A change (Done, Dismiss, Reopen) is made on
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
  OPEN_ITEMS_SHOWN,
  rankedOpenItems,
  scanIdOfLink,
  severityGroupsOf,
  withChangedItem,
  type ActionCommand,
  type ActionDraftKind,
  type ActionItemView,
  type ActionsListResponse,
  type SeverityGroup,
} from './actions-api';
import {
  actionDescription,
  actionName,
  actionsCopy,
  actionTitle,
  formatActionDay,
  impactNumbers,
  type ActionsCopy,
} from './actions-copy';
import { dashboardCopy } from './dashboard-copy';
import { DraftDialog } from './DraftDialog';
import { LINE_PATH_LENGTH, NAME_PATH_LENGTH, pageOf, pathsNeedingQuery } from './page-path';
import '../styles/monitoring-actions.css';

/** The heading that the dashboard's "see what to fix" links jump to. */
export const ACTIONS_ID = 'monitoring-actions';

/** The gap between clearing the live region and filling it, so a repeated text is read again. */
const ANNOUNCE_DELAY_MS = 100;

type LoadState =
  | {
      readonly kind: 'ready';
      readonly siteId: string;
      readonly list: ActionsListResponse;
      /** The last reload failed, so the list may be out of date; it is kept on screen. */
      readonly isStale: boolean;
    }
  | { readonly kind: 'failed'; readonly siteId: string };

interface DraftRequest {
  readonly item: ActionItemView;
  readonly kind: ActionDraftKind;
}

/** What a conflict or a 404 leaves for the reload that follows it. */
interface PendingRefresh {
  readonly itemId: string;
  readonly command: ActionCommand;
  readonly message: string;
}

const statusLineId = (itemId: string) => `action-status-${itemId}`;
const pageLineId = (itemId: string) => `action-page-${itemId}`;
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

/** The moment the item's status line is about: when it was opened, done, dismissed or fixed. */
function statusDate(item: ActionItemView): string | null {
  if (item.status === 'open') return item.openSince;
  if (item.status === 'done') return item.doneAt;
  // A response without the field must not crash the panel, and `day` takes null only.
  if (item.status === 'dismissed') return item.dismissedAt ?? null;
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
  /** The paths this list shows with their query, so that two of its pages do not read alike. */
  readonly queryPaths: ReadonlySet<string>;
  readonly busyId: string | null;
  readonly problems: Readonly<Record<string, string>>;
  readonly onCommand: (item: ActionItemView, command: ActionCommand) => void;
  readonly onDraft: (item: ActionItemView, kind: ActionDraftKind) => void;
  readonly onDismissProblem: (itemId: string) => void;
  /** Opens a scan's issues inside the app; without it the item only points at the scan report. */
  readonly onOpenScan: ((scanId: string) => void) | undefined;
}

/**
 * How the buttons of an item call it. A name may cut a long path short; then the card's line, which
 * has more of it, describes the button. `describedBy` is undefined when the name says all the line
 * does, or the item is about no page.
 */
function buttonNamingOf(
  item: ActionItemView,
  language: Language,
  queryPaths: ReadonlySet<string>,
): { readonly name: string; readonly describedBy: string | undefined } {
  const inName = { maxLength: NAME_PATH_LENGTH, queryPaths };
  const line = pageOf(item, { maxLength: LINE_PATH_LENGTH, queryPaths });
  return {
    name: actionName(item, language, inName),
    describedBy: line === pageOf(item, inName) ? undefined : pageLineId(item.id),
  };
}

function ItemButtons(props: { readonly item: ActionItemView; readonly view: ItemViewContext }) {
  const { item, view } = props;
  const { copy } = view;
  const { name, describedBy } = buttonNamingOf(item, view.language, view.queryPaths);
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
          aria-label={copy.commandFor(command, name)}
          aria-describedby={describedBy}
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
          aria-label={copy.draftButtonFor(kind, name)}
          aria-describedby={describedBy}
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
  const detail = copy.detail(item, view.queryPaths);
  const { name, describedBy } = buttonNamingOf(item, language, view.queryPaths);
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
      {detail === null ? null : (
        <p id={describedBy} className="muted">
          {detail}
        </p>
      )}
      {hasCitations ? (
        <p className="technical">{copy.evidence(item.evidence?.citations ?? 0)}</p>
      ) : null}
      {scanId === null ? null : view.onOpenScan === undefined ? (
        // The API's address for the scan is not a page of the app: without the app's own way
        // to open a scan the item can only say where the report is.
        <p className="muted" data-scan-id={scanId}>
          {copy.scanPointer(dashboardCopy[language].reportsLink)}
        </p>
      ) : (
        <p>
          <button
            className="button"
            type="button"
            data-scan-id={scanId}
            aria-label={copy.openScanFor(name)}
            aria-describedby={describedBy}
            onClick={() => view.onOpenScan?.(scanId)}
          >
            {copy.openScan}
          </button>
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

function SeverityGroups(props: {
  readonly groups: readonly SeverityGroup[];
  readonly view: ItemViewContext;
}) {
  return (
    <>
      {props.groups.map((group) => (
        <div key={group.severity} className="actions__group" data-severity={group.severity}>
          <h4 className="actions__group-title">
            {props.view.copy.severityHeading(group.severity, group.items.length)}
          </h4>
          <ItemList items={group.items} view={props.view} />
        </div>
      ))}
    </>
  );
}

function ActionsBody(props: {
  readonly view: ItemViewContext;
  readonly isClosedOpen: boolean;
  readonly onClosedToggle: (isOpen: boolean) => void;
  readonly isMoreOpen: boolean;
  readonly onMoreToggle: (isOpen: boolean) => void;
}) {
  const { view } = props;
  const { copy, list } = view;
  const closed = closedItemsOf(list.items);
  const ranked = rankedOpenItems(list.items);
  const shown = ranked.slice(0, OPEN_ITEMS_SHOWN);
  const folded = ranked.slice(OPEN_ITEMS_SHOWN);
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
      {list.writable ? null : <p className="muted actions__read-only">{copy.readOnlyNote}</p>}
      {ranked.length === 0 ? <p className="muted">{copy.noOpenItems}</p> : null}
      <SeverityGroups groups={severityGroupsOf(shown)} view={view} />
      {folded.length === 0 ? null : (
        <details
          className="actions__closed actions__more"
          open={props.isMoreOpen}
          onToggle={(event) => props.onMoreToggle(event.currentTarget.open)}
        >
          <summary>{copy.showMoreSummary(folded.length)}</summary>
          <SeverityGroups groups={severityGroupsOf(folded)} view={view} />
        </details>
      )}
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

export function ActionsPanel(props: {
  readonly language: Language;
  readonly siteId: string;
  /** Opens the issues of a scan inside the app (a `fix-scan-issue` item points at one). */
  readonly onOpenScan?: (scanId: string) => void;
}) {
  const { language, siteId, onOpenScan } = props;
  const copy = actionsCopy[language];
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<LoadState | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [problems, setProblems] = useState<Readonly<Record<string, string>>>({});
  const [announcement, announce] = useAnnouncer();
  const [isClosedOpen, setIsClosedOpen] = useState(false);
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const pendingRefresh = useRef<PendingRefresh | null>(null);
  const [draftRequest, setDraftRequest] = useState<DraftRequest | null>(null);
  // Ids to try in order once the next render is on the page; the first one that exists gets focus.
  const [focusTargets, setFocusTargets] = useState<readonly string[]>([]);

  useEffect(() => {
    let isCurrent = true;
    const keepOrFail = () =>
      // A reload that fails must not wipe a list the customer is working with.
      setLoaded((state) =>
        state?.kind === 'ready' && state.siteId === siteId
          ? { ...state, isStale: true }
          : { kind: 'failed', siteId },
      );
    function settleRefresh(list: ActionsListResponse, refresh: PendingRefresh) {
      if (list.items.some((candidate) => candidate.id === refresh.itemId)) {
        // The item may have moved to the closed list or the fold: the focus effect opens it.
        setFocusTargets([
          commandButtonId(refresh.itemId, refresh.command),
          statusLineId(refresh.itemId),
        ]);
        return;
      }
      // The item is gone, and so is the message that sat inside it: say it here instead.
      setProblems((existing) => withoutKey(existing, refresh.itemId));
      announce(refresh.message);
      setFocusTargets([ACTIONS_ID]);
    }
    loadActions(siteId)
      .then((list) => {
        if (!isCurrent) return;
        if (!isActionsList(list)) {
          keepOrFail();
          return;
        }
        const refresh = pendingRefresh.current;
        pendingRefresh.current = null;
        setLoaded({ kind: 'ready', siteId, list, isStale: false });
        if (refresh !== null) settleRefresh(list, refresh);
      })
      .catch(() => {
        if (isCurrent) keepOrFail();
      });
    return () => {
      isCurrent = false;
    };
  }, [siteId, attempt, announce]);

  useEffect(() => {
    if (focusTargets.length === 0) return;
    const target =
      focusTargets.map((id) => document.getElementById(id)).find((element) => element !== null) ??
      null;
    const fold = target?.closest('details:not([open])') ?? null;
    if (fold !== null) {
      // A control inside a closed disclosure cannot take focus: open it, and this effect runs again.
      const isMoreFold = fold.classList.contains('actions__more');
      if (isMoreFold ? !isMoreOpen : !isClosedOpen) {
        (isMoreFold ? setIsMoreOpen : setIsClosedOpen)(true);
        return;
      }
    }
    target?.focus();
    setFocusTargets([]);
  }, [focusTargets, isClosedOpen, isMoreOpen]);

  const current = loaded?.siteId === siteId ? loaded : null;
  const queryPaths = pathsNeedingQuery(current?.kind === 'ready' ? current.list.items : []);
  const isStale = current?.kind === 'ready' && current.isStale;

  useEffect(() => {
    if (isStale) announce(copy.refreshFailed);
  }, [isStale, announce, copy.refreshFailed]);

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
      announce(copy.announce(command, actionName(item, language, { queryPaths })));
      setFocusTargets([statusLineId(item.id)]);
    } catch (caught) {
      const refusal = caught instanceof ApiRequestError ? caught : null;
      const code = refusal?.status === 404 ? 'NOT_FOUND' : (refusal?.code ?? null);
      const message = (code !== null ? copy.errors[code] : undefined) ?? copy.genericError;
      setProblems((existing) => ({ ...existing, [item.id]: message }));
      setFocusTargets([commandButtonId(item.id, command), statusLineId(item.id)]);
      // The list is out of date: load it once more, and the message above says so.
      if (code === 'ACTION_STATUS_CONFLICT' || code === 'NOT_FOUND') {
        pendingRefresh.current = { itemId: item.id, command, message };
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

  function noteDraftLimitReached() {
    // Every FAQ draft of the month is used: the FAQ button goes, the free kinds stay.
    updateList((list) => ({ ...list, draftsLeftThisMonth: 0 }));
  }

  const view: ItemViewContext | null =
    current?.kind === 'ready'
      ? {
          language,
          copy,
          list: current.list,
          queryPaths,
          busyId,
          problems,
          onCommand: (item, command) => void runCommand(item, command),
          onDraft: (item, kind) => setDraftRequest({ item, kind }),
          onDismissProblem: (itemId) => setProblems((existing) => withoutKey(existing, itemId)),
          onOpenScan,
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
      {isStale ? <p className="muted actions__stale">{copy.refreshFailed}</p> : null}
      {view === null ? null : (
        <ActionsBody
          view={view}
          isClosedOpen={isClosedOpen}
          onClosedToggle={setIsClosedOpen}
          isMoreOpen={isMoreOpen}
          onMoreToggle={setIsMoreOpen}
        />
      )}
      {draftRequest === null || view === null ? null : (
        <DraftDialog
          language={language}
          siteId={siteId}
          actionId={draftRequest.item.id}
          itemTitle={actionName(draftRequest.item, language, {
            maxLength: LINE_PATH_LENGTH,
            queryPaths,
          })}
          kind={draftRequest.kind}
          draftsLeftThisMonth={view.list.draftsLeftThisMonth}
          nextDraftSlotDate={view.list.nextDraftSlotDate}
          displayTimeZone={view.list.displayTimeZone}
          onClose={() => closeDraftDialog(draftRequest)}
          onCreated={noteDraftCreated}
          onSlotUsed={() => noteDraftCreated('faq')}
          onLimitReached={noteDraftLimitReached}
        />
      )}
    </section>
  );
}
