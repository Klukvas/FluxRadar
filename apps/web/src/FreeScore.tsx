// The Free homepage score and its paid audit choices.

import { freeReportCopy } from './free-report-copy';
import type { Dashboard, ScanModule } from './api';
import { Button, ScoreDial } from './components';
import { FreeCoverageStrip } from './FreeCoverageStrip';
import { uncheckedCatalogItemCount } from './free-coverage';
import {
  FREE_SCORE_UPGRADE_PLAN,
  FULL_SCORE_MAX,
  freeCheckCountOf,
  freeDialProps,
  freeIssueCheckCountOf,
  freeScoreCopy,
  isFreeScale,
} from './free-score-copy';
import { trackUpgradeClicked } from './funnel-analytics';
import type { Language } from './i18n';
import type { PaidPlan } from './plan-modules';
import { BASIC_PRICE } from './tariff-prices';

export function FreeScore(props: {
  overall: Dashboard['overall'];
  modules: readonly ScanModule[];
  language: Language;
  /** Absent where the report has nowhere to send an upgrade. */
  onUpgrade?: (plan: PaidPlan) => void;
}) {
  const { overall, onUpgrade } = props;
  const dial = freeDialProps(overall, props.modules, props.language);
  const seo = props.modules.find((module) => module.module === 'SEO');
  const completion =
    seo?.completedApplicableChecks !== null &&
    seo?.completedApplicableChecks !== undefined &&
    seo.applicableChecks !== null
      ? freeReportCopy[props.language].completion(
          seo.completedApplicableChecks,
          seo.applicableChecks,
        )
      : undefined;
  const issues = freeIssueCheckCountOf(props.modules);
  const freeScale = isFreeScale(overall.scoreMax);
  const checked = freeCheckCountOf(props.modules);
  return (
    <div className="free-score">
      <ScoreDial
        score={overall.score}
        language={props.language}
        verdict={overall.verdict}
        coverageText={completion}
        {...dial}
        scoreContext={
          <div className="free-score__context">
            <p className="free-score__issues">
              {issues === null
                ? freeReportCopy[props.language].issueResultsUnknown
                : freeReportCopy[props.language].issueChecks(issues)}
            </p>
            {freeScale && overall.score !== null ? (
              <p className="free-score__rounding">{freeReportCopy[props.language].rounding}</p>
            ) : null}
          </div>
        }
        scale={
          dial.scale === undefined
            ? undefined
            : {
                ...dial.scale,
                suffix: `${dial.scale.suffix} ${freeReportCopy[props.language].pointUnit}`,
              }
        }
      />
      {freeScale ? (
        <FreeCoverageStrip
          checked={checked}
          total={checked + uncheckedCatalogItemCount(props.modules)}
          language={props.language}
        />
      ) : null}
      {freeScale && onUpgrade !== undefined ? (
        <div className="free-score__cta">
          <Button
            variant="primary"
            onClick={() => {
              trackUpgradeClicked(FREE_SCORE_UPGRADE_PLAN, 'free_score');
              onUpgrade(FREE_SCORE_UPGRADE_PLAN);
            }}
          >
            {freeReportCopy[props.language].basicAction(BASIC_PRICE)}
          </Button>
          <Button
            onClick={() => {
              trackUpgradeClicked('Complete', 'free_score');
              onUpgrade('Complete');
            }}
          >
            {freeScoreCopy[props.language].upgrade(FULL_SCORE_MAX)}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
