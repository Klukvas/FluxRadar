// Local directories and review sites, and whether the assistants cited a page
// there that names the site. For the ones that did not, the next step is stated:
// this is the "where to appear" checklist.

import type { Language } from '../i18n';
import {
  directoryUrl,
  externalHttpsUrl,
  type LocalDirectoryView,
  type WeekRange,
} from './dashboard-api';
import { windowText, type DashboardCopy } from './dashboard-copy';

/** The heading the in-page "Where to appear" links jump to. */
export const DIRECTORIES_ID = 'dashboard-directories';

function DirectoryRow(props: {
  readonly directory: LocalDirectoryView;
  readonly copy: DashboardCopy;
}) {
  const { directory, copy } = props;
  // A directory the site links to counts as found; the wording that tells them apart comes later.
  const isFound = directory.presence !== 'not-found-in-answers';
  // The address comes from an answer; only an https page is offered as a link.
  const evidence = directory.evidenceUrl === null ? null : externalHttpsUrl(directory.evidenceUrl);
  const siteUrl = directoryUrl(directory.domain);
  // A place named only by its domain shows the domain once, as the link to it.
  const hasOwnName = directory.name.toLowerCase() !== directory.domain.toLowerCase();
  return (
    <li className="dash-list__item" data-presence={directory.presence}>
      <div className="dash-list__main">
        {hasOwnName ? <strong>{directory.name}</strong> : null}
        {siteUrl === null ? (
          <span className="technical">{directory.domain}</span>
        ) : (
          <a className="technical" href={siteUrl} target="_blank" rel="noopener noreferrer">
            {directory.domain}
            <span className="sr-only"> ({copy.newTab})</span>
          </a>
        )}
        <span className={`status-chip status-chip--${isFound ? 'ok' : 'warning'}`}>
          {isFound ? copy.directoryFound : copy.directoryMissing}
        </span>
      </div>
      {isFound && evidence !== null ? (
        <a href={evidence} target="_blank" rel="noopener noreferrer">
          {copy.directoryEvidence(directory.name)}
          <span className="sr-only"> ({copy.newTab})</span>
        </a>
      ) : null}
    </li>
  );
}

export function LocalDirectoriesPanel(props: {
  readonly language: Language;
  readonly copy: DashboardCopy;
  readonly directories: readonly LocalDirectoryView[];
  readonly window: WeekRange | null;
}) {
  const { language, copy, directories } = props;
  const hasMissing = directories.some((directory) => directory.presence === 'not-found-in-answers');
  return (
    <section className="panel dash-panel" aria-labelledby={DIRECTORIES_ID}>
      <h3 id={DIRECTORIES_ID} tabIndex={-1} className="panel__label">
        {copy.directoriesTitle}
      </h3>
      <div data-metric="directories">
        <p>{copy.directoriesIntro}</p>
        {hasMissing ? <p>{copy.directoryHowTo}</p> : null}
        <p className="dash-scope">
          {copy.allEngines} · {windowText(copy, language, props.window)}
        </p>
        {directories.length === 0 ? (
          <p className="muted">{copy.noDirectories}</p>
        ) : (
          <ul className="dash-list">
            {directories.map((directory) => (
              <DirectoryRow key={directory.key} directory={directory} copy={copy} />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
